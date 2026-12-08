/**
 * SOPYO ENTERPRISE — FAZ 11: TAM DOĞRULUKLU KÂRLILIK, TABAN FİYAT (P_min),
 * KARGO BAREM "ÖLÜ BÖLGE" (199,90 TL) VE (p, k, .90) KURAL TAVSİYE MOTORU
 *
 * Tüm gelir/gider kalemleri KDV Hariç Net Ekonomik Değer düzleminde birleştirilir:
 *   α = (1 - s) / (1 + v_p) - c / (1 + v_e)
 *   Π_net(P) = α * P - (C_ürün_excl + S(P, d) + H + R_iade(P, d))
 *
 * Varsayılan olarak %1 E-Ticaret Stopajı (9284 sayılı CB Kararı) açıktır (s = 0.01);
 * isteyen mağaza ayarlarından kapatabilir (s = 0).
 */

export interface MarketplaceFeeSchedule {
  marketplace: 'Trendyol' | 'Hepsiburada';
  carrierCode: string;
  carrierLabel: string;
  baremTier1MaxPrice: number; // Örn. 200.00 TL
  baremTier1CostExclVat: number; // Örn. 43.33 TL (KDV hariç)
  baremTier2MaxPrice: number; // Örn. 350.00 TL
  baremTier2CostExclVat: number; // Örn. 74.16 TL (KDV hariç)
  baremMaxDesi: number; // Örn. 10 desi
  desiRatesExclVat: Record<string, number>; // {"1": 82.5, "2": 89, ...}
  serviceFeeStdExclVat: number; // Örn. Trendyol 10.99 TL (13.19 KDV dahil)
  serviceFeeFastExclVat: number; // Örn. Trendyol Bugün Kargoda 4.99 TL (5.99 KDV dahil)
  withholdingTaxRate: number; // 0.01 (%1 stopaj)
  expenseVatRate: number; // 0.20 (%20 gider faturası KDV)
}

export const DEFAULT_FEE_SCHEDULES: Record<'Trendyol' | 'Hepsiburada', MarketplaceFeeSchedule> = {
  Trendyol: {
    marketplace: 'Trendyol',
    carrierCode: 'default',
    carrierLabel: 'Trendyol Express / Standart Barem',
    baremTier1MaxPrice: 200.0,
    baremTier1CostExclVat: 43.33,
    baremTier2MaxPrice: 350.0,
    baremTier2CostExclVat: 74.16,
    baremMaxDesi: 10,
    desiRatesExclVat: {
      '1': 82.5,
      '2': 89.0,
      '3': 98.0,
      '5': 115.0,
      '10': 152.0,
      '15': 195.0,
      '20': 240.0,
      '30': 320.0
    },
    serviceFeeStdExclVat: 10.99,
    serviceFeeFastExclVat: 4.99,
    withholdingTaxRate: 0.01,
    expenseVatRate: 0.2
  },
  Hepsiburada: {
    marketplace: 'Hepsiburada',
    carrierCode: 'default',
    carrierLabel: 'HepsiJet / Anlaşmalı Kargo Barem',
    baremTier1MaxPrice: 200.0,
    baremTier1CostExclVat: 44.0,
    baremTier2MaxPrice: 350.0,
    baremTier2CostExclVat: 75.0,
    baremMaxDesi: 10,
    desiRatesExclVat: {
      '1': 84.0,
      '2': 91.0,
      '3': 100.0,
      '5': 118.0,
      '10': 156.0,
      '15': 198.0,
      '20': 245.0,
      '30': 330.0
    },
    serviceFeeStdExclVat: 8.5,
    serviceFeeFastExclVat: 8.5,
    withholdingTaxRate: 0.01,
    expenseVatRate: 0.2
  }
};

