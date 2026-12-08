'use client';

import React from 'react';
import {
  CheckCircle2,
  Circle,
  ChevronRight,
  Rocket,
  Settings,
  Plug,
  FileCode2,
  Send
} from 'lucide-react';
import { CategoryMapping, MarketplaceAccount, Product, Tenant, XmlSource } from '@/types/sopyo';

interface OnboardingChecklistBannerProps {
  tenant: Tenant;
  marketplaceAccounts: MarketplaceAccount[];
  xmlSources: XmlSource[];
  products: Product[];
  categories: CategoryMapping[];
  onNavigate: (
    route: 'settings' | 'integrations' | 'xml' | 'categories' | 'bulk_publish'
  ) => void;
}

export default function OnboardingChecklistBanner({
  tenant,
  marketplaceAccounts,
  xmlSources,
  products,
  categories,
  onNavigate
}: OnboardingChecklistBannerProps) {
  const hasCompanySettings = Boolean(
    tenant.companyPhone?.trim() || tenant.companyEmail?.trim() || tenant.companyAddress?.trim()
  );
  const hasMarketplaceConnected = marketplaceAccounts.some(
    (m) => m.isActive && m.supplierOrMerchantId && m.connectionStatus === 'connected'
  );
  const hasXmlSource = xmlSources.some((x) => x.status === 'active' && x.url?.trim());
  const hasMappedOrPublished =
    categories.some(
      (c) => c.trendyolStatus === 'mapped' || c.hepsiburadaStatus === 'mapped'
    ) ||
    products.some(
      (p) => p.trendyolSyncStatus === 'synced' || p.hepsiburadaSyncStatus === 'synced'
    );

  const steps = [
    {
      id: 'settings',
      title: '1. Firma & Kargo Ayarları',
      description: 'Firma telefon, adres, KDV ve gizli paketleme tercihlerinizi girin.',
      done: hasCompanySettings,
      icon: Settings,
      actionLabel: 'Ayarlara Git',
      target: 'settings' as const
    },
    {
      id: 'integrations',
      title: '2. Trendyol / Hepsiburada API Bağla',
      description:
        'Satıcı ID, API anahtarlarınız ve kendi Hepsiburada _dev bilginizle bağlantıyı test edin.',
      done: hasMarketplaceConnected,
      icon: Plug,
      actionLabel: 'API Bağla',
      target: 'integrations' as const
    },
    {
      id: 'xml',
      title: '3. XML Kaynağı Ekle & Çek',
      description: 'Tedarikçi XML linkinizi ve kâr marjı kurallarınızı ekleyip ürünleri içe aktarın.',
      done: hasXmlSource,
      icon: FileCode2,
      actionLabel: 'XML Ekle',
      target: 'xml' as const
    },
    {
      id: 'publish',
      title: '4. Kategori Eşleştir & İlk Gönderim',
      description: 'Kategorileri eşleştirin ve ilk ürünlerinizi pazaryerlerine yayına alın.',
      done: hasMappedOrPublished,
      icon: Send,
      actionLabel: products.length > 0 ? 'Kategorilere Git' : 'Gönderime Git',
      target: (products.length > 0 ? 'categories' : 'bulk_publish') as
        | 'categories'
        | 'bulk_publish'
    }
  ];

  const completedCount = steps.filter((s) => s.done).length;
  // Tüm adımlar tamamlandıysa (örneğin kurulu LuneRose mağazası) banner'ı hiç gösterme
  if (completedCount === steps.length) {
    return null;
  }

  const progressPct = Math.round((completedCount / steps.length) * 100);

  return (
    <div className="bg-gradient-to-br from-indigo-50 via-white to-blue-50 rounded-2xl border-2 border-indigo-200 p-4 sm:p-6 shadow-sm space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow">
            <Rocket className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900">
              {tenant.name} — Hızlı Mağaza Kurulum Sihirbazı
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Aşağıdaki 4 adımı tamamlayarak XML ürünlerinizi Trendyol ve Hepsiburada&apos;ya
              otomatik olarak aktarmaya başlayın.
            </p>
          </div>
        </div>
        <div className="shrink-0 flex items-center gap-3">
          <div className="text-right">
            <div className="text-xs font-extrabold text-indigo-700">
              {completedCount} / {steps.length} Adım Tamamlandı
            </div>
            <div className="w-32 h-2 bg-indigo-100 rounded-full overflow-hidden mt-1">
              <div
                className="h-full bg-indigo-600 rounded-full transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
        {steps.map((step) => {
          const Icon = step.icon;
          return (
            <div
              key={step.id}
              className={`rounded-xl border p-3.5 flex flex-col justify-between gap-3 transition ${
                step.done
                  ? 'bg-emerald-50/70 border-emerald-200'
                  : 'bg-white border-slate-200 hover:border-indigo-300 shadow-xs'
              }`}
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center ${
                      step.done
                        ? 'bg-emerald-100 text-emerald-700'
                        : 'bg-indigo-50 text-indigo-600'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  {step.done ? (
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Tamam
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500">
                      <Circle className="w-3.5 h-3.5" />
                      Bekliyor
                    </span>
                  )}
                </div>
                <div className="font-bold text-slate-900 text-sm pt-1">{step.title}</div>
                <p className="text-xs text-slate-600 leading-relaxed">{step.description}</p>
              </div>

              {!step.done && (
                <button
                  type="button"
                  onClick={() => onNavigate(step.target)}
                  className="w-full py-2 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition"
                >
                  {step.actionLabel}
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
