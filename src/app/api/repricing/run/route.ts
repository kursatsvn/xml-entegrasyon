import { NextRequest, NextResponse } from 'next/server';
import { listTenantsAndUsersAsync } from '@/lib/store';
import { resolveAuthenticatedContext } from '@/lib/auth-server';
import { constantTimeStringEqual } from '@/lib/session';
import { mergeTenantGeneralSettings } from '@/lib/general-settings';
import { runTenantRepricing } from '@/lib/repricing-runner';

export const dynamic = 'force-dynamic';
export const maxDuration = 180;

function isAuthorizedCron(req: NextRequest): boolean {
  const expected = process.env.CRON_SECRET || '';
  const auth = req.headers.get('authorization') || '';
  const provided = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  return Boolean(expected && provided && constantTimeStringEqual(provided, expected));
}

export async function POST(req: NextRequest) {
  try {
    const directory = await listTenantsAndUsersAsync();

    // 1. Cron / pg_cron kiracı fan-out çağrısı
    if (isAuthorizedCron(req)) {
      const requestedTenantId = (req.nextUrl.searchParams.get('tenantId') || '').trim();
      const nowMs = Date.now();
      let skippedDisabledTenants = 0;
      const targetTenants = directory.tenants.filter((t) => {
        if (requestedTenantId && t.id !== requestedTenantId) return false;
        if (!t.isActive) return false;
        if (t.licenseExpiresAt) {
          const exp = new Date(t.licenseExpiresAt).getTime();
          if (Number.isFinite(exp) && exp <= nowMs) return false;
        }
        // Çift güvenlik (defense-in-depth): Yalnızca otomatik çalışma anahtarı AÇIK olan mağazalar
        const gs = mergeTenantGeneralSettings(t);
        if (!gs.autoRepricingEnabled) {
          skippedDisabledTenants += 1;
          return false;
        }
        return true;
      });

      const results = [];
      for (const t of targetTenants) {
        results.push(await runTenantRepricing(t.id));
      }
      return NextResponse.json({
        ok: true,
        processedTenants: targetTenants.length,
        skippedDisabledTenants,
        results
      });
    }

    // 2. Oturum açmış kullanıcı manuel tetiklemesi (dryRun: true -> sadece önizleme, fiyat değiştirmez)
    const auth = await resolveAuthenticatedContext(directory);
    if (!auth) {
      return NextResponse.json(
        { ok: false, message: 'Oturum gerekli. Lütfen giriş yapın.' },
        { status: 401 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const dryRun = Boolean(body?.dryRun);
    const result = await runTenantRepricing(auth.tenantId, { dryRun });
    return NextResponse.json(result);
  } catch (err: any) {
    console.error('[api/repricing/run error]', err);
    return NextResponse.json(
      { ok: false, message: err?.message || 'Rekabet robotu çalıştırılırken hata oluştu.' },
      { status: 500 }
    );
  }
}
