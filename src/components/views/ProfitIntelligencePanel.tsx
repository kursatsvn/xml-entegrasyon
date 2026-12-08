'use client';

import React, { useState } from 'react';
import { apiPost } from '@/lib/api-client';
import { useOperation } from '@/components/ui/OperationFeedbackContext';
import {
  Calculator,
  Sparkles,
  RefreshCw,
  AlertTriangle,
  TrendingUp,
  Loader2,
  ShieldCheck,
  Percent
} from 'lucide-react';

interface EvaluatedProfitItem {
  productId: string;
  stockCode: string;
  title: string;
  buyingPrice: number;
  salePrice: number;
  vatRate: number;
  desi: number;
  commissionPct: number;
  commissionSource: string;
  paymentTermDays: number | null;
  currentProfit: {
    netProfitTl: number;
    netMarginPct: number;
    shippingExclVat: number;
    shippingTier: string;
    withholdingTaxTl: number;
    serviceFeeExclVat: number;
    alpha: number;
  };
  floorPrice: number;
  deadZone: {
    inDeadZone: boolean;
    snapPrice: number | null;
    deadZoneUpperBound: number | null;
    profitGainTl: number;
    reason?: string;
  };
  circuitBreaker: {
    locked: boolean;
    dropPct: number;
    reason?: string;
  };
  ruleRevision?: {
    targetPrice: number;
    floorPrice: number;
    isProfitableAtTarget: boolean;
    currentRulePercent: number;
    currentRuleExtraTl: number;
    suggestedPercentOnly: number;
    deltaPercent: number;
    suggestedExtraTlOnly: number;
    deltaExtraTl: number;
    baremSnapPrice: number | null;
    baremProfitGainTl: number;
  };
}

interface ProfitIntelligencePanelProps {
  notify: (msg: string, type?: 'success' | 'error') => void;
}

const COMMISSION_SYNC_STORAGE_KEY = 'sopyo_last_commission_sync_ms';
const COMMISSION_SYNC_TTL_MS = 24 * 60 * 60 * 1000;

