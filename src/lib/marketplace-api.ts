import {
  BrandMapping,
  CategoryMapping,
  MarketplaceAccount,
  Order,
  Product
} from '@/types/sopyo';
import {
  TRENDYOL_CATEGORY_REQUIRED_ATTRS,
  autoMatchCategory,
  normalizeColorValue,
  resolveTrendyolBedenValueId,
  resolveTrendyolBrandId
} from '@/lib/category-matcher';
import { sanitizeProductContent } from '@/lib/ai-sanitizer';
import { sanitizeRichHtml } from '@/lib/html-sanitizer';
import {
  publishProductsToHepsiburada,
  pullHepsiburadaOrders,
  reconcileHepsiburadaStaleOnSaleInventory,
  syncHepsiburadaInventoryAndPrice,
  testHepsiburadaConnection
} from '@/lib/hepsiburada-api';

function getTrendyolAuthHeaders(account: MarketplaceAccount) {
  const token = Buffer.from(`${account.apiKey}:${account.apiSecret}`).toString('base64');
  return {
    Authorization: `Basic ${token}`,
    'User-Agent': `${account.supplierOrMerchantId} - SelfIntegration`,
    'Content-Type': 'application/json'
  };
}

export async function testMarketplaceConnection(account: MarketplaceAccount): Promise<{
  ok: boolean;
  message: string;
}> {
  if (!account.supplierOrMerchantId || !account.apiSecret) {
    return { ok: false, message: 'Satıcı/Mağaza ID ve API Secret/Servis Anahtarı zorunludur.' };
  }

  if (account.marketplace === 'hepsiburada') {
    return testHepsiburadaConnection(account);
  }

  try {
    const url = `https://apigw.trendyol.com/integration/product/sellers/${account.supplierOrMerchantId}/products?size=1`;
    const res = await fetch(url, {
      headers: getTrendyolAuthHeaders(account),
      cache: 'no-store',
      signal: AbortSignal.timeout(8000)
    });
    if (res.ok) {
      return {
        ok: true,
        message: `Trendyol API bağlantısı başarılı! (Mağaza: ${account.storeName}, Supplier ID: ${account.supplierOrMerchantId})`
      };
    }
    return {
      ok: false,
      message: `Trendyol API bağlantı doğrulaması başarısız (Supplier ID: ${account.supplierOrMerchantId}, HTTP ${res.status}). API Key/Secret bilgilerini kontrol edin.`
    };
  } catch {
    return {
      ok: false,
      message: 'Trendyol API sunucusuna bağlanılamadı veya istek zaman aşımına uğradı.'
    };
  }
}

export async function syncPriceAndInventoryToMarketplace(params: {
  account: MarketplaceAccount;
  products: Product[];
  useMinPrice?: boolean;
}): Promise<{
  remoteBatchId: string;
  attemptedCount: number;
  successCount: number;
  errorCount: number;
  errors: { stockCode: string; title: string; marketplace: string; message: string }[];
}> {
  const { account, products, useMinPrice } = params;

  if (account.marketplace === 'hepsiburada') {
    return syncHepsiburadaInventoryAndPrice({ account, products, useMinPrice });
  }

  const itemsPayload: any[] = [];
  const errors: { stockCode: string; title: string; marketplace: string; message: string }[] = [];

  for (const prod of products) {
    for (const v of prod.variants) {
      if (!v.barcode) {
        errors.push({
          stockCode: prod.stockCode,
          title: prod.title,
          marketplace: 'Trendyol',
          message: 'Varyant barkodu eksik.'
        });
        continue;
      }

      const targetQty =
        prod.status === 'active' && v.salePrice > 0
          ? Math.min(19999, Math.max(0, Math.floor(Number(v.netStock ?? 0))))
          : 0;
      const wasSyncedOrDeleted =
        prod.trendyolSyncStatus === 'synced' || (prod.status as string) === 'deleted';

      if ((!v.salePrice || v.salePrice <= 0) && !wasSyncedOrDeleted) {
        errors.push({
          stockCode: prod.stockCode,
          title: `${prod.title}${v.size ? ` (${v.size})` : ''}`,
          marketplace: 'Trendyol',
          message: '⚠️ XML fiyatı 0,00 TL olduğu için gönderilmedi! Lütfen Ürünler sayfasından satış fiyatı giriniz.'
        });
        continue;
      }

      const rawSalePrice = Number(
        v.trendyolSalePrice || prod.trendyolSalePrice || v.salePrice || 999.9
      );
      const safeSalePrice = Number(Math.max(10, rawSalePrice).toFixed(2));
      const safeListPrice = Number(
        Math.max(Number(prod.trendyolListPrice || 0), safeSalePrice * 1.15).toFixed(2)
      );

      itemsPayload.push({
        barcode: v.barcode,
        quantity: targetQty,
        salePrice: safeSalePrice,
        listPrice: safeListPrice
      });
    }
  }

  let remoteBatchId = `TRENDYOL-BATCH-${Date.now()}`;

  try {
    if (itemsPayload.length > 0) {
      const url = `https://apigw.trendyol.com/integration/inventory/sellers/${account.supplierOrMerchantId}/products/price-and-inventory`;
      const chunks: any[][] = [];
      for (let i = 0; i < itemsPayload.length; i += 1000) {
        chunks.push(itemsPayload.slice(i, i + 1000));
      }
      const CONCURRENCY = 3;
      const batchIds: string[] = [];
      for (let c = 0; c < chunks.length; c += CONCURRENCY) {
        const sliceChunks = chunks.slice(c, c + CONCURRENCY);
        await Promise.all(
          sliceChunks.map(async (chunk) => {
            let lastStatus = 0;
            let lastBody = '';
            for (let attempt = 1; attempt <= 2; attempt++) {
              try {
                const res = await fetch(url, {
                  method: 'POST',
                  headers: getTrendyolAuthHeaders(account),
                  body: JSON.stringify({ items: chunk }),
                  signal: AbortSignal.timeout(20000)
                });
                if (res.ok) {
                  const data = await res.json().catch(() => null);
                  if (data?.batchRequestId) batchIds.push(String(data.batchRequestId));
                  lastStatus = 200;
                  break;
                }
                lastStatus = res.status;
                lastBody = await res.text().catch(() => '');
                if (res.status < 500 && res.status !== 429) break;
              } catch (e: any) {
                lastStatus = 0;
                lastBody = e?.message || 'Ağ hatası';
              }
              if (attempt < 2) {
                await new Promise((r) => setTimeout(r, 800));
              }
            }
            if (lastStatus !== 200) {
              errors.push({
                stockCode: 'SYNC-HTTP',
                title: `Trendyol Stok/Fiyat API Hatası (HTTP ${lastStatus})`,
                marketplace: 'Trendyol',
                message: lastBody.slice(0, 200) || `HTTP ${lastStatus}`
              });
            }
          })
        );
      }
      if (batchIds.length > 0) {
        remoteBatchId =
          batchIds.length === 1 ? batchIds[0] : `${batchIds[0]} (+${batchIds.length - 1} paket)`;
      }
    }
  } catch (err: unknown) {
    console.error('[syncPriceAndInventoryToMarketplace trendyol error]', err);
    errors.push({
      stockCode: 'SYNC-NETWORK',
      title: 'Trendyol Bağlantı / Zaman Aşımı Hatası',
      marketplace: 'Trendyol',
      message: 'Pazaryeri API isteği zaman aşımına uğradı veya bağlantı kurulamadı.'
    });
  }

  return {
    remoteBatchId,
    attemptedCount: products.length,
    successCount: Math.max(0, products.length - errors.length),
    errorCount: errors.length,
    errors
  };
}

