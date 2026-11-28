-- =============================================================================
-- SOPYO ENTERPRISE — FAZ 9: SİLİNEN XML ÜRÜNLERİNİN STOKLARINI VERİTABANINDA DA SIFIRLAMA
-- Tamamen idempotent DDL + veri tutarlılığı güncellemesi (yıkıcı komut içermez)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.sopyo_mark_missing_products_deleted(
  p_secret TEXT,
  p_keep_ids TEXT[]
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, pg_temp
AS $$
DECLARE
  v_updated INT;
BEGIN
  PERFORM private.assert_server_secret(p_secret);

  UPDATE public.products
  SET
    status = 'deleted',
    total_xml_stock = 0,
    net_available_stock = 0,
    variants_json = COALESCE(
      (
        SELECT jsonb_agg(
          elem || jsonb_build_object('xmlStock', 0, 'netStock', 0)
        )
        FROM jsonb_array_elements(COALESCE(variants_json, '[]'::jsonb)) AS elem
      ),
      '[]'::jsonb
    ),
    updated_at = NOW()
  WHERE status <> 'deleted'
    AND NOT (id = ANY(COALESCE(p_keep_ids, ARRAY[]::TEXT[])));

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated;
END;
$$;

CREATE OR REPLACE FUNCTION public.sopyo_mark_missing_products_deleted(
  p_secret TEXT,
  p_keep_ids TEXT[],
  p_tenant_id TEXT DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, pg_temp
AS $$
DECLARE
  v_updated INT;
BEGIN
  PERFORM private.assert_server_secret(p_secret);

  UPDATE public.products
  SET
    status = 'deleted',
    total_xml_stock = 0,
    net_available_stock = 0,
    variants_json = COALESCE(
      (
        SELECT jsonb_agg(
          elem || jsonb_build_object('xmlStock', 0, 'netStock', 0)
        )
        FROM jsonb_array_elements(COALESCE(variants_json, '[]'::jsonb)) AS elem
      ),
      '[]'::jsonb
    ),
    updated_at = NOW()
  WHERE status <> 'deleted'
    AND (p_tenant_id IS NULL OR tenant_id = p_tenant_id)
    AND NOT (id = ANY(COALESCE(p_keep_ids, ARRAY[]::TEXT[])));

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.sopyo_mark_missing_products_deleted(TEXT, TEXT[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sopyo_mark_missing_products_deleted(TEXT, TEXT[], TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sopyo_mark_missing_products_deleted(TEXT, TEXT[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.sopyo_mark_missing_products_deleted(TEXT, TEXT[], TEXT) TO service_role;

-- Mevcut status='deleted' kayıtlardaki yanıltıcı eski stok rakamlarını 0'a çek
UPDATE public.products
SET
  total_xml_stock = 0,
  net_available_stock = 0,
  variants_json = COALESCE(
    (
      SELECT jsonb_agg(
        elem || jsonb_build_object('xmlStock', 0, 'netStock', 0)
      )
      FROM jsonb_array_elements(COALESCE(variants_json, '[]'::jsonb)) AS elem
    ),
    '[]'::jsonb
  )
WHERE status = 'deleted'
  AND (total_xml_stock <> 0 OR net_available_stock <> 0);
