-- =============================================================================
-- SOPYO ENTERPRISE — FAZ 11: TAM DOĞRULUKLU KÂRLILIK, TABAN FİYAT (P_min),
-- CANLI KOMİSYON ÖĞRENME VE KARGO BAREM ÖLÜ BÖLGE MOTORU
-- Mevcut Supabase 500 MB kotasına tam uyumlu, idempotent DDL.
-- =============================================================================

-- 1. Global Parametrik Pazaryeri Kargo Barem & Hizmet Bedeli Tablosu
CREATE TABLE IF NOT EXISTS public.marketplace_fee_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  marketplace TEXT NOT NULL CHECK (marketplace IN ('Trendyol', 'Hepsiburada')),
  carrier_code TEXT NOT NULL DEFAULT 'default',
  carrier_label TEXT NOT NULL DEFAULT 'Varsayılan Anlaşmalı Kargo',
  effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
  is_active BOOLEAN NOT NULL DEFAULT true,
  barem_tier1_max_price NUMERIC(10,2) NOT NULL,
  barem_tier1_cost_excl_vat NUMERIC(10,2) NOT NULL,
  barem_tier2_max_price NUMERIC(10,2) NOT NULL,
  barem_tier2_cost_excl_vat NUMERIC(10,2) NOT NULL,
  barem_max_desi NUMERIC(6,2) NOT NULL DEFAULT 10.0,
  desi_rates_excl_vat JSONB NOT NULL DEFAULT '{}'::jsonb,
  service_fee_std_excl_vat NUMERIC(10,2) NOT NULL DEFAULT 10.99,
  service_fee_fast_excl_vat NUMERIC(10,2) NOT NULL DEFAULT 4.99,
  withholding_tax_rate NUMERIC(5,4) NOT NULL DEFAULT 0.0100,
  expense_vat_rate NUMERIC(5,4) NOT NULL DEFAULT 0.2000,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (marketplace, carrier_code)
);

ALTER TABLE public.marketplace_fee_schedules ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'marketplace_fee_schedules' AND policyname = 'fee_schedules_read_auth'
  ) THEN
    CREATE POLICY fee_schedules_read_auth ON public.marketplace_fee_schedules
      FOR SELECT TO authenticated
      USING (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'marketplace_fee_schedules' AND policyname = 'fee_schedules_admin_write'
  ) THEN
    CREATE POLICY fee_schedules_admin_write ON public.marketplace_fee_schedules
      FOR ALL TO authenticated
      USING ((SELECT private.current_user_role()) = 'super_admin')
      WITH CHECK ((SELECT private.current_user_role()) = 'super_admin');
  END IF;
END;
$$;

-- Varsayılan Trendyol (TEX / Standart) ve Hepsiburada (HepsiJet / Standart) Kargo Barem Seed Verileri (KDV Hariç)
INSERT INTO public.marketplace_fee_schedules (
  marketplace, carrier_code, carrier_label, is_active,
  barem_tier1_max_price, barem_tier1_cost_excl_vat,
  barem_tier2_max_price, barem_tier2_cost_excl_vat,
  barem_max_desi, desi_rates_excl_vat,
  service_fee_std_excl_vat, service_fee_fast_excl_vat,
  withholding_tax_rate, expense_vat_rate
)
VALUES
  (
    'Trendyol', 'default', 'Trendyol Express / Standart Barem', true,
    200.00, 43.33,
    350.00, 74.16,
    10.0,
    '{"1": 82.50, "2": 89.00, "3": 98.00, "5": 115.00, "10": 152.00, "15": 195.00, "20": 240.00, "30": 320.00}'::jsonb,
    10.99, 4.99,
    0.0100, 0.2000
  ),
  (
    'Hepsiburada', 'default', 'HepsiJet / Anlaşmalı Kargo Barem', true,
    200.00, 44.00,
    350.00, 75.00,
    10.0,
    '{"1": 84.00, "2": 91.00, "3": 100.00, "5": 118.00, "10": 156.00, "15": 198.00, "20": 245.00, "30": 330.00}'::jsonb,
    8.50, 8.50,
    0.0100, 0.2000
  )
ON CONFLICT (marketplace, carrier_code) DO NOTHING;

-- 2. Kiracı Bazlı Ürün Maliyet, Canlı Komisyon & Taban Fiyat Profili Tablosu
CREATE TABLE IF NOT EXISTS public.product_cost_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  marketplace TEXT NOT NULL CHECK (marketplace IN ('Trendyol', 'Hepsiburada')),
  commission_rate NUMERIC(5,2) NOT NULL DEFAULT 21.00,
  commission_source TEXT NOT NULL DEFAULT 'category_default'
    CHECK (commission_source IN ('api', 'settlement', 'category_default', 'manual')),
  payment_term_days INTEGER,
  packaging_cost_excl_vat NUMERIC(10,2) NOT NULL DEFAULT 5.00,
  return_rate_pct NUMERIC(5,2) NOT NULL DEFAULT 3.00,
  include_withholding_tax BOOLEAN NOT NULL DEFAULT true,
  is_same_day_shipping BOOLEAN NOT NULL DEFAULT false,
  min_profit_tl NUMERIC(10,2) NOT NULL DEFAULT 25.00,
  min_profit_pct NUMERIC(5,2) NOT NULL DEFAULT 10.00,
  profit_target_mode TEXT NOT NULL DEFAULT 'max_of_both'
    CHECK (profit_target_mode IN ('fixed_tl', 'margin_pct', 'max_of_both')),
  last_valid_xml_buying_price NUMERIC(10,2),
  xml_cost_drop_locked BOOLEAN NOT NULL DEFAULT false,
  calculated_floor_price NUMERIC(10,2) NOT NULL DEFAULT 0,
  barem_deadzone_warning JSONB,
  learned_buybox_ceiling NUMERIC(10,2),
  brand_authorized_confirmed BOOLEAN NOT NULL DEFAULT false,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, product_id, marketplace)
);

CREATE INDEX IF NOT EXISTS idx_cost_profiles_tenant_mkt
  ON public.product_cost_profiles (tenant_id, marketplace, xml_cost_drop_locked);

ALTER TABLE public.product_cost_profiles ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'product_cost_profiles' AND policyname = 'cost_profiles_tenant_isolation'
  ) THEN
    CREATE POLICY cost_profiles_tenant_isolation ON public.product_cost_profiles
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
