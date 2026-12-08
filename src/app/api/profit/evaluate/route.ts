import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { listTenantsAndUsersAsync, readTenantDbAsync } from '@/lib/store';
import { resolveAuthenticatedContext } from '@/lib/auth-server';
import { createSupabaseServerClient } from '@/lib/supabase';
import { mergeTenantGeneralSettings } from '@/lib/general-settings';
import {
  DEFAULT_FEE_SCHEDULES,
  MarketplaceFeeSchedule,
  ProfitCostInput,
  calculateExactFloorPrice,
  checkXmlCostDropCircuitBreaker,
  detectBaremDeadZone,
  evaluateNetProfitAtPrice,
  suggestXmlRuleRevisions
} from '@/lib/profit-intelligence';

export const dynamic = 'force-dynamic';

const EvaluateProfitSchema = z.object({
  marketplace: z.enum(['Trendyol', 'Hepsiburada']).default('Trendyol'),
  productId: z.string().trim().max(160).optional(),
  targetPrice: z.coerce.number().min(0).max(1e7).optional(),
  customCommissionPct: z.coerce.number().min(0).max(75).optional(),
  customPackagingExclVat: z.coerce.number().min(0).max(10000).optional(),
  customReturnRatePct: z.coerce.number().min(0).max(40).optional(),
  customMinProfitTl: z.coerce.number().min(0).max(1e6).optional(),
  customMinProfitPct: z.coerce.number().min(0).max(80).optional(),
  includeWithholdingTax: z.boolean().optional(),
  isSameDayShipping: z.boolean().optional(),
  limit: z.coerce.number().int().min(1).max(2000).optional().default(250)
});

async function loadFeeSchedule(
  marketplace: 'Trendyol' | 'Hepsiburada'
): Promise<MarketplaceFeeSchedule> {
  try {
    const supabase = createSupabaseServerClient();
    if (!supabase) return DEFAULT_FEE_SCHEDULES[marketplace];
    const { data } = await supabase
      .from('marketplace_fee_schedules')
      .select('*')
      .eq('marketplace', marketplace)
      .eq('is_active', true)
      .order('effective_from', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!data) return DEFAULT_FEE_SCHEDULES[marketplace];
    return {
      marketplace,
      carrierCode: String(data.carrier_code || 'default'),
      carrierLabel: String(data.carrier_label || 'Varsayılan'),
      baremTier1MaxPrice: Number(data.barem_tier1_max_price ?? 200),
      baremTier1CostExclVat: Number(data.barem_tier1_cost_excl_vat ?? 43.33),
      baremTier2MaxPrice: Number(data.barem_tier2_max_price ?? 350),
      baremTier2CostExclVat: Number(data.barem_tier2_cost_excl_vat ?? 74.16),
      baremMaxDesi: Number(data.barem_max_desi ?? 10),
      desiRatesExclVat:
        data.desi_rates_excl_vat && typeof data.desi_rates_excl_vat === 'object'
          ? (data.desi_rates_excl_vat as Record<string, number>)
          : DEFAULT_FEE_SCHEDULES[marketplace].desiRatesExclVat,
      serviceFeeStdExclVat: Number(data.service_fee_std_excl_vat ?? 10.99),
      serviceFeeFastExclVat: Number(data.service_fee_fast_excl_vat ?? 4.99),
      withholdingTaxRate: Number(data.withholding_tax_rate ?? 0.01),
      expenseVatRate: Number(data.expense_vat_rate ?? 0.2)
    };
  } catch {
    return DEFAULT_FEE_SCHEDULES[marketplace];
  }
}