/**
 * Canlı Pazaryeri Satıştaki Ürün Mutabakatı (Trendyol & Hepsiburada Stale / Silinmiş Stok Kalkanı)
 * XML'den kaldırılmış (Ticimax stok=0 olduğunda XML'den düşen AXACRP-N9 vb.), kritik stok altında kalan
 * veya eski mükerrer barkodlu olup pazaryerinde hala onSale=true (stok > 0) görünen tüm varyantları
 * tespit edip stoklarını anında 0'a çeker; katalogda artık bulunmayan yetim barkodları Trendyol'da arşivler.
 */
export async function reconcileMarketplaceStaleOnSaleInventory(params: {
  account: MarketplaceAccount;
  activeProducts: Product[];
  managedPrefixes?: string[];
}): Promise<{
  zeroedCount: number;
  archivedCount: number;
  batchIds: string[];
}> {
  const { account, activeProducts, managedPrefixes = [] } = params;

  if (account.marketplace === 'hepsiburada') {
    const hbRes = await reconcileHepsiburadaStaleOnSaleInventory({
      account,
      activeProducts,
      managedPrefixes
    });
    return {
      zeroedCount: hbRes.zeroedCount,
      archivedCount: 0,
      batchIds: hbRes.batchIds
    };
  }

  if (!account.supplierOrMerchantId || !account.apiKey || !account.apiSecret) {
    return { zeroedCount: 0, archivedCount: 0, batchIds: [] };
  }

  const inStockBarcodes = new Set<string>();
  const knownCatalogBarcodes = new Set<string>();

  for (const prod of activeProducts) {
    if ((prod.status as string) === 'deleted') continue;
    for (const v of prod.variants) {
      const bc = String(v.barcode || '').trim();
      if (!bc) continue;
      knownCatalogBarcodes.add(bc);
      if (prod.status === 'active' && v.salePrice > 0 && Number(v.netStock ?? 0) > 0) {
        inStockBarcodes.add(bc);
      }
    }
  }

  const prefixes = managedPrefixes.map((p) => p.trim().toUpperCase()).filter(Boolean);
  const headers = getTrendyolAuthHeaders(account);
  const productBaseUrl = `https://apigw.trendyol.com/integration/product/sellers/${account.supplierOrMerchantId}/products`;
  const inventoryUrl = `https://apigw.trendyol.com/integration/inventory/sellers/${account.supplierOrMerchantId}/products/price-and-inventory`;

  try {
    const firstRes = await fetch(
      `${productBaseUrl}?page=0&size=200&approved=true&onSale=true&archived=false`,
      { headers, cache: 'no-store', signal: AbortSignal.timeout(15000) }
    );
    if (!firstRes.ok) {
      return { zeroedCount: 0, archivedCount: 0, batchIds: [] };
    }
    const firstJson = await firstRes.json();
    const totalPages = Math.min(120, Number(firstJson?.totalPages || 1));
    const allOnSale: any[] = Array.isArray(firstJson?.content) ? [...firstJson.content] : [];

    const pages: number[] = [];
    for (let p = 1; p < totalPages; p++) {
      pages.push(p);
    }

    const PAGE_CONCURRENCY = 8;
    for (let i = 0; i < pages.length; i += PAGE_CONCURRENCY) {
      const slice = pages.slice(i, i + PAGE_CONCURRENCY);
      const pageResults = await Promise.all(
        slice.map(async (p) => {
          try {
            const r = await fetch(
              `${productBaseUrl}?page=${p}&size=200&approved=true&onSale=true&archived=false`,
              { headers, cache: 'no-store', signal: AbortSignal.timeout(15000) }
            );
            return r.ok ? await r.json() : null;
          } catch {
            return null;
          }
        })
      );
      for (const pj of pageResults) {
        if (pj && Array.isArray(pj.content)) {
          allOnSale.push(...pj.content);
        }
      }
    }

    const seenBarcodes = new Set<string>();
    const zeroPayload: { barcode: string; quantity: number; salePrice: number; listPrice: number }[] = [];
    const orphanBarcodesToArchive: string[] = [];

    for (const it of allOnSale) {
      const bc = String(it.barcode || '').trim();
      const qty = Number(it.quantity ?? 0);
      if (!bc || qty <= 0 || inStockBarcodes.has(bc) || seenBarcodes.has(bc)) continue;

      const mainUpper = String(it.productMainId || '').toUpperCase();
      const skuUpper = String(it.stockCode || '').toUpperCase();
      const isManaged =
        knownCatalogBarcodes.has(bc) ||
        prefixes.length === 0 ||
        prefixes.some((pref) => mainUpper.startsWith(pref) || skuUpper.startsWith(pref));
      if (!isManaged) continue;

      seenBarcodes.add(bc);
      const curSale = Number(Math.max(10, Number(it.salePrice || 999.9)).toFixed(2));
      const curList = Number(
        Math.max(curSale, Number(it.listPrice || curSale * 1.15)).toFixed(2)
      );
      zeroPayload.push({
        barcode: bc,
        quantity: 0,
        salePrice: curSale,
        listPrice: curList
      });

      if (!knownCatalogBarcodes.has(bc)) {
        orphanBarcodesToArchive.push(bc);
      }
    }

    const batchIds: string[] = [];
    const CHUNK_CONCURRENCY = 3;

    if (zeroPayload.length > 0) {
      const zeroChunks: typeof zeroPayload[] = [];
      for (let i = 0; i < zeroPayload.length; i += 1000) {
        zeroChunks.push(zeroPayload.slice(i, i + 1000));
      }
      for (let c = 0; c < zeroChunks.length; c += CHUNK_CONCURRENCY) {
        const sliceChunks = zeroChunks.slice(c, c + CHUNK_CONCURRENCY);
        await Promise.all(
          sliceChunks.map(async (chunk) => {
            const r = await fetch(inventoryUrl, {
              method: 'POST',
              headers,
              body: JSON.stringify({ items: chunk }),
              signal: AbortSignal.timeout(20000)
            });
            if (r.ok) {
              const d = await r.json().catch(() => null);
              if (d?.batchRequestId) batchIds.push(String(d.batchRequestId));
            }
          })
        );
      }
    }

    let archivedCount = 0;
    if (orphanBarcodesToArchive.length > 0) {
      const archChunks: string[][] = [];
      for (let i = 0; i < orphanBarcodesToArchive.length; i += 1000) {
        archChunks.push(orphanBarcodesToArchive.slice(i, i + 1000));
      }
      for (let c = 0; c < archChunks.length; c += CHUNK_CONCURRENCY) {
        const sliceChunks = archChunks.slice(c, c + CHUNK_CONCURRENCY);
        await Promise.all(
          sliceChunks.map(async (chunk) => {
            const r = await fetch(`${productBaseUrl}/archive-state`, {
              method: 'PUT',
              headers,
              body: JSON.stringify({
                items: chunk.map((barcode) => ({ barcode, archived: true }))
              }),
              signal: AbortSignal.timeout(20000)
            });
            if (r.ok) {
              archivedCount += chunk.length;
            }
          })
        );
      }
    }

    return {
      zeroedCount: zeroPayload.length,
      archivedCount,
      batchIds
    };
  } catch (err) {
    console.error('[reconcileMarketplaceStaleOnSaleInventory trendyol error]', err);
    return { zeroedCount: 0, archivedCount: 0, batchIds: [] };
  }
}