export interface ProfitCostInput {
  /** XML alış fiyatı (KDV hariç TL — eğer KDV dahilse buyingPriceIncludesVat: true verin) */
  buyingPrice: number;
  buyingPriceIncludesVat?: boolean;
  /** Ürün satış KDV oranı yüzde olarak (örn. 10 veya 20) */
  productVatRatePct: number;
  /** Pazaryeri komisyon oranı yüzde olarak (örn. 18 veya 21) */
  commissionPct: number;
  /** Ürün desisi */
  desi: number;
  /** Paketleme / operasyon birim maliyeti (KDV hariç TL) */
  packagingCostExclVat?: number;
  /** Tahmini iade oranı yüzde olarak (örn. 3 -> %3 iade kargo yanma karşılığı) */
  returnRatePct?: number;
  /** %1 E-Ticaret Stopajı dahil edilsin mi? (Varsayılan: true — mağaza ayarından kapatılabilir) */
  includeWithholdingTax?: boolean;
  /** Bugün Kargoda / hızlı kargo indirimi aktif mi? */
  isSameDayShipping?: boolean;
  /** Hedef minimum net TL kâr */
  minProfitTl?: number;
  /** Satış fiyatı üzerinden hedef minimum net kâr yüzdesi (örn. 10 -> %10) */
  minProfitPct?: number;
  profitTargetMode?: 'fixed_tl' | 'margin_pct' | 'max_of_both';
  /** Pazaryeri kargo & hizmet barem şeması */
  schedule?: MarketplaceFeeSchedule;
  marketplace?: 'Trendyol' | 'Hepsiburada';
}

export interface ProfitBreakdownResult {
  salePriceInclVat: number;
  netRevenueExclVat: number;
  alpha: number;
  buyingCostExclVat: number;
  packagingCostExclVat: number;
  commissionExclVat: number;
  shippingExclVat: number;
  shippingTier: 'barem_tier1' | 'barem_tier2' | 'desi_tariff';
  serviceFeeExclVat: number;
  withholdingTaxTl: number;
  returnBufferExclVat: number;
  netProfitTl: number;
  netMarginPct: number;
}

export interface BaremDeadZoneResult {
  inDeadZone: boolean;
  thresholdPrice: number | null;
  snapPrice: number | null;
  deadZoneUpperBound: number | null;
  currentNetProfitTl: number;
  snapNetProfitTl: number;
  profitGainTl: number;
  reason?: string;
}

export interface FloorPriceResult {
  floorPriceInclVat: number;
  alpha: number;
  expectedNetProfitAtFloorTl: number;
  expectedMarginAtFloorPct: number;
  shippingTierAtFloor: 'barem_tier1' | 'barem_tier2' | 'desi_tariff';
  deadZone: BaremDeadZoneResult;
}

