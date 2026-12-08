'use client';

import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { PriceChangeEventItem, PriceRobotItem, Product } from '@/types/sopyo';
import { apiPost } from '@/lib/api-client';
import { formatTrDateTime } from '@/lib/date-format';
import { useOperation } from '@/components/ui/OperationFeedbackContext';
import {
  X,
  Trophy,
  SlidersHorizontal,
  History,
  AlertTriangle,
  Plus,
  Pause,
  Play,
  Trash2,
  Save,
  Loader2,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
  Store
} from 'lucide-react';

interface RepricingChartPoint {
  timestamp: string;
  myPrice: number;
  buyboxPrice: number | null;
  secondSellerPrice: number | null;
  reasonCode: string;
}

interface RobotItemDetailModalProps {
  item: PriceRobotItem;
  product?: Product;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  notify: (msg: string, type?: 'success' | 'error') => void;
  formatReason: (reasonCode: string, lockReason?: string) => string;
}

function formatTl(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return '—';
  return `${v.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₺`;
}

export default function RobotItemDetailModal({
  item,
  product,
  onClose,
  onRefresh,
  notify,
  formatReason
}: RobotItemDetailModalProps) {
  const { runOperation, confirmDialog } = useOperation();
  const [activeTab, setActiveTab] = useState<'ranking' | 'settings' | 'history'>('ranking');

  // Ayarlar sekmesi form state
  const [stepType, setStepType] = useState<'tl' | 'percent'>(
    item.stepType === 'percent' ? 'percent' : 'tl'
  );
  const [stepAmount, setStepAmount] = useState<number>(Number(item.stepAmount || 1));
  const [minFloorPrice, setMinFloorPrice] = useState<number>(Number(item.minFloorPrice || 0));
  const [maxCeilingPrice, setMaxCeilingPrice] = useState<number>(Number(item.maxCeilingPrice || 0));
  const [stockGuardEnabled, setStockGuardEnabled] = useState<boolean>(
    Number(item.stopUndercutBelowStock || 0) > 0
  );
  const [stopUndercutBelowStock, setStopUndercutBelowStock] = useState<number>(
    Number(item.stopUndercutBelowStock || 0) > 0 ? Number(item.stopUndercutBelowStock) : 3
  );
  const [excludedStores, setExcludedStores] = useState<string[]>(item.excludedStores || []);
  const [newStoreInput, setNewStoreInput] = useState('');
  const [winBuyboxMode, setWinBuyboxMode] = useState<boolean>(
    (item.strategyMode || 'win_buybox') === 'win_buybox'
  );
  const [enableUpRepricing, setEnableUpRepricing] = useState<boolean>(
    item.enableUpRepricing !== false
  );
  const [respectBaremDeadzone, setRespectBaremDeadzone] = useState<boolean>(
    item.respectBaremDeadzone !== false
  );
  const [autoFloorFromCost, setAutoFloorFromCost] = useState<boolean>(
    item.autoFloorFromCost !== false
  );
  const [saving, setSaving] = useState(false);

  // Geçmiş & 24 saatlik SVG grafik state
  const [eventsLoading, setEventsLoading] = useState(false);
  const [eventsLoaded, setEventsLoaded] = useState(false);
  const [events, setEvents] = useState<PriceChangeEventItem[]>([]);
  const [chartPoints, setChartPoints] = useState<RepricingChartPoint[]>([]);
  const [hoveredPointIdx, setHoveredPointIdx] = useState<number | null>(null);

  // Escape ile kapat
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const loadHistory = useCallback(async () => {
    setEventsLoading(true);
    try {
      const res = await fetch(
        `/api/repricing/events?robotItemId=${encodeURIComponent(item.id)}&hours=24`,
        { cache: 'no-store' }
      );
      const json = await res.json();
      if (res.ok && json.ok) {
        setEvents(Array.isArray(json.events) ? json.events : []);
        setChartPoints(Array.isArray(json.chartPoints) ? json.chartPoints : []);
        setEventsLoaded(true);
      } else {
        notify(json?.message || 'Fiyat geçmişi yüklenemedi.', 'error');
      }
    } catch {
      notify('Fiyat geçmişi alınırken bağlantı hatası oluştu.', 'error');
    } finally {
      setEventsLoading(false);
    }
  }, [item.id, notify]);

  useEffect(() => {
    if (activeTab === 'history' && !eventsLoaded && !eventsLoading) {
      void loadHistory();
    }
  }, [activeTab, eventsLoaded, eventsLoading, loadHistory]);

  const netStock = product ? Number(product.netAvailableStock || 0) : null;
  const derivedError =
    item.lastErrorMessage ||
    (!product
      ? 'Ürün katalogda bulunamadı.'
      : product.status === 'passive'
      ? 'Ürün katalogda pasif durumda.'
      : netStock !== null && netStock <= 0
      ? 'Ürün stoğu tükendi (Net stok: 0).'
      : null);

  const buyboxGap =
    item.buyboxRank > 1 && item.buyboxPrice > 0 && item.currentPrice > item.buyboxPrice
      ? Number((item.currentPrice - item.buyboxPrice).toFixed(2))
      : 0;

  const excludedNormalized = useMemo(
    () => new Set(excludedStores.map((s) => s.trim().toLocaleLowerCase('tr-TR'))),
    [excludedStores]
  );

  // Sıralama sekmesi için piyasa özet istatistikleri
  const rankingSummary = useMemo(() => {
    const offers: {
      rank: number;
      label: string;
      price: number;
      isMe?: boolean;
      isExcluded?: boolean;
      meta?: string;
    }[] = [];

    if (item.buyboxPrice > 0) {
      const topName = item.buyboxRank === 1 ? 'Sizin Mağazanız (Buybox)' : item.competitorStore || 'Buybox 1. Satıcı';
      const isExcluded =
        item.buyboxRank !== 1 &&
        Boolean(item.competitorStore) &&
        excludedNormalized.has(item.competitorStore.trim().toLocaleLowerCase('tr-TR'));
      offers.push({
        rank: 1,
        label: topName,
        price: item.buyboxPrice,
        isMe: item.buyboxRank === 1,
        isExcluded,
        meta:
          item.buyboxRank !== 1 && (item.competitorRating || item.competitorDispatchDays)
            ? [
                item.competitorRating ? `Puan: ${item.competitorRating}` : null,
                item.competitorDispatchDays ? `Kargo: ${item.competitorDispatchDays} gün` : null
              ]
                .filter(Boolean)
                .join(' • ')
            : undefined
      });
    }

    if (item.secondSellerPrice && item.secondSellerPrice > 0) {
      offers.push({
        rank: 2,
        label: item.buyboxRank === 2 ? 'Sizin Mağazanız' : '2. Sıra Rakip Satıcı',
        price: item.secondSellerPrice,
        isMe: item.buyboxRank === 2
      });
    }

    if (item.thirdSellerPrice && item.thirdSellerPrice > 0) {
      offers.push({
        rank: 3,
        label: item.buyboxRank === 3 ? 'Sizin Mağazanız' : '3. Sıra Rakip Satıcı',
        price: item.thirdSellerPrice,
        isMe: item.buyboxRank === 3
      });
    }

    if (!offers.some((o) => o.isMe) && item.currentPrice > 0) {
      offers.push({
        rank: Math.max(1, item.buyboxRank || 1),
        label: 'Sizin Mağazanız',
        price: item.currentPrice,
        isMe: true
      });
    }

    offers.sort((a, b) => a.price - b.price);
    const prices = offers.map((o) => o.price).filter((p) => p > 0);
    const minP = prices.length > 0 ? Math.min(...prices) : item.currentPrice;
    const maxP = prices.length > 0 ? Math.max(...prices) : item.currentPrice;
    const avgP =
      prices.length > 0 ? prices.reduce((acc, v) => acc + v, 0) / prices.length : item.currentPrice;

    return { offers, minP, avgP, maxP };
  }, [item, excludedNormalized]);

  const handleAddExcludedStore = () => {
    const clean = newStoreInput.trim();
    if (!clean) return;
    if (!excludedStores.some((s) => s.toLocaleLowerCase('tr-TR') === clean.toLocaleLowerCase('tr-TR'))) {
      setExcludedStores((prev) => [...prev, clean]);
    }
    setNewStoreInput('');
  };

  const handleSaveSettings = async () => {
    if (saving) return;
    if (minFloorPrice < 0 || maxCeilingPrice < minFloorPrice) {
      notify('Tavan fiyat, Dip (Taban) fiyattan küçük olamaz.', 'error');
      return;
    }
    if (stepAmount <= 0) {
      notify('Adım miktarı 0’dan büyük olmalıdır.', 'error');
      return;
    }

    await runOperation(
      {
        title: 'Rekabet Robotu Kuralları Kaydediliyor',
        description: `${item.stockCode} için fiyat sınırları, stok kilidi ve strateji kuralları güncelleniyor...`,
        mode: 'blocking'
      },
      async ({ setStage }) => {
        setSaving(true);
        try {
          const res = await apiPost('/api/state', {
            action: 'update_price_robot_item',
            robotItemId: item.id,
            minFloorPrice,
            maxCeilingPrice,
            stepAmount,
            stepType,
            stopUndercutBelowStock: stockGuardEnabled ? Math.max(1, Math.floor(stopUndercutBelowStock)) : 0,
            excludedStores,
            strategyMode: winBuyboxMode ? 'win_buybox' : 'match_buybox',
            enableUpRepricing,
            respectBaremDeadzone,
            autoFloorFromCost
          });
          if (res.ok) {
            setStage('Güncel robot listesi yükleniyor...');
            await onRefresh();
            notify(res.message || 'Kurallar kaydedildi.', 'success');
          } else {
            notify(res.message || 'Kurallar kaydedilemedi.', 'error');
          }
        } finally {
          setSaving(false);
        }
      }
    );
  };

  const handleToggleActive = async () => {
    if (saving) return;
    const nextActive = !item.isActive;
    await runOperation(
      {
        title: nextActive ? 'Robot Etkinleştiriliyor' : 'Robot Duraklatılıyor',
        description: `${item.stockCode} için robot durumu güncelleniyor...`,
        mode: 'blocking'
      },
      async () => {
        setSaving(true);
        try {
          const res = await apiPost('/api/state', {
            action: 'update_price_robot_item',
            robotItemId: item.id,
            isActive: nextActive
          });
          if (res.ok) {
            await onRefresh();
            notify(
              nextActive ? 'Ürün rekabet robotu yeniden aktifleştirildi.' : 'Ürün rekabet robotu duraklatıldı.',
              'success'
            );
            onClose();
          } else {
            notify(res.message || 'Durum güncellenemedi.', 'error');
          }
        } finally {
          setSaving(false);
        }
      }
    );
  };

  const handleDelete = async () => {
    const confirmed = await confirmDialog({
      title: 'Ürünü Rekabet Robotundan Kaldır',
      message: `"${item.productTitle}" (${item.stockCode}) ürünü rekabet robotu takibinden kaldırılacaktır. Pazaryerindeki mevcut fiyatı değiştirilmez. Devam etmek istiyor musunuz?`,
      confirmText: 'Robottan Kaldır',
      variant: 'danger'
    });
    if (!confirmed) return;

    await runOperation(
      {
        title: 'Ürün Rekabet Robotundan Kaldırılıyor',
        description: 'Kural kaydı temizleniyor...',
        mode: 'blocking'
      },
      async () => {
        setSaving(true);
        try {
          const res = await apiPost('/api/state', {
            action: 'delete_price_robot_item',
            robotItemId: item.id
          });
          if (res.ok) {
            await onRefresh();
            notify(res.message || 'Ürün robottan kaldırıldı.', 'success');
            onClose();
          } else {
            notify(res.message || 'Kaldırma başarısız oldu.', 'error');
          }
        } finally {
          setSaving(false);
        }
      }
    );
  };

  // Saf SVG 24 Saatlik Fiyat Grafiği Hesaplamaları
  const svgChart = useMemo(() => {
    const W = 640;
    const H = 220;
    const padL = 58;
    const padR = 18;
    const padT = 18;
    const padB = 30;
    const innerW = W - padL - padR;
    const innerH = H - padT - padB;

    const pts = chartPoints.length > 0
      ? chartPoints
      : [
          {
            timestamp: new Date(Date.now() - 24 * 3600 * 1000).toISOString(),
            myPrice: item.currentPrice,
            buyboxPrice: item.buyboxPrice > 0 ? item.buyboxPrice : null,
            secondSellerPrice: item.secondSellerPrice ?? null,
            reasonCode: 'window_start'
          },
          {
            timestamp: new Date().toISOString(),
            myPrice: item.currentPrice,
            buyboxPrice: item.buyboxPrice > 0 ? item.buyboxPrice : null,
            secondSellerPrice: item.secondSellerPrice ?? null,
            reasonCode: 'current'
          }
        ];

    const allPrices: number[] = [];
    for (const p of pts) {
      if (p.myPrice > 0) allPrices.push(p.myPrice);
      if (p.buyboxPrice && p.buyboxPrice > 0) allPrices.push(p.buyboxPrice);
    }
    if (item.minFloorPrice > 0) allPrices.push(item.minFloorPrice);
    if (item.maxCeilingPrice > 0) allPrices.push(item.maxCeilingPrice);

    const rawMin = allPrices.length > 0 ? Math.min(...allPrices) : 0;
    const rawMax = allPrices.length > 0 ? Math.max(...allPrices) : 100;
    const span = Math.max(10, rawMax - rawMin);
    const yMin = Math.max(0, rawMin - span * 0.12);
    const yMax = rawMax + span * 0.12;

    const tMin = new Date(pts[0].timestamp).getTime();
    const tMax = Math.max(tMin + 1000, new Date(pts[pts.length - 1].timestamp).getTime());

    const toX = (ts: string) =>
      padL + ((new Date(ts).getTime() - tMin) / (tMax - tMin)) * innerW;
    const toY = (val: number) =>
      padT + innerH - ((val - yMin) / Math.max(0.01, yMax - yMin)) * innerH;

    const myCoords = pts.map((p) => ({ x: toX(p.timestamp), y: toY(p.myPrice), raw: p }));
    const bbCoords = pts
      .filter((p) => p.buyboxPrice && p.buyboxPrice > 0)
      .map((p) => ({ x: toX(p.timestamp), y: toY(p.buyboxPrice as number), raw: p }));

    const toPolyline = (arr: { x: number; y: number }[]) =>
      arr.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');

    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => {
      const val = yMin + (yMax - yMin) * ratio;
      return { val, y: toY(val) };
    });

    const floorY = item.minFloorPrice > 0 ? toY(item.minFloorPrice) : null;
    const ceilingY = item.maxCeilingPrice > 0 ? toY(item.maxCeilingPrice) : null;

    return {
      W,
      H,
      padL,
      padR,
      padT,
      padB,
      myCoords,
      bbCoords,
      myPolyline: toPolyline(myCoords),
      bbPolyline: toPolyline(bbCoords),
      yTicks,
      floorY,
      ceilingY
    };
  }, [chartPoints, item.currentPrice, item.buyboxPrice, item.secondSellerPrice, item.minFloorPrice, item.maxCeilingPrice]);

  const activePoint =
    hoveredPointIdx !== null && svgChart.myCoords[hoveredPointIdx]
      ? svgChart.myCoords[hoveredPointIdx].raw
      : svgChart.myCoords[svgChart.myCoords.length - 1]?.raw || null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white rounded-t-2xl sm:rounded-2xl border border-slate-200 shadow-2xl max-w-4xl w-full overflow-hidden flex flex-col max-h-[92dvh]">
        {/* Üst Başlık */}
        <div className="p-4 sm:p-5 bg-slate-900 text-white flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            {product?.images?.[0] ? (
              <img
                src={product.images[0]}
                alt={item.productTitle}
                className="w-12 h-12 rounded-xl object-cover border border-slate-700 bg-white shrink-0"
              />
            ) : (
              <div className="w-12 h-12 rounded-xl bg-slate-800 border border-slate-700 flex items-center justify-center shrink-0">
                <Store className="w-5 h-5 text-slate-400" />
              </div>
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-extrabold uppercase ${
                    item.marketplace === 'trendyol'
                      ? 'bg-orange-500/20 text-orange-300 border border-orange-400/30'
                      : 'bg-amber-500/20 text-amber-300 border border-amber-400/30'
                  }`}
                >
                  {item.marketplace === 'trendyol' ? 'Trendyol' : 'Hepsiburada'}
                </span>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                    !item.isActive
                      ? 'bg-slate-700 text-slate-300'
                      : derivedError
                      ? 'bg-rose-500/20 text-rose-200 border border-rose-400/40'
                      : 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40'
                  }`}
                >
                  {!item.isActive ? 'Pasif' : derivedError ? 'Hatalı' : 'Aktif'}
                </span>
                <span className="text-[11px] font-mono text-slate-400 truncate">
                  {item.stockCode}
                  {item.marketplaceSkuOrUrl && item.marketplaceSkuOrUrl !== item.stockCode
                    ? ` • ${item.marketplaceSkuOrUrl}`
                    : ''}
                </span>
              </div>
              <h3 className="text-sm sm:text-base font-bold text-white mt-1 line-clamp-1">
                {item.productTitle}
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            className="p-2 rounded-lg hover:bg-slate-800 text-slate-300 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 4'lü KPI Şeridi */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 p-4 bg-slate-50 border-b border-slate-200 shrink-0">
          <div className="bg-white rounded-xl border border-slate-200 p-3">
            <div className="text-[10px] font-bold text-slate-500 uppercase">Buybox Sırası</div>
            <div className="text-base font-black text-slate-900 mt-0.5 tabular-nums">
              {item.buyboxRank}. Sıra
            </div>
            <div className="text-[11px] font-semibold mt-0.5">
              {item.buyboxRank === 1 ? (
                <span className="text-emerald-700">
                  {item.hasMultipleSellers ? 'Buybox Sizde' : 'Tek Satıcı'}
                </span>
              ) : buyboxGap > 0 ? (
                <span className="text-amber-700">Buybox&apos;a {formatTl(buyboxGap)}</span>
              ) : (
                <span className="text-slate-500">Takip ediliyor</span>
              )}
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-3">
            <div className="text-[10px] font-bold text-slate-500 uppercase">Mevcut Fiyatımız</div>
            <div className="text-base font-black text-blue-700 mt-0.5 font-mono tabular-nums">
              {formatTl(item.currentPrice)}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Net Stok: <strong className="text-slate-700">{netStock ?? '—'}</strong> adet
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-3">
            <div className="text-[10px] font-bold text-slate-500 uppercase">Rakip Buybox</div>
            <div className="text-base font-black text-amber-700 mt-0.5 font-mono tabular-nums">
              {item.buyboxPrice > 0 ? formatTl(item.buyboxPrice) : '—'}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5 truncate">
              {item.competitorStore || 'Tek satıcı / bilgi yok'}
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-3">
            <div className="text-[10px] font-bold text-slate-500 uppercase">Dip / Tavan Sınırı</div>
            <div className="text-xs font-bold mt-1 font-mono tabular-nums">
              <span className="text-rose-600">{formatTl(item.minFloorPrice)}</span>
              <span className="text-slate-400"> / </span>
              <span className="text-emerald-700">{formatTl(item.maxCeilingPrice)}</span>
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5 truncate">
              Son kontrol: {formatTrDateTime(item.lastCheckedAt)}
            </div>
          </div>
        </div>

        {/* 3 Sekme Çubuğu */}
        <div
          role="tablist"
          aria-label="Rekabet Robotu Ürün Detay Sekmeleri"
          className="flex items-center gap-1 px-4 pt-3 bg-white border-b border-slate-200 shrink-0"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'ranking'}
            onClick={() => setActiveTab('ranking')}
            className={`px-4 py-2.5 text-xs font-bold rounded-t-lg border-b-2 flex items-center gap-1.5 transition cursor-pointer ${
              activeTab === 'ranking'
                ? 'border-blue-600 text-blue-700 bg-blue-50/50'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <Trophy className="w-3.5 h-3.5" />
            Sıralama
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'settings'}
            onClick={() => setActiveTab('settings')}
            className={`px-4 py-2.5 text-xs font-bold rounded-t-lg border-b-2 flex items-center gap-1.5 transition cursor-pointer ${
              activeTab === 'settings'
                ? 'border-blue-600 text-blue-700 bg-blue-50/50'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Ayarlar
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'history'}
            onClick={() => setActiveTab('history')}
            className={`px-4 py-2.5 text-xs font-bold rounded-t-lg border-b-2 flex items-center gap-1.5 transition cursor-pointer ${
              activeTab === 'history'
                ? 'border-blue-600 text-blue-700 bg-blue-50/50'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            Geçmiş &amp; 24 Saat Grafik
          </button>
        </div>

        {/* Sekme İçeriği */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-4">
          {/* SEKME 1: SIRALAMA */}
          {activeTab === 'ranking' && (
            <div className="space-y-4">
              {derivedError && (
                <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 flex items-start gap-2.5 text-xs text-rose-800">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold text-rose-900">Robot Çalışma Uyarısı</div>
                    <p className="mt-0.5">{derivedError}</p>
                  </div>
                </div>
              )}

              {item.lockReason && item.lockReason !== 'none' && (
                <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-900">
                  <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold">Aktif Koruma Kilidi</div>
                    <p className="mt-0.5">{formatReason(item.lockReason, item.lockReason)}</p>
                  </div>
                </div>
              )}

              {/* En Düşük / Ortalama / En Yüksek Piyasa Barı */}
              <div className="grid grid-cols-3 gap-2.5">
                <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200">
                  <div className="text-[10px] font-bold text-emerald-700 uppercase">En Düşük</div>
                  <div className="text-sm font-black text-emerald-900 font-mono tabular-nums mt-0.5">
                    {formatTl(rankingSummary.minP)}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[10px] font-bold text-slate-600 uppercase">Ortalama</div>
                  <div className="text-sm font-black text-slate-900 font-mono tabular-nums mt-0.5">
                    {formatTl(rankingSummary.avgP)}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-indigo-50/70 border border-indigo-200">
                  <div className="text-[10px] font-bold text-indigo-700 uppercase">En Yüksek</div>
                  <div className="text-sm font-black text-indigo-900 font-mono tabular-nums mt-0.5">
                    {formatTl(rankingSummary.maxP)}
                  </div>
                </div>
              </div>

              {/* Satıcı Sıralaması Listesi */}
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-600 uppercase">
                  İlandaki Bilinen Fiyat Sıralaması
                </div>
                <div className="divide-y divide-slate-100">
                  {rankingSummary.offers.map((offer, idx) => (
                    <div
                      key={`${offer.rank}-${offer.label}-${idx}`}
                      className={`px-4 py-3 flex items-center justify-between gap-3 ${
                        offer.isMe ? 'bg-blue-50/60' : 'bg-white'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`w-7 h-7 rounded-full text-xs font-black flex items-center justify-center shrink-0 ${
                            idx === 0
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {idx + 1}
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-bold text-slate-900 truncate">
                              {offer.label}
                            </span>
                            {offer.isMe && (
                              <span className="px-1.5 py-0.5 rounded bg-blue-600 text-white text-[10px] font-bold">
                                SİZ
                              </span>
                            )}
                            {offer.isExcluded && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 text-[10px] font-bold">
                                Rekabet Dışı
                              </span>
                            )}
                          </div>
                          {offer.meta && (
                            <div className="text-[11px] text-slate-500 mt-0.5">{offer.meta}</div>
                          )}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-sm font-black font-mono tabular-nums text-slate-900">
                          {formatTl(offer.price)}
                        </div>
                        {idx > 0 && rankingSummary.offers[0] && (
                          <div className="text-[10px] font-semibold text-amber-700">
                            +{formatTl(offer.price - rankingSummary.offers[0].price)}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* SEKME 2: AYARLAR */}
          {activeTab === 'settings' && (
            <div className="space-y-4 text-xs">
              {/* Değişim Türü & Adım Miktarı */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                <div>
                  <label className="block font-bold text-slate-700 mb-1.5">Değişim Türü</label>
                  <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-white border border-slate-200">
                    <button
                      type="button"
                      onClick={() => setStepType('tl')}
                      className={`py-2 rounded-md text-xs font-bold transition cursor-pointer ${
                        stepType === 'tl'
                          ? 'bg-blue-600 text-white shadow-xs'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      Fiyat (₺)
                    </button>
                    <button
                      type="button"
                      onClick={() => setStepType('percent')}
                      className={`py-2 rounded-md text-xs font-bold transition cursor-pointer ${
                        stepType === 'percent'
                          ? 'bg-blue-600 text-white shadow-xs'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      Yüzde (%)
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1.5">
                    {stepType === 'percent' ? 'Adım Oranı (%)' : 'Adım Tutarı (₺)'}
                  </label>
                  <input
                    type="number"
                    min={0.1}
                    step={stepType === 'percent' ? 0.5 : 0.5}
                    value={stepAmount}
                    onChange={(e) => setStepAmount(Number(e.target.value))}
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white font-mono"
                  />
                  <p className="text-[11px] text-slate-500 mt-1">
                    {stepType === 'percent'
                      ? `Rakibin %${stepAmount} altına iner.`
                      : `Rakibin ${stepAmount.toFixed(2)} ₺ altına iner.`}
                  </p>
                </div>
              </div>

              {/* Dip & Tavan Fiyat Koridoru */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    En Düşük (Dip / Zarar Sınırı) Fiyat (₺)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={0.5}
                    value={minFloorPrice}
                    onChange={(e) => setMinFloorPrice(Number(e.target.value))}
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    En Yüksek (Tavan) Fiyat (₺)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={0.5}
                    value={maxCeilingPrice}
                    onChange={(e) => setMaxCeilingPrice(Number(e.target.value))}
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white font-mono"
                  />
                </div>
              </div>

              {/* Stoğa Göre Rekabet Et */}
              <div className="p-3.5 rounded-xl border border-slate-200 bg-white space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="font-bold text-slate-900">Stoğa Göre Rekabet Et</div>
                    <div className="text-[11px] text-slate-500">
                      Net stok belirlenen adede veya altına düştüğünde robot fiyat kırmayı otomatik durdurur.
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={stockGuardEnabled}
                    onClick={() => setStockGuardEnabled((v) => !v)}
                    className={`w-11 h-6 rounded-full transition relative cursor-pointer shrink-0 ${
                      stockGuardEnabled ? 'bg-blue-600' : 'bg-slate-300'
                    }`}
                  >
                    <span
                      className={`block w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                        stockGuardEnabled ? 'translate-x-5.5' : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </div>
                {stockGuardEnabled && (
                  <div className="flex items-center gap-2 pt-1">
                    <label className="text-[11px] font-semibold text-slate-700">
                      Kritik Stok Eşiği (Adet):
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={10000}
                      value={stopUndercutBelowStock}
                      onChange={(e) => setStopUndercutBelowStock(Math.max(1, Number(e.target.value)))}
                      className="w-24 px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                    />
                    <span className="text-[11px] text-slate-500">
                      (Stok ≤ {stopUndercutBelowStock} ise indirim durur)
                    </span>
                  </div>
                )}
              </div>

              {/* Hariç Tutulan Mağazalar Chip UI */}
              <div className="p-3.5 rounded-xl border border-slate-200 bg-white space-y-2.5">
                <div>
                  <div className="font-bold text-slate-900">Hariç Tutulan Mağazalar (Rekabet Dışı)</div>
                  <div className="text-[11px] text-slate-500">
                    Markanın resmi mağazası veya rekabete girmek istemediğiniz satıcı adlarını ekleyin.
                  </div>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newStoreInput}
                    onChange={(e) => setNewStoreInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddExcludedStore();
                      }
                    }}
                    placeholder="Örn: Marka Resmi Mağazası"
                    className="flex-1 px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                  <button
                    type="button"
                    onClick={handleAddExcludedStore}
                    className="px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Ekle
                  </button>
                </div>
                {excludedStores.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {excludedStores.map((store) => (
                      <span
                        key={store}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100 border border-slate-300 text-[11px] font-semibold text-slate-800"
                      >
                        {store}
                        <button
                          type="button"
                          onClick={() =>
                            setExcludedStores((prev) => prev.filter((s) => s !== store))
                          }
                          className="text-slate-500 hover:text-rose-600 cursor-pointer"
                          aria-label={`${store} kaldır`}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* 4 Akıllı Strateji Toggle Anahtarı */}
              <div className="p-3.5 rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
                {[
                  {
                    label: "Buybox'ı Al ve Koru (Rakibin Altına İn)",
                    desc: 'Kapalıysa rakibin altına inmek yerine fiyatını eşitler.',
                    checked: winBuyboxMode,
                    onChange: () => setWinBuyboxMode((v) => !v)
                  },
                  {
                    label: 'Rakip Yoksa veya Pahalıysa Fiyatı Yukarı Çek (+Kâr)',
                    desc: 'Buybox sizdeyken 2. satıcı pahalıysa veya tek satıcıysanız fiyatı kademeli yukarı taşır.',
                    checked: enableUpRepricing,
                    onChange: () => setEnableUpRepricing((v) => !v)
                  },
                  {
                    label: 'Kargo Barem Ölü Bölge (199,90 / 349,90 ₺) Koruması',
                    desc: 'Daha düşük barem kargosuyla daha fazla net kâr bırakan 199,90 / 349,90 ₺ avantajını korur.',
                    checked: respectBaremDeadzone,
                    onChange: () => setRespectBaremDeadzone((v) => !v)
                  },
                  {
                    label: 'Maliyetten Otomatik Zarar Sınırı Hesapla',
                    desc: 'KDV farkı, %1 stopaj, komisyon ve kargo baremine göre gerçek zarar sınırını otomatik uygular.',
                    checked: autoFloorFromCost,
                    onChange: () => setAutoFloorFromCost((v) => !v)
                  }
                ].map((opt) => (
                  <div key={opt.label} className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                    <div>
                      <div className="font-bold text-slate-900">{opt.label}</div>
                      <div className="text-[11px] text-slate-500">{opt.desc}</div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={opt.checked}
                      onClick={opt.onChange}
                      className={`w-11 h-6 rounded-full transition relative cursor-pointer shrink-0 ${
                        opt.checked ? 'bg-blue-600' : 'bg-slate-300'
                      }`}
                    >
                      <span
                        className={`block w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                          opt.checked ? 'translate-x-5.5' : 'translate-x-0.5'
                        }`}
                      />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* SEKME 3: GEÇMİŞ & 24 SAATLİK SAF SVG FİYAT GRAFİĞİ */}
          {activeTab === 'history' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl border border-slate-200 bg-white space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                      <TrendingUp className="w-4 h-4 text-blue-600" />
                      Son 24 Saat Fiyat Hareketi (Sizin Fiyatınız vs Rakip Buybox)
                    </h4>
                    <div className="flex flex-wrap items-center gap-3 mt-1 text-[11px] text-slate-600">
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-full bg-blue-600" /> Sizin Fiyatınız
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-full bg-amber-500" /> Rakip Buybox
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-3 h-0.5 bg-rose-500 border-b border-dashed border-rose-500" /> Dip
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-3 h-0.5 bg-emerald-600 border-b border-dashed border-emerald-600" /> Tavan
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadHistory()}
                    disabled={eventsLoading}
                    className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${eventsLoading ? 'animate-spin' : ''}`} />
                    Yenile
                  </button>
                </div>

                {/* Seçili / Hover Nokta Bilgi Bandı */}
                {activePoint && (
                  <div className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-mono text-slate-600">
                      {formatTrDateTime(activePoint.timestamp)}
                    </span>
                    <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
                      <span className="font-bold text-blue-700">
                        Biz: {formatTl(activePoint.myPrice)}
                      </span>
                      <span className="font-bold text-amber-700">
                        Buybox: {formatTl(activePoint.buyboxPrice)}
                      </span>
                      {activePoint.reasonCode !== 'window_start' &&
                        activePoint.reasonCode !== 'current' && (
                          <span className="font-sans font-semibold text-slate-700">
                            ({formatReason(activePoint.reasonCode)})
                          </span>
                        )}
                    </div>
                  </div>
                )}

                {/* Responsive Saf SVG Çizgi Grafik */}
                <div className="w-full overflow-x-auto">
                  <svg
                    viewBox={`0 0 ${svgChart.W} ${svgChart.H}`}
                    className="w-full h-auto min-w-[320px] select-none"
                    role="img"
                    aria-label="Son 24 saatlik fiyat rekabet grafiği"
                  >
                    {/* Y Ekseni Kılavuz Çizgileri */}
                    {svgChart.yTicks.map((t, idx) => (
                      <g key={idx}>
                        <line
                          x1={svgChart.padL}
                          x2={svgChart.W - svgChart.padR}
                          y1={t.y}
                          y2={t.y}
                          stroke="#e2e8f0"
                          strokeWidth="1"
                        />
                        <text
                          x={svgChart.padL - 8}
                          y={t.y + 3}
                          textAnchor="end"
                          fontSize="10"
                          fill="#64748b"
                          fontFamily="ui-monospace, SFMono-Regular, monospace"
                        >
                          {t.val.toFixed(0)}₺
                        </text>
                      </g>
                    ))}

                    {/* Tavan & Dip Sınır Çizgileri */}
                    {svgChart.ceilingY !== null && (
                      <line
                        x1={svgChart.padL}
                        x2={svgChart.W - svgChart.padR}
                        y1={svgChart.ceilingY}
                        y2={svgChart.ceilingY}
                        stroke="#059669"
                        strokeWidth="1.2"
                        strokeDasharray="4 4"
                      />
                    )}
                    {svgChart.floorY !== null && (
                      <line
                        x1={svgChart.padL}
                        x2={svgChart.W - svgChart.padR}
                        y1={svgChart.floorY}
                        y2={svgChart.floorY}
                        stroke="#e11d48"
                        strokeWidth="1.2"
                        strokeDasharray="4 4"
                      />
                    )}

                    {/* Rakip Buybox Çizgisi */}
                    {svgChart.bbCoords.length > 1 && (
                      <polyline
                        fill="none"
                        stroke="#f59e0b"
                        strokeWidth="2"
                        strokeDasharray="5 3"
                        points={svgChart.bbPolyline}
                      />
                    )}

                    {/* Sizin Fiyatınız Çizgisi */}
                    {svgChart.myCoords.length > 1 && (
                      <polyline
                        fill="none"
                        stroke="#2563eb"
                        strokeWidth="2.5"
                        points={svgChart.myPolyline}
                      />
                    )}

                    {/* Etkileşimli Noktalar */}
                    {svgChart.myCoords.map((pt, idx) => (
                      <circle
                        key={idx}
                        cx={pt.x}
                        cy={pt.y}
                        r={hoveredPointIdx === idx ? 5.5 : 3.5}
                        fill="#2563eb"
                        stroke="#ffffff"
                        strokeWidth="1.5"
                        className="cursor-pointer"
                        onMouseEnter={() => setHoveredPointIdx(idx)}
                        onClick={() => setHoveredPointIdx(idx)}
                      />
                    ))}

                    {/* X Ekseni Zaman Etiketleri */}
                    {[
                      { label: '-24s', ratio: 0 },
                      { label: '-18s', ratio: 0.25 },
                      { label: '-12s', ratio: 0.5 },
                      { label: '-6s', ratio: 0.75 },
                      { label: 'Şimdi', ratio: 1 }
                    ].map((xTick) => (
                      <text
                        key={xTick.label}
                        x={svgChart.padL + (svgChart.W - svgChart.padL - svgChart.padR) * xTick.ratio}
                        y={svgChart.H - 8}
                        textAnchor={
                          xTick.ratio === 0 ? 'start' : xTick.ratio === 1 ? 'end' : 'middle'
                        }
                        fontSize="10"
                        fill="#64748b"
                      >
                        {xTick.label}
                      </text>
                    ))}
                  </svg>
                </div>
              </div>

              {/* Zaman Damgalı Olay Geçmişi */}
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-600 uppercase">
                  İşlem Geçmişi ({events.length} Kayıt)
                </div>
                {eventsLoading ? (
                  <div className="p-6 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Fiyat geçmişi yükleniyor...
                  </div>
                ) : events.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    Bu ürün için henüz kayıtlı bir fiyat veya sıra değişimi olayı bulunmuyor.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
                    {events.map((ev) => (
                      <div key={ev.id} className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                        <div className="space-y-0.5">
                          <div className="font-bold text-slate-900">
                            {formatReason(ev.reasonCode)}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {formatTrDateTime(ev.createdAt)}
                            {ev.buyboxPrice != null && ev.buyboxPrice > 0
                              ? ` • Rakip Buybox: ${formatTl(ev.buyboxPrice)}`
                              : ''}
                            {ev.oldRank != null && ev.newRank != null && ev.oldRank !== ev.newRank
                              ? ` • Sıra: ${ev.oldRank} → ${ev.newRank}`
                              : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 font-mono tabular-nums shrink-0">
                          <span className="text-slate-500">{formatTl(ev.oldPrice)}</span>
                          <span className="text-slate-400">→</span>
                          <span
                            className={`font-extrabold ${
                              ev.newPrice > ev.oldPrice
                                ? 'text-emerald-700'
                                : ev.newPrice < ev.oldPrice
                                ? 'text-blue-700'
                                : 'text-slate-700'
                            }`}
                          >
                            {formatTl(ev.newPrice)}
                          </span>
                          {ev.expectedNetProfitTl != null && (
                            <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                              Net: {ev.expectedNetProfitTl >= 0 ? '+' : ''}
                              {ev.expectedNetProfitTl.toFixed(2)} ₺
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Alt Aksiyon Çubuğu */}
        <div className="p-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0 pb-safe">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleToggleActive}
              disabled={saving}
              className="min-h-[38px] px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {item.isActive ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              {item.isActive ? 'Duraklat' : 'Etkinleştir'}
            </button>
            <button
              type="button"
              onClick={handleDelete}
              disabled={saving}
              className="min-h-[38px] px-3.5 py-2 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Kaldır
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[38px] px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold cursor-pointer"
            >
              Kapat
            </button>
            {activeTab === 'settings' && (
              <button
                type="button"
                onClick={handleSaveSettings}
                disabled={saving}
                className="min-h-[38px] px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                Ayarları Kaydet
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