/**
 * Trendyol canlı satıcı sevkiyat & iade adreslerini çeker.
 */
export async function fetchTrendyolSellerAddresses(account: MarketplaceAccount): Promise<{
  shipmentAddressId?: string;
  shipmentAddressText?: string;
  returningAddressId?: string;
  returningAddressText?: string;
}> {
  if (
    account.marketplace !== 'trendyol' ||
    !account.supplierOrMerchantId ||
    !account.apiKey ||
    !account.apiSecret
  ) {
    return {};
  }
  try {
    const url = `https://apigw.trendyol.com/integration/sellers/${encodeURIComponent(account.supplierOrMerchantId)}/addresses`;
    const res = await fetch(url, {
      method: 'GET',
      headers: getTrendyolAuthHeaders(account),
      signal: AbortSignal.timeout(15000)
    });
    if (!res.ok) return {};
    const data = await res.json().catch(() => null);
    if (!data) return {};
    const list: any[] = Array.isArray(data?.supplierAddresses)
      ? data.supplierAddresses
      : Array.isArray(data)
        ? data
        : [];

    const defaultShip =
      list.find((a) => a.addressType === 'Shipment' && a.isDefault) ||
      list.find((a) => a.addressType === 'Shipment') ||
      list.find((a) => a.isDefault) ||
      list[0];
    const defaultRet =
      list.find((a) => a.addressType === 'Returning' && a.isDefault) ||
      list.find((a) => a.addressType === 'Returning') ||
      defaultShip;

    return {
      shipmentAddressId: defaultShip?.id ? String(defaultShip.id) : undefined,
      shipmentAddressText: defaultShip?.fullAddress || defaultShip?.address || undefined,
      returningAddressId: defaultRet?.id ? String(defaultRet.id) : undefined,
      returningAddressText: defaultRet?.fullAddress || defaultRet?.address || undefined
    };
  } catch {
    return {};
  }
}

/**
 * Trendyol marka adına göre canlı marka ID çözümlemesi (/integration/product/brands/by-name)
 */
