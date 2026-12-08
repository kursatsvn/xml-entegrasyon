'use client';

import React, { useState } from 'react';
import { apiPost } from '@/lib/api-client';
import { useOperation } from '@/components/ui/OperationFeedbackContext';
import { Flame, Loader2, Radar, CheckCircle2, BarChart3 } from 'lucide-react';

interface CategoryBandItem {
  categoryKey: string;
  categoryName: string;
  sampleSize: number;
  p25Price: number;
  p50MedianPrice: number;
  p75Price: number;
}

interface OpportunityItem {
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
  matchMethod: string;
  similarityScore: number;
  expectedNetProfitTl: number;
  expectedMarginPct: number;
  baremSnapApplied: boolean;
  opportunityScore: number;
  summaryReason: string;
}

interface OpportunityRadarPanelProps {
  onRefresh: () => Promise<void>;
  notify: (msg: string, type?: 'success' | 'error') => void;
}

export default function OpportunityRadarPanel({ onRefresh, notify }: OpportunityRadarPanelProps) {
  const { runOperation } = useOperation();
  const [marketplace, setMarketplace] = useState<'Trendyol' | 'Hepsiburada'>('Trendyol');
  const [loading, setLoading] = useState(false);
  const [bands, setBands] = useState<CategoryBandItem[]>([]);
  const [opportunities, setOpportunities] = useState<OpportunityItem[]>([]);
  const [appliedIds, setAppliedIds] = useState<Record<string, boolean>>({});

  const handleScan = async (mkt = marketplace) => {
    if (loading) return;
    setLoading(true);
    try {
      const res = await apiPost<any>('/api/opportunities', {
        action: 'scan',
        marketplace: mkt,
        limit: 80
      });
      if (res.ok) {
        const payload = res.data || {};
        setBands(payload.categoryBands || []);
        setOpportunities(payload.opportunities || []);
        notify(res.message || 'XML Fırsat Radarı tamamlandı.', 'success');
      } else {
        notify(res.message || 'Tarama başarısız.', 'error');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleApplyOpportunity = async (opp: OpportunityItem) => {
    await runOperation(
      {
        title: 'Fırsat Fiyatı Uygulanıyor',
        description: `${opp.stockCode} için ${opp.recommendedSalePrice.toFixed(2)} ₺ kaydediliyor...`,
        mode: 'blocking'
      },
      async () => {
        const res = await apiPost('/api/opportunities', {
          action: 'apply_price',
          marketplace,
          productId: opp.productId,
          recommendedPrice: opp.recommendedSalePrice
        });
        if (res.ok) {
          setAppliedIds((prev) => ({ ...prev, [opp.productId]: true }));
          notify(res.message || 'Fiyat uygulandı.', 'success');
          await onRefresh();
        } else {
          notify(res.message || 'Fiyat uygulanamadı.', 'error');
        }
      }
    );
  };

  return (
    <div className="bg-white rounded-2xl border border-amber-200 shadow-sm p-4 sm:p-6 space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-100 pb-4">
        <div>
          <h3 className="text-base sm:text-lg font-extrabold text-slate-900 flex items-center gap-2">
            <Flame className="w-5 h-5 text-amber-500" />
            Tekil Barkodlu XML Fırsat Radarı &amp; Kategori Fiyat Bandı (P25 / P50 / P75)
          </h3>
          <p className="text-xs text-slate-600 mt-1">
            Kendi barkodunuzla sattığınız (Buybox&apos;ta 2. satıcısı olmayan) XML ürünlerini
            kategori fiyat bandı ve çok satan referanslarıyla karşılaştırıp en kârlı fırsatları
            çıkarır.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg bg-slate-100 p-1">
            {(['Trendyol', 'Hepsiburada'] as const).map((mkt) => (
              <button
                key={mkt}
                type="button"
                onClick={() => setMarketplace(mkt)}
                className={`px-3 py-1.5 rounded-md text-xs font-bold cursor-pointer transition ${
                  marketplace === mkt
                    ? 'bg-white text-amber-700 shadow-xs'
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
            onClick={() => handleScan(marketplace)}
            className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
          >
            {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Radar className="w-3.5 h-3.5" />}
            XML Fırsatlarını Tara
          </button>
        </div>
      </div>

      {bands.length > 0 && (
        <div className="space-y-2">
          <div className="text-xs font-extrabold text-slate-700 flex items-center gap-1.5">
            <BarChart3 className="w-4 h-4 text-amber-600" />
            Kategori Fiyat Bantları (P25 Giriş • P50 Medyan • P75 Üst Band)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {bands.slice(0, 8).map((b) => (
              <div
                key={b.categoryKey}
                className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-1"
              >
                <div className="font-bold text-slate-900 truncate" title={b.categoryName}>
                  {b.categoryName}
                </div>
                <div className="text-[11px] text-slate-500">{b.sampleSize} aktif ürün</div>
                <div className="flex items-center justify-between pt-1 font-mono text-[11px]">
                  <span className="text-emerald-700 font-bold">P25: {b.p25Price}₺</span>
                  <span className="text-indigo-700 font-bold">P50: {b.p50MedianPrice}₺</span>
                  <span className="text-slate-600">P75: {b.p75Price}₺</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {opportunities.length > 0 && (
        <div className="overflow-x-auto border border-slate-200 rounded-xl max-h-[380px] overflow-y-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 text-slate-600">
              <tr>
                <th className="py-2.5 px-3 font-bold">Skor</th>
                <th className="py-2.5 px-3 font-bold">Ürün / Stok</th>
                <th className="py-2.5 px-3 font-bold text-right">Taban ($P_min$)</th>
                <th className="py-2.5 px-3 font-bold text-right">Referans Bant</th>
                <th className="py-2.5 px-3 font-bold text-right">Önerilen Fiyat</th>
                <th className="py-2.5 px-3 font-bold text-right">Tahmini Net Kâr</th>
                <th className="py-2.5 px-3 font-bold text-right">Aksiyon</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {opportunities.slice(0, 50).map((opp) => (
                <tr key={opp.productId} className="hover:bg-amber-50/40">
                  <td className="py-2.5 px-3">
                    <span className="inline-flex items-center justify-center w-9 h-7 rounded-lg bg-amber-100 text-amber-900 font-black text-xs">
                      {opp.opportunityScore}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 max-w-[260px]">
                    <div className="font-bold text-slate-900 truncate">{opp.title}</div>
                    <div className="text-[11px] text-slate-500">
                      {opp.stockCode} • Stok: {opp.netStock} • {opp.categoryName}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-slate-700">
                    {opp.ourFloorPrice.toFixed(2)} ₺
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-slate-700">
                    {opp.referenceBandPrice.toFixed(2)} ₺
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-extrabold text-indigo-700">
                    {opp.recommendedSalePrice.toFixed(2)} ₺
                    {opp.baremSnapApplied && (
                      <div className="text-[10px] text-amber-700 font-bold">Barem .90</div>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-extrabold text-emerald-700">
                    +{opp.expectedNetProfitTl.toFixed(2)} ₺
                    <div className="text-[10px] text-slate-500">
                      %{opp.expectedMarginPct.toFixed(1)}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 text-right">
                    {appliedIds[opp.productId] ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700 font-bold text-[11px]">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Uygulandı
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleApplyOpportunity(opp)}
                        className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-[11px] cursor-pointer"
                      >
                        Fiyatı Uygula
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