export default function ProfitIntelligencePanel({ notify }: ProfitIntelligencePanelProps) {
  const { runOperation } = useOperation();
  const [marketplace, setMarketplace] = useState<'Trendyol' | 'Hepsiburada'>('Trendyol');
  const [loading, setLoading] = useState(false);
  const [filterMode, setFilterMode] = useState<'all' | 'deadzone' | 'below_floor'>('all');
  const [includeWithholdingTax, setIncludeWithholdingTax] = useState<boolean>(true);
  const [summary, setSummary] = useState<{
    evaluatedCount: number;
    deadZoneCount: number;
    belowFloorCount: number;
    totalPotentialDeadZoneGainTl: number;
  } | null>(null);
  const [items, setItems] = useState<EvaluatedProfitItem[]>([]);
  const [simProductId, setSimProductId] = useState<string>('');
  const [simTargetPrice, setSimTargetPrice] = useState<string>('');
  const [simResult, setSimResult] = useState<EvaluatedProfitItem | null>(null);

  const needsCommissionSync = () => {
    if (typeof window === 'undefined') return false;
    const raw = window.localStorage.getItem(COMMISSION_SYNC_STORAGE_KEY);
    const lastMs = raw ? Number(raw) : 0;
    return !Number.isFinite(lastMs) || Date.now() - lastMs > COMMISSION_SYNC_TTL_MS;
  };

  const handleEvaluate = async (targetMkt = marketplace, forceRefreshCommissions = false) => {
    if (loading) return;
    const shouldSyncCommissions = forceRefreshCommissions || needsCommissionSync();

    await runOperation(
      {
        title: `${targetMkt} Kârlılık & Barem Taraması Yapılıyor`,
        description: shouldSyncCommissions
          ? 'Güncel pazaryeri komisyon oranları çekiliyor, ardından gerçek net kâr ve 199,90 TL / 349,90 TL barem fırsatları hesaplanıyor...'
          : 'Ürünlerinizin gerçek net kârı, zarar sınırı (taban fiyat) ve kargo barem fırsatları hesaplanıyor...',
        mode: 'blocking'
      },
      async ({ setStage }) => {
        setLoading(true);
        try {
          if (shouldSyncCommissions) {
            setStage('1/2 — Güncel Trendyol & Hepsiburada komisyon oranları senkronize ediliyor...');
            const commRes = await apiPost('/api/profit/sync-commissions', {});
            if (commRes.ok && typeof window !== 'undefined') {
              window.localStorage.setItem(COMMISSION_SYNC_STORAGE_KEY, String(Date.now()));
            }
          }

          setStage(
            shouldSyncCommissions
              ? '2/2 — Net kâr, zarar sınırı ve kargo barem ölü bölge analizi yapılıyor...'
              : 'Net kâr, zarar sınırı ve kargo barem ölü bölge analizi yapılıyor...'
          );
          const res = await apiPost<any>('/api/profit/evaluate', {
            marketplace: targetMkt,
            limit: 300
          });
          if (res.ok) {
            const payload = res.data || {};
            setSummary(payload.summary || null);
            setItems(payload.items || []);
            setIncludeWithholdingTax(payload.includeWithholdingTax !== false);
            notify(
              `${targetMkt} kârlılık ve barem taraması tamamlandı (${payload.summary?.evaluatedCount ?? 0} aktif ürün).`,
              'success'
            );
          } else {
            notify(res.message || 'Kârlılık analizi başarısız.', 'error');
          }
        } finally {
          setLoading(false);
        }
      }
    );
  };

  const handleRunRuleSimulation = async (productId: string, targetPriceNum: number) => {
    if (!productId || !Number.isFinite(targetPriceNum) || targetPriceNum <= 0 || loading) return;
    await runOperation(
      {
        title: 'Kural Revize Simülasyonu Hesaplanıyor',
        description: `Hedef ${targetPriceNum.toFixed(2)} ₺ için en kârlı yüzde ve ekstra TL formülü hesaplanıyor...`,
        mode: 'blocking'
      },
      async () => {
        setLoading(true);
        try {
          const res = await apiPost<any>('/api/profit/evaluate', {
            marketplace,
            productId,
            targetPrice: targetPriceNum
          });
          const payload = res.data || {};
          if (res.ok && Array.isArray(payload.items) && payload.items[0]) {
            setSimResult(payload.items[0]);
          } else {
            notify(res.message || 'Simülasyon hesaplanamadı.', 'error');
          }
        } finally {
          setLoading(false);
        }
      }
    );
  };

  const filteredItems = items.filter((it) => {
    if (filterMode === 'deadzone') return it.deadZone.inDeadZone;
    if (filterMode === 'below_floor') return it.salePrice > 0 && it.salePrice < it.floorPrice - 0.01;
    return true;
  });

  const sourceBadge = (src: string) => {
    if (src === 'api') return 'HB Canlı API';
    if (src === 'settlement') return 'TY Hakediş';
    if (src === 'manual') return 'Manuel';
    return 'Varsayılan';
  };

  return (
    <div className="bg-white rounded-2xl border border-indigo-200 shadow-sm p-4 sm:p-6 space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-100 pb-4">
        <div>
          <h3 className="text-base sm:text-lg font-extrabold text-slate-900 flex items-center gap-2">
            <Calculator className="w-5 h-5 text-indigo-600 shrink-0" />
            Gerçek Kârlılık, Taban Fiyat (Zarar Sınırı) &amp; Kargo Barem Motoru
          </h3>
          <p className="text-xs text-slate-600 mt-1">
            Ürün/gider KDV farkı (%10 / %20), parçalı kargo baremi, platform hizmet bedeli ve{' '}
            <strong>
              %1 E-Ticaret Stopajı (
              {includeWithholdingTax ? 'Aktif — Ayarlardan Kapatılabilir' : 'Kapalı'})
            </strong>{' '}
            dahil gerçek net kârı ve <strong>199,90 TL / 349,90 TL</strong> barem fırsatlarını
            hesaplar. <em>(Salt-okunur analizdir; ürün fiyatlarını değiştirmez.)</em>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg bg-slate-100 p-1">
            {(['Trendyol', 'Hepsiburada'] as const).map((mkt) => (
              <button
                key={mkt}
                type="button"
                onClick={() => {
                  setMarketplace(mkt);
                  setSimResult(null);
                }}
                className={`px-3 py-1.5 rounded-md text-xs font-bold cursor-pointer transition ${
                  marketplace === mkt
                    ? 'bg-white text-indigo-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {mkt}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => handleEvaluate(marketplace, false)}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
          >
            {loading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            Kârlılık &amp; Barem Taraması Yap
          </button>

          <button
            type="button"
            disabled={loading}
            onClick={() => handleEvaluate(marketplace, true)}
            title="Trendyol ve Hepsiburada komisyon oranlarını yeniden çekip taramayı tazeler"
            className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-300 hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Percent className="w-3.5 h-3.5 text-emerald-600" />
            <span className="hidden sm:inline">Komisyonları Yenile</span>
          </button>
        </div>
      </div>

      {summary && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
              <div className="text-[11px] font-bold text-slate-500 uppercase">Taranan Ürün</div>
              <div className="text-xl font-black text-slate-900 mt-1">
                {summary.evaluatedCount}
              </div>
              <div className="text-[11px] text-slate-500">{marketplace} aktif kataloğu</div>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5">
              <div className="text-[11px] font-bold text-amber-800 uppercase flex items-center gap-1">
                <Sparkles className="w-3.5 h-3.5" />
                Barem Ölü Bölge Fırsatı
              </div>
              <div className="text-xl font-black text-amber-900 mt-1">
                {summary.deadZoneCount} Ürün
              </div>
              <div className="text-[11px] text-amber-800 font-semibold">
                Toplam +{summary.totalPotentialDeadZoneGainTl.toFixed(2)} ₺ / sipariş ek kâr
              </div>
            </div>
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3.5">
              <div className="text-[11px] font-bold text-rose-700 uppercase flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5" />
                Zarar Sınırı Altında
              </div>
              <div className="text-xl font-black text-rose-800 mt-1">
                {summary.belowFloorCount} Ürün
              </div>
              <div className="text-[11px] text-rose-700">Hedef minimum kârın altında</div>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5">
              <div className="text-[11px] font-bold text-emerald-800 uppercase flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5" />
                %1 Stopaj Koruması
              </div>
              <div className="text-xl font-black text-emerald-900 mt-1">
                {includeWithholdingTax ? 'Açık' : 'Kapalı'}
              </div>
              <div className="text-[11px] text-emerald-800">
                Genel Ayarlar&apos;dan değiştirilebilir
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-lg bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setFilterMode('all')}
                className={`px-3 py-1 rounded text-xs font-bold cursor-pointer ${
                  filterMode === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Tümü ({items.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('deadzone')}
                className={`px-3 py-1 rounded text-xs font-bold cursor-pointer ${
                  filterMode === 'deadzone'
                    ? 'bg-amber-500 text-white shadow-xs'
                    : 'text-amber-800'
                }`}
              >
                Barem Fırsatı ({summary.deadZoneCount})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('below_floor')}
                className={`px-3 py-1 rounded text-xs font-bold cursor-pointer ${
                  filterMode === 'below_floor'
                    ? 'bg-rose-600 text-white shadow-xs'
                    : 'text-rose-700'
                }`}
              >
                Zarar Sınırı Altı ({summary.belowFloorCount})
              </button>
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-xl max-h-[380px] overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 text-slate-600">
                <tr>
                  <th className="py-2.5 px-3 font-bold">Ürün / Stok Kodu</th>
                  <th className="py-2.5 px-3 font-bold text-right">XML Alış</th>
                  <th className="py-2.5 px-3 font-bold text-right">Mevcut Satış</th>
                  <th className="py-2.5 px-3 font-bold text-right">Komisyon</th>
                  <th className="py-2.5 px-3 font-bold text-right">Gerçek Net Kâr</th>
                  <th className="py-2.5 px-3 font-bold text-right">Zarar Sınırı (Taban)</th>
                  <th className="py-2.5 px-3 font-bold">Barem / Durum</th>
                  <th className="py-2.5 px-3 font-bold text-right">Kural Öner</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredItems.slice(0, 80).map((it) => {
                  const isBelow = it.salePrice > 0 && it.salePrice < it.floorPrice - 0.01;
                  return (
                    <tr key={it.productId} className="hover:bg-slate-50/80">
                      <td className="py-2.5 px-3 max-w-[240px]">
                        <div className="font-bold text-slate-900 truncate">{it.title}</div>
                        <div className="text-[11px] text-slate-500">
                          {it.stockCode} • KDV %{it.vatRate} • {it.desi} Desi
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-slate-700">
                        {it.buyingPrice.toFixed(2)} ₺
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900">
                        {it.salePrice.toFixed(2)} ₺
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <div className="font-bold text-slate-800">%{it.commissionPct}</div>
                        <div className="text-[10px] text-slate-500">
                          {sourceBadge(it.commissionSource)}
                          {it.paymentTermDays ? ` • ${it.paymentTermDays}g` : ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono">
                        <div
                          className={`font-extrabold ${
                            it.currentProfit.netProfitTl < 0
                              ? 'text-rose-600'
                              : isBelow
                                ? 'text-amber-600'
                                : 'text-emerald-700'
                          }`}
                        >
                          {it.currentProfit.netProfitTl.toFixed(2)} ₺
                        </div>
                        <div className="text-[10px] text-slate-500">
                          %{it.currentProfit.netMarginPct.toFixed(1)}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold text-indigo-700">
                        {it.floorPrice.toFixed(2)} ₺
                      </td>
                      <td className="py-2.5 px-3">
                        {it.deadZone.inDeadZone ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 font-bold text-[11px]">
                            <TrendingUp className="w-3 h-3" />
                            {it.deadZone.snapPrice?.toFixed(2)} ₺ → +
                            {it.deadZone.profitGainTl.toFixed(2)} ₺
                          </span>
                        ) : isBelow ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 font-bold text-[11px]">
                            Zarar Sınırı Altında
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-semibold text-[11px]">
                            Sağlıklı
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            const suggested =
                              it.deadZone.snapPrice || Math.max(it.floorPrice, it.salePrice - 10);
                            setSimProductId(it.productId);
                            setSimTargetPrice(suggested.toFixed(2));
                            handleRunRuleSimulation(it.productId, suggested);
                          }}
                          className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold text-[11px] cursor-pointer"
                        >
                          Simüle Et
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {filteredItems.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-6 text-center text-slate-500">
                      Bu filtrede ürün bulunamadı.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {simResult?.ruleRevision && (
            <div className="rounded-xl border-2 border-indigo-200 bg-indigo-50/50 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-extrabold text-indigo-900">
                    XML Kural Revize Simülatörü — {simResult.title}
                  </div>
                  <div className="text-[11px] text-slate-600">
                    Mevcut Kural: +%{simResult.ruleRevision.currentRulePercent} +{' '}
                    {simResult.ruleRevision.currentRuleExtraTl} ₺ | Zarar Sınırı (Taban Fiyat):{' '}
                    <strong>{simResult.ruleRevision.floorPrice.toFixed(2)} ₺</strong>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    step="0.1"
                    value={simTargetPrice}
                    onChange={(e) => setSimTargetPrice(e.target.value)}
                    className="w-28 px-2.5 py-1.5 rounded-lg border border-indigo-300 bg-white text-xs font-bold"
                    placeholder="Hedef Fiyat"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      handleRunRuleSimulation(simProductId, Number(simTargetPrice))
                    }
                    className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-bold cursor-pointer"
                  >
                    Hesapla
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                <div className="bg-white rounded-lg border border-slate-200 p-3">
                  <div className="font-bold text-slate-500">
                    Seçenek A: Sadece Kâr Yüzdesini Değiştir
                  </div>
                  <div className="text-base font-black text-indigo-700 mt-1">
                    %{simResult.ruleRevision.suggestedPercentOnly}{' '}
                    <span className="text-xs font-semibold text-slate-500">
                      ({simResult.ruleRevision.deltaPercent >= 0 ? '+' : ''}
                      {simResult.ruleRevision.deltaPercent} puan)
                    </span>
                  </div>
                </div>
                <div className="bg-white rounded-lg border border-slate-200 p-3">
                  <div className="font-bold text-slate-500">
                    Seçenek B: Sadece Ekstra TL Tutarını Değiştir
                  </div>
                  <div className="text-base font-black text-indigo-700 mt-1">
                    {simResult.ruleRevision.suggestedExtraTlOnly} ₺{' '}
                    <span className="text-xs font-semibold text-slate-500">
                      ({simResult.ruleRevision.deltaExtraTl >= 0 ? '+' : ''}
                      {simResult.ruleRevision.deltaExtraTl} ₺)
                    </span>
                  </div>
                </div>
                <div className="bg-white rounded-lg border border-amber-200 p-3">
                  <div className="font-bold text-amber-800">
                    Seçenek C: Kargo Barem Psikolojik Fiyatı
                  </div>
                  <div className="text-base font-black text-amber-900 mt-1">
                    {simResult.ruleRevision.baremSnapPrice
                      ? `${simResult.ruleRevision.baremSnapPrice.toFixed(2)} ₺ (+${simResult.ruleRevision.baremProfitGainTl.toFixed(2)} ₺)`
                      : `${simResult.ruleRevision.targetPrice.toFixed(2)} ₺ (Barem Dışı)`}
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