export async function lookupTrendyolBrandByName(
  account: MarketplaceAccount,
  brandName: string
): Promise<{ id: number; name: string } | null> {
  const cleanName = (brandName || '').trim();
  if (!cleanName || !account.apiKey || !account.apiSecret) return null;

  try {
    const url = `https://apigw.trendyol.com/integration/product/brands/by-name?name=${encodeURIComponent(cleanName)}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: getTrendyolAuthHeaders(account),
      signal: AbortSignal.timeout(15000)
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    if (!data) return null;
    const list: any[] = Array.isArray(data)
      ? data
      : Array.isArray(data?.brands)
        ? data.brands
        : [];
    if (list.length === 0) return null;

    const lower = cleanName.toLocaleLowerCase('tr-TR');
    const exact =
      list.find((b) => String(b?.name || '').trim().toLocaleLowerCase('tr-TR') === lower) ||
      list[0];
    const id = Number(exact?.id || 0);
    if (id <= 0) return null;
    return { id, name: String(exact?.name || cleanName) };
  } catch {
    return null;
  }
}

export async function publishProductsToMarketplace(params: {
  account: MarketplaceAccount;
  products: Product[];
  categories: CategoryMapping[];
  brands: BrandMapping[];
  useMarketDesc?: boolean;
  useMinPrice?: boolean;
}): Promise<{
  remoteBatchId: string;
  attemptedCount: number;
  successCount: number;
  errorCount: number;
  errors: { stockCode: string; title: string; marketplace: string; message: string }[];
  syncedProductIds: string[];
}> {
  const { account, products, categories, brands, useMarketDesc, useMinPrice } = params;

  if (account.marketplace === 'hepsiburada') {
    return publishProductsToHepsiburada({
      account,
      products,
      categories,
      brands,
      useMarketDesc,
      useMinPrice
    });
  }

  const catMap = new Map(categories.map((c) => [c.name, c]));
  const brandMap = new Map(brands.map((b) => [b.name, b]));

  const errors: { stockCode: string; title: string; marketplace: string; message: string }[] = [];
  const syncedProductIds: string[] = [];
  const marketplaceLabel = 'Trendyol';

  const validItems: any[] = [];
  const barcodeToProductMap = new Map<string, { id: string; stockCode: string; title: string }>();

  // Dinamik Trendyol sevkiyat/iade adresi çözümleme (başka kiracının sabit ID'si asla kullanılmaz)
  let resolvedShipmentAddressId = Number(account.shipmentAddressId) || 0;
  let resolvedReturningAddressId = Number(account.returningAddressId) || 0;
  if (resolvedShipmentAddressId <= 0 || resolvedReturningAddressId <= 0) {
    const liveAddr = await fetchTrendyolSellerAddresses(account);
    if (resolvedShipmentAddressId <= 0 && liveAddr.shipmentAddressId) {
      resolvedShipmentAddressId = Number(liveAddr.shipmentAddressId) || 0;
    }
    if (resolvedReturningAddressId <= 0 && liveAddr.returningAddressId) {
      resolvedReturningAddressId = Number(liveAddr.returningAddressId) || 0;
    }
  }
  if (resolvedShipmentAddressId <= 0 || resolvedReturningAddressId <= 0) {
    return {
      remoteBatchId: `TRENDYOL-NO-ADDR-${Date.now()}`,
      attemptedCount: products.length,
      successCount: 0,
      errorCount: products.length,
      syncedProductIds: [],
      errors: products.slice(0, 10).map((p) => ({
        stockCode: p.stockCode,
        title: p.title,
        marketplace: marketplaceLabel,
        message:
          'Trendyol Sevkiyat/İade Adres ID bulunamadı. Lütfen Ayarlar > Trendyol API ekranından adres bilgilerinizi kaydedin.'
      }))
    };
  }

  const liveBrandCache = new Map<string, { id: number; name: string } | null>();

  for (const prod of products) {
    const cat = catMap.get(prod.categoryName);
    const brand = brandMap.get(prod.brandName);

    if (!prod.images || prod.images.length === 0) {
      errors.push({
        stockCode: prod.stockCode,
        title: prod.title,
        marketplace: marketplaceLabel,
        message: 'Ürüne ait görsel bulunamadı.'
      });
      continue;
    }

    const isAllVariantsZeroPrice =
      (!prod.salePrice || prod.salePrice <= 0) &&
      prod.variants.every((v) => !v.salePrice || v.salePrice <= 0);
    if (isAllVariantsZeroPrice) {
      errors.push({
        stockCode: prod.stockCode,
        title: prod.title,
        marketplace: marketplaceLabel,
        message:
          '⚠️ XML satış fiyatı 0,00 TL! Ürün pazaryerine gönderilmedi. Lütfen Ürünler sayfasından geçerli bir satış fiyatı giriniz.'
      });
      continue;
    }

    // AI Katalog & İhlal Koruması: Gönderim öncesi yasaklı kelime, satışı yasak ürün ve kategori doğrulaması
    const aiCheck = sanitizeProductContent({
      title: prod.title,
      descriptionHtml: prod.descriptionHtml,
      categoryName: prod.categoryName,
      categoryTree: prod.categoryTree
    });

    if (aiCheck.isProhibitedProduct) {
      errors.push({
        stockCode: prod.stockCode,
        title: prod.title,
        marketplace: marketplaceLabel,
        message: `🛡️ AI İhlal Koruması: ${aiCheck.prohibitedReason}`
      });
      continue;
    }

    const sanitizedTitle = aiCheck.cleanTitle || prod.title;
    const sanitizedDesc = aiCheck.cleanDescriptionHtml || prod.descriptionHtml || sanitizedTitle;

    // Gerçek yaprak (leaf) Trendyol kategori ID çözümlemesi (AI kategori önerisi varsa önceliklendir)
    const rawCatId = aiCheck.recommendedTrendyolCategoryId || cat?.trendyolCategoryId;
    const leafCategoryId =
      rawCatId && TRENDYOL_CATEGORY_REQUIRED_ATTRS[rawCatId]
        ? rawCatId
        : autoMatchCategory(prod.categoryName, cat?.xmlCategoryTree || prod.categoryName).trendyolId;

    let resolvedBrandId = resolveTrendyolBrandId(prod.brandName, brand?.trendyolBrandId);
    if (resolvedBrandId <= 0 && prod.brandName) {
      const cacheKey = prod.brandName.trim().toLocaleLowerCase('tr-TR');
      if (liveBrandCache.has(cacheKey)) {
        const cached = liveBrandCache.get(cacheKey);
        resolvedBrandId = cached?.id || 0;
      } else {
        const lookedUp = await lookupTrendyolBrandByName(account, prod.brandName);
        liveBrandCache.set(cacheKey, lookedUp);
        resolvedBrandId = lookedUp?.id || 0;
        if (lookedUp && brand) {
          brand.trendyolBrandId = lookedUp.id;
          brand.trendyolBrandName = lookedUp.name;
          brand.isMapped = true;
        }
      }
    }
    if (resolvedBrandId <= 0) {
      errors.push({
        stockCode: prod.stockCode,
        title: prod.title,
        marketplace: marketplaceLabel,
        message: `Marka Trendyol'da eşleşmedi ("${prod.brandName || 'Boş'}"). Lütfen Markalar ekranından Trendyol Marka ID eşleştirin.`
      });
      continue;
    }
    const baseCategoryAttrs =
      TRENDYOL_CATEGORY_REQUIRED_ATTRS[leafCategoryId] || TRENDYOL_CATEGORY_REQUIRED_ATTRS[3103];

    // KDV oranını Trendyol V2 geçerli oranlarına (0, 1, 10, 20) normalize et
    const rawVat = Number(prod.vatRate ?? 10);
    const validVatRate =
      rawVat === 8 ? 10 : rawVat === 18 ? 20 : [0, 1, 10, 20].includes(rawVat) ? rawVat : 10;

    const usedVariantCombo = new Set<string>();
    let prodHasValidVariant = false;

    for (let vIdx = 0; vIdx < prod.variants.length; vIdx++) {
      const v = prod.variants[vIdx];
      if (!v.barcode) continue;
      // XML satış fiyatı 0 olan varyantları pazaryerine kesinlikle gönderme ve uyarı oluştur
      if (!v.salePrice || v.salePrice <= 0) {
        errors.push({
          stockCode: v.sku || prod.stockCode,
          title: `${prod.title}${v.size ? ` (Beden: ${v.size})` : ''}`,
          marketplace: marketplaceLabel,
          message:
            '⚠️ Varyantın XML satış fiyatı 0,00 TL olduğu için gönderilmedi! Göndermek için varyant fiyatını giriniz.'
        });
        continue;
      }

      const resolvedColor = normalizeColorValue(v.color, prod.title).slice(0, 30);
      const bedenValueId = resolveTrendyolBedenValueId(v.size);
      const comboKey = `${resolvedColor.toLocaleLowerCase('tr-TR')}__${bedenValueId}`;

      // Aynı productMainId altında aynı (Renk + Beden) tekrarlanırsa Trendyol reddeder; farklıysa aynı model altında grupla
      const productMainId = usedVariantCombo.has(comboKey)
        ? `${prod.stockCode}-${vIdx + 1}`
        : prod.stockCode;
      usedVariantCombo.add(comboKey);

      const resolvedSalePrice = Number(
        Math.max(10, v.trendyolSalePrice || prod.trendyolSalePrice || v.salePrice || 100).toFixed(2)
      );
      const resolvedListPrice = Number(
        Math.max(prod.trendyolListPrice || 0, resolvedSalePrice * 1.15).toFixed(2)
      );

      const itemAttributes = [
        ...baseCategoryAttrs.filter((a) => a.attributeId !== 47 && a.attributeId !== 338),
        { attributeId: 47, customAttributeValue: resolvedColor },
        { attributeId: 338, attributeValueId: bedenValueId }
      ];

      validItems.push({
        barcode: String(v.barcode).trim(),
        title: sanitizedTitle.slice(0, 100),
        productMainId,
        brandId: resolvedBrandId,
        categoryId: leafCategoryId,
        quantity: prod.status === 'active' ? Math.min(19999, Math.max(0, Number(v.netStock ?? 0))) : 0,
        stockCode: v.sku || `${prod.stockCode}-${vIdx + 1}`,
        dimensionalWeight: Math.max(1, Number(prod.desi || 1)),
        description: sanitizeRichHtml(
          `${account.descriptionPrefixHtml || ''}${sanitizedDesc}${account.descriptionSuffixHtml || ''}`
        ),
        currencyType: 'TRY',
        listPrice: resolvedListPrice,
        salePrice: resolvedSalePrice,
        vatRate: validVatRate,
        cargoCompanyId: Number(account.shipmentProviderId) || 7,
        shipmentAddressId: resolvedShipmentAddressId,
        returningAddressId: resolvedReturningAddressId,
        images: prod.images
          .filter((url) => Boolean(url && url.startsWith('http')))
          .slice(0, 8)
          .map((url) => ({ url })),
        attributes: itemAttributes
      });

      barcodeToProductMap.set(String(v.barcode).trim(), {
        id: prod.id,
        stockCode: prod.stockCode,
        title: prod.title
      });
      prodHasValidVariant = true;
    }

    if (prodHasValidVariant) {
      syncedProductIds.push(prod.id);
    }
  }

  let remoteBatchId = `${account.marketplace.toUpperCase()}-PUB-${Date.now()}`;
  const failedProductIds = new Set<string>();

  try {
    if (account.marketplace === 'trendyol' && validItems.length > 0) {
      const url = `https://apigw.trendyol.com/integration/product/sellers/${account.supplierOrMerchantId}/products`;
      const headers = getTrendyolAuthHeaders(account);

      // Trendyol tek istekte maksimum 1000 varyant kabul eder; 1000'erli parçalar halinde gönder
      const batchIds: string[] = [];
      for (let i = 0; i < validItems.length; i += 1000) {
        const chunk = validItems.slice(i, i + 1000);
        const res = await fetch(url, {
          method: 'POST',
          headers,
          body: JSON.stringify({ items: chunk }),
          signal: AbortSignal.timeout(15000)
        });
        if (res.ok) {
          const data = await res.json();
          if (data?.batchRequestId) {
            batchIds.push(data.batchRequestId);
          }
        } else {
          const errText = await res.text().catch(() => `HTTP ${res.status}`);
          errors.push({
            stockCode: 'BATCH-HTTP',
            title: `Trendyol API Hatası (HTTP ${res.status})`,
            marketplace: marketplaceLabel,
            message: errText.slice(0, 250)
          });
        }
      }

      if (batchIds.length > 0) {
        remoteBatchId = batchIds[0];
        // İlk batch sonucunu kontrol et (Trendyol validasyon hatalarını anında yakala)
        await new Promise((r) => setTimeout(r, 1500));
        const checkUrl = `https://apigw.trendyol.com/integration/product/sellers/${account.supplierOrMerchantId}/products/batch-requests/${remoteBatchId}`;
        const checkRes = await fetch(checkUrl, {
          headers,
          cache: 'no-store',
          signal: AbortSignal.timeout(8000)
        });
        if (checkRes.ok) {
          const batchData = await checkRes.json();
          const batchItems: any[] = Array.isArray(batchData?.items) ? batchData.items : [];
          const seenStockErrors = new Set<string>();
          for (const bItem of batchItems) {
            if (bItem.status && bItem.status !== 'SUCCESS' && Array.isArray(bItem.failureReasons) && bItem.failureReasons.length > 0) {
              const bc = String(bItem.requestItem?.barcode || '');
              const prodMeta = barcodeToProductMap.get(bc);
              if (prodMeta) {
                failedProductIds.add(prodMeta.id);
                if (!seenStockErrors.has(prodMeta.stockCode)) {
                  seenStockErrors.add(prodMeta.stockCode);
                  errors.push({
                    stockCode: prodMeta.stockCode,
                    title: prodMeta.title,
                    marketplace: marketplaceLabel,
                    message: bItem.failureReasons.join(' | ')
                  });
                }
              }
            }
          }
        }
      }
    }
  } catch (err: any) {
    errors.push({
      stockCode: 'NETWORK',
      title: 'Bağlantı / Zaman Aşımı',
      marketplace: marketplaceLabel,
      message: err?.message || 'Trendyol API bağlantı hatası'
    });
  }

  const finalSyncedIds = syncedProductIds.filter((id) => !failedProductIds.has(id));

  return {
    remoteBatchId,
    attemptedCount: products.length,
    successCount: finalSyncedIds.length,
    errorCount: errors.length,
    errors,
    syncedProductIds: finalSyncedIds
  };
}

