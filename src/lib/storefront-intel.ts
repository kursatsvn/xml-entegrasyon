import { createSupabaseServerClient } from '@/lib/supabase';

export interface SharedMarketIntelRecord {
  marketplace: 'Trendyol' | 'Hepsiburada';
  externalProductKey: string;
  categoryId?: string | null;
  productUrl?: string | null;
  listPrice: number | null;
  effectivePrice: number | null;
  couponAmount: number;
  couponMinSpend: number | null;
  basketDiscountPct: number;
  multiBuyOffer: string | null;
  hasFlashBadge: boolean;
  hasFreeShippingBadge: boolean;
  lowStockSignal: number | null;
  fetchStatus: 'ok' | 'skipped_waf' | 'not_found' | 'stale';
  expiresAt: string;
  updatedAt: string;
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

/**
 * Rakibin liste fiyatından sepette % indirim ve uygulanabilir satıcı kuponunu düşerek
 * müşterinin gerçekte gördüğü efektif fiyatı hesaplar.
 */
export function computeEffectiveCustomerPrice(params: {
  listPrice: number;
  couponAmount?: number;
  couponMinSpend?: number | null;
  basketDiscountPct?: number;
}): number {
  const base = Math.max(0, Number(params.listPrice) || 0);
  if (base <= 0) return 0;

  const basketPct = Math.min(80, Math.max(0, Number(params.basketDiscountPct) || 0));
  const afterBasket = base * (1 - basketPct / 100);

  const coupon = Math.max(0, Number(params.couponAmount) || 0);
  const minSpend = params.couponMinSpend != null ? Number(params.couponMinSpend) : 0;
  const couponApplicable = coupon > 0 && (minSpend <= 0 || afterBasket >= minSpend);

  const effective = couponApplicable ? Math.max(0.01, afterBasket - coupon) : afterBasket;
  return round2(effective);
}

/**
 * Paylaşımlı PostgreSQL önbelleğinden (shared_market_intel) taze efektif fiyat kayıtlarını toplu okur.
 * Birden fazla mağaza aynı ürünü takip etse de tek paylaşımlı satırdan beslenir.
 */
export async function getFreshSharedMarketIntelMap(
  marketplace: 'Trendyol' | 'Hepsiburada',
  keys: string[]
): Promise<Map<string, SharedMarketIntelRecord>> {
  const map = new Map<string, SharedMarketIntelRecord>();
  const unique = Array.from(new Set(keys.map((k) => k.trim()).filter(Boolean)));
  if (unique.length === 0) return map;

  const supabase = createSupabaseServerClient();
  if (!supabase) return map;

  const nowIso = new Date().toISOString();
  const { data } = await supabase
    .from('shared_market_intel')
    .select('*')
    .eq('marketplace', marketplace)
    .in('external_product_key', unique)
    .gt('expires_at', nowIso);

  for (const row of data || []) {
    map.set(String(row.external_product_key), {
      marketplace,
      externalProductKey: String(row.external_product_key),
      categoryId: row.category_id ?? null,
      productUrl: row.product_url ?? null,
      listPrice: row.list_price !== null ? Number(row.list_price) : null,
      effectivePrice: row.effective_price !== null ? Number(row.effective_price) : null,
      couponAmount: Number(row.coupon_amount ?? 0),
      couponMinSpend: row.coupon_min_spend !== null ? Number(row.coupon_min_spend) : null,
      basketDiscountPct: Number(row.basket_discount_pct ?? 0),
      multiBuyOffer: row.multi_buy_offer ?? null,
      hasFlashBadge: Boolean(row.has_flash_badge),
      hasFreeShippingBadge: Boolean(row.has_free_shipping_badge),
      lowStockSignal: row.low_stock_signal !== null ? Number(row.low_stock_signal) : null,
      fetchStatus: row.fetch_status || 'ok',
      expiresAt: String(row.expires_at),
      updatedAt: String(row.updated_at)
    });
  }

  return map;
}

/**
 * Paylaşımlı vitrin önbelleğine anonim fiyat/kampanya bilgisi kaydeder (Sıfır PII / KVKK uyumlu).
 */
export async function upsertSharedMarketIntel(entry: {
  marketplace: 'Trendyol' | 'Hepsiburada';
  externalProductKey: string;
  categoryId?: string | null;
  productUrl?: string | null;
  listPrice: number | null;
  couponAmount?: number;
  couponMinSpend?: number | null;
  basketDiscountPct?: number;
  multiBuyOffer?: string | null;
  hasFlashBadge?: boolean;
  hasFreeShippingBadge?: boolean;
  lowStockSignal?: number | null;
  fetchStatus?: 'ok' | 'skipped_waf' | 'not_found' | 'stale';
  ttlMinutes?: number;
}): Promise<SharedMarketIntelRecord | null> {
  const supabase = createSupabaseServerClient();
  if (!supabase) return null;

  const ttl = entry.ttlMinutes ?? (entry.fetchStatus === 'skipped_waf' ? 120 : 60);
  const expiresAt = new Date(Date.now() + ttl * 60 * 1000).toISOString();
  const updatedAt = new Date().toISOString();

  const effectivePrice =
    entry.listPrice && entry.listPrice > 0
      ? computeEffectiveCustomerPrice({
          listPrice: entry.listPrice,
          couponAmount: entry.couponAmount,
          couponMinSpend: entry.couponMinSpend,
          basketDiscountPct: entry.basketDiscountPct
        })
      : null;

  const row = {
    marketplace: entry.marketplace,
    external_product_key: entry.externalProductKey.trim(),
    category_id: entry.categoryId ?? null,
    product_url: entry.productUrl ?? null,
    list_price: entry.listPrice,
    effective_price: effectivePrice,
    coupon_amount: Number(entry.couponAmount ?? 0),
    coupon_min_spend: entry.couponMinSpend ?? null,
    basket_discount_pct: Number(entry.basketDiscountPct ?? 0),
    multi_buy_offer: entry.multiBuyOffer ?? null,
    has_flash_badge: Boolean(entry.hasFlashBadge),
    has_free_shipping_badge: Boolean(entry.hasFreeShippingBadge),
    low_stock_signal: entry.lowStockSignal ?? null,
    fetch_status: entry.fetchStatus || 'ok',
    expires_at: expiresAt,
    updated_at: updatedAt
  };

  const { error } = await supabase
    .from('shared_market_intel')
    .upsert(row, { onConflict: 'marketplace,external_product_key' });

  if (error) {
    console.error('[upsertSharedMarketIntel error]', error);
    return null;
  }

  return {
    marketplace: entry.marketplace,
    externalProductKey: row.external_product_key,
    categoryId: row.category_id,
    productUrl: row.product_url,
    listPrice: row.list_price,
    effectivePrice: row.effective_price,
    couponAmount: row.coupon_amount,
    couponMinSpend: row.coupon_min_spend,
    basketDiscountPct: row.basket_discount_pct,
    multiBuyOffer: row.multi_buy_offer,
    hasFlashBadge: row.has_flash_badge,
    hasFreeShippingBadge: row.has_free_shipping_badge,
    lowStockSignal: row.low_stock_signal,
    fetchStatus: row.fetch_status as SharedMarketIntelRecord['fetchStatus'],
    expiresAt,
    updatedAt
  };
}

/**
 * Kamuya açık vitrin sayfasından YALNIZCA anonim kupon / sepet indirimi / çoklu alım rozetlerini okur.
 * Katı Etik/WAF Kuralı: CAPTCHA, Turnstile veya HTTP 403/429 engeli görülürse kesinlikle aşmaya
 * çalışmaz; anında skipped_waf (2 saat TTL) olarak kaydedip resmi API fallback'e döner.
 */
export async function probeStorefrontCampaignSafely(params: {
  marketplace: 'Trendyol' | 'Hepsiburada';
  externalProductKey: string;
  productUrl: string;
  officialListPrice: number;
  categoryId?: string;
}): Promise<SharedMarketIntelRecord | null> {
  const { marketplace, externalProductKey, productUrl, officialListPrice, categoryId } = params;

  // Sadece doğrulanmış Trendyol/Hepsiburada kamuya açık ürün URL'lerine izin ver (SSRF koruması)
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(productUrl);
  } catch {
    return null;
  }
  const host = parsedUrl.hostname.toLowerCase();
  const isAllowedHost =
    (marketplace === 'Trendyol' && (host === 'www.trendyol.com' || host === 'trendyol.com')) ||
    (marketplace === 'Hepsiburada' &&
      (host === 'www.hepsiburada.com' || host === 'hepsiburada.com'));
  if (parsedUrl.protocol !== 'https:' || !isAllowedHost) {
    return null;
  }

