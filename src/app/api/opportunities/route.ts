import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { listTenantsAndUsersAsync, readTenantDbAsync, writeTenantDbAsync } from '@/lib/store';
import { resolveAuthenticatedContext } from '@/lib/auth-server';
import { createSupabaseServerClient } from '@/lib/supabase';
import { mergeTenantGeneralSettings } from '@/lib/general-settings';
import { DEFAULT_FEE_SCHEDULES, ProfitCostInput } from '@/lib/profit-intelligence';
import {
  CategoryPriceBand,
  OpportunityCandidate,
  computePriceBandQuantiles,
  computeTokenCosineSimilarity,
  evaluateXmlOpportunity,
  normalizeProductMatchText
} from '@/lib/opportunity-radar';

export const dynamic = 'force-dynamic';

const OpportunityActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('scan'),
    marketplace: z.enum(['Trendyol', 'Hepsiburada']).default('Trendyol'),
    limit: z.coerce.number().int().min(10).max(500).optional().default(120)
  }),
  z.object({
    action: z.literal('apply_price'),
    marketplace: z.enum(['Trendyol', 'Hepsiburada']),
    productId: z.string().trim().min(1).max(160),
    recommendedPrice: z.coerce.number().min(1).max(1e7)
  })
]);

export async function POST(req: NextRequest) {
  try {
    const raw = await req.json().catch(() => ({ action: 'scan', marketplace: 'Trendyol' }));
    const parsed = OpportunityActionSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, message: parsed.error.issues[0]?.message || 'Geçersiz istek.' },
        { status: 400 }
      );
    }

    const directory = await listTenantsAndUsersAsync();
    const auth = await resolveAuthenticatedContext(directory);
    if (!auth) {
      return NextResponse.json({ ok: false, message: 'Oturum gerekli.' }, { status: 401 });
    }

    const { tenantId } = auth;
    const db = await readTenantDbAsync(tenantId);
    const tenant = db.tenants[0] || auth.tenant;
    const gs = mergeTenantGeneralSettings(tenant);
    const supabase = createSupabaseServerClient();

    // 1. Önerilen fırsat fiyatını tek tıkla ürüne uygula
    if (parsed.data.action === 'apply_price') {
      const { marketplace, productId, recommendedPrice } = parsed.data;
      const prod = db.products.find((p) => p.id === productId && p.tenantId === tenantId);
      if (!prod) {
        return NextResponse.json({ ok: false, message: 'Ürün bulunamadı.' }, { status: 404 });
      }

      const finalPrice = Number(recommendedPrice.toFixed(2));
      prod.xmlPriceLock = true;
      prod.updatedAt = new Date().toISOString();
      if (marketplace === 'Trendyol') {
        prod.trendyolSalePrice = finalPrice;
        prod.trendyolListPrice = Number(Math.max(prod.trendyolListPrice || 0, finalPrice * 1.15).toFixed(2));
        prod.variants = prod.variants.map((v) => ({ ...v, trendyolSalePrice: finalPrice }));
      } else {
        prod.hepsiburadaSalePrice = finalPrice;
        prod.variants = prod.variants.map((v) => ({ ...v, hepsiburadaSalePrice: finalPrice }));
      }

      await writeTenantDbAsync(tenantId, db, { onlyProductIds: [prod.id] });

      if (supabase) {
        await supabase
          .from('tenant_xml_opportunities')
          .update({ status: 'applied', updated_at: new Date().toISOString() })
          .eq('tenant_id', tenantId)
          .eq('product_id', prod.id)
          .eq('marketplace', marketplace);
      }

      return NextResponse.json({
        ok: true,
        message: `${prod.stockCode} için ${marketplace} satış fiyatı ${finalPrice.toFixed(2)} ₺ olarak güncellendi (XML Fiyat Kilidi aktif).`
      });
    }

    // 2. Kategori P25/P50/P75 Fiyat Bandı + XML Fırsat Radarı Taraması
    const { marketplace, limit } = parsed.data;
    const includeWithholdingTax = gs.profitIncludeWithholdingTax !== false;

    const [profilesRes, sharedBandsRes, sharedBestsellersRes] = await Promise.all([
      supabase
        ? supabase
            .from('product_cost_profiles')
            .select('product_id, commission_rate, packaging_cost_excl_vat, return_rate_pct')
            .eq('tenant_id', tenantId)
            .eq('marketplace', marketplace)
        : Promise.resolve({ data: [] }),
      supabase
        ? supabase
            .from('shared_category_bestsellers')
            .select('*')
            .eq('marketplace', marketplace)
        : Promise.resolve({ data: [] }),
      supabase
        ? supabase
            .from('shared_bestseller_products')
            .select('id, category_id, bestseller_rank, title, normalized_match_text, effective_price')
            .eq('marketplace', marketplace)
            .limit(400)
        : Promise.resolve({ data: [] })
    ]);

    const profileMap = new Map<string, any>();
    for (const pr of profilesRes.data || []) profileMap.set(String(pr.product_id), pr);

    const sharedBandByCat = new Map<string, CategoryPriceBand>();
    for (const row of sharedBandsRes.data || []) {
      sharedBandByCat.set(String(row.category_id), {
        categoryKey: String(row.category_id),
        categoryName: String(row.category_name),
        sampleSize: Number(row.sample_size || 0),
        p25Price: Number(row.p25_price || 0),
        p50MedianPrice: Number(row.p50_median_price || 0),
        p75Price: Number(row.p75_price || 0)
      });
    }

    // Mağaza kataloğundan yerel kategori P25/P50/P75 fiyat bandı çıkar (shared tablo boşsa anında çalışır)
    const pricesByCategory = new Map<string, number[]>();
    const activeProducts = db.products.filter(
      (p) => p.status === 'active' && p.netAvailableStock >= 5 && p.buyingPrice > 0
    );

    for (const p of activeProducts) {
      const sp =
        marketplace === 'Trendyol'
          ? Number(p.trendyolSalePrice || p.salePrice || 0)
          : Number(p.hepsiburadaSalePrice || p.salePrice || 0);
      if (sp <= 0) continue;
      const arr = pricesByCategory.get(p.categoryName) || [];
      arr.push(sp);
      pricesByCategory.set(p.categoryName, arr);
    }

    const categoryBands: CategoryPriceBand[] = [];
    const localBandMap = new Map<string, CategoryPriceBand>();
    for (const [catName, prices] of pricesByCategory.entries()) {
      const q = computePriceBandQuantiles(prices);
      const band: CategoryPriceBand = {
        categoryKey: catName,
        categoryName: catName,
        sampleSize: q.sampleSize,
        p25Price: q.p25,
        p50MedianPrice: q.p50,
        p75Price: q.p75
      };
      localBandMap.set(catName, band);
      categoryBands.push(band);
    }
    categoryBands.sort((a, b) => b.sampleSize - a.sampleSize);

    const bestsellersList = sharedBestsellersRes.data || [];
    const opportunities: OpportunityCandidate[] = [];

    for (const p of activeProducts.slice(0, 600)) {
      const profile = profileMap.get(p.id);
      const currentSalePrice =
        marketplace === 'Trendyol'
          ? Number(p.trendyolSalePrice || p.salePrice || 0)
          : Number(p.hepsiburadaSalePrice || p.salePrice || 0);

      const costInput: ProfitCostInput = {
        buyingPrice: Number(p.buyingPrice || 0),
        productVatRatePct: Number(p.vatRate ?? tenant.defaultVatRate ?? 10),
        commissionPct: Number(profile?.commission_rate ?? gs.profitDefaultCommissionPct ?? 21),
        desi: Number(p.desi || 1),
        packagingCostExclVat: Number(
          profile?.packaging_cost_excl_vat ?? gs.profitDefaultPackagingCostExclVat ?? 5
        ),
        returnRatePct: Number(profile?.return_rate_pct ?? gs.profitDefaultReturnRatePct ?? 3),
        includeWithholdingTax,
        isSameDayShipping: Boolean(gs.profitIsSameDayShipping ?? false),
        minProfitTl: Number(gs.profitDefaultMinProfitTl ?? 25),
        minProfitPct: Number(gs.profitDefaultMinProfitPct ?? 10),
        schedule: DEFAULT_FEE_SCHEDULES[marketplace],
        marketplace
      };

      // Önce çok satan havuzunda metin/semantik eşleşme ara; yoksa kategori P50/P75 bandını kullan
      const normTitle = normalizeProductMatchText(p.title, p.categoryName);
      let bestMatch: { price: number; rank: number; sim: number; method: OpportunityCandidate['matchMethod'] } | null =
        null;

      for (const bs of bestsellersList) {
        const sim = computeTokenCosineSimilarity(normTitle, String(bs.normalized_match_text || ''));
        if (sim >= 0.45 && (!bestMatch || sim > bestMatch.sim)) {
          bestMatch = {
            price: Number(bs.effective_price || 0),
            rank: Number(bs.bestseller_rank || 20),
            sim,
            method: 'semantic_vector'
          };
        }
      }

      const catBand = sharedBandByCat.get(p.categoryName) || localBandMap.get(p.categoryName);
      const referencePrice = bestMatch?.price || catBand?.p50MedianPrice || currentSalePrice;
      const matchMethod: OpportunityCandidate['matchMethod'] = bestMatch
        ? bestMatch.method
        : 'category_band';
      const similarityScore = bestMatch ? bestMatch.sim : 0.78;

      const opp = evaluateXmlOpportunity({
        productId: p.id,
        stockCode: p.stockCode,
        title: p.title,
        categoryName: p.categoryName,
        netStock: p.netAvailableStock,
        buyingPrice: Number(p.buyingPrice || 0),
        currentSalePrice,
        referencePrice,
        bestsellerRank: bestMatch?.rank ?? 25,
        matchMethod,
        similarityScore,
        costInput
      });

      if (opp && opp.opportunityScore >= 45) {
        opportunities.push(opp);
      }
    }

    opportunities.sort((a, b) => b.opportunityScore - a.opportunityScore);
    const topOpportunities = opportunities.slice(0, limit);

    // En yüksek 50 fırsatı tenant_xml_opportunities tablosuna kaydet
    if (supabase && topOpportunities.length > 0) {
      const rows = topOpportunities.slice(0, 50).map((o) => ({
        tenant_id: tenantId,
        product_id: o.productId,
        marketplace,
        match_method: o.matchMethod,
        similarity_score: o.similarityScore,
        our_floor_price: o.ourFloorPrice,
        recommended_sale_price: o.recommendedSalePrice,
        competitor_effective_price: o.referenceBandPrice,
        expected_net_profit_tl: o.expectedNetProfitTl,
        expected_margin_pct: o.expectedMarginPct,
        opportunity_score: o.opportunityScore,
        status: 'new',
        updated_at: new Date().toISOString()
      }));
      await supabase
        .from('tenant_xml_opportunities')
        .upsert(rows, { onConflict: 'tenant_id,product_id,marketplace' });
    }

    return NextResponse.json({
      ok: true,
      marketplace,
      categoryBands: categoryBands.slice(0, 12),
      opportunities: topOpportunities,
      totalScanned: activeProducts.length,
      message: `${marketplace} XML Fırsat Radarı tamamlandı: ${topOpportunities.length} yüksek kârlı fırsat ürünü bulundu.`
    });
  } catch (err: any) {
    console.error('[api/opportunities error]', err);
    return NextResponse.json(
      { ok: false, message: err?.message || 'XML Fırsat Radarı taraması başarısız.' },
      { status: 500 }
    );
  }
}