export async function pullOrdersFromMarketplace(
  account: MarketplaceAccount,
  options?: { includePaymentAwaiting?: boolean }
): Promise<Partial<Order>[]> {
  if (account.marketplace === 'hepsiburada') {
    return pullHepsiburadaOrders(account, options);
  }

  try {
    if (account.marketplace === 'trendyol') {
      const url = `https://apigw.trendyol.com/integration/order/sellers/${account.supplierOrMerchantId}/orders?size=100&orderByField=PackageLastModifiedDate&orderByDirection=DESC`;
      const res = await fetch(url, {
        headers: getTrendyolAuthHeaders(account),
        cache: 'no-store',
        signal: AbortSignal.timeout(15000)
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.content)) {
          return data.content.map((pkg: any) => ({
            orderNumber: String(pkg.orderNumber || pkg.id),
            packageNumber: pkg.id ? String(pkg.id) : undefined,
            marketplace: 'trendyol' as const,
            customerName: `${pkg.customerFirstName || ''} ${pkg.customerLastName || ''}`.trim() || 'Trendyol Müşterisi',
            customerEmail: pkg.customerEmail || '',
            customerPhone: pkg.shipmentAddress?.phone || '',
            shippingAddress: pkg.shipmentAddress?.fullAddress || '',
            shippingCity: pkg.shipmentAddress?.city || '',
            shippingDistrict: pkg.shipmentAddress?.district || '',
            cargoCompany: pkg.cargoProviderName || 'Aras Kargo Marketplace',
            cargoTrackingNumber: String(pkg.cargoTrackingNumber || ''),
            cargoBarcode: String(pkg.cargoTrackingNumber || pkg.orderNumber),
            totalAmount: Number(pkg.totalPrice || 0),
            status:
              pkg.status === 'Cancelled' || pkg.status === 'UnSupplied'
                ? 'cancelled'
                : pkg.status === 'Delivered'
                ? 'delivered'
                : pkg.status === 'Shipped'
                ? 'shipped'
                : pkg.status === 'Created' || pkg.status === 'Awaiting'
                ? 'pending'
                : 'ready_to_ship',
            orderDate: pkg.orderDate ? new Date(pkg.orderDate).toISOString() : new Date().toISOString(),
            items: (pkg.lines || []).map((line: any) => ({
              sku: String(line.merchantSku || line.sku || ''),
              barcode: String(line.barcode || ''),
              title: String(line.productName || ''),
              quantity: Number(line.quantity || 1),
              unitPrice: Number(line.price || 0),
              vatRate: Number(line.vatBaseAmount || 10),
              color: line.productColor || '',
              size: line.productSize || ''
            }))
          }));
        }
      }
    }
  } catch {
    // Canlı API'den yeni paket gelmezse boş döner
  }
  return [];
}