export interface RuleRevisionSuggestion {
  targetPrice: number;
  floorPrice: number;
  isProfitableAtTarget: boolean;
  currentRulePercent: number;
  currentRuleExtraTl: number;
  suggestedPercentOnly: number;
  deltaPercent: number;
  suggestedExtraTlOnly: number;
  deltaExtraTl: number;
  baremSnapPrice: number | null;
  baremProfitGainTl: number;
  bracketSimulation?: {
    totalProductsInBracket: number;
    profitableAfterPercentChange: number;
    belowFloorAfterPercentChange: number;
    recommendSingleProductLock: boolean;
  };
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function resolveSchedule(input: ProfitCostInput): MarketplaceFeeSchedule {
  if (input.schedule) return input.schedule;
  return DEFAULT_FEE_SCHEDULES[input.marketplace || 'Trendyol'];
}

export function normalizeBuyingCostExclVat(input: ProfitCostInput): number {
  const raw = Math.max(0, Number(input.buyingPrice) || 0);
  if (!input.buyingPriceIncludesVat) return raw;
  const vp = Math.max(0, Number(input.productVatRatePct) || 0) / 100;
  return raw / (1 + vp);
}

/**
 * Birim marjinal elde tutma katsayısı:
 *   α = (1 - s) / (1 + v_p) - c / (1 + v_e)
 */
export function computeMarginalRetentionAlpha(input: ProfitCostInput): number {
  const schedule = resolveSchedule(input);
  const vp = Math.max(0, Number(input.productVatRatePct) || 0) / 100;
  const c = Math.max(0, Number(input.commissionPct) || 0) / 100;
  const includeStopaj = input.includeWithholdingTax !== false; // Varsayılan: AÇIK
  const s = includeStopaj ? schedule.withholdingTaxRate : 0;
  const ve = schedule.expenseVatRate || 0.2;

  const alpha = (1 - s) / (1 + vp) - c / (1 + ve);
  return Number(alpha.toFixed(6));
}

export function resolveDesiShippingExclVat(desi: number, schedule: MarketplaceFeeSchedule): number {
  const d = Math.max(0.5, Number(desi) || 1);
  const entries = Object.entries(schedule.desiRatesExclVat || {})
    .map(([k, v]) => [Number(k), Number(v)] as const)
    .filter(([k, v]) => Number.isFinite(k) && Number.isFinite(v))
    .sort((a, b) => a[0] - b[0]);

  if (entries.length === 0) return 85.0;
  for (const [maxDesi, cost] of entries) {
    if (d <= maxDesi) return cost;
  }
  const [lastDesi, lastCost] = entries[entries.length - 1];
  const extraDesi = Math.ceil(d - lastDesi);
  return round2(lastCost + extraDesi * 11.5);
}

/**
 * Parçalı kargo barem fonksiyonu S(P, d) (KDV hariç TL)
 */
export function resolvePiecewiseShippingExclVat(
  salePriceInclVat: number,
  desi: number,
  schedule: MarketplaceFeeSchedule
): { costExclVat: number; tier: 'barem_tier1' | 'barem_tier2' | 'desi_tariff' } {
  const d = Math.max(0.5, Number(desi) || 1);
  if (d <= schedule.baremMaxDesi) {
    if (salePriceInclVat < schedule.baremTier1MaxPrice) {
      return { costExclVat: schedule.baremTier1CostExclVat, tier: 'barem_tier1' };
    }
    if (salePriceInclVat < schedule.baremTier2MaxPrice) {
      return { costExclVat: schedule.baremTier2CostExclVat, tier: 'barem_tier2' };
    }
  }
  return { costExclVat: resolveDesiShippingExclVat(d, schedule), tier: 'desi_tariff' };
}

/**
 * Belirli bir KDV dahil satış fiyatı P için KDV hariç gerçek net kâr kırılımını hesaplar.
 */
export function evaluateNetProfitAtPrice(
  salePriceInclVat: number,
  input: ProfitCostInput
): ProfitBreakdownResult {
  const P = Math.max(0, Number(salePriceInclVat) || 0);
  const schedule = resolveSchedule(input);
  const vp = Math.max(0, Number(input.productVatRatePct) || 0) / 100;
  const c = Math.max(0, Number(input.commissionPct) || 0) / 100;
  const ve = schedule.expenseVatRate || 0.2;
  const includeStopaj = input.includeWithholdingTax !== false;
  const s = includeStopaj ? schedule.withholdingTaxRate : 0;

  const alpha = computeMarginalRetentionAlpha(input);
  const netRevenueExclVat = P / (1 + vp);
  const buyingCostExclVat = normalizeBuyingCostExclVat(input);
  const packagingCostExclVat = Math.max(0, Number(input.packagingCostExclVat ?? 5));
  const commissionExclVat = (c * P) / (1 + ve);
  const withholdingTaxTl = s * netRevenueExclVat;
  const serviceFeeExclVat = input.isSameDayShipping
    ? schedule.serviceFeeFastExclVat
    : schedule.serviceFeeStdExclVat;

  const { costExclVat: shippingExclVat, tier: shippingTier } = resolvePiecewiseShippingExclVat(
    P,
    input.desi,
    schedule
  );

  const r = Math.min(0.4, Math.max(0, Number(input.returnRatePct ?? 0) / 100));
  const returnBufferExclVat = r > 0 ? (r / (1 - r)) * (2 * shippingExclVat) : 0;

  const netProfitTl =
    alpha * P -
    (buyingCostExclVat +
      packagingCostExclVat +
      shippingExclVat +
      serviceFeeExclVat +
      returnBufferExclVat);

  const netMarginPct = P > 0 ? (netProfitTl / P) * 100 : 0;

  return {
    salePriceInclVat: round2(P),
    netRevenueExclVat: round2(netRevenueExclVat),
    alpha,
    buyingCostExclVat: round2(buyingCostExclVat),
    packagingCostExclVat: round2(packagingCostExclVat),
    commissionExclVat: round2(commissionExclVat),
    shippingExclVat: round2(shippingExclVat),
    shippingTier,
    serviceFeeExclVat: round2(serviceFeeExclVat),
    withholdingTaxTl: round2(withholdingTaxTl),
    returnBufferExclVat: round2(returnBufferExclVat),
    netProfitTl: round2(netProfitTl),
    netMarginPct: round2(netMarginPct)
  };
}

/**
 * Kargo Barem "Ölü Bölge" (Dead-Zone) Dedektörü:
 *   P_ölü_üst(B_k) = (B_k - 0.10) + ΔS_k / α
 * Eğer mevcut/hedef fiyat P, [B_k, P_ölü_üst) aralığındaysa ve (B_k - 0.10) >= floorPrice ise
 * B_k - 0.10 (örn. 199,90 TL) fiyatına inmek hem daha ucuz hem de DAHA KÂRLI olur!
 */
export function detectBaremDeadZone(
  priceInclVat: number,
  floorPriceInclVat: number,
  input: ProfitCostInput
): BaremDeadZoneResult {
  const P = Math.max(0, Number(priceInclVat) || 0);
  const schedule = resolveSchedule(input);
  const currentEval = evaluateNetProfitAtPrice(P, input);

  if (Math.max(0.5, Number(input.desi) || 1) > schedule.baremMaxDesi) {
    return {
      inDeadZone: false,
      thresholdPrice: null,
      snapPrice: null,
      deadZoneUpperBound: null,
      currentNetProfitTl: currentEval.netProfitTl,
      snapNetProfitTl: currentEval.netProfitTl,
      profitGainTl: 0
    };
  }

  const alpha = computeMarginalRetentionAlpha(input);
  if (alpha <= 0.05) {
    return {
      inDeadZone: false,
      thresholdPrice: null,
      snapPrice: null,
      deadZoneUpperBound: null,
      currentNetProfitTl: currentEval.netProfitTl,
      snapNetProfitTl: currentEval.netProfitTl,
      profitGainTl: 0
    };
  }

  const desiCost = resolveDesiShippingExclVat(input.desi, schedule);
  const r = Math.min(0.4, Math.max(0, Number(input.returnRatePct ?? 0) / 100));
  const returnMultiplier = 1 + (r > 0 ? (2 * r) / (1 - r) : 0);

  const thresholds = [
    {
      threshold: schedule.baremTier1MaxPrice,
      lowerShip: schedule.baremTier1CostExclVat,
      upperShip: schedule.baremTier2CostExclVat
    },
    {
      threshold: schedule.baremTier2MaxPrice,
      lowerShip: schedule.baremTier2CostExclVat,
      upperShip: desiCost
    }
  ];

  for (const t of thresholds) {
    const deltaS = (t.upperShip - t.lowerShip) * returnMultiplier;
    if (deltaS <= 0) continue;
    const snapPrice = round2(t.threshold - 0.1);
    const deadZoneUpper = round2(snapPrice + deltaS / alpha);

    if (P >= t.threshold && P < deadZoneUpper) {
      const snapEval = evaluateNetProfitAtPrice(snapPrice, input);
      const profitGainTl = round2(snapEval.netProfitTl - currentEval.netProfitTl);
      if (profitGainTl > 0.2 && snapPrice >= floorPriceInclVat - 0.01) {
        return {
          inDeadZone: true,
          thresholdPrice: t.threshold,
          snapPrice,
          deadZoneUpperBound: deadZoneUpper,
          currentNetProfitTl: currentEval.netProfitTl,
          snapNetProfitTl: snapEval.netProfitTl,
          profitGainTl,
          reason: `${P.toFixed(2)} TL kargo barem ölü bölgesinde (${t.threshold.toFixed(2)}–${deadZoneUpper.toFixed(2)} TL). ${snapPrice.toFixed(2)} TL'ye inerek hem daha ucuz satar hem sipariş başı +${profitGainTl.toFixed(2)} TL ek net kâr edersiniz.`
        };
      }
    }
  }

  return {
    inDeadZone: false,
    thresholdPrice: null,
    snapPrice: null,
    deadZoneUpperBound: null,
    currentNetProfitTl: currentEval.netProfitTl,
    snapNetProfitTl: currentEval.netProfitTl,
    profitGainTl: 0
  };
}

/**
 * Parçalı kargo baremi altında zarar koruma taban fiyatı (P_min) kapalı form çözümü.
 */
export function calculateExactFloorPrice(input: ProfitCostInput): FloorPriceResult {
  const schedule = resolveSchedule(input);
  const alpha = computeMarginalRetentionAlpha(input);
  if (alpha <= 0.05) {
    throw new Error(
      `Geçersiz komisyon/KDV kombinasyonu (α=${alpha.toFixed(4)} <= 0.05). Komisyon oranını kontrol edin.`
    );
  }

  const buyingCostExclVat = normalizeBuyingCostExclVat(input);
  const packagingCostExclVat = Math.max(0, Number(input.packagingCostExclVat ?? 5));
  const serviceFeeExclVat = input.isSameDayShipping
    ? schedule.serviceFeeFastExclVat
    : schedule.serviceFeeStdExclVat;
  const r = Math.min(0.4, Math.max(0, Number(input.returnRatePct ?? 0) / 100));
  const returnMultiplier = 1 + (r > 0 ? (2 * r) / (1 - r) : 0);

  const minProfitTl = Math.max(0, Number(input.minProfitTl ?? 25));
  const minProfitPct = Math.max(0, Number(input.minProfitPct ?? 10)) / 100;
  const mode = input.profitTargetMode || 'max_of_both';

  const solveForShipping = (shippingExclVat: number): number => {
    const fixedCost =
      buyingCostExclVat +
      packagingCostExclVat +
      serviceFeeExclVat +
      shippingExclVat * returnMultiplier;

    const pFixed = (fixedCost + minProfitTl) / alpha;
    const pMargin = alpha > minProfitPct + 0.02 ? fixedCost / (alpha - minProfitPct) : pFixed * 1.5;

    if (mode === 'fixed_tl') return round2(pFixed);
    if (mode === 'margin_pct') return round2(pMargin);
    return round2(Math.max(pFixed, pMargin));
  };

  const desiCost = resolveDesiShippingExclVat(input.desi, schedule);
  const canUseBarem = Math.max(0.5, Number(input.desi) || 1) <= schedule.baremMaxDesi;

  const candidates: number[] = [];
  if (canUseBarem) {
    const p1 = solveForShipping(schedule.baremTier1CostExclVat);
    if (p1 < schedule.baremTier1MaxPrice) {
      candidates.push(p1);
    } else {
      // Barem 1 tavanı (199.90 TL) hedef kârı karşılıyor mu kontrol et
      candidates.push(round2(schedule.baremTier1MaxPrice - 0.1));
    }

    const p2 = solveForShipping(schedule.baremTier2CostExclVat);
    if (p2 >= schedule.baremTier1MaxPrice && p2 < schedule.baremTier2MaxPrice) {
      candidates.push(p2);
    } else if (p2 < schedule.baremTier1MaxPrice) {
      candidates.push(schedule.baremTier1MaxPrice);
    } else {
      candidates.push(round2(schedule.baremTier2MaxPrice - 0.1));
    }
  }

  const p3 = solveForShipping(desiCost);
  candidates.push(
    canUseBarem ? Math.max(p3, schedule.baremTier2MaxPrice) : p3
  );

  const meetsTarget = (evalRes: ProfitBreakdownResult): boolean => {
    const okTl = evalRes.netProfitTl >= minProfitTl - 0.05;
    const okPct = evalRes.netMarginPct >= minProfitPct * 100 - 0.05;
    if (mode === 'fixed_tl') return okTl;
    if (mode === 'margin_pct') return okPct;
    return okTl && okPct;
  };

  const validCandidates = candidates
    .filter((p) => p > 0)
    .map((p) => evaluateNetProfitAtPrice(p, input))
    .filter(meetsTarget)
    .sort((a, b) => a.salePriceInclVat - b.salePriceInclVat);

  const best =
    validCandidates[0] ||
    evaluateNetProfitAtPrice(Math.max(...candidates, 10), input);

  const deadZone = detectBaremDeadZone(best.salePriceInclVat, best.salePriceInclVat, input);

  return {
    floorPriceInclVat: best.salePriceInclVat,
    alpha,
    expectedNetProfitAtFloorTl: best.netProfitTl,
    expectedMarginAtFloorPct: best.netMarginPct,
    shippingTierAtFloor: best.shippingTier,
    deadZone
  };
}

/**
 * XML Fiyat Kuralı Revize Tavsiyesi:
 *   P_kural = C_baz * (1 + p/100) + k
 * Hedef fiyata inmek/çıkmak için sadece yüzde (p), sadece ekstra TL (k) ve barem (.90) önerisi üretir.
 */
export function suggestXmlRuleRevisions(params: {
  targetPrice: number;
  baseCost: number;
  currentRulePercent: number;
  currentRuleExtraTl: number;
  costInput: ProfitCostInput;
  bracketPeerProducts?: { baseCost: number; floorPrice: number }[];
}): RuleRevisionSuggestion {
  const {
    targetPrice,
    baseCost,
    currentRulePercent,
    currentRuleExtraTl,
    costInput,
    bracketPeerProducts
  } = params;

  const floor = calculateExactFloorPrice(costInput);
  const effectiveTarget = Math.max(floor.floorPriceInclVat, round2(targetPrice));
  const deadZone = detectBaremDeadZone(effectiveTarget, floor.floorPriceInclVat, costInput);
  const finalTarget =
    deadZone.inDeadZone && deadZone.snapPrice ? deadZone.snapPrice : effectiveTarget;

  const safeBase = Math.max(1, Number(baseCost) || 1);
  const suggestedPercentOnly = round2(100 * ((finalTarget - currentRuleExtraTl) / safeBase - 1));
  const deltaPercent = round2(suggestedPercentOnly - currentRulePercent);

  const suggestedExtraTlOnly = round2(
    finalTarget - safeBase * (1 + currentRulePercent / 100)
  );
  const deltaExtraTl = round2(suggestedExtraTlOnly - currentRuleExtraTl);

  let bracketSimulation: RuleRevisionSuggestion['bracketSimulation'];
  if (Array.isArray(bracketPeerProducts) && bracketPeerProducts.length > 0) {
    let profitable = 0;
    let belowFloor = 0;
    for (const peer of bracketPeerProducts) {
      const simulatedPrice =
        peer.baseCost * (1 + suggestedPercentOnly / 100) + currentRuleExtraTl;
      if (simulatedPrice >= peer.floorPrice - 0.01) {
        profitable += 1;
      } else {
        belowFloor += 1;
      }
    }
    bracketSimulation = {
      totalProductsInBracket: bracketPeerProducts.length,
      profitableAfterPercentChange: profitable,
      belowFloorAfterPercentChange: belowFloor,
      recommendSingleProductLock: belowFloor > 0
    };
  }

  return {
    targetPrice: finalTarget,
    floorPrice: floor.floorPriceInclVat,
    isProfitableAtTarget: targetPrice >= floor.floorPriceInclVat - 0.01,
    currentRulePercent,
    currentRuleExtraTl,
    suggestedPercentOnly,
    deltaPercent,
    suggestedExtraTlOnly,
    deltaExtraTl,
    baremSnapPrice: deadZone.inDeadZone ? deadZone.snapPrice : null,
    baremProfitGainTl: deadZone.profitGainTl,
    bracketSimulation
  };
}

/**
 * XML Ani Maliyet Düşüşü Devre Kesicisi:
 * XML alış fiyatı bir önceki geçerli kayda göre >= %35 düştüyse veya <= 0 geldiyse
 * robotun zararına fiyat indirmesini kilitler.
 */
export function checkXmlCostDropCircuitBreaker(
  previousValidBuyingPrice: number | null | undefined,
  newBuyingPrice: number,
  thresholdPct = 35
): { locked: boolean; dropPct: number; reason?: string } {
  const nextVal = Number(newBuyingPrice) || 0;
  if (nextVal <= 0) {
    return {
      locked: true,
      dropPct: 100,
      reason: 'XML alış fiyatı 0 TL veya negatif geldi; zarar koruması için fiyat indirme kilitlendi.'
    };
  }
  const prevVal = Number(previousValidBuyingPrice) || 0;
  if (prevVal <= 0) {
    return { locked: false, dropPct: 0 };
  }
  const dropPct = round2(((prevVal - nextVal) / prevVal) * 100);
  if (dropPct >= thresholdPct) {
    return {
      locked: true,
      dropPct,
      reason: `XML alış fiyatı bir önceki senkronizasyona göre %${dropPct.toFixed(1)} düştü (${prevVal.toFixed(2)} TL → ${nextVal.toFixed(2)} TL). Hatalı tedarikçi fiyatına karşı devre kesici aktif.`
    };
  }
  return { locked: false, dropPct };
}
