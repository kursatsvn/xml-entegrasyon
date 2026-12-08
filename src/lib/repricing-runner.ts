import { readTenantDbAsync, writeTenantDbAsync } from '@/lib/store';
import { createSupabaseServerClient } from '@/lib/supabase';
import { mergeTenantGeneralSettings } from '@/lib/general-settings';
import {
  fetchTrendyolBuyboxInformation,
  syncPriceAndInventoryToMarketplace
} from '@/lib/marketplace-api';
import {
  fetchHepsiburadaBuyboxOrders,
  syncHepsiburadaInventoryAndPrice
} from '@/lib/hepsiburada-api';
import {
  DEFAULT_FEE_SCHEDULES,
  ProfitCostInput,
  calculateExactFloorPrice
} from '@/lib/profit-intelligence';
import { decideOptimalPrice } from '@/lib/repricing-engine';
import { getFreshSharedMarketIntelMap } from '@/lib/storefront-intel';
import { Product } from '@/types/sopyo';

export interface RepricingPreviewItem {
  robotItemId: string;
  productId: string;
  stockCode: string;
  title: string;
  marketplace: 'trendyol' | 'hepsiburada';
  oldPrice: number;
  newPrice: number;
  buyboxPrice: number;
  secondSellerPrice: number | null;
  oldRank: number;
  newRank: number;
  floorPrice: number;
  expectedNetProfitTl: number | null;
  shouldUpdate: boolean;
  reasonCode: string;
  lockReason: string;
}

export interface RepricingRunSummary {
  ok: boolean;
  dryRun: boolean;
  tenantId: string;
  checkedCount: number;
  updatedCount: number;
  upRepricedCount: number;
  baremSnappedCount: number;
  floorProtectedCount: number;
  lowStockProtectedCount: number;
  errorItemCount: number;
  eventsLogged: number;
  previews: RepricingPreviewItem[];
  message: string;
}