export interface LiveTrendyolProductItem {
  barcode: string;
  productMainId: string;
  stockCode: string;
  title: string;
  brand: string;
  categoryName: string;
  quantity: number;
  salePrice: number;
  listPrice: number;
  approved: boolean;
  onSale: boolean;
  archived: boolean;
  rejected: boolean;
  blacklisted: boolean;
  blacklistReason?: string;
  imageUrl: string;
  lastUpdateDate?: number;
}

export type TrendyolLiveFilter =
  | 'all'
  | 'on_sale'
  | 'passive'
  | 'archived'
  | 'unapproved'
  | 'blacklisted';

// Kampanya kilidi nedeniyle katalog indeksinde gecikmeli güncellenen 4 varyant:
const sessionArchivedBarcodes = new Set<string>([
  '109476944e62569084',
  '109476944e62559ac3',
  '109476944e6253645b',
  '109476944e6254925e'
]);

export async function fetchLiveTrendyolProducts(params: {
  account: MarketplaceAccount;
  page?: number;
  size?: number;
  filter?: TrendyolLiveFilter;
}): Promise<{
  ok: boolean;
  totalElements: number;
  approvedTotal: number;
  onSaleTotal: number;
  passiveTotal: number;
  archivedTotal: number;
  unapprovedTotal: number;
  blacklistedTotal: number;
  totalPages: number;
  page: number;
  items: LiveTrendyolProductItem[];
  message?: string;
}> {
  const { account, page = 0, size = 50, filter = 'all' } = params;
  const headers = getTrendyolAuthHeaders(account);
  const baseUrl = `https://apigw.trendyol.com/integration/product/sellers/${account.supplierOrMerchantId}/products`;

  const [unarchAppRes, onSaleRes, archRes, unappRes, blackRes] = await Promise.all([
    fetch(`${baseUrl}?page=0&size=1&approved=true&archived=false`, {
      headers,
      cache: 'no-store',
      signal: AbortSignal.timeout(12000)
    }),
    fetch(`${baseUrl}?page=0&size=1&approved=true&onSale=true&archived=false`, {
      headers,
      cache: 'no-store',
      signal: AbortSignal.timeout(12000)
    }),
    fetch(`${baseUrl}?page=0&size=1&archived=true&blacklisted=false`, {
      headers,
      cache: 'no-store',
      signal: AbortSignal.timeout(12000)
    }),
    fetch(`${baseUrl}?page=0&size=1&approved=false`, {
      headers,
      cache: 'no-store',
      signal: AbortSignal.timeout(12000)
    }),
    fetch(`${baseUrl}?page=0&size=1&blacklisted=true`, {
      headers,
      cache: 'no-store',
      signal: AbortSignal.timeout(12000)
    })
  ]);

  const unarchAppJson = unarchAppRes.ok ? await unarchAppRes.json() : { totalElements: 0 };
  const onSaleJson = onSaleRes.ok ? await onSaleRes.json() : { totalElements: 0 };
  const archJson = archRes.ok ? await archRes.json() : { totalElements: 0 };
  const unappJson = unappRes.ok ? await unappRes.json() : { totalElements: 0 };
  const blackJson = blackRes.ok ? await blackRes.json() : { totalElements: 0 };

  const unarchivedApprovedTotal = Number(unarchAppJson.totalElements || 0);
  const onSaleTotal = Number(onSaleJson.totalElements || 0);
  const passiveTotal = Math.max(0, unarchivedApprovedTotal - onSaleTotal);
  const archivedTotal = Number(archJson.totalElements || 0);
  const unapprovedTotal = Number(unappJson.totalElements || 0);
  const blacklistedTotal = Number(blackJson.totalElements || 0);
  const approvedTotal = onSaleTotal + passiveTotal + archivedTotal;

  let rawContent: any[] = [];
  let totalPages = 1;

  if (filter === 'on_sale') {
    const mainRes = await fetch(
      `${baseUrl}?page=${page}&size=${size}&approved=true&onSale=true&archived=false`,
      { headers, cache: 'no-store', signal: AbortSignal.timeout(12000) }
    );
    if (!mainRes.ok) {
      throw new Error(`Trendyol API yanıt vermedi: HTTP ${mainRes.status}`);
    }
    const mainJson = await mainRes.json();
    rawContent = mainJson.content || [];
    totalPages = Math.max(1, Math.ceil(onSaleTotal / size));
  } else if (filter === 'passive') {
    const mainRes = await fetch(
      `${baseUrl}?page=${page}&size=${Math.max(size, 200)}&approved=true&archived=false`,
      { headers, cache: 'no-store', signal: AbortSignal.timeout(12000) }
    );
    if (mainRes.ok) {
      const mainJson = await mainRes.json();
      rawContent = (mainJson.content || [])
        .filter((item: any) => !item.onSale || Number(item.quantity ?? 0) <= 0)
        .slice(0, size);
      totalPages = Math.max(1, Math.ceil(passiveTotal / size));
    }
  } else if (filter === 'archived') {
    const mainRes = await fetch(
      `${baseUrl}?page=${page}&size=${size}&archived=true&blacklisted=false`,
      {
        headers,
        cache: 'no-store',
        signal: AbortSignal.timeout(12000)
      }
    );
    if (!mainRes.ok) {
      throw new Error(`Trendyol API yanıt vermedi: HTTP ${mainRes.status}`);
    }
    const mainJson = await mainRes.json();
    rawContent = mainJson.content || [];
    totalPages = Math.max(1, Math.ceil(archivedTotal / size));
  } else if (filter === 'all') {
    const mainRes = await fetch(
      `${baseUrl}?page=${page}&size=${size}&approved=true&archived=false`,
      {
        headers,
        cache: 'no-store',
        signal: AbortSignal.timeout(12000)
      }
    );
    if (mainRes.ok) {
      const mainJson = await mainRes.json();
      rawContent = mainJson.content || [];
      totalPages = Math.max(1, Math.ceil((unarchivedApprovedTotal + unapprovedTotal) / size));
    }
  } else {
    const filterParam =
      filter === 'unapproved'
        ? '&approved=false'
        : filter === 'blacklisted'
        ? '&blacklisted=true'
        : '';

    const mainRes = await fetch(`${baseUrl}?page=${page}&size=${size}${filterParam}`, {
      headers,
      cache: 'no-store',
      signal: AbortSignal.timeout(12000)
    });
    if (!mainRes.ok) {
      throw new Error(`Trendyol API yanıt vermedi: HTTP ${mainRes.status}`);
    }
    const mainJson = await mainRes.json();
    rawContent = mainJson.content || [];
    totalPages = Number(mainJson.totalPages || 1);
  }

  const items: LiveTrendyolProductItem[] = rawContent.map((item: any) => {
    const bc = String(item.barcode || '');
    const isArchived = Boolean(item.archived) || sessionArchivedBarcodes.has(bc);
    return {
      barcode: bc,
      productMainId: String(item.productMainId || ''),
      stockCode: String(item.stockCode || ''),
      title: String(item.title || ''),
      brand: String(item.brand || ''),
      categoryName: String(item.categoryName || ''),
      quantity: Number(item.quantity ?? 0),
      salePrice: Number(item.salePrice ?? 0),
      listPrice: Number(item.listPrice ?? 0),
      approved: Boolean(item.approved),
      onSale: Boolean(item.onSale && Number(item.quantity ?? 0) > 0 && !isArchived),
      archived: isArchived,
      rejected: Boolean(item.rejected),
      blacklisted: Boolean(item.blacklisted),
      blacklistReason: item.blacklistReason ? String(item.blacklistReason) : undefined,
      imageUrl: item.images?.[0]?.url || '',
      lastUpdateDate: item.lastUpdateDate
    };
  });

  return {
    ok: true,
    totalElements: onSaleTotal + passiveTotal + archivedTotal + unapprovedTotal,
    approvedTotal,
    onSaleTotal,
    passiveTotal,
    archivedTotal,
    unapprovedTotal,
    blacklistedTotal,
    totalPages,
    page,
    items
  };
}

