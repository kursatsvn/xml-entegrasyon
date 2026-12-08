import { NextRequest, NextResponse } from 'next/server';
import { listTenantsAndUsersAsync, readTenantDbAsync } from '@/lib/store';
import { resolveAuthenticatedContext } from '@/lib/auth-server';
import { createSupabaseServerClient } from '@/lib/supabase';
import { PriceChangeEventItem } from '@/types/sopyo';

export const dynamic = 'force-dynamic';

export interface RepricingChartPoint {
  timestamp: string;
  myPrice: number;
  buyboxPrice: number | null;
  secondSellerPrice: number | null;
  reasonCode: string;
}

export async function GET(req: NextRequest) {
  try {
    const directory = await listTenantsAndUsersAsync();
    const auth = await resolveAuthenticatedContext(directory);
    if (!auth) {
      return NextResponse.json(
        { ok: false, message: 'Oturum gerekli. Lütfen giriş yapın.' },
        { status: 401 }
      );
    }

    const robotItemId = (req.nextUrl.searchParams.get('robotItemId') || '').trim();
    if (!robotItemId) {
      return NextResponse.json(
        { ok: false, message: 'robotItemId parametresi zorunludur.' },
        { status: 400 }
      );
    }

    const rawHours = Number(req.nextUrl.searchParams.get('hours') || 24);
    const hours = Number.isFinite(rawHours) ? Math.min(336, Math.max(1, Math.round(rawHours))) : 24;
    const cutoffIso = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();

    const db = await readTenantDbAsync(auth.tenantId, { skipProducts: true });
    const robotItem = db.priceRobotItems.find(
      (item) => item.id === robotItemId && item.tenantId === auth.tenantId
    );
    if (!robotItem) {
      return NextResponse.json(
        { ok: false, message: 'İstenen rekabet robotu kuralı bulunamadı.' },
        { status: 404 }
      );
    }

    const events: PriceChangeEventItem[] = [];
    const supabase = createSupabaseServerClient();
    if (supabase) {
      const { data, error } = await supabase
        .from('price_change_events')
        .select('*')
        .eq('tenant_id', auth.tenantId)
        .eq('robot_item_id', robotItemId)
        .order('created_at', { ascending: false })
        .limit(100);

      if (error) {
        console.error('[api/repricing/events supabase error]', error);
      } else {
        for (const row of data || []) {
          events.push({
            id: String(row.id),
            robotItemId: String(row.robot_item_id),
            productId: String(row.product_id),
            marketplace: row.marketplace === 'hepsiburada' ? 'hepsiburada' : 'trendyol',
            oldPrice: Number(row.old_price || 0),
            newPrice: Number(row.new_price || 0),
            buyboxPrice: row.buybox_price != null ? Number(row.buybox_price) : null,
            secondSellerPrice:
              row.second_seller_price != null ? Number(row.second_seller_price) : null,
            oldRank: row.old_rank != null ? Number(row.old_rank) : null,
            newRank: row.new_rank != null ? Number(row.new_rank) : null,
            expectedNetProfitTl:
              row.expected_net_profit_tl != null ? Number(row.expected_net_profit_tl) : null,
            reasonCode: String(row.reason_code || 'no_change'),
            status:
              row.status === 'failed'
                ? 'failed'
                : row.status === 'skipped'
                ? 'skipped'
                : 'applied',
            errorMessage: row.error_message ? String(row.error_message) : null,
            createdAt: String(row.created_at)
          });
        }
      }
    }

    // Son N saatlik zaman sıralı grafik noktaları
    const windowEvents = events
      .filter((ev) => ev.createdAt >= cutoffIso)
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

    const chartPoints: RepricingChartPoint[] = [];
    const nowIso = new Date().toISOString();

    if (windowEvents.length > 0) {
      const first = windowEvents[0];
      chartPoints.push({
        timestamp: cutoffIso,
        myPrice: first.oldPrice > 0 ? first.oldPrice : robotItem.currentPrice,
        buyboxPrice:
          first.buyboxPrice ?? (robotItem.buyboxPrice > 0 ? robotItem.buyboxPrice : null),
        secondSellerPrice: first.secondSellerPrice ?? robotItem.secondSellerPrice ?? null,
        reasonCode: 'window_start'
      });

      for (const ev of windowEvents) {
        chartPoints.push({
          timestamp: ev.createdAt,
          myPrice: ev.newPrice > 0 ? ev.newPrice : ev.oldPrice,
          buyboxPrice: ev.buyboxPrice,
          secondSellerPrice: ev.secondSellerPrice,
          reasonCode: ev.reasonCode
        });
      }

      const last = windowEvents[windowEvents.length - 1];
      if (last.createdAt < nowIso) {
        chartPoints.push({
          timestamp: nowIso,
          myPrice: robotItem.currentPrice > 0 ? robotItem.currentPrice : last.newPrice,
          buyboxPrice: robotItem.buyboxPrice > 0 ? robotItem.buyboxPrice : last.buyboxPrice,
          secondSellerPrice: robotItem.secondSellerPrice ?? last.secondSellerPrice,
          reasonCode: 'current'
        });
      }
    } else {
      // Son 24 saatte fiyat değişikliği yoksa mevcut durumu düz referans çizgisi olarak çiz
      chartPoints.push(
        {
          timestamp: cutoffIso,
          myPrice: robotItem.currentPrice,
          buyboxPrice: robotItem.buyboxPrice > 0 ? robotItem.buyboxPrice : null,
          secondSellerPrice: robotItem.secondSellerPrice ?? null,
          reasonCode: 'window_start'
        },
        {
          timestamp: nowIso,
          myPrice: robotItem.currentPrice,
          buyboxPrice: robotItem.buyboxPrice > 0 ? robotItem.buyboxPrice : null,
          secondSellerPrice: robotItem.secondSellerPrice ?? null,
          reasonCode: 'current'
        }
      );
    }

    return NextResponse.json({
      ok: true,
      robotItemId,
      hours,
      events,
      chartPoints
    });
  } catch (err: any) {
    console.error('[api/repricing/events error]', err);
    return NextResponse.json(
      { ok: false, message: err?.message || 'Fiyat geçmişi alınırken hata oluştu.' },
      { status: 500 }
    );
  }
}
