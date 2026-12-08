import { NextResponse } from 'next/server';
import { listTenantsAndUsersAsync, readTenantDbAsync } from '@/lib/store';
import { resolveAuthenticatedContext } from '@/lib/auth-server';
import { createSupabaseServerClient } from '@/lib/supabase';
import { mergeTenantGeneralSettings } from '@/lib/general-settings';
import { fetchHepsiburadaCommissions } from '@/lib/hepsiburada-api';
import { learnTrendyolCommissionsFromSettlements } from '@/lib/marketplace-api';
import {
  DEFAULT_FEE_SCHEDULES,
  calculateExactFloorPrice,
  detectBaremDeadZone
} from '@/lib/profit-intelligence';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export async function POST() {
  try {
    const directory = await listTenantsAndUsersAsync();
    const auth = await resolveAuthenticatedContext(directory);
    if (!auth) {
      return NextResponse.json(
        { ok: false, message: 'Oturum gerekli. Lütfen giriş yapın.' },
        { status: 401 }
      );
    }

    const supabase = createSupabaseServerClient();
    if (!supabase) {
      return NextResponse.json(
        { ok: false, message: 'Veritabanı bağlantısı başlatılamadı.' },
        { status: 500 }
      );
    }

    const { tenantId } = auth;
    const db = await readTenantDbAsync(tenantId);
    const tenant = db.tenants[0] || auth.tenant;
    const gs = mergeTenantGeneralSettings(tenant);
    const includeWithholdingTax = gs.profitIncludeWithholdingTax !== false;

    const tyAcc = db.marketplaceAccounts.find((m) => m.marketplace === 'trendyol' && m.isActive);
    const hbAcc = db.marketplaceAccounts.find(
      (m) => m.marketplace === 'hepsiburada' && m.isActive
    );

    // Mevcut manuel profilleri koru
    const { data: existingRows } = await supabase
      .from('product_cost_profiles')
      .select('product_id, marketplace, commission_source, commission_rate, last_valid_xml_buying_price')
      .eq('tenant_id', tenantId);

    const existingMap = new Map<string, any>();
    for (const r of existingRows || []) {
      existingMap.set(`${r.product_id}__${r.marketplace}`, r);
    }

    const upsertRows: any[] = [];
    let hbLearnedCount = 0;
    let tyLearnedCount = 0;

    // 1. Hepsiburada Canlı Komisyon & Vade Öğrenme (/commissions — 50'li batch)
    if (hbAcc && hbAcc.supplierOrMerchantId && hbAcc.apiSecret) {
      const skuToProduct = new Map<string, (typeof db.products)[number]>();
      const hbSkus: string[] = [];
      for (const p of db.products) {
        if (p.status !== 'active') continue;
        for (const v of p.variants) {
          const hbSku = (v.hepsiburadaSku || '').trim();
          if (hbSku && /^HB[A-Z0-9]+$/i.test(hbSku)) {
            hbSkus.push(hbSku);
            if (!skuToProduct.has(hbSku)) skuToProduct.set(hbSku, p);
          }
        }
      }

      const hbRes = await fetchHepsiburadaCommissions({
        account: hbAcc,
        hbSkus: hbSkus.slice(0, 1500)
      });

      const seenProducts = new Set<string>();
      for (const item of hbRes.items) {
        const prod =
          skuToProduct.get(item.hepsiburadaSku) ||
          db.products.find(
            (p) =>
              p.stockCode === item.merchantSku ||
              p.variants.some((v) => v.sku === item.merchantSku)
          );
        if (!prod || seenProducts.has(prod.id)) continue;
        seenProducts.add(prod.id);

        const prev = existingMap.get(`${prod.id}__Hepsiburada`);
        if (prev?.commission_source === 'manual') continue;

        const costInput = {
          buyingPrice: Number(prod.buyingPrice || prod.salePrice || 0),
          productVatRatePct: Number(prod.vatRate ?? 10),
          commissionPct: item.rate,
          desi: Number(prod.desi || 1),
          packagingCostExclVat: Number(gs.profitDefaultPackagingCostExclVat ?? 5),
          returnRatePct: Number(gs.profitDefaultReturnRatePct ?? 3),
          includeWithholdingTax,
          isSameDayShipping: Boolean(gs.profitIsSameDayShipping ?? false),
          minProfitTl: Number(gs.profitDefaultMinProfitTl ?? 25),
          minProfitPct: Number(gs.profitDefaultMinProfitPct ?? 10),
          schedule: DEFAULT_FEE_SCHEDULES.Hepsiburada,
          marketplace: 'Hepsiburada' as const
        };
        const floor = calculateExactFloorPrice(costInput);
        const dz = detectBaremDeadZone(
          Number(prod.hepsiburadaSalePrice || prod.salePrice || 0),
          floor.floorPriceInclVat,
          costInput
        );

        upsertRows.push({
          tenant_id: tenantId,
          product_id: prod.id,
          marketplace: 'Hepsiburada',
          commission_rate: item.rate,
          commission_source: 'api',
          payment_term_days: item.paymentTermInDays ?? null,
          packaging_cost_excl_vat: costInput.packagingCostExclVat,
          return_rate_pct: costInput.returnRatePct,
          include_withholding_tax: includeWithholdingTax,
          is_same_day_shipping: costInput.isSameDayShipping,
          min_profit_tl: costInput.minProfitTl,
          min_profit_pct: costInput.minProfitPct,
          last_valid_xml_buying_price:
            costInput.buyingPrice > 0
              ? costInput.buyingPrice
              : prev?.last_valid_xml_buying_price ?? null,
          calculated_floor_price: floor.floorPriceInclVat,
          barem_deadzone_warning: dz.inDeadZone ? dz : null,
          updated_at: new Date().toISOString()
        });
        hbLearnedCount += 1;
      }
    }

    // 2. Trendyol Hakediş (Settlements) Komisyon Öğrenme (Son 30 gün + kategoriye yayma)
    if (tyAcc && tyAcc.supplierOrMerchantId && tyAcc.apiKey && tyAcc.apiSecret) {
      const tyRes = await learnTrendyolCommissionsFromSettlements(tyAcc, 30);
      const categoryRates = new Map<string, number[]>();

      for (const prod of db.products) {
        if (prod.status !== 'active') continue;
        let matchedRate: number | undefined;
        for (const v of prod.variants) {
          const bc = (v.barcode || '').trim();
          if (bc && tyRes.byBarcode[bc] !== undefined) {
            matchedRate = tyRes.byBarcode[bc];
            break;
          }
        }
        if (matchedRate === undefined && prod.barcode && tyRes.byBarcode[prod.barcode] !== undefined) {
          matchedRate = tyRes.byBarcode[prod.barcode];
        }
        if (matchedRate !== undefined) {
          const arr = categoryRates.get(prod.categoryName) || [];
          arr.push(matchedRate);
          categoryRates.set(prod.categoryName, arr);
        }
      }

      const categoryMedian = new Map<string, number>();
      for (const [catName, rates] of categoryRates.entries()) {
        rates.sort((a, b) => a - b);
        categoryMedian.set(catName, rates[Math.floor(rates.length / 2)]);
      }

      for (const prod of db.products) {
        if (prod.status !== 'active') continue;
        const prev = existingMap.get(`${prod.id}__Trendyol`);
        if (prev?.commission_source === 'manual') continue;

        let rate: number | undefined;
        let source: 'settlement' | 'category_default' = 'settlement';

        for (const v of prod.variants) {
          const bc = (v.barcode || '').trim();
          if (bc && tyRes.byBarcode[bc] !== undefined) {
            rate = tyRes.byBarcode[bc];
            break;
          }
        }
        if (rate === undefined && categoryMedian.has(prod.categoryName)) {
          rate = categoryMedian.get(prod.categoryName);
          source = 'category_default';
        }
        if (rate === undefined) continue;

        const costInput = {
          buyingPrice: Number(prod.buyingPrice || prod.salePrice || 0),
          productVatRatePct: Number(prod.vatRate ?? 10),
          commissionPct: rate,
          desi: Number(prod.desi || 1),
          packagingCostExclVat: Number(gs.profitDefaultPackagingCostExclVat ?? 5),
          returnRatePct: Number(gs.profitDefaultReturnRatePct ?? 3),
          includeWithholdingTax,
          isSameDayShipping: Boolean(gs.profitIsSameDayShipping ?? false),
          minProfitTl: Number(gs.profitDefaultMinProfitTl ?? 25),
          minProfitPct: Number(gs.profitDefaultMinProfitPct ?? 10),
          schedule: DEFAULT_FEE_SCHEDULES.Trendyol,
          marketplace: 'Trendyol' as const
        };
        const floor = calculateExactFloorPrice(costInput);
        const dz = detectBaremDeadZone(
          Number(prod.trendyolSalePrice || prod.salePrice || 0),
          floor.floorPriceInclVat,
          costInput
        );

        upsertRows.push({
          tenant_id: tenantId,
          product_id: prod.id,
          marketplace: 'Trendyol',
          commission_rate: rate,
          commission_source: source,
          packaging_cost_excl_vat: costInput.packagingCostExclVat,
          return_rate_pct: costInput.returnRatePct,
          include_withholding_tax: includeWithholdingTax,
          is_same_day_shipping: costInput.isSameDayShipping,
          min_profit_tl: costInput.minProfitTl,
          min_profit_pct: costInput.minProfitPct,
          last_valid_xml_buying_price:
            costInput.buyingPrice > 0
              ? costInput.buyingPrice
              : prev?.last_valid_xml_buying_price ?? null,
          calculated_floor_price: floor.floorPriceInclVat,
          barem_deadzone_warning: dz.inDeadZone ? dz : null,
          updated_at: new Date().toISOString()
        });
        tyLearnedCount += 1;
      }
    }

    // 200'lü paketlerle Supabase'e yaz
    for (let i = 0; i < upsertRows.length; i += 200) {
      const slice = upsertRows.slice(i, i + 200);
      const { error } = await supabase
        .from('product_cost_profiles')
        .upsert(slice, { onConflict: 'tenant_id,product_id,marketplace' });
      if (error) {
        console.error('[sync-commissions upsert error]', error);
      }
    }

    return NextResponse.json({
      ok: true,
      hepsiburadaLearned: hbLearnedCount,
      trendyolLearned: tyLearnedCount,
      totalUpdated: upsertRows.length,
      message: `Canlı komisyon senkronizasyonu tamamlandı: Hepsiburada ${hbLearnedCount} ürün (/commissions), Trendyol ${tyLearnedCount} ürün (hakediş/kategori).`
    });
  } catch (err: any) {
    console.error('[api/profit/sync-commissions error]', err);
    return NextResponse.json(
      { ok: false, message: err?.message || 'Komisyon senkronizasyonu başarısız.' },
      { status: 500 }
    );
  }
}
