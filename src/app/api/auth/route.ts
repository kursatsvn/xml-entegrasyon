import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { listTenantsAndUsersAsync, readDbAsync, writeDbAsync } from '@/lib/store';
import {
  ADMIN_TENANT_COOKIE,
  SESSION_COOKIE,
  constantTimeStringEqual,
  getSessionCookieOptions,
  signAdminTenantCookie,
  signSessionToken
} from '@/lib/session';
import { isFullSupabaseAuthMode, resolveAuthenticatedContext } from '@/lib/auth-server';
import { createSupabaseAdminClient } from '@/lib/supabase';
import {
  createSupabaseSsrServerClient,
  isSupabaseAuthConfigured
} from '@/lib/supabase/server';
import { AuthActionSchema, formatZodError } from '@/lib/validators';

export const dynamic = 'force-dynamic';

// IP bazlı giriş hız sınırlayıcı (15 dakikada maks. 20 başarısız deneme)
const LOGIN_RATE_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_RATE_MAX_ATTEMPTS = 20;
const loginAttemptsByIp = new Map<string, { count: number; resetAt: number }>();

function getClientIp(req: NextRequest): string {
  const fwd = req.headers.get('x-forwarded-for') || '';
  return fwd.split(',')[0]?.trim() || req.headers.get('x-real-ip') || 'unknown';
}

function isLoginRateLimited(ip: string): boolean {
  const now = Date.now();
  const entry = loginAttemptsByIp.get(ip);
  if (!entry || entry.resetAt <= now) {
    loginAttemptsByIp.delete(ip);
    return false;
  }
  return entry.count >= LOGIN_RATE_MAX_ATTEMPTS;
}