export async function POST(req: NextRequest) {
  try {
    const raw = await req.json().catch(() => ({}));
    const parsed = EvaluateProfitSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, message: parsed.error.issues[0]?.message || 'Geçersiz istek.' },
        { status: 400 }
      );
    }

    const directory = await listTenantsAndUsersAsync();
    const auth = await resolveAuthenticatedContext(directory);
    if (!auth) {
      return NextResponse.json(
        { ok: false, message: 'Oturum gerekli. Lütfen giriş yapın.' },
        { status: 401 }
      );
    }

    const { tenantId } = auth;
    const db = await readTenantDbAsync(tenantId);
    const tenant = db.tenants[0] || auth.tenant;
    const gs = mergeTenantGeneralSettings(tenant);
    const params = parsed.data;
    const schedule = await loadFeeSchedule(params.marketplace);

    // Kayıtlı ürün maliyet/komisyon profillerini çek
    const profileMap = new Map<string, any>();
    const supabase = createSupabaseServerClient();
    if (supabase) {
      const { data: profiles } = await supabase
        .from('product_cost_profiles')
        .select('*')
        .eq('tenant_id', tenantId)
        .eq('marketplace', params.marketplace);
      for (const pr of profiles || []) {
        profileMap.set(String(pr.product_id), pr);
      }
    }

    const includeWithholdingTax =
      params.includeWithholdingTax !== undefined
        ? params.includeWithholdingTax
        : gs.profitIncludeWithholdingTax !== false;
    const defaultPackaging = Number(
      params.customPackagingExclVat ?? gs.profitDefaultPackagingCostExclVat ?? 5
    );
    const defaultReturnRate = Number(
      params.customReturnRatePct ?? gs.profitDefaultReturnRatePct ?? 3
    );
    const defaultMinProfitTl = Number(
      params.customMinProfitTl ?? gs.profitDefaultMinProfitTl ?? 25
    );
    const defaultMinProfitPct = Number(
      params.customMinProfitPct ?? gs.profitDefaultMinProfitPct ?? 10
    );
    const defaultCommissionPct = Number(
      params.customCommissionPct ?? gs.profitDefaultCommissionPct ?? 21
    );
    const isSameDayShipping = Boolean(
      params.isSameDayShipping ?? gs.profitIsSameDayShipping ?? false
    );

    const primaryXml = db.xmlSources.find((x) => x.status === 'active') || db.xmlSources[0];
    const xmlTaxIncluded = primaryXml?.taxIncludedMode === 1;
    const activeRule =
      params.marketplace === 'Trendyol'
        ? primaryXml?.marketplacePriceRules?.Trendyol?.[0]
        : primaryXml?.marketplacePriceRules?.Hepsiburada?.[0];

    const targetProducts = params.productId
      ? db.products.filter((p) => p.id === params.productId)
      : db.products.filter((p) => p.status === 'active').slice(0, params.limit);

    let deadZoneCount = 0;
    let belowFloorCount = 0;
    let totalPotentialDeadZoneGainTl = 0;

    const items = targetProducts.map((p) => {
      const profile = profileMap.get(p.id);
      const commissionPct =
        params.customCommissionPct !== undefined
          ? params.customCommissionPct
          : profile?.commission_rate !== undefined
            ? Number(profile.commission_rate)
            : defaultCommissionPct;
      const commissionSource =
        params.customCommissionPct !== undefined
          ? 'manual'
          : String(profile?.commission_source || 'category_default');

      const salePrice =
        params.marketplace === 'Trendyol'
          ? Number(p.trendyolSalePrice || p.salePrice || 0)
          : Number(p.hepsiburadaSalePrice || p.salePrice || 0);
      const buyingPrice = Number(p.buyingPrice || p.salePrice || 0);

      const costInput: ProfitCostInput = {
        buyingPrice,
        buyingPriceIncludesVat: xmlTaxIncluded,
        productVatRatePct: Number(p.vatRate ?? tenant.defaultVatRate ?? 10),
        commissionPct,
        desi: Number(p.desi || 1),
        packagingCostExclVat:
          params.customPackagingExclVat !== undefined
            ? params.customPackagingExclVat
            : Number(profile?.packaging_cost_excl_vat ?? defaultPackaging),
        returnRatePct:
          params.customReturnRatePct !== undefined
            ? params.customReturnRatePct
            : Number(profile?.return_rate_pct ?? defaultReturnRate),
        includeWithholdingTax,
        isSameDayShipping,
        minProfitTl: defaultMinProfitTl,
        minProfitPct: defaultMinProfitPct,
        profitTargetMode: 'max_of_both',
        schedule,
        marketplace: params.marketplace
      };

      const currentProfit = evaluateNetProfitAtPrice(salePrice, costInput);
      const floor = calculateExactFloorPrice(costInput);
      const deadZone = detectBaremDeadZone(salePrice, floor.floorPriceInclVat, costInput);
      const circuitBreaker = checkXmlCostDropCircuitBreaker(
        profile?.last_valid_xml_buying_price,
        buyingPrice
      );

      if (deadZone.inDeadZone) {
        deadZoneCount += 1;
        totalPotentialDeadZoneGainTl += deadZone.profitGainTl;
      }
      if (salePrice > 0 && salePrice < floor.floorPriceInclVat - 0.01) {
        belowFloorCount += 1;
      }

      const ruleRevision =
        params.productId && params.targetPrice
          ? suggestXmlRuleRevisions({
              targetPrice: params.targetPrice,
              baseCost: Math.max(1, buyingPrice),
              currentRulePercent: Number(activeRule?.ruleAmount ?? 100),
              currentRuleExtraTl: Number(activeRule?.ruleExtraPrice ?? 0),
              costInput
            })
          : undefined;

      return {
        productId: p.id,
        stockCode: p.stockCode,
        title: p.title,
        buyingPrice,
        salePrice,
        vatRate: Number(p.vatRate ?? 10),
        desi: Number(p.desi || 1),
        commissionPct,
        commissionSource,
        paymentTermDays: profile?.payment_term_days ?? null,
        currentProfit,
        floorPrice: floor.floorPriceInclVat,
        deadZone,
        circuitBreaker,
        ruleRevision
      };
    });

    return NextResponse.json({
      ok: true,
      marketplace: params.marketplace,
      includeWithholdingTax,
      schedule,
      summary: {
        evaluatedCount: items.length,
        deadZoneCount,
        belowFloorCount,
        totalPotentialDeadZoneGainTl: Number(totalPotentialDeadZoneGainTl.toFixed(2))
      },
      items
    });
  } catch (err: any) {
    console.error('[api/profit/evaluate error]', err);
    return NextResponse.json(
      { ok: false, message: err?.message || 'Kârlılık analizi sırasında hata oluştu.' },
      { status: 500 }
    );
  }
}