  try {
    const res = await fetch(parsedUrl.toString(), {
      method: 'GET',
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'tr-TR,tr;q=0.9'
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(4000)
    });

    if (res.status === 403 || res.status === 429 || res.status === 503) {
      return upsertSharedMarketIntel({
        marketplace,
        externalProductKey,
        categoryId,
        productUrl,
        listPrice: officialListPrice,
        fetchStatus: 'skipped_waf',
        ttlMinutes: 120
      });
    }

    if (!res.ok) {
      return upsertSharedMarketIntel({
        marketplace,
        externalProductKey,
        categoryId,
        productUrl,
        listPrice: officialListPrice,
        fetchStatus: 'not_found',
        ttlMinutes: 60
      });
    }

    const html = await res.text();
    const lower = html.toLowerCase();

    // Herhangi bir anti-bot / CAPTCHA / Turnstile kapısı varsa kesinlikle atla (fallback resmi API)
    if (
      lower.includes('cf-turnstile') ||
      lower.includes('challenges.cloudflare.com') ||
      lower.includes('g-recaptcha') ||
      lower.includes('h-captcha') ||
      lower.includes('verify you are human')
    ) {
      return upsertSharedMarketIntel({
        marketplace,
        externalProductKey,
        categoryId,
        productUrl,
        listPrice: officialListPrice,
        fetchStatus: 'skipped_waf',
        ttlMinutes: 120
      });
    }

    // Yalnızca anonim kampanya/kupon sinyallerini çıkar (sıfır kişisel veri)
    const couponMatch = html.match(/(\d+(?:[.,]\d+)?)\s*TL\s*Kupon/i);
    const basketPctMatch = html.match(/Sepette\s*%\s*(\d+(?:[.,]\d+)?)\s*İndirim/i);
    const multiBuyMatch = html.match(/(\d+\s*Al\s*\d+\s*Öde|\d+\.\s*Ürüne\s*%\d+)/i);
    const hasFlashBadge = /Flaş\s*Ürün|Yıldızlı\s*Ürün/i.test(html);
    const hasFreeShippingBadge = /Kargo\s*Bedava/i.test(html);
    const lowStockMatch = html.match(/Son\s*(\d{1,2})\s*ürün/i);

    const couponAmount = couponMatch ? Number(couponMatch[1].replace(',', '.')) || 0 : 0;
    const basketDiscountPct = basketPctMatch
      ? Number(basketPctMatch[1].replace(',', '.')) || 0
      : 0;

    return upsertSharedMarketIntel({
      marketplace,
      externalProductKey,
      categoryId,
      productUrl,
      listPrice: officialListPrice,
      couponAmount,
      basketDiscountPct,
      multiBuyOffer: multiBuyMatch ? multiBuyMatch[1] : null,
      hasFlashBadge,
      hasFreeShippingBadge,
      lowStockSignal: lowStockMatch ? Number(lowStockMatch[1]) : null,
      fetchStatus: 'ok',
      ttlMinutes: 60
    });
  } catch {
    return upsertSharedMarketIntel({
      marketplace,
      externalProductKey,
      categoryId,
      productUrl,
      listPrice: officialListPrice,
      fetchStatus: 'skipped_waf',
      ttlMinutes: 60
    });
  }
}