function recordFailedLoginAttempt(ip: string): void {
  const now = Date.now();
  const entry = loginAttemptsByIp.get(ip);
  if (!entry || entry.resetAt <= now) {
    loginAttemptsByIp.set(ip, { count: 1, resetAt: now + LOGIN_RATE_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

export async function GET() {
  try {
    const db = await listTenantsAndUsersAsync();
    const auth = await resolveAuthenticatedContext(db);

    if (!auth) {
      return NextResponse.json(
        { authenticated: false, message: 'Oturum bulunamadı.' },
        { status: 401 }
      );
    }

    const { user: currentUser, tenant: activeTenant } = auth;

    return NextResponse.json({
      authenticated: true,
      user: {
        id: currentUser.id,
        email: currentUser.email,
        fullName: currentUser.fullName,
        phone: currentUser.phone,
        role: currentUser.role,
        tenantId: currentUser.tenantId
      },
      activeTenant,
      allTenants: currentUser.role === 'super_admin' ? db.tenants : [activeTenant],
      allUsers:
        currentUser.role === 'super_admin'
          ? db.users.map(({ password: _password, clearPassword: _clear, ...rest }) => rest)
          : []
    });
  } catch (err) {
    console.error('[api/auth GET error]', err);
    return NextResponse.json(
      { authenticated: false, message: 'Oturum doğrulanırken bir hata oluştu.' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      return NextResponse.json({ ok: false, message: 'Geçersiz JSON istek gövdesi.' }, { status: 400 });
    }

    const parsed = AuthActionSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, message: formatZodError(parsed.error) },
        { status: 400 }
      );
    }

    const input = parsed.data;
    const cookieStore = await cookies();

    // 1. LOGOUT
    if (input.action === 'logout') {
      if (isSupabaseAuthConfigured()) {
        try {
          const supabase = await createSupabaseSsrServerClient();
          if (supabase) {
            await supabase.auth.signOut();
          }
        } catch (err) {
          console.error('[api/auth logout supabase signOut]', err);
        }
      }
      cookieStore.delete(ADMIN_TENANT_COOKIE);
      cookieStore.delete(SESSION_COOKIE);
      return NextResponse.json({ ok: true, message: 'Oturum kapatıldı.' });
    }

    // 3. REGISTER (Kapalı B2B Modeli — Herkese açık kayıt devre dışı)
    if (input.action === 'register') {
      return NextResponse.json(
        {
          ok: false,
          message:
            'Açık kayıt kapalıdır. Yeni müşteri mağazaları yalnızca Süper Admin panelinden oluşturulmaktadır.'
        },
        { status: 403 }
      );
    }

    // 3B. FORGOT PASSWORD (Supabase Auth resetPasswordForEmail — kullanıcı ifşasını önler)
    if (input.action === 'forgot_password') {
      const clientIp = getClientIp(req);
      if (isLoginRateLimited(clientIp)) {
        return NextResponse.json(
          {
            ok: false,
            message: 'Çok fazla istek gönderildi. Lütfen 15 dakika sonra tekrar deneyin.'
          },
          { status: 429 }
        );
      }
      recordFailedLoginAttempt(clientIp);

      if (isSupabaseAuthConfigured()) {
        try {
          const supabase = await createSupabaseSsrServerClient();
          const origin =
            process.env.APP_BASE_URL?.trim() ||
            req.headers.get('origin') ||
            'https://xml-entegrasyon-orcin.vercel.app';
          if (supabase) {
            await supabase.auth.resetPasswordForEmail(input.email, {
              redirectTo: `${origin.replace(/\/$/, '')}/reset-password`
            });
          }
        } catch (err) {
          console.error('[api/auth forgot_password error]', err);
        }
      }

      return NextResponse.json({
        ok: true,
        message:
          'Eğer bu e-posta adresine kayıtlı bir mağaza hesabı varsa şifre sıfırlama bağlantısı gönderildi. Lütfen gelen kutunuzu (ve spam klasörünü) kontrol edin.'
      });
    }

    const db = await readDbAsync({ skipProducts: true });

    // 2. LOGIN
    if (input.action === 'login') {
      const clientIp = getClientIp(req);
      if (isLoginRateLimited(clientIp)) {
        return NextResponse.json(
          {
            ok: false,
            message: 'Çok fazla başarısız giriş denemesi. Lütfen 15 dakika sonra tekrar deneyin.'
          },
          { status: 429 }
        );
      }

      const { email, password } = input;

      if (isFullSupabaseAuthMode()) {
        const supabase = await createSupabaseSsrServerClient();
        const admin = createSupabaseAdminClient();
        if (!supabase) {
          return NextResponse.json(
            { ok: false, message: 'Sunucu kimlik yapılandırması eksik.' },
            { status: 500 }
          );
        }

        // Önce Supabase Auth ile giriş dene
        const { data: signInData, error: signInErr } = await supabase.auth.signInWithPassword({
          email,
          password
        });

        if (!signInErr && signInData.user) {
          const authUid = signInData.user.id;
          const user =
            db.users.find((u) => u.authUid === authUid) ||
            db.users.find((u) => u.email.trim().toLowerCase() === email);

          if (!user || !user.isActive) {
            await supabase.auth.signOut();
            return NextResponse.json(
              {
                ok: false,
                message: !user
                  ? 'Kullanıcı profili bulunamadı.'
                  : 'Hesabınız pasif durumdadır. Yönetici ile iletişime geçin.'
              },
              { status: 403 }
            );
          }

          // Eski düz metin parola kalmışsa veya authUid eksikse temizle & bağla
          if (!user.authUid || user.password) {
            user.authUid = authUid;
            user.clearPassword = true;
            delete user.password;
            await writeDbAsync(db, { skipProducts: true, tenantId: user.tenantId });
          }

          cookieStore.delete(ADMIN_TENANT_COOKIE);
          cookieStore.delete(SESSION_COOKIE);

          return NextResponse.json({
            ok: true,
            user: {
              id: user.id,
              email: user.email,
              fullName: user.fullName,
              role: user.role,
              tenantId: user.tenantId
            }
          });
        }

        // Lazy Migration: Mevcut düz-metin profilli kullanıcıyı ilk girişte Supabase Auth'a geçir
        const legacyUser = db.users.find(
          (u) =>
            !u.authUid &&
            u.email.trim().toLowerCase() === email &&
            typeof u.password === 'string' &&
            u.password.length > 0 &&
            constantTimeStringEqual(u.password, password)
        );

        if (legacyUser && admin) {
          if (!legacyUser.isActive) {
            return NextResponse.json(
              { ok: false, message: 'Hesabınız pasif durumdadır. Yönetici ile iletişime geçin.' },
              { status: 403 }
            );
          }

          const { data: createdAuth, error: createErr } = await admin.auth.admin.createUser({
            email,
            password,
            email_confirm: true,
            user_metadata: {
              full_name: legacyUser.fullName,
              tenant_id: legacyUser.tenantId
            }
          });

          if (createErr || !createdAuth.user) {
            console.error('[api/auth lazy migration createUser error]', createErr);
            return NextResponse.json(
              { ok: false, message: 'E-posta adresi veya şifre hatalı.' },
              { status: 401 }
            );
          }

          legacyUser.authUid = createdAuth.user.id;
          legacyUser.clearPassword = true;
          delete legacyUser.password;
          await writeDbAsync(db, { skipProducts: true });

          const { error: secondSignInErr } = await supabase.auth.signInWithPassword({
            email,
            password
          });

          if (secondSignInErr) {
            console.error('[api/auth lazy migration signIn error]', secondSignInErr);
            return NextResponse.json(
              { ok: false, message: 'Oturum başlatılamadı. Lütfen tekrar deneyin.' },
              { status: 500 }
            );
          }

          cookieStore.delete(ADMIN_TENANT_COOKIE);
          cookieStore.delete(SESSION_COOKIE);

          return NextResponse.json({
            ok: true,
            user: {
              id: legacyUser.id,
              email: legacyUser.email,
              fullName: legacyUser.fullName,
              role: legacyUser.role,
              tenantId: legacyUser.tenantId
            }
          });
        }

        recordFailedLoginAttempt(clientIp);
        return NextResponse.json(
          { ok: false, message: 'E-posta adresi veya şifre hatalı.' },
          { status: 401 }
        );
      }

      // Yerel offline JSON geliştirme ortamı (HMAC fallback)
      const user = db.users.find(
        (u) =>
          u.email.toLowerCase() === email &&
          typeof u.password === 'string' &&
          u.password.length > 0 &&
          constantTimeStringEqual(u.password, password)
      );

      if (!user) {
        recordFailedLoginAttempt(clientIp);
        return NextResponse.json(
          { ok: false, message: 'E-posta adresi veya şifre hatalı.' },
          { status: 401 }
        );
      }

      if (!user.isActive) {
        return NextResponse.json(
          { ok: false, message: 'Hesabınız pasif durumdadır. Yönetici ile iletişime geçin.' },
          { status: 403 }
        );
      }

      const token = await signSessionToken({
        userId: user.id,
        tenantId: user.tenantId,
        role: user.role
      });

      cookieStore.set(SESSION_COOKIE, token, getSessionCookieOptions());

      return NextResponse.json({
        ok: true,
        user: {
          id: user.id,
          email: user.email,
          fullName: user.fullName,
          role: user.role,
          tenantId: user.tenantId
        }
      });
    }

    // 4. SWITCH TENANT (Yalnızca Süper Admin)
    if (input.action === 'switch_tenant') {
      const auth = await resolveAuthenticatedContext(db);
      if (!auth) {
        return NextResponse.json(
          { ok: false, message: 'Oturum gerekli. Lütfen giriş yapın.' },
          { status: 401 }
        );
      }

      if (auth.role !== 'super_admin') {
        return NextResponse.json(
          {
            ok: false,
            message: 'Mağaza değiştirme işlemi yalnızca Süper Admin yetkisiyle yapılabilir.'
          },
          { status: 403 }
        );
      }

      const targetTenantId = String(input.targetTenantId || input.tenantId || '').trim();
      const targetTenant = db.tenants.find((t) => t.id === targetTenantId);

      if (!targetTenant) {
        return NextResponse.json(
          { ok: false, message: 'Seçilen mağaza bulunamadı.' },
          { status: 404 }
        );
      }

      if (auth.authMode === 'supabase') {
        const switchToken = await signAdminTenantCookie(auth.userId, targetTenant.id);
        cookieStore.set(ADMIN_TENANT_COOKIE, switchToken, getSessionCookieOptions());
      } else {
        const token = await signSessionToken({
          userId: auth.userId,
          tenantId: targetTenant.id,
          role: auth.role
        });
        cookieStore.set(SESSION_COOKIE, token, getSessionCookieOptions());
      }

      return NextResponse.json({
        ok: true,
        activeTenantId: targetTenant.id,
        message: `${targetTenant.name} mağazasına başarıyla geçildi.`
      });
    }

    return NextResponse.json({ ok: false, message: 'Geçersiz işlem' }, { status: 400 });
  } catch (err) {
    console.error('[api/auth POST error]', err);
    return NextResponse.json(
      { ok: false, message: 'Kimlik doğrulama işlemi sırasında bir hata oluştu.' },
      { status: 500 }
    );
  }
}
