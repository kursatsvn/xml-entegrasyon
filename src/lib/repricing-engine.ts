import crypto from 'crypto';
import {
  ProfitCostInput,
  detectBaremDeadZone,
  evaluateNetProfitAtPrice
} from './profit-intelligence';

export type RepricingStrategyMode =
  | 'win_buybox'
  | 'match_buybox'
  | 'stay_above'
  | 'profit_guard_only'
  | 'category_band';

export type RepricingReasonCode =
  | 'no_change'
  | 'emergency_floor_rescue'
  | 'undercut_competitor'
  | 'match_competitor'
  | 'floor_reached'
  | 'up_reprice_second_seller'
  | 'up_reprice_sole_seller'
  | 'barem_snap'
  | 'campaign_locked'
  | 'xml_drop_circuit_breaker'
  | 'bot_war_cooldown'
  | 'duplicate_payload_15m_guard'
  | 'low_stock_guard';

export interface RepricingDecisionInput {
  marketplace: 'trendyol' | 'hepsiburada';
  currentPrice: number;
  minFloorPrice: number;
  calculatedCostFloorPrice?: number;
  autoFloorFromCost?: boolean;
  maxCeilingPrice: number;
  stepAmount: number;
  stepType?: 'tl' | 'percent';
  stopUndercutBelowStock?: number;
  strategyMode?: RepricingStrategyMode;
  enableUpRepricing?: boolean;
  respectBaremDeadzone?: boolean;
  // Canlı Buybox verileri
  buyboxRank: number;
  buyboxPrice: number;
  hasMultipleSellers: boolean;
  secondSellerPrice?: number | null;
  competitorRating?: number | null;
  myMerchantRating?: number | null;
  competitorDispatchDays?: number | null;
  myDispatchDays?: number | null;
  // Kilit & güvenlik bayrakları
  campaignLocked?: boolean;
  xmlCostDropLocked?: boolean;
  learnedBuyboxCeiling?: number | null;
  consecutiveUndercutCount?: number;
  cooldownUntilIso?: string | null;
  lastPriceChangedAtIso?: string | null;
  lastPushedPayloadHash?: string | null;
  currentQuantity?: number;
  barcodeOrSku?: string;
  // Barem & net kâr değerlendirmesi için opsiyonel maliyet girdisi
  costInput?: ProfitCostInput;
  nowMs?: number;
}

