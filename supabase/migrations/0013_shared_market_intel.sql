-- =============================================================================
-- SOPYO ENTERPRISE — FAZ 13: PAYLAŞIMLI VİTRİN KAMPANYA, KUPON VE EFEKTİF FİYAT
-- ÖNBELLEĞİ (Zero-VPS / Mevcut Supabase 500 MB & Vercel Serverless Uyumlu)
-- =============================================================================

-- 1. Kiracıdan Bağımsız Paylaşımlı Vitrin İstihbarat Önbelleği (Sıfır PII / KVKK Uyumlu)
CREATE TABLE IF NOT EXISTS public.shared_market_intel (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  marketplace TEXT NOT NULL CHECK (marketplace IN ('Trendyol', 'Hepsiburada')),
  external_product_key TEXT NOT NULL,
  category_id TEXT,
  product_url TEXT,
  list_price NUMERIC(10,2),
  effective_price NUMERIC(10,2),
  coupon_amount NUMERIC(10,2) NOT NULL DEFAULT 0,
  coupon_min_spend NUMERIC(10,2),
  basket_discount_pct NUMERIC(5,2) NOT NULL DEFAULT 0,
  multi_buy_offer TEXT,
  has_flash_badge BOOLEAN NOT NULL DEFAULT false,
  has_free_shipping_badge BOOLEAN NOT NULL DEFAULT false,
  low_stock_signal INTEGER,
  fetch_status TEXT NOT NULL DEFAULT 'ok'
    CHECK (fetch_status IN ('ok', 'skipped_waf', 'not_found', 'stale')),
  locked_until TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '60 minutes'),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (marketplace, external_product_key)
);

CREATE INDEX IF NOT EXISTS idx_shared_intel_cat_price
  ON public.shared_market_intel (marketplace, category_id, effective_price);

CREATE INDEX IF NOT EXISTS idx_shared_intel_expires
  ON public.shared_market_intel (expires_at);

ALTER TABLE public.shared_market_intel ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'shared_market_intel' AND policyname = 'shared_intel_read_auth'
  ) THEN
    CREATE POLICY shared_intel_read_auth ON public.shared_market_intel
      FOR SELECT TO authenticated
      USING (true);
  END IF;
END;
$$;

-- 2. 7 Günden Eski Bayat Vitrin Önbelleğini Otomatik Temizleme (500 MB Kota Koruması)
CREATE OR REPLACE FUNCTION public.prune_stale_shared_market_intel()
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_deleted INT := 0;
BEGIN
  DELETE FROM public.shared_market_intel
  WHERE expires_at < now() - interval '7 days';
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.prune_stale_shared_market_intel() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prune_stale_shared_market_intel() TO service_role;

DO $$
DECLARE
  v_job_id BIGINT;
BEGIN
  FOR v_job_id IN
    SELECT jobid FROM cron.job WHERE jobname = 'sopyo-prune-shared-intel'
  LOOP
    PERFORM cron.unschedule(v_job_id);
  END LOOP;
END;
$$;

SELECT cron.schedule(
  'sopyo-prune-shared-intel',
  '30 1 * * *',
  $$SELECT public.prune_stale_shared_market_intel();$$
);
