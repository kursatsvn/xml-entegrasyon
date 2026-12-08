import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { listTenantsAndUsersAsync, readTenantDbAsync } from '@/lib/store';
import { resolveAuthenticatedContext } from '@/lib/auth-server';
import {
  getFreshSharedMarketIntelMap,
  probeStorefrontCampaignSafely,
  upsertSharedMarketIntel
} from '@/lib/storefront-intel';

export const dynamic = 'force-dynamic';

const UpsertIntelSchema = z.object({
  mode: z.enum(['probe', 'manual']).default('manual'),
  marketplace: z.enum(['Trendyol', 'Hepsiburada']),
  externalProductKey: z.string().trim().min(1).max(160),
  productUrl: z.string().trim().max(2048).optional(),
  listPrice: z.coerce.number().min(0).max(1e7),
  couponAmount: z.coerce.number().min(0).max(1e6).optional().default(0),
  couponMinSpend: z.coerce.number().min(0).max(1e7).optional(),
  basketDiscountPct: z.coerce.number().min(0).max(80).optional().default(0),
  multiBuyOffer: z.string().trim().max(120).optional(),
  hasFlashBadge: z.boolean().optional().default(false)
});

export async function GET() {
  try {
    const directory = await listTenantsAndUsersAsync();
    const auth = await resolveAuthenticatedContext(directory);
    if (!auth) {
      return NextResponse.json({ ok: false, message: 'Oturum gerekli.' }, { status: 401 });
    }

    const db = await readTenantDbAsync(auth.tenantId, { skipProducts: true });
    const tyKeys = db.priceRobotItems
      .filter((r) => r.marketplace === 'trendyol')
      .map((r) => r.marketplaceSkuOrUrl)
      .filter(Boolean);
    const hbKeys = db.priceRobotItems
      .filter((r) => r.marketplace === 'hepsiburada')
      .map((r) => r.marketplaceSkuOrUrl)
      .filter(Boolean);

    const [tyMap, hbMap] = await Promise.all([
      getFreshSharedMarketIntelMap('Trendyol', tyKeys),
      getFreshSharedMarketIntelMap('Hepsiburada', hbKeys)
    ]);

    return NextResponse.json({
      ok: true,
      items: [...tyMap.values(), ...hbMap.values()]
    });
  } catch (err: any) {
    console.error('[api/storefront/intel GET error]', err);
    return NextResponse.json(
      { ok: false, message: err?.message || 'Vitrin istihbaratı okunamadı.' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const directory = await listTenantsAndUsersAsync();
    const auth = await resolveAuthenticatedContext(directory);
    if (!auth) {
      return NextResponse.json({ ok: false, message: 'Oturum gerekli.' }, { status: 401 });
    }

    const raw = await req.json().catch(() => ({}));
    const parsed = UpsertIntelSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, message: parsed.error.issues[0]?.message || 'Geçersiz vitrin verisi.' },
        { status: 400 }
      );
    }

    const input = parsed.data;
    const saved =
      input.mode === 'probe' && input.productUrl
        ? await probeStorefrontCampaignSafely({
            marketplace: input.marketplace,
            externalProductKey: input.externalProductKey,
            productUrl: input.productUrl,
            officialListPrice: input.listPrice
          })
        : await upsertSharedMarketIntel({
            marketplace: input.marketplace,
            externalProductKey: input.externalProductKey,
            productUrl: input.productUrl ?? null,
            listPrice: input.listPrice,
            couponAmount: input.couponAmount,
            couponMinSpend: input.couponMinSpend ?? null,
            basketDiscountPct: input.basketDiscountPct,
            multiBuyOffer: input.multiBuyOffer ?? null,
            hasFlashBadge: input.hasFlashBadge,
            fetchStatus: 'ok',
            ttlMinutes: 180
          });

    return NextResponse.json({
      ok: true,
      intel: saved,
      message:
        saved?.fetchStatus === 'skipped_waf'
          ? 'Vitrin doğrulama kapısı nedeniyle atlandı; resmi API Buybox fiyatı kullanılmaya devam ediliyor.'
          : 'Paylaşımlı vitrin efektif fiyat bilgisi güncellendi.'
    });
  } catch (err: any) {
    console.error('[api/storefront/intel POST error]', err);
    return NextResponse.json(
      { ok: false, message: err?.message || 'Vitrin verisi kaydedilemedi.' },
      { status: 500 }
    );
  }
}