export async function runTenantRepricing(
  tenantId: string,
  options?: { dryRun?: boolean }
): Promise<RepricingRunSummary> {
  const dryRun = Boolean(options?.dryRun);
  const db = await readTenantDbAsync(tenantId);
  const tenant = db.tenants.find((t) => t.id === tenantId) || db.tenants[0];
  if (!tenant || !tenant.isActive) {
    return {
      ok: true,
      dryRun,
      tenantId,
      checkedCount: 0,
      updatedCount: 0,
      upRepricedCount: 0,
      baremSnappedCount: 0,
      floorProtectedCount: 0,
      lowStockProtectedCount: 0,
      errorItemCount: 0,
      eventsLogged: 0,
      previews: [],
      message: 'Mağaza aktif değil; repricing atlandı.'
    };
  }

  const activeRobotItems = db.priceRobotItems.filter((r) => r.tenantId === tenantId && r.isActive);
  if (activeRobotItems.length === 0) {
    return {
      ok: true,
      dryRun,
      tenantId,
      checkedCount: 0,
      updatedCount: 0,
      upRepricedCount: 0,
      baremSnappedCount: 0,
      floorProtectedCount: 0,
      lowStockProtectedCount: 0,
      errorItemCount: 0,
      eventsLogged: 0,
      previews: [],
      message: 'Aktif rekabet robotu kuralı bulunamadı.'
    };
  }

  const gs = mergeTenantGeneralSettings(tenant);
  const includeWithholdingTax = gs.profitIncludeWithholdingTax !== false;
  const tyAcc = db.marketplaceAccounts.find((m) => m.marketplace === 'trendyol' && m.isActive);
  const hbAcc = db.marketplaceAccounts.find((m) => m.marketplace === 'hepsiburada' && m.isActive);

  // Maliyet & canlı komisyon profillerini çek
  const supabase = createSupabaseServerClient();
  const profileMap = new Map<string, any>();
  if (supabase) {
    const { data: profiles } = await supabase
      .from('product_cost_profiles')
      .select('*')
      .eq('tenant_id', tenantId);
    for (const pr of profiles || []) {
      profileMap.set(`${pr.product_id}__${String(pr.marketplace).toLowerCase()}`, pr);
    }
  }

  // 1. Trendyol & Hepsiburada Canlı Buybox Verilerini PARALEL Çek (Resmi API 10'lu batch)
  const tyBarcodes: string[] = [];
  const hbSkus: string[] = [];
  const productById = new Map<string, Product>(db.products.map((p) => [p.id, p]));

  for (const item of activeRobotItems) {
    const prod = productById.get(item.productId);
    if (item.marketplace === 'trendyol') {
      const bc = (item.marketplaceSkuOrUrl || prod?.barcode || prod?.variants[0]?.barcode || '').trim();
      if (bc) tyBarcodes.push(bc);
    } else {
      const sku = (
        item.marketplaceSkuOrUrl ||
        prod?.variants.find((v) => v.hepsiburadaSku)?.hepsiburadaSku ||
        ''
      ).trim();
      if (sku) hbSkus.push(sku);
    }
  }

  const [tyBuyboxRes, hbBuyboxRes, tyIntelMap, hbIntelMap] = await Promise.all([
    tyAcc && tyBarcodes.length > 0
      ? fetchTrendyolBuyboxInformation({ account: tyAcc, barcodes: tyBarcodes })
      : Promise.resolve({ ok: true, items: [] }),
    hbAcc && hbSkus.length > 0
      ? fetchHepsiburadaBuyboxOrders({
          account: hbAcc,
          hbSkus,
          myStoreName: hbAcc.storeName
        })
      : Promise.resolve({ ok: true, orders: [] }),
    tyBarcodes.length > 0
      ? getFreshSharedMarketIntelMap('Trendyol', tyBarcodes)
      : Promise.resolve(new Map()),
    hbSkus.length > 0
      ? getFreshSharedMarketIntelMap('Hepsiburada', hbSkus)
      : Promise.resolve(new Map())
  ]);

  const tyMap = new Map(tyBuyboxRes.items.map((x) => [x.barcode, x]));
  const hbMap = new Map(hbBuyboxRes.orders.map((x) => [x.sku, x]));

  const changedTyProducts: Product[] = [];
  const changedHbProducts: Product[] = [];
  const changedProductIds = new Set<string>();
  const eventsToInsert: any[] = [];
  const previews: RepricingPreviewItem[] = [];

  let updatedCount = 0;
  let upRepricedCount = 0;
  let baremSnappedCount = 0;
  let floorProtectedCount = 0;
  let lowStockProtectedCount = 0;
  let errorItemCount = 0;
  const nowIso = new Date().toISOString();

  for (const item of activeRobotItems) {
    const prod = productById.get(item.productId);
    if (!prod || prod.status === 'passive') {
      item.lastErrorMessage = !prod
        ? 'Ürün katalogda bulunamadı (silinmiş olabilir).'
        : 'Ürün katalogda pasif durumda olduğu için robot çalışamıyor.';
      item.lastCheckedAt = nowIso;
      errorItemCount += 1;
      continue;
    }

    if (Number(prod.netAvailableStock || 0) <= 0) {
      item.lastErrorMessage = 'Ürün stoğu tükendi (Net stok: 0).';
      item.lastCheckedAt = nowIso;
      errorItemCount += 1;
      continue;
    }

    const oldRank = item.buyboxRank;
    const oldPrice =
      item.marketplace === 'trendyol'
        ? Number(prod.trendyolSalePrice || item.currentPrice || prod.salePrice || 0)
        : Number(prod.hepsiburadaSalePrice || item.currentPrice || prod.salePrice || 0);

    let buyboxRank = item.buyboxRank;
    let buyboxPrice = item.buyboxPrice;
    let hasMultipleSellers = Boolean(item.hasMultipleSellers);
    let secondSellerPrice: number | null = item.secondSellerPrice ?? null;
    let thirdSellerPrice: number | null = item.thirdSellerPrice ?? null;
    let competitorRating: number | null = item.competitorRating ?? null;
    let competitorDispatchDays: number | null = item.competitorDispatchDays ?? null;
    let barcodeOrSku = item.marketplaceSkuOrUrl;
    let itemErrorMessage: string | null = null;

    if (item.marketplace === 'trendyol') {
      const bc = (item.marketplaceSkuOrUrl || prod.barcode || prod.variants[0]?.barcode || '').trim();
      barcodeOrSku = bc;
      if (!tyAcc) {
        itemErrorMessage = 'Aktif Trendyol mağaza API bağlantısı bulunamadı.';
      } else if (!bc) {
        itemErrorMessage = 'Trendyol barkod eşleşmesi eksik.';
      } else {
        const live = tyMap.get(bc);
        if (live) {
          buyboxRank = live.buyboxOrder;
          buyboxPrice = live.buyboxPrice;
          hasMultipleSellers = live.hasMultipleSeller;
          secondSellerPrice = live.secondBuyboxPrice;
          thirdSellerPrice = live.thirdBuyboxPrice;
        } else {
          itemErrorMessage = 'Trendyol tarafında aktif Buybox ilanı bulunamadı.';
        }
      }
    } else {
      const sku = (
        item.marketplaceSkuOrUrl ||
        prod.variants.find((v) => v.hepsiburadaSku)?.hepsiburadaSku ||
        ''
      ).trim();
      barcodeOrSku = sku;
      if (!hbAcc) {
        itemErrorMessage = 'Aktif Hepsiburada mağaza API bağlantısı bulunamadı.';
      } else if (!sku) {
        itemErrorMessage = 'Hepsiburada SKU eşleşmesi eksik.';
      } else {
        const live = hbMap.get(sku);
        if (live) {
          // Hariç tutulan mağazaları filtrele
          const excludedSet = new Set(
            (item.excludedStores || []).map((s) => s.trim().toLocaleLowerCase('tr-TR'))
          );
          const validOffers = live.offers.filter(
            (o) => !o.merchantName || !excludedSet.has(o.merchantName.toLocaleLowerCase('tr-TR'))
          );
          const top = validOffers[0];
          buyboxRank = live.rank;
          buyboxPrice = top ? top.price : live.winningPrice;
          hasMultipleSellers = live.hasMultipleSellers;
          secondSellerPrice = live.secondSellerPrice;
          thirdSellerPrice = live.thirdSellerPrice;
          competitorRating = live.competitorRating ?? null;
          competitorDispatchDays = live.competitorDispatchDays ?? null;
          if (live.merchantName) item.competitorStore = live.merchantName;
        } else {
          itemErrorMessage = 'Hepsiburada tarafında aktif Buybox ilanı bulunamadı.';
        }
      }
    }

    item.lastErrorMessage = itemErrorMessage;
    if (itemErrorMessage) {
      errorItemCount += 1;
    }

    // Faz 11 maliyet tabanını hesapla
    const profile = profileMap.get(`${prod.id}__${item.marketplace}`);
    const mktTitle = item.marketplace === 'trendyol' ? 'Trendyol' : 'Hepsiburada';
    const costInput: ProfitCostInput = {
      buyingPrice: Number(prod.buyingPrice || prod.salePrice || 0),
      productVatRatePct: Number(prod.vatRate ?? tenant.defaultVatRate ?? 10),
      commissionPct: Number(profile?.commission_rate ?? gs.profitDefaultCommissionPct ?? 21),
      desi: Number(prod.desi || 1),
      packagingCostExclVat: Number(
        profile?.packaging_cost_excl_vat ?? gs.profitDefaultPackagingCostExclVat ?? 5
      ),
      returnRatePct: Number(profile?.return_rate_pct ?? gs.profitDefaultReturnRatePct ?? 3),
      includeWithholdingTax:
        profile?.include_withholding_tax !== undefined
          ? Boolean(profile.include_withholding_tax)
          : includeWithholdingTax,
      isSameDayShipping: Boolean(profile?.is_same_day_shipping ?? gs.profitIsSameDayShipping ?? false),
      minProfitTl: Number(profile?.min_profit_tl ?? gs.profitDefaultMinProfitTl ?? 25),
      minProfitPct: Number(profile?.min_profit_pct ?? gs.profitDefaultMinProfitPct ?? 10),
      schedule: DEFAULT_FEE_SCHEDULES[mktTitle],
      marketplace: mktTitle
    };

    const floorRes = calculateExactFloorPrice(costInput);

    // Faz 13: Paylaşımlı vitrin önbelleğinde taze kupon/sepet efektif fiyatı varsa rakip fiyatına yansıt
    const sharedIntel =
      item.marketplace === 'trendyol'
        ? tyIntelMap.get(barcodeOrSku)
        : hbIntelMap.get(barcodeOrSku);
    const effectiveCompetitorPrice =
      sharedIntel &&
      sharedIntel.fetchStatus === 'ok' &&
      sharedIntel.effectivePrice &&
      sharedIntel.effectivePrice > 0 &&
      (buyboxPrice <= 0 || sharedIntel.effectivePrice < buyboxPrice)
        ? sharedIntel.effectivePrice
        : buyboxPrice;

    const decision = decideOptimalPrice({
      marketplace: item.marketplace,
      currentPrice: oldPrice,
      minFloorPrice: item.minFloorPrice,
      calculatedCostFloorPrice: floorRes.floorPriceInclVat,
      autoFloorFromCost: item.autoFloorFromCost !== false,
      maxCeilingPrice: item.maxCeilingPrice,
      stepAmount: item.stepAmount,
      stepType: item.stepType === 'percent' ? 'percent' : 'tl',
      stopUndercutBelowStock: Number(item.stopUndercutBelowStock || 0),
      strategyMode: item.strategyMode || 'win_buybox',
      enableUpRepricing: item.enableUpRepricing !== false,
      respectBaremDeadzone: item.respectBaremDeadzone !== false,
      buyboxRank,
      buyboxPrice: effectiveCompetitorPrice,
      hasMultipleSellers,
      secondSellerPrice,
      competitorRating,
      competitorDispatchDays,
      campaignLocked: Boolean(item.campaignLocked),
      xmlCostDropLocked: Boolean(profile?.xml_cost_drop_locked),
      learnedBuyboxCeiling: profile?.learned_buybox_ceiling
        ? Number(profile.learned_buybox_ceiling)
        : null,
      consecutiveUndercutCount: item.consecutiveUndercutCount,
      cooldownUntilIso: item.cooldownUntil,
      lastPriceChangedAtIso: item.lastPriceChangedAt,
      lastPushedPayloadHash: item.lastPushedPayloadHash,
      currentQuantity: prod.netAvailableStock,
      barcodeOrSku,
      costInput
    });

    // Robot satırını güncelle
    item.buyboxRank = buyboxRank;
    item.buyboxPrice = buyboxPrice;
    item.hasMultipleSellers = hasMultipleSellers;
    item.secondSellerPrice = secondSellerPrice;
    item.thirdSellerPrice = thirdSellerPrice;
    item.competitorRating = competitorRating;
    item.competitorDispatchDays = competitorDispatchDays;
    item.lockReason = decision.lockReason;
    item.consecutiveUndercutCount = decision.nextConsecutiveUndercutCount;
    item.cooldownUntil = decision.nextCooldownUntilIso;
    item.lastCheckedAt = nowIso;

    if (decision.reasonCode === 'floor_reached') floorProtectedCount += 1;
    if (decision.reasonCode === 'low_stock_guard') lowStockProtectedCount += 1;

    previews.push({
      robotItemId: item.id,
      productId: prod.id,
      stockCode: prod.stockCode,
      title: prod.title,
      marketplace: item.marketplace,
      oldPrice,
      newPrice: decision.targetPrice,
      buyboxPrice: effectiveCompetitorPrice,
      secondSellerPrice,
      oldRank,
      newRank: buyboxRank,
      floorPrice: decision.effectiveFloorPrice,
      expectedNetProfitTl: decision.expectedNetProfitTl,
      shouldUpdate: decision.shouldUpdate,
      reasonCode: decision.reasonCode,
      lockReason: decision.lockReason
    });

    if (decision.shouldUpdate) {
      updatedCount += 1;
      if (
        decision.reasonCode === 'up_reprice_second_seller' ||
        decision.reasonCode === 'up_reprice_sole_seller'
      ) {
        upRepricedCount += 1;
      }
      if (decision.reasonCode === 'barem_snap') {
        baremSnappedCount += 1;
      }

      item.currentPrice = decision.targetPrice;
      item.lastPushedPayloadHash = decision.payloadHash;
      item.lastPriceChangedAt = nowIso;

      // 3 saatlik XML senkronunun robot fiyatını ezmemesi için xmlPriceLock=true
      prod.xmlPriceLock = true;
      prod.updatedAt = nowIso;
      if (item.marketplace === 'trendyol') {
        prod.trendyolSalePrice = decision.targetPrice;
        prod.trendyolListPrice = Number(
          Math.max(prod.trendyolListPrice || 0, decision.targetPrice * 1.15).toFixed(2)
        );
        prod.variants = prod.variants.map((v) => ({
          ...v,
          trendyolSalePrice: decision.targetPrice
        }));
        changedTyProducts.push(prod);
      } else {
        prod.hepsiburadaSalePrice = decision.targetPrice;
        prod.variants = prod.variants.map((v) => ({
          ...v,
          hepsiburadaSalePrice: decision.targetPrice
        }));
        changedHbProducts.push(prod);
      }
      changedProductIds.add(prod.id);

      eventsToInsert.push({
        tenant_id: tenantId,
        robot_item_id: item.id,
        product_id: prod.id,
        marketplace: item.marketplace,
        old_price: oldPrice,
        new_price: decision.targetPrice,
        buybox_price: buyboxPrice,
        second_seller_price: secondSellerPrice,
        old_rank: oldRank,
        new_rank: buyboxRank,
        expected_net_profit_tl: decision.expectedNetProfitTl,
        reason_code: decision.reasonCode,
        status: 'applied'
      });
    } else if (oldRank !== buyboxRank) {
      // Sıra değişimi olduysa olay tablosuna kaydet (fiyat değişmediyse bile)
      eventsToInsert.push({
        tenant_id: tenantId,
        robot_item_id: item.id,
        product_id: prod.id,
        marketplace: item.marketplace,
        old_price: oldPrice,
        new_price: oldPrice,
        buybox_price: buyboxPrice,
        second_seller_price: secondSellerPrice,
        old_rank: oldRank,
        new_rank: buyboxRank,
        expected_net_profit_tl: decision.expectedNetProfitTl,
        reason_code: decision.reasonCode,
        status: 'skipped'
      });
    }
  }

  // dryRun modunda hiçbir pazaryerine veya veritabanına yazmadan önizleme listesini dön
  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      tenantId,
      checkedCount: activeRobotItems.length,
      updatedCount,
      upRepricedCount,
      baremSnappedCount,
      floorProtectedCount,
      lowStockProtectedCount,
      errorItemCount,
      eventsLogged: 0,
      previews,
      message: `Önizleme hazır: ${activeRobotItems.length} aktif ürün incelendi, ${updatedCount} üründe fiyat değişikliği öneriliyor (henüz pazaryerine gönderilmedi).`
    };
  }

  // 2. Değişen Fiyatları Tek Toplu Pakette Pazaryerlerine Gönder
  await Promise.all([
    tyAcc && changedTyProducts.length > 0
      ? syncPriceAndInventoryToMarketplace({
          account: tyAcc,
          products: changedTyProducts,
          useMinPrice: Boolean(gs.customerUseMinPrice)
        })
      : Promise.resolve(null),
    hbAcc && changedHbProducts.length > 0
      ? syncHepsiburadaInventoryAndPrice({
          account: hbAcc,
          products: changedHbProducts,
          useMinPrice: Boolean(gs.customerUseMinPrice)
        })
      : Promise.resolve(null)
  ]);

  // 3. Yalnızca değişen ürünleri + robot meta durumunu kiracıya izole kaydet
  await writeTenantDbAsync(tenantId, db, {
    onlyProductIds: Array.from(changedProductIds)
  });

  // 4. Değişim-odaklı olayları (state-change-only) price_change_events tablosuna yaz
  if (supabase && eventsToInsert.length > 0) {
    await supabase.from('price_change_events').insert(eventsToInsert);
  }

  return {
    ok: true,
    dryRun: false,
    tenantId,
    checkedCount: activeRobotItems.length,
    updatedCount,
    upRepricedCount,
    baremSnappedCount,
    floorProtectedCount,
    lowStockProtectedCount,
    errorItemCount,
    eventsLogged: eventsToInsert.length,
    previews,
    message: `Rekabet Robotu tamamlandı: ${activeRobotItems.length} kural tarandı, ${updatedCount} fiyat güncellendi (${upRepricedCount} yukarı kâr artışı, ${baremSnappedCount} barem 199,90/349,90 avantajı, ${floorProtectedCount} taban fiyat koruması).`
  };
}
