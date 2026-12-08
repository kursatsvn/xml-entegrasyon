-- =============================================================================
-- SOPYO ENTERPRISE — FAZ 12: RESMİ API OTONOM BUYBOX TAKİBİ, KAMPANYA KİLİDİ,
-- SMART UP-REPRICING VE DEĞİŞİM-ODAKLI (STATE-CHANGE-ONLY) OLAY TABLOSU
-- Mevcut Supabase 500 MB kotasına tam uyumlu, idempotent DDL.
-- =============================================================================

-- 1. Mevcut public.price_robot_items tablosunun geriye dönük uyumlu genişletilmesi
ALTER TABLE public.price_robot_items
  ADD COLUMN IF NOT EXISTS strategy_mode TEXT NOT NULL DEFAULT 'win_buybox'
    CHECK (strategy_mode IN ('win_buybox', 'match_buybox', 'stay_above', 'profit_guard_only', 'category_band')),
  ADD COLUMN IF NOT EXISTS enable_up_repricing BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS respect_barem_deadzone BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS auto_floor_from_cost BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS poll_tier TEXT NOT NULL DEFAULT 'warm_60m'
    CHECK (poll_tier IN ('hot_15m', 'warm_60m', 'cold_6h')),
  ADD COLUMN IF NOT EXISTS has_multiple_sellers BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS second_seller_price NUMERIC(10,2),
  ADD COLUMN IF NOT EXISTS third_seller_price NUMERIC(10,2),
  ADD COLUMN IF NOT EXISTS competitor_rating NUMERIC(4,2),
  ADD COLUMN IF NOT EXISTS competitor_dispatch_days INTEGER,
  ADD COLUMN IF NOT EXISTS campaign_locked BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS lock_reason TEXT NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS consecutive_undercut_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cooldown_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_pushed_payload_hash TEXT,
  ADD COLUMN IF NOT EXISTS last_price_changed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS brand_authorized_confirmed BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_price_robot_poll
  ON public.price_robot_items (tenant_id, is_active, marketplace, poll_tier);

-- 2. Değişim-Odaklı (State-Change-Only) Fiyat Olayları Tablosu (14 gün otomatik temizlik)
CREATE TABLE IF NOT EXISTS public.price_change_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  robot_item_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  marketplace TEXT NOT NULL CHECK (marketplace IN ('trendyol', 'hepsiburada')),
  old_price NUMERIC(10,2) NOT NULL,
  new_price NUMERIC(10,2) NOT NULL,
  buybox_price NUMERIC(10,2),
  second_seller_price NUMERIC(10,2),
  old_rank INTEGER,
  new_rank INTEGER,
  expected_net_profit_tl NUMERIC(10,2),
  reason_code TEXT NOT NULL,
  remote_batch_id TEXT,
  status TEXT NOT NULL DEFAULT 'applied' CHECK (status IN ('applied', 'skipped', 'failed')),
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_price_events_tenant_created
  ON public.price_change_events (tenant_id, created_at DESC);

ALTER TABLE public.price_change_events ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'price_change_events' AND policyname = 'price_events_tenant_isolation'
  ) THEN
    CREATE POLICY price_events_tenant_isolation ON public.price_change_events
      FOR ALL TO authenticated
      USING (
        tenant_id = (SELECT private.current_user_tenant_id())
        OR (SELECT private.current_user_role()) = 'super_admin'
      )
      WITH CHECK (
        tenant_id = (SELECT private.current_user_tenant_id())
        OR (SELECT private.current_user_role()) = 'super_admin'
      );
  END IF;
END;
$$;

-- 3. 14 Günlük Otomatik Temizleme Fonksiyonu & Gece 04:15 pg_cron Bakımı
CREATE OR REPLACE FUNCTION public.prune_old_price_change_events()
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_deleted INT := 0;
BEGIN
  DELETE FROM public.price_change_events
  WHERE created_at < now() - interval '14 days';
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.prune_old_price_change_events() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prune_old_price_change_events() TO service_role;

DO $$
DECLARE
  v_job_id BIGINT;
BEGIN
  FOR v_job_id IN
    SELECT jobid FROM cron.job WHERE jobname = 'sopyo-prune-price-events'
  LOOP
    PERFORM cron.unschedule(v_job_id);
  END LOOP;
END;
$$;

SELECT cron.schedule(
  'sopyo-prune-price-events',
  '15 1 * * *',
  $$SELECT public.prune_old_price_change_events();$$
);