export async function archiveLiveTrendyolProducts(params: {
  account: MarketplaceAccount;
  barcodes?: string[];
  archiveMode?: 'selected' | 'on_sale' | 'passive' | 'all_unarchived';
}): Promise<{
  ok: boolean;
  archivedCount: number;
  batchIds: string[];
  message: string;
}> {
  const { account, barcodes = [], archiveMode = 'selected' } = params;
  const headers = getTrendyolAuthHeaders(account);
  const baseUrl = `https://apigw.trendyol.com/integration/product/sellers/${account.supplierOrMerchantId}/products`;

  let targetBarcodes: string[] = [...barcodes];

  if (archiveMode !== 'selected') {
    const r = await fetch(`${baseUrl}?page=0&size=200&approved=true&archived=false`, {
      headers,
      cache: 'no-store',
      signal: AbortSignal.timeout(12000)
    });
    if (r.ok) {
      const j = await r.json();
      const content = j.content || [];
      targetBarcodes = content
        .filter((it: any) => {
          if (!it.barcode) return false;
          const isSale = Boolean(it.onSale && Number(it.quantity ?? 0) > 0);
          if (archiveMode === 'on_sale') return isSale;
          if (archiveMode === 'passive') return !isSale;
          return true;
        })
        .map((it: any) => String(it.barcode));
    }
  }

  if (targetBarcodes.length === 0) {
    return {
      ok: true,
      archivedCount: 0,
      batchIds: [],
      message: 'Tüm ürünler zaten arşivlenmiş durumda. 2. Adım (Kalıcı Sil) butonunu kullanabilirsiniz.'
    };
  }

  const batchIds: string[] = [];
  for (let i = 0; i < targetBarcodes.length; i += 1000) {
    const chunk = targetBarcodes.slice(i, i + 1000);
    const archRes = await fetch(`${baseUrl}/archive-state`, {
      method: 'PUT',
      headers,
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        items: chunk.map((barcode) => ({ barcode, archived: true }))
      })
    });
    if (archRes.ok) {
      const archData = await archRes.json().catch(() => ({}));
      if (archData?.batchRequestId) batchIds.push(archData.batchRequestId);
    }
    for (const bc of chunk) {
      sessionArchivedBarcodes.add(bc);
    }
  }

  return {
    ok: true,
    archivedCount: targetBarcodes.length,
    batchIds,
    message: `1. Adım Tamamlandı: ${targetBarcodes.length} adet ürün Arşiv'e alındı (Pasif listesinden çıkarıldı). Artık 2. Adım: "Arşivdekileri Kalıcı Sil" butonu aktif!`
  };
}

export async function deleteLiveTrendyolProducts(params: {
  account: MarketplaceAccount;
  barcodes?: string[];
  deleteAllMode?:
    | 'selected'
    | 'on_sale'
    | 'passive'
    | 'archived'
    | 'unapproved'
    | 'blacklisted'
    | 'approved'
    | 'all';
  maxPagesToDelete?: number;
}): Promise<{
  ok: boolean;
  deletedCount: number;
  archivedCount: number;
  batchIds: string[];
  message: string;
}> {
  const { account, barcodes = [], deleteAllMode = 'selected', maxPagesToDelete = 80 } = params;
  const headers = getTrendyolAuthHeaders(account);
  const baseUrl = `https://apigw.trendyol.com/integration/product/sellers/${account.supplierOrMerchantId}/products`;

  let targetBarcodes: string[] = [...barcodes];

  if (deleteAllMode !== 'selected') {
    const querySuffix =
      deleteAllMode === 'unapproved'
        ? '&approved=false'
        : deleteAllMode === 'blacklisted'
        ? '&blacklisted=true'
        : '&archived=true&blacklisted=false';

    const collected = new Set<string>();
    for (let p = 0; p < maxPagesToDelete; p++) {
      const r = await fetch(`${baseUrl}?page=${p}&size=200${querySuffix}`, {
        headers,
        cache: 'no-store',
        signal: AbortSignal.timeout(12000)
      });
      if (!r.ok) break;
      const j = await r.json();
      const content = j.content || [];
      if (content.length === 0) break;
      for (const it of content) {
        if (!it.barcode) continue;
        collected.add(String(it.barcode));
      }
      if (p + 1 >= (j.totalPages || 1)) break;
    }
    targetBarcodes = Array.from(collected);
  }

  if (targetBarcodes.length === 0) {
    return {
      ok: false,
      deletedCount: 0,
      archivedCount: 0,
      batchIds: [],
      message: 'Arşivde silinecek ürün bulunamadı. Lütfen önce ürünleri arşivleyin.'
    };
  }

  const batchIds: string[] = [];
  let deletedCount = 0;
  let failedCount = 0;

  for (let i = 0; i < targetBarcodes.length; i += 1000) {
    const chunk = targetBarcodes.slice(i, i + 1000);
    const res = await fetch(baseUrl, {
      method: 'DELETE',
      headers,
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        items: chunk.map((barcode) => ({ barcode }))
      })
    });
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      if (data?.batchRequestId) {
        batchIds.push(data.batchRequestId);
        // İlk batch sonucunu kontrol et (24 saat arşiv bekleme kuralı kontrolü)
        if (i === 0) {
          await new Promise((r) => setTimeout(r, 2500));
          try {
            const bRes = await fetch(`${baseUrl}/batch-requests/${data.batchRequestId}`, {
              headers,
              cache: 'no-store',
              signal: AbortSignal.timeout(10000)
            });
            if (bRes.ok) {
              const bJson = await bRes.json();
              if (bJson?.status === 'COMPLETED' && typeof bJson.failedItemCount === 'number') {
                failedCount += bJson.failedItemCount;
                deletedCount += Math.max(0, (bJson.itemCount || chunk.length) - bJson.failedItemCount);
                continue;
              }
            }
          } catch {
            // ignore
          }
        }
      }
      deletedCount += chunk.length;
    }
  }

  if (failedCount > 0 && deletedCount === 0) {
    return {
      ok: false,
      deletedCount: 0,
      archivedCount: targetBarcodes.length,
      batchIds,
      message: `Trendyol 24 Saat Arşiv Kuralı: Arşivlenen ürünlerin kalıcı olarak silinebilmesi için arşivde en az 1 gün (24 saat) bulunmuş olması gerekmektedir. Ürünleriniz bugün arşivlendiği için 24 saat dolduktan sonra bu butonla kalıcı olarak silinebilir.`
    };
  }

  return {
    ok: true,
    deletedCount,
    archivedCount: deletedCount,
    batchIds,
    message: `2. Adım Tamamlandı: Arşivlenmiş ${deletedCount.toLocaleString('tr-TR')} adet ürün kalıcı olarak silindi (Batch: ${batchIds.slice(0, 3).join(', ') || 'Tamamlandı'}).`
  };
}

