import { NextRequest, NextResponse } from 'next/server';
import { listTenantsAndUsersAsync, readTenantDbAsync, writeTenantDbAsync } from '@/lib/store';
import { createSupabaseServerClient, getSupabaseEnv } from '@/lib/supabase';
import { syncXmlFeedProducts } from '@/lib/xml-engine';
import { constantTimeStringEqual } from '@/lib/session';
import { mergeTenantGeneralSettings } from '@/lib/general-settings';
import {
  pullOrdersFromMarketplace,
  publishProductsToMarketplace,
  reconcileMarketplaceStaleOnSaleInventory,
  syncPriceAndInventoryToMarketplace
} from '@/lib/marketplace-api';
import { reconcilePulledOrdersAndStock } from '@/lib/order-stock';
import { Product } from '@/types/sopyo';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const MAX_AUTO_PUBLISH_PER_RUN = 80;
let cronConfigSyncedInInstance = false;

async function syncProductionCronConfigOnce(): Promise<void> {
  if (cronConfigSyncedInInstance) return;
  if (process.env.VERCEL_ENV !== 'production') return;
  const cronSecret = (process.env.CRON_SECRET || '').trim();
  if (!cronSecret) return;

  try {
    const supabase = createSupabaseServerClient();
    const { serverSecret } = getSupabaseEnv();
    if (!supabase || !serverSecret) return;
    const { error } = await supabase.rpc('sopyo_ensure_cron_config', {
      p_secret: serverSecret,
      p_cron_secret: cronSecret,
      p_app_base_url:
        process.env.APP_BASE_URL?.trim() || 'https://xml-entegrasyon-orcin.vercel.app'
    });
    if (!error) {
      cronConfigSyncedInInstance = true;
    }
  } catch (e) {
    console.error('[syncProductionCronConfigOnce error]', e);
  }
}

function isAuthorizedCronRequest(req: NextRequest): boolean {
  const expectedSecret = process.env.CRON_SECRET || '';
  const authHeader = req.headers.get('authorization') || '';
  const providedSecret = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  return Boolean(
    expectedSecret && providedSecret && constantTimeStringEqual(providedSecret, expectedSecret)
  );
}

function productFingerprint(p: Product): string {
  const varSig = p.variants
    .map(
      (v) =>
        `${v.sku}:${v.netStock}:${v.reservedStock}:${v.salePrice}:${v.trendyolSalePrice}:${v.hepsiburadaSalePrice}`
    )
    .join(',');
  return `${p.status}|${p.totalXmlStock}|${p.reservedOrderStock}|${p.netAvailableStock}|${p.salePrice}|${p.trendyolSalePrice}|${p.hepsiburadaSalePrice}|${p.trendyolSyncStatus}|${p.hepsiburadaSyncStatus}|${p.title}|${varSig}`;
}

/**
 * Yan etkisiz (read-only) sağlık ve kimlik doğrulama kontrolü.
 */
export async function HEAD(req: NextRequest) {
  await syncProductionCronConfigOnce();
  if (!isAuthorizedCronRequest(req)) {
    return new NextResponse(null, { status: 401 });
  }
  return new NextResponse(null, { status: 200 });
}

