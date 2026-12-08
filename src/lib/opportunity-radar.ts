import {
  ProfitCostInput,
  calculateExactFloorPrice,
  detectBaremDeadZone,
  evaluateNetProfitAtPrice
} from './profit-intelligence';

export interface CategoryPriceBand {
  categoryKey: string;
  categoryName: string;
  sampleSize: number;
  p25Price: number;
  p50MedianPrice: number;
  p75Price: number;
}

export interface OpportunityCandidate {
  productId: string;
  stockCode: string;
  title: string;
  categoryName: string;
  netStock: number;
  buyingPrice: number;
  currentSalePrice: number;
  ourFloorPrice: number;
  recommendedSalePrice: number;
  referenceBandPrice: number;
  matchMethod: 'exact_image_dhash' | 'semantic_vector' | 'category_band' | 'hybrid_both';
  similarityScore: number;
  expectedNetProfitTl: number;
  expectedMarginPct: number;
  baremSnapApplied: boolean;
  opportunityScore: number; // 0..100
  summaryReason: string;
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

/**
 * Sıralı fiyat listesinden P25, Medyan (P50) ve P75 çeyrekliklerini hesaplar.
 */
export function computePriceBandQuantiles(rawPrices: number[]): {
  sampleSize: number;
  p25: number;
  p50: number;
  p75: number;
} {
  const sorted = rawPrices
    .map((p) => Number(p))
    .filter((p) => Number.isFinite(p) && p > 0)
    .sort((a, b) => a - b);

  const n = sorted.length;
  if (n === 0) return { sampleSize: 0, p25: 0, p50: 0, p75: 0 };

  const quantile = (q: number) => {
    const pos = (n - 1) * q;
    const base = Math.floor(pos);
    const rest = pos - base;
    if (sorted[base + 1] !== undefined) {
      return round2(sorted[base] + rest * (sorted[base + 1] - sorted[base]));
    }
    return round2(sorted[base]);
  };

  return {
    sampleSize: n,
    p25: quantile(0.25),
    p50: quantile(0.5),
    p75: quantile(0.75)
  };
}

const STOP_WORDS = new Set([
  've',
  'ile',
  'icin',
  'için',
  'yeni',
  'sezon',
  'ozel',
  'özel',
  'tasarim',
  'tasarım',
  'kaliteli',
  'firsat',
  'fırsat',
  'indirimli',
  'kargo',
  'bedava',
  'model',
  'urun',
  'ürün'
]);

/**
 * Marka, stok kodu ve promosyon gürültüsünü temizleyip eşleştirme metni üretir.
 */
export function normalizeProductMatchText(title: string, categoryName = ''): string {
  const combined = `${categoryName} ${title}`
    .toLocaleLowerCase('tr-TR')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\b[a-z]{1,4}\d{3,}[a-z0-9-]*\b/gi, ' ') // Stok kodlarını (AXACRP123 vb.) çıkar
    .replace(/[^a-zçğıöşü0-9\s]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return combined
    .split(' ')
    .filter((tok) => tok.length >= 2 && !STOP_WORDS.has(tok))
    .join(' ');
}

/**
 * 64-bit algısal görsel dHash için Hamming mesafesi (<= 6 ise birebir aynı tedarikçi fotoğrafı).
 */
export function hammingDistance64(a: bigint, b: bigint): number {
  let xor = BigInt.asUintN(64, a ^ b);
  let dist = 0;
  while (xor > BigInt(0)) {
    dist += Number(xor & BigInt(1));
    xor >>= BigInt(1);
  }
  return dist;
}

/**
 * Hızlı sıfır-maliyetli TF-Cosine benzerlik skoru (0..1)
 */
export function computeTokenCosineSimilarity(normA: string, normB: string): number {
  const tokensA = normA.split(' ').filter(Boolean);
  const tokensB = normB.split(' ').filter(Boolean);
  if (tokensA.length === 0 || tokensB.length === 0) return 0;

  const freqA = new Map<string, number>();
  const freqB = new Map<string, number>();
  for (const t of tokensA) freqA.set(t, (freqA.get(t) || 0) + 1);
  for (const t of tokensB) freqB.set(t, (freqB.get(t) || 0) + 1);

  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (const [k, v] of freqA.entries()) {
    magA += v * v;
    if (freqB.has(k)) dot += v * (freqB.get(k) || 0);
  }
  for (const v of freqB.values()) magB += v * v;

  if (magA === 0 || magB === 0) return 0;
  return Number((dot / (Math.sqrt(magA) * Math.sqrt(magB))).toFixed(4));
}

/**
 * Tekil barkodlu XML ürünleri için Kategori Fiyat Bandı (P25/P50) hedef fiyatı + Barem Ölü Bölge uyumu
 */
export function computeCategoryBandTargetPrice(params: {
  floorPrice: number;
  p25Price: number;
  p50MedianPrice: number;
  recentOrderCount: number;
  costInput: ProfitCostInput;
}): { targetPrice: number; baremSnapped: boolean; targetTier: 'p25_entry' | 'p50_median' | 'floor_only' } {
  const { floorPrice, p25Price, p50MedianPrice, recentOrderCount, costInput } = params;
  const preferredBand = recentOrderCount >= 3 ? p50MedianPrice : p25Price;
  const targetTier =
    preferredBand >= floorPrice
      ? recentOrderCount >= 3
        ? 'p50_median'
        : 'p25_entry'
      : 'floor_only';

  let candidate = Math.max(floorPrice, preferredBand > 0 ? preferredBand : floorPrice);
  const dz = detectBaremDeadZone(candidate, floorPrice, costInput);
  let baremSnapped = false;
  if (dz.inDeadZone && dz.snapPrice && dz.snapPrice >= floorPrice - 0.01) {
    candidate = dz.snapPrice;
    baremSnapped = true;
  }

  return {
    targetPrice: round2(candidate),
    baremSnapped,
    targetTier
  };
}

/**
 * Tekil bir XML ürünü için 0–100 Fırsat Skoru hesaplar.
 * Taban fiyatı (P_min) referans çok satan/kategori fiyatının üstünde olan (kârsız) ürünleri eler (null döner).
 */
export function evaluateXmlOpportunity(params: {
  productId: string;
  stockCode: string;
  title: string;
  categoryName: string;
  netStock: number;
  buyingPrice: number;
  currentSalePrice: number;
  referencePrice: number; // Çok satan rakip fiyatı veya kategori P50 medyanı
  bestsellerRank?: number;
  matchMethod: OpportunityCandidate['matchMethod'];
  similarityScore: number;
  costInput: ProfitCostInput;
}): OpportunityCandidate | null {
  if (params.netStock < 5 || params.referencePrice <= 0 || params.buyingPrice <= 0) {
    return null;
  }

  const floor = calculateExactFloorPrice(params.costInput);
  // Taban fiyatımız referans çok satan fiyattan yüksekse fırsat değildir!
  if (floor.floorPriceInclVat >= params.referencePrice) {
    return null;
  }

  // Rakibin %8 altına veya en azından taban fiyata yerleş; barem ölü bölgeye düşüyorsa .90'a çek
  let recommended = round2(Math.max(floor.floorPriceInclVat, params.referencePrice * 0.92));
  const dz = detectBaremDeadZone(recommended, floor.floorPriceInclVat, params.costInput);
  let baremSnapApplied = false;
  if (dz.inDeadZone && dz.snapPrice && dz.snapPrice >= floor.floorPriceInclVat - 0.01) {
    recommended = dz.snapPrice;
    baremSnapApplied = true;
  }

  const profitEval = evaluateNetProfitAtPrice(recommended, params.costInput);
  if (profitEval.netProfitTl <= 0) return null;

  const priceAdvantagePct = ((params.referencePrice - floor.floorPriceInclVat) / params.referencePrice) * 100;
  const sMargin = Math.min(100, Math.max(0, priceAdvantagePct * 2.5));
  const rank = params.bestsellerRank ?? 25;
  const sRank = Math.min(100, Math.max(20, 105 - rank));
  const sConfidence = Math.min(100, Math.max(40, params.similarityScore * 100));
  const sStock = Math.min(100, params.netStock >= 30 ? 100 : params.netStock * 3.3);

  const opportunityScore = Math.round(
    0.4 * sMargin + 0.3 * sRank + 0.2 * sConfidence + 0.1 * sStock
  );

  const discountVsRef = round2(params.referencePrice - recommended);
  const summaryReason = baremSnapApplied
    ? `Barem avantajlı (${recommended.toFixed(2)} ₺) + referans fiyatın ${discountVsRef.toFixed(2)} ₺ altında, sipariş başı +${profitEval.netProfitTl.toFixed(2)} ₺ (%${profitEval.netMarginPct.toFixed(1)}) net kâr.`
    : `Referans kategori/rakip fiyatının ${discountVsRef.toFixed(2)} ₺ altında, sipariş başı +${profitEval.netProfitTl.toFixed(2)} ₺ (%${profitEval.netMarginPct.toFixed(1)}) net kâr.`;

  return {
    productId: params.productId,
    stockCode: params.stockCode,
    title: params.title,
    categoryName: params.categoryName,
    netStock: params.netStock,
    buyingPrice: params.buyingPrice,
    currentSalePrice: params.currentSalePrice,
    ourFloorPrice: floor.floorPriceInclVat,
    recommendedSalePrice: recommended,
    referenceBandPrice: round2(params.referencePrice),
    matchMethod: params.matchMethod,
    similarityScore: params.similarityScore,
    expectedNetProfitTl: profitEval.netProfitTl,
    expectedMarginPct: profitEval.netMarginPct,
    baremSnapApplied,
    opportunityScore,
    summaryReason
  };
}