export interface RepricingDecisionResult {
  shouldUpdate: boolean;
  targetPrice: number;
  effectiveFloorPrice: number;
  reasonCode: RepricingReasonCode;
  lockReason: string;
  expectedNetProfitTl: number | null;
  nextConsecutiveUndercutCount: number;
  nextCooldownUntilIso: string | null;
  payloadHash: string;
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

export function buildPricePayloadHash(
  barcodeOrSku: string,
  salePrice: number,
  quantity: number
): string {
  return crypto
    .createHash('sha256')
    .update(`${barcodeOrSku}|${round2(salePrice)}|${Math.max(0, Math.round(quantity))}`)
    .digest('hex')
    .slice(0, 24);
}

/**
 * Faz 12 — Otonom Buybox & Smart Up-Repricing Karar Makinesi
 */
export function decideOptimalPrice(input: RepricingDecisionInput): RepricingDecisionResult {
  const nowMs = input.nowMs ?? Date.now();
  const currentPrice = round2(Math.max(0, Number(input.currentPrice) || 0));
  const manualFloor = round2(Math.max(0, Number(input.minFloorPrice) || 0));
  const costFloor = round2(Math.max(0, Number(input.calculatedCostFloorPrice) || 0));
  const effectiveFloor =
    input.autoFloorFromCost !== false ? Math.max(manualFloor, costFloor) : manualFloor;
  const maxCeiling = round2(
    Math.max(effectiveFloor, Number(input.maxCeilingPrice) || currentPrice * 1.35)
  );
  const step = Math.max(0.1, Number(input.stepAmount) || 1);
  const stepType: 'tl' | 'percent' = input.stepType === 'percent' ? 'percent' : 'tl';
  const resolveStepDelta = (referencePrice: number): number =>
    stepType === 'percent'
      ? round2(Math.max(0.1, Math.max(0, referencePrice) * (step / 100)))
      : step;
  const minStockGuard = Math.max(0, Math.floor(Number(input.stopUndercutBelowStock) || 0));
  const strategy = input.strategyMode || 'win_buybox';
  const enableUp = input.enableUpRepricing !== false;
  const respectBarem = input.respectBaremDeadzone !== false;
  const prevUndercuts = Number(input.consecutiveUndercutCount) || 0;
  const barcodeOrSku = input.barcodeOrSku || 'sku';
  const qty = Number(input.currentQuantity ?? 1);

  const finalize = (
    rawTarget: number,
    reasonCode: RepricingReasonCode,
    lockReason = 'none',
    nextUndercuts = prevUndercuts,
    nextCooldown: string | null = input.cooldownUntilIso ?? null
  ): RepricingDecisionResult => {
    let finalPrice = round2(Math.max(effectiveFloor, rawTarget));
    let finalReason = reasonCode;

    // Barem Ölü Bölge son dokunuşu (200–241.23 TL -> 199.90 TL)
    if (respectBarem && input.costInput && finalPrice > 0) {
      const dz = detectBaremDeadZone(finalPrice, effectiveFloor, input.costInput);
      if (dz.inDeadZone && dz.snapPrice && dz.snapPrice >= effectiveFloor - 0.01) {
        finalPrice = round2(dz.snapPrice);
        if (Math.abs(finalPrice - currentPrice) >= 0.05) {
          finalReason = 'barem_snap';
        }
      }
    }

    const expectedNetProfitTl = input.costInput
      ? evaluateNetProfitAtPrice(finalPrice, input.costInput).netProfitTl
      : null;

    const diff = Math.abs(finalPrice - currentPrice);
    const payloadHash = buildPricePayloadHash(barcodeOrSku, finalPrice, qty);

    // Trendyol 15 dakika aynı payload yasağı koruması
    if (
      diff >= 0.05 &&
      input.lastPushedPayloadHash &&
      input.lastPushedPayloadHash === payloadHash &&
      input.lastPriceChangedAtIso
    ) {
      const elapsedMs = nowMs - new Date(input.lastPriceChangedAtIso).getTime();
      if (Number.isFinite(elapsedMs) && elapsedMs < 15 * 60 * 1000) {
        return {
          shouldUpdate: false,
          targetPrice: currentPrice,
          effectiveFloorPrice: effectiveFloor,
          reasonCode: 'duplicate_payload_15m_guard',
          lockReason: 'duplicate_payload_15m_guard',
          expectedNetProfitTl,
          nextConsecutiveUndercutCount: nextUndercuts,
          nextCooldownUntilIso: nextCooldown,
          payloadHash
        };
      }
    }

    return {
      shouldUpdate: diff >= 0.05,
      targetPrice: diff >= 0.05 ? finalPrice : currentPrice,
      effectiveFloorPrice: effectiveFloor,
      reasonCode: diff >= 0.05 || lockReason !== 'none' ? finalReason : 'no_change',
      lockReason,
      expectedNetProfitTl,
      nextConsecutiveUndercutCount: nextUndercuts,
      nextCooldownUntilIso: nextCooldown,
      payloadHash
    };
  };

  // 1. Acil Zarar Koruması: Mevcut fiyat taban fiyatın altındaysa derhal yukarı çek
  if (effectiveFloor > 0 && currentPrice > 0 && currentPrice < effectiveFloor - 0.05) {
    return finalize(effectiveFloor, 'emergency_floor_rescue', 'none', 0, null);
  }

  // 2. XML Ani Maliyet Düşüşü Devre Kesicisi: Fiyat indirmeyi kilitle
  if (input.xmlCostDropLocked) {
    return finalize(currentPrice, 'xml_drop_circuit_breaker', 'xml_drop_circuit_breaker');
  }

  // 3. Yalnızca zarar koruma moduysa rakibe göre indirme/yükseltme yapma
  if (strategy === 'profit_guard_only') {
    return finalize(currentPrice, 'no_change', 'none');
  }

  // 4. DURUM A — Buybox Bizde Değil (buyboxRank > 1)
  if (input.buyboxRank > 1 && input.buyboxPrice > 0) {
    // Stoğa Göre Rekabet Et (Faz 16): Kritik stok eşiğinde fiyat kırmayı otomatik durdur
    if (minStockGuard > 0 && qty <= minStockGuard) {
      return finalize(currentPrice, 'low_stock_guard', 'low_stock_guard', prevUndercuts, null);
    }

    // Cooldown aktif mi? (Bot savaşı soğutma penceresi)
    if (input.cooldownUntilIso) {
      const cdMs = new Date(input.cooldownUntilIso).getTime();
      if (Number.isFinite(cdMs) && cdMs > nowMs) {
        return finalize(currentPrice, 'bot_war_cooldown', 'bot_war_cooldown');
      }
    }

    // Ardışık 5 kez fiyat kırıldıysa 30 dk bot savaşı soğutması uygula
    if (prevUndercuts >= 5) {
      const cooldownUntil = new Date(nowMs + 30 * 60 * 1000).toISOString();
      return finalize(currentPrice, 'bot_war_cooldown', 'bot_war_cooldown', 0, cooldownUntil);
    }

    const stepDelta = resolveStepDelta(input.buyboxPrice);
    const desired =
      strategy === 'match_buybox'
        ? input.buyboxPrice
        : strategy === 'stay_above'
          ? input.buyboxPrice + stepDelta
          : input.buyboxPrice - stepDelta;

    if (desired < effectiveFloor) {
      // Rakip taban fiyatımızın (zarar eşiğimizin) altında satıyor -> tabana sabitle
      return finalize(effectiveFloor, 'floor_reached', 'floor_reached', prevUndercuts, null);
    }

    return finalize(
      desired,
      strategy === 'match_buybox' ? 'match_competitor' : 'undercut_competitor',
      'none',
      prevUndercuts + 1,
      null
    );
  }

  // 5. DURUM B — Buybox 1. Sıra Bizde (buyboxRank === 1) -> Smart Up-Repricing
  if (input.buyboxRank === 1 && enableUp) {
    // Kampanya kilidi kontrolü (aktif kampanya rozetini bozmamak için yukarı fiyatlama yasak)
    if (input.campaignLocked) {
      return finalize(currentPrice, 'campaign_locked', 'campaign_locked', 0, null);
    }

    // Kademeli artış zaman kilidi: son değişiklikten en az 3 saat geçmiş olmalı
    if (input.lastPriceChangedAtIso) {
      const sinceMs = nowMs - new Date(input.lastPriceChangedAtIso).getTime();
      if (Number.isFinite(sinceMs) && sinceMs < 3 * 60 * 60 * 1000) {
        return finalize(currentPrice, 'no_change', 'none', 0, null);
      }
    }

    const maxStepUpPrice = currentPrice > 0 ? round2(currentPrice * 1.12) : maxCeiling;
    const ceilingCap =
      input.learnedBuyboxCeiling && input.learnedBuyboxCeiling > effectiveFloor
        ? Math.min(maxCeiling, input.learnedBuyboxCeiling)
        : maxCeiling;

    // 5a. Tek satıcı kaldık -> tavan fiyata (+%12 kademeli) çek
    if (!input.hasMultipleSellers) {
      const targetUp = Math.min(ceilingCap, maxStepUpPrice);
      if (targetUp > currentPrice + 0.5) {
        return finalize(targetUp, 'up_reprice_sole_seller', 'none', 0, null);
      }
      return finalize(currentPrice, 'no_change', 'none', 0, null);
    }

    // 5b. 2. satıcı bizden belirgin şekilde pahalıysa kârı artırmak için yukarı çek
    const p2 = Number(input.secondSellerPrice || 0);
    if (p2 > 0) {
      const hasRatingDisadvantage =
        input.competitorRating != null &&
        input.myMerchantRating != null &&
        input.competitorRating > input.myMerchantRating + 0.3;
      const hasDispatchDisadvantage =
        input.competitorDispatchDays != null &&
        input.myDispatchDays != null &&
        input.competitorDispatchDays < input.myDispatchDays;

      const ratingBuffer =
        hasRatingDisadvantage || hasDispatchDisadvantage ? round2(p2 * 0.015) : 0;

      const upStepDelta = resolveStepDelta(p2);
      const safeUnderP2 = round2(p2 - upStepDelta - ratingBuffer);
      const targetUp = Math.min(ceilingCap, maxStepUpPrice, safeUnderP2);

      if (targetUp > currentPrice + Math.max(0.5, upStepDelta)) {
        return finalize(targetUp, 'up_reprice_second_seller', 'none', 0, null);
      }
    }
  }

  return finalize(currentPrice, 'no_change', 'none', 0, null);
}