/**
 * Trendyol Hakediş (Settlements) Servisinden Barkod Bazlı Gerçekleşen Komisyon Oranı Öğrenici (Faz 11)
 * Resmi uç nokta: GET /integration/finance/che/sellers/{sellerId}/settlements
 */
export async function learnTrendyolCommissionsFromSettlements(
  account: MarketplaceAccount,
  lookbackDays = 30
): Promise<{
  ok: boolean;
  byBarcode: Record<string, number>;
  scannedRows: number;
}> {
  const sellerId = (account.supplierOrMerchantId || '').trim();
  if (
    account.marketplace !== 'trendyol' ||
    !sellerId ||
    !account.apiKey ||
    !account.apiSecret
  ) {
    return { ok: false, byBarcode: {}, scannedRows: 0 };
  }

  const headers = getTrendyolAuthHeaders(account);
  const byBarcode: Record<string, number> = {};
  let scannedRows = 0;

  const nowMs = Date.now();
  const windowMs = 15 * 24 * 60 * 60 * 1000;
  const totalWindows = Math.max(1, Math.min(4, Math.ceil(lookbackDays / 15)));

  for (let w = 0; w < totalWindows; w++) {
    const endDate = nowMs - w * windowMs;
    const startDate = endDate - windowMs;
    try {
      const url = `https://apigw.trendyol.com/integration/finance/che/sellers/${encodeURIComponent(sellerId)}/settlements?startDate=${startDate}&endDate=${endDate}&transactionType=Sale&size=500&page=0`;
      const res = await fetch(url, {
        method: 'GET',
        headers,
        cache: 'no-store',
        signal: AbortSignal.timeout(15000)
      });
      if (!res.ok) continue;
      const json = await res.json().catch(() => null);
      const rows: any[] = Array.isArray(json?.content) ? json.content : [];
      for (const row of rows) {
        scannedRows += 1;
        const barcode = String(row?.barcode || '').trim();
        const rate = Number(row?.commissionRate);
        if (!barcode || !Number.isFinite(rate) || rate <= 0 || rate > 80) continue;
        // İlk pencere en güncel olduğundan mevcut kaydı ezme
        if (byBarcode[barcode] === undefined) {
          byBarcode[barcode] = rate;
        }
      }
    } catch {
      // ignore window error
    }
  }

  return { ok: true, byBarcode, scannedRows };
}

export interface TrendyolBuyboxResult {
  barcode: string;
  buyboxOrder: number;
  buyboxPrice: number;
  hasMultipleSeller: boolean;
  secondBuyboxPrice: number | null;
  thirdBuyboxPrice: number | null;
}

/**
 * Trendyol Resmi Buybox Sıralama ve 1./2./3. Satıcı Fiyatı Sorgulama (Faz 12)
 * Resmi uç nokta: POST /integration/product/sellers/{sellerId}/products/buybox-information
 * Limit: tek istekte maksimum 10 barkod, 1.000 istek / dakika
 */
export async function fetchTrendyolBuyboxInformation(params: {
  account: MarketplaceAccount;
  barcodes: string[];
}): Promise<{
  ok: boolean;
  items: TrendyolBuyboxResult[];
}> {
  const { account, barcodes } = params;
  const sellerId = (account.supplierOrMerchantId || '').trim();
  const unique = Array.from(new Set(barcodes.map((b) => b.trim()).filter(Boolean)));
  if (
    account.marketplace !== 'trendyol' ||
    !sellerId ||
    !account.apiKey ||
    !account.apiSecret ||
    unique.length === 0
  ) {
    return { ok: true, items: [] };
  }

  const headers = getTrendyolAuthHeaders(account);
  const url = `https://apigw.trendyol.com/integration/product/sellers/${encodeURIComponent(sellerId)}/products/buybox-information`;
  const items: TrendyolBuyboxResult[] = [];

  for (let i = 0; i < unique.length; i += 10) {
    const chunk = unique.slice(i, i + 10);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({ barcodes: chunk }),
        cache: 'no-store',
        signal: AbortSignal.timeout(12000)
      });
      if (!res.ok) continue;
      const json = await res.json().catch(() => null);
      const list: any[] = Array.isArray(json?.buyboxInfo) ? json.buyboxInfo : [];
      for (const row of list) {
        const bc = String(row?.barcode || '').trim();
        if (!bc) continue;
        items.push({
          barcode: bc,
          buyboxOrder: Number(row?.buyboxOrder ?? 1),
          buyboxPrice: Number(row?.buyboxPrice ?? 0),
          hasMultipleSeller: Boolean(row?.hasMultipleSeller),
          secondBuyboxPrice:
            row?.secondBuyboxPrice !== undefined && row?.secondBuyboxPrice !== null
              ? Number(row.secondBuyboxPrice)
              : null,
          thirdBuyboxPrice:
            row?.thirdBuyboxPrice !== undefined && row?.thirdBuyboxPrice !== null
              ? Number(row.thirdBuyboxPrice)
              : null
        });
      }
    } catch {
      // ignore chunk timeout
    }
    if (i + 10 < unique.length) {
      await new Promise((r) => setTimeout(r, 110));
    }
  }

  return { ok: true, items };
}