export async function GET(req: NextRequest) {
  await syncProductionCronConfigOnce();
  if (!isAuthorizedCronRequest(req)) {
    return NextResponse.json({ ok: false, message: 'Unauthorized' }, { status: 401 });
  }

  const startedAtMs = Date.now();
  const requestedTenantId = (req.nextUrl.searchParams.get('tenantId') || '').trim();

  try {
    const directory = await listTenantsAndUsersAsync();
    const nowMs = Date.now();
    const targetTenants = directory.tenants.filter((t) => {
      if (requestedTenantId && t.id !== requestedTenantId) return false;
      if (!t.isActive) return false;
      if (t.licenseExpiresAt) {
        const expMs = new Date(t.licenseExpiresAt).getTime();
        if (Number.isFinite(expMs) && expMs <= nowMs) return false;
      }
      return true;
    });

    const summary: string[] = [];
    let totalChangedProductsSaved = 0;

    for (const targetTenant of targetTenants) {
      const db = await readTenantDbAsync(targetTenant.id);
      const tenant = db.tenants.find((t) => t.id === targetTenant.id) || targetTenant;
      const beforeFingerprints = new Map<string, string>(
        db.products.map((p) => [p.id, productFingerprint(p)])
      );
      let anyDeletedFromXmlForTenant = false;
      const tenantGs = mergeTenantGeneralSettings(tenant);
      const sources = db.xmlSources.filter(
        (s) => s.tenantId === tenant.id && s.status === 'active'
      );

      // 1. Aktif XML kaynaklarını çek & AI korumasından geçir
      const removedFromXmlForTenant: Product[] = [];
      for (const src of sources) {
        try {
          const existing = db.products.filter((p) => p.tenantId === tenant.id);
          const {
            products,
            removedProducts,
            report,
            totalInXml,
            totalVariantsInXml
          } = await syncXmlFeedProducts({
            xmlSource: src,
            existingProducts: existing,
            limit: 0
          });
          src.totalProductCount = totalInXml;
          src.totalVariantCount = totalVariantsInXml;
          src.lastCheckedAt = new Date().toISOString();
          if (removedProducts.length > 0 || (report.deletedCount || 0) > 0) {
            anyDeletedFromXmlForTenant = true;
            for (const rp of removedProducts) {
              removedFromXmlForTenant.push({
                ...rp,
                status: 'passive',
                totalXmlStock: 0,
                netAvailableStock: 0,
                variants: rp.variants.map((v) => ({ ...v, xmlStock: 0, netStock: 0 }))
              });
            }
          }

          const others = db.products.filter(
            (p) => !(p.tenantId === tenant.id && p.xmlSourceId === src.id)
          );
          db.products = [...others, ...products];
          db.xmlReports.unshift(report);
          summary.push(
            `${tenant.name} / ${src.name}: ${products.length} temiz ürün senkronize edildi (XML Toplam: ${totalInXml}${removedProducts.length > 0 ? `, XML'den kalkan: ${removedProducts.length}` : ''})`
          );
        } catch (e: unknown) {
          console.error(`[cron xml sync error] ${tenant.id}/${src.id}`, e);
          summary.push(`${tenant.name} / ${src.name}: XML senkronizasyonu başarısız`);
        }
      }

      const accounts = db.marketplaceAccounts.filter(
        (m) => m.tenantId === tenant.id && m.isActive
      );

      let newOrdersSaved = 0;
      let updatedOrdersSaved = 0;

      // Aktif + Pasif (stoğu 0 / kritik stok altında kalan) + XML'den yeni kaldırılmış TÜM ürünleri stok eşitlemeye dahil et
      const allTenantCatalogProducts = db.products.filter((p) => p.tenantId === tenant.id);
      const productsForInventorySync = [...allTenantCatalogProducts, ...removedFromXmlForTenant];
      const eligibleActiveProducts = allTenantCatalogProducts.filter(
        (p) => p.status === 'active' && p.salePrice > 0 && p.netAvailableStock > 0
      );

      if (accounts.length > 0) {
        // 2. Trendyol & Hepsiburada yeni siparişlerini PARALEL çek, durumlarını güncelle ve çapraz stok düşümü uygula
        const orderResults = await Promise.all(
          accounts.map(async (acc) => {
            try {
              const orders = await pullOrdersFromMarketplace(acc, {
                includePaymentAwaiting: Boolean(tenantGs.customerHBWaitingOrderStatus)
              });
              return { acc, orders };
            } catch (e: unknown) {
              console.error(`[cron order pull error] ${tenant.id}/${acc.marketplace}`, e);
              return { acc, orders: [] };
            }
          })
        );

        for (const { acc, orders } of orderResults) {
          const rec = reconcilePulledOrdersAndStock({
            tenantId: tenant.id,
            marketplace: acc.marketplace,
            pulledOrders: orders,
            orders: db.orders,
            products: db.products,
            xmlSources: sources,
            logPrefix: '3 Saatlik Otomatik'
          });
          newOrdersSaved += rec.newOrdersCount;
          updatedOrdersSaved += rec.updatedOrdersCount;
        }

        const tenantCats = db.categories.filter((c) => c.tenantId === tenant.id);
        const tenantBrands = db.brands.filter((b) => b.tenantId === tenant.id);
        const autoPublishChannelSet = new Set<string>(
          sources.filter((s) => s.autoPublishEnabled).flatMap((s) => s.autoPublishChannels || [])
        );
        const managedPrefixes = sources
          .map((s) => (s.stockCodePrefix || '').trim())
          .filter(Boolean);

        // 3. Trendyol & Hepsiburada Stok/Fiyat Eşitleme + Canlı Stoksuz/Yetim İlan Sıfırlama + Yeni Ürün Gönderimini PARALEL çalıştır
        await Promise.all(
          accounts.map(async (acc) => {
            try {
              await syncPriceAndInventoryToMarketplace({
                account: acc,
                products: productsForInventorySync,
                useMinPrice: Boolean(tenantGs.customerUseMinPrice)
              });

              const staleSweep = await reconcileMarketplaceStaleOnSaleInventory({
                account: acc,
                activeProducts: allTenantCatalogProducts,
                managedPrefixes
              });
              if (staleSweep.zeroedCount > 0) {
                summary.push(
                  `${tenant.name} / ${acc.marketplace}: ${staleSweep.zeroedCount} stoksuz/kaldırılmış varyant satışa kapatıldı${staleSweep.archivedCount > 0 ? ` (${staleSweep.archivedCount} yetim barkod arşivlendi)` : ''}`
                );
              }

              const channelTitle = acc.marketplace === 'trendyol' ? 'Trendyol' : 'Hepsiburada';
              const canAutoPublishChannel =
                sources.length === 0 || autoPublishChannelSet.has(channelTitle);

              const newUnsent = canAutoPublishChannel
                ? eligibleActiveProducts
                    .filter(
                      (p) =>
                        (acc.marketplace === 'trendyol' &&
                          (p.trendyolSyncStatus === 'not_sent' ||
                            p.trendyolSyncStatus === 'pending')) ||
                        (acc.marketplace === 'hepsiburada' &&
                          (p.hepsiburadaSyncStatus === 'not_sent' ||
                            p.hepsiburadaSyncStatus === 'pending'))
                    )
                    .slice(0, MAX_AUTO_PUBLISH_PER_RUN)
                : [];

              if (newUnsent.length > 0) {
                const pubRes = await publishProductsToMarketplace({
                  account: acc,
                  products: newUnsent,
                  categories: tenantCats,
                  brands: tenantBrands,
                  useMarketDesc: Boolean(tenantGs.customerUseMarketDesc),
                  useMinPrice: Boolean(tenantGs.customerUseMinPrice)
                });
                const syncedSet = new Set(pubRes.syncedProductIds);
                const targetedSet = new Set(newUnsent.map((u) => u.id));
                const chunkFallbackErr = pubRes.errors.find(
                  (e) => e.stockCode.startsWith('HB-CHUNK-') || e.stockCode === 'HB-IMPORT-HTTP'
                );

                for (const p of db.products) {
                  if (!targetedSet.has(p.id)) continue;
                  const isSynced = syncedSet.has(p.id);
                  const err = pubRes.errors.find((e) => e.stockCode === p.stockCode);
                  if (acc.marketplace === 'trendyol') {
                    p.trendyolSyncStatus = isSynced ? 'synced' : 'error';
                    p.trendyolErrorMessage = isSynced
                      ? undefined
                      : err?.message || 'Otomatik gönderim hatası.';
                  } else {
                    p.hepsiburadaSyncStatus = isSynced ? 'synced' : 'error';
                    p.hepsiburadaErrorMessage = isSynced
                      ? undefined
                      : err?.message || chunkFallbackErr?.message || 'Otomatik gönderim hatası.';
                  }
                }
              }
            } catch (e: unknown) {
              console.error(`[cron marketplace sync error] ${tenant.id}/${acc.marketplace}`, e);
              summary.push(`${tenant.name} / ${acc.marketplace}: Pazaryeri senkronizasyonu başarısız`);
            }
          })
        );
      }

      db.operationLogs.unshift({
        id: `log-cron-${Date.now()}-${tenant.id.slice(-4)}`,
        tenantId: tenant.id,
        type: 'xml_sync',
        channel: '3 Saatlik Otomatik XML & AI Katalog Botu',
        summary: `3 saatlik otomatik XML senkronizasyonu tamamlandı (${eligibleActiveProducts.length} stoklu aktif ürün${newOrdersSaved > 0 ? `, ${newOrdersSaved} yeni sipariş` : ''}${updatedOrdersSaved > 0 ? `, ${updatedOrdersSaved} sipariş durumu güncellendi` : ''}).`,
        status: 'success',
        details:
          'Aktif, pasif ve XML\'den kalkan tüm ürünlerin stokları Trendyol & Hepsiburada ile eşitlendi; satışta kalan stoksuz/yetim varyantlar sıfırlandı ve çapraz sipariş stok düşümü uygulandı.',
        createdAt: new Date().toISOString()
      });

      // Yalnızca bu kiracı için gerçekte değişen ürünleri izole olarak Supabase'e yaz (Lost Update yok)
      const changedProductIds = db.products
        .filter((p) => beforeFingerprints.get(p.id) !== productFingerprint(p))
        .map((p) => p.id);

      await writeTenantDbAsync(tenant.id, db, {
        onlyProductIds: changedProductIds,
        syncDeletedProducts: anyDeletedFromXmlForTenant
      });
      totalChangedProductsSaved += changedProductIds.length;
    }

    const durationMs = Date.now() - startedAtMs;
    return NextResponse.json({
      ok: true,
      tenantId: requestedTenantId || 'all',
      processedTenants: targetTenants.length,
      schedule: '0 */3 * * * (Supabase pg_cron — Kiracı Bazlı Paralel Fan-Out)',
      aiComplianceGuard: true,
      changedProductsSaved: totalChangedProductsSaved,
      durationMs,
      executedAt: new Date().toISOString(),
      summary
    });
  } catch (err) {
    console.error('[api/cron/sync error]', err);
    return NextResponse.json(
      { ok: false, message: 'Cron senkronizasyonu sırasında bir hata oluştu.' },
      { status: 500 }
    );
  }
}
