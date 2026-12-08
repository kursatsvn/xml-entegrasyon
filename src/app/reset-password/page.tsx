'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createBrowserClient } from '@supabase/ssr';
import { CheckCircle2, Eye, EyeOff, Loader2, Lock } from 'lucide-react';

export default function ResetPasswordPage() {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
    if (!url || !anonKey) {
      setError('Kimlik doğrulama yapılandırması bulunamadı.');
      return;
    }

    const supabase = createBrowserClient(url, anonKey);
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');

    const init = async () => {
      try {
        if (code) {
          const { error: exchErr } = await supabase.auth.exchangeCodeForSession(code);
          if (exchErr) {
            setError('Şifre sıfırlama bağlantısı geçersiz veya süresi dolmuş.');
            return;
          }
        }
        setReady(true);
      } catch {
        setError('Şifre sıfırlama oturumu başlatılamadı.');
      }
    };

    init();
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    setError('');

    if (password.length < 6) {
      setError('Yeni şifre en az 6 karakter olmalıdır.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Girilen şifreler birbiriyle eşleşmiyor.');
      return;
    }

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
    if (!url || !anonKey) {
      setError('Sunucu kimlik yapılandırması eksik.');
      return;
    }

    setLoading(true);
    try {
      const supabase = createBrowserClient(url, anonKey);
      const { error: updateErr } = await supabase.auth.updateUser({ password });
      if (updateErr) {
        setError(
          updateErr.message ||
            'Şifre güncellenemedi. Lütfen yeni bir sıfırlama bağlantısı talep edin.'
        );
      } else {
        setSuccess(true);
        setTimeout(() => {
          router.push('/login');
        }, 2000);
      }
    } catch (err: any) {
      setError(err?.message || 'Beklenmeyen bir hata oluştu.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-[100dvh] bg-slate-950 flex items-center justify-center p-5">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 p-6 sm:p-8 space-y-5">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Yeni Şifre Belirle</h1>
          <p className="text-sm text-slate-500 mt-1">
            Mağaza hesabınız için en az 6 karakterli güçlü bir yeni şifre belirleyin.
          </p>
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm">
            {error}
          </div>
        )}

        {success ? (
          <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm flex items-start gap-2.5">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold">Şifreniz başarıyla güncellendi!</div>
              <div className="text-xs mt-1">Giriş ekranına yönlendiriliyorsunuz...</div>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold uppercase text-slate-600 mb-1.5">
                Yeni Şifre *
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                <input
                  type={showPass ? 'text' : 'password'}
                  required
                  minLength={6}
                  disabled={!ready || loading}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pl-10 pr-10 py-2.5 rounded-lg border border-slate-300 text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPass(!showPass)}
                  className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600"
                >
                  {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase text-slate-600 mb-1.5">
                Yeni Şifre (Tekrar) *
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                <input
                  type={showPass ? 'text' : 'password'}
                  required
                  minLength={6}
                  disabled={!ready || loading}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pl-10 pr-4 py-2.5 rounded-lg border border-slate-300 text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={!ready || loading}
              className="w-full py-3 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin shrink-0" />}
              {loading ? 'Kaydediliyor...' : 'Şifremi Güncelle'}
            </button>
          </form>
        )}

        <button
          type="button"
          onClick={() => router.push('/login')}
          className="w-full py-2 text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
        >
          ← Giriş Ekranına Dön
        </button>
      </div>
    </div>
  );
}
