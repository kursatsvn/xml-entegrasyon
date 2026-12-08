-- =============================================================================
-- SOPYO ENTERPRISE — FAZ 14: KATEGORİ ÇOK SATANLAR FİYAT BANDI (P25/P50/P75)
-- VE TEKİL BARKODLU XML SATICILARI İÇİN "XML FIRSAT RADARI" (dHash + halfvec 512)
-- Mevcut Supabase 500 MB kotasına tam uyumlu, idempotent DDL.
-- =============================================================================

-- 1. pgvector eklentisini extensions şemasında etkinleştir
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;

-- 2. Paylaşımlı Kategori Çok Satanlar Fiyat Bandı (P25 / Medyan P50 / P75)
CREATE TABLE IF NOT EXISTS public.shared_category_bestsellers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  marketplace TEXT NOT NULL CHECK (marketplace IN ('Trendyol', 'Hepsiburada')),
  category_id TEXT NOT NULL,
  category_name TEXT NOT NULL,
  sample_size INTEGER NOT NULL DEFAULT 0,
  p25_price NUMERIC(10,2) NOT NULL DEFAULT 0,
  p50_median_price NUMERIC(10,2) NOT NULL DEFAULT 0,
  p75_price NUMERIC(10,2) NOT NULL DEFAULT 0,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (marketplace, category_id)
);

ALTER TABLE public.shared_category_bestsellers ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'shared_category_bestsellers' AND policyname = 'category_bestsellers_read_auth'
  ) THEN
    CREATE POLICY category_bestsellers_read_auth ON public.shared_category_bestsellers
      FOR SELECT TO authenticated
      USING (true);
  END IF;
END;
$$;

-- 3. Paylaşımlı Çok Satan Ürünler Havuzu (64-bit dHash + halfvec(512) HNSW)
CREATE TABLE IF NOT EXISTS public.shared_bestseller_products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  marketplace TEXT NOT NULL CHECK (marketplace IN ('Trendyol', 'Hepsiburada')),
  category_id TEXT NOT NULL,
  external_product_key TEXT NOT NULL,
  bestseller_rank INTEGER NOT NULL DEFAULT 1,
  title TEXT NOT NULL,
  normalized_match_text TEXT NOT NULL,
  effective_price NUMERIC(10,2) NOT NULL,
  rating_score NUMERIC(3,2),
  review_count_bucket TEXT NOT NULL DEFAULT '10_100',
  image_dhash BIGINT,
  semantic_embedding extensions.halfvec(512),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (marketplace, external_product_key)
);

CREATE INDEX IF NOT EXISTS idx_bestseller_cat_dhash
  ON public.shared_bestseller_products (marketplace, category_id, image_dhash);

CREATE INDEX IF NOT EXISTS idx_bestseller_hnsw
  ON public.shared_bestseller_products
  USING hnsw (semantic_embedding extensions.halfvec_cosine_ops)
  WITH (m = 16, ef_construction = 64);

ALTER TABLE public.shared_bestseller_products ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'shared_bestseller_products' AND policyname = 'bestseller_products_read_auth'
  ) THEN
    CREATE POLICY bestseller_products_read_auth ON public.shared_bestseller_products
      FOR SELECT TO authenticated
      USING (true);
  END IF;
END;
$$;

-- 4. Kiracıya Özel Keşfedilen XML Fırsatları (RLS Korumalı)
CREATE TABLE IF NOT EXISTS public.tenant_xml_opportunities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  marketplace TEXT NOT NULL CHECK (marketplace IN ('Trendyol', 'Hepsiburada')),
  matched_bestseller_id UUID REFERENCES public.shared_bestseller_products(id) ON DELETE SET NULL,
  match_method TEXT NOT NULL CHECK (match_method IN ('exact_image_dhash', 'semantic_vector', 'category_band', 'hybrid_both')),
  similarity_score NUMERIC(5,4) NOT NULL DEFAULT 0,
  our_floor_price NUMERIC(10,2) NOT NULL,
  recommended_sale_price NUMERIC(10,2) NOT NULL,
  competitor_effective_price NUMERIC(10,2) NOT NULL,
  expected_net_profit_tl NUMERIC(10,2) NOT NULL,
  expected_margin_pct NUMERIC(5,2) NOT NULL,
  opportunity_score INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'applied', 'dismissed')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, product_id, marketplace)
);

CREATE INDEX IF NOT EXISTS idx_xml_opportunities_tenant_score
  ON public.tenant_xml_opportunities (tenant_id, marketplace, opportunity_score DESC);

ALTER TABLE public.tenant_xml_opportunities ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'tenant_xml_opportunities' AND policyname = 'xml_opportunities_tenant_isolation'
  ) THEN
    CREATE POLICY xml_opportunities_tenant_isolation ON public.tenant_xml_opportunities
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
