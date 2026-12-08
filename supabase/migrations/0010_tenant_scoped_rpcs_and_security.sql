-- =============================================================================
-- SOPYO ENTERPRISE — FAZ 10A: KİRACI BAZLI İZOLE RPC'LER, PARALEL CRON FAN-OUT
-- VE GÜVENLİK SERTLEŞTİRMESİ
-- Tamamen idempotent DDL (mevcut canlı ürün, stok, sipariş ve ayar verilerine dokunmaz)
-- =============================================================================

-- 1. private.server_config için açık deny-all RLS politikası (Security Advisor INFO temizliği)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'private' AND tablename = 'server_config' AND policyname = 'server_config_deny_all'
  ) THEN
    CREATE POLICY server_config_deny_all ON private.server_config
      FOR ALL
      USING (false)
      WITH CHECK (false);
  END IF;
END;
$$;

-- 2. Süper Admin ve Auth için hafif kiracı + kullanıcı listesi RPC'si
CREATE OR REPLACE FUNCTION public.sopyo_list_tenants_and_users(p_secret TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, pg_temp
AS $$
BEGIN
  PERFORM private.assert_server_secret(p_secret);

  RETURN jsonb_build_object(
    'tenants', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', t.id,
        'name', t.name,
        'slug', t.slug,
        'plan', t.plan,
        'licenseExpiresAt', to_char(t.license_expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'isActive', t.is_active,
        'maxXmlSources', t.max_xml_sources,
        'maxProducts', t.max_products,
        'companyPhone', t.company_phone,
        'companyEmail', t.company_email,
        'companyAddress', t.company_address,
        'companyWebsite', t.company_website,
        'defaultVatRate', t.default_vat_rate,
        'maskInvoiceProductNames', t.mask_invoice_product_names,
        'defaultMaskedProductName', t.default_masked_product_name,
        'cargoLabelTemplate', t.cargo_label_template,
        'cargoLabelShowStock', t.cargo_label_show_stock,
        'cargoLabelShowProducts', t.cargo_label_show_products,
        'cargoLabelShowPrice', t.cargo_label_show_price,
        'cargoLabelShowSku', t.cargo_label_show_sku,
        'cargoLabelFontSize', t.cargo_label_font_size::float8,
        'trendyolInvoiceNote', t.trendyol_invoice_note,
        'hepsiburadaInvoiceNote', t.hepsiburada_invoice_note,
        'generalSettings', COALESCE(t.general_settings, '{}'::jsonb),
        'createdAt', to_char(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
      ) ORDER BY t.created_at ASC) FROM public.tenants t
    ), '[]'::jsonb),

    'users', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', u.id,
        'authUid', u.auth_uid::text,
        'tenantId', u.tenant_id,
        'email', u.email,
        'fullName', u.full_name,
        'phone', u.phone,
        'role', u.role,
        'password', u.password_hash,
        'isActive', u.is_active,
        'createdAt', to_char(u.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
      ) ORDER BY u.created_at ASC) FROM public.user_profiles u
    ), '[]'::jsonb),

    'tenantStats', COALESCE((
      SELECT jsonb_object_agg(s.tenant_id, jsonb_build_object(
        'productCount', s.product_count,
        'xmlSourceCount', s.xml_source_count
      ))
      FROM (
        SELECT
          t.id AS tenant_id,
          (SELECT COUNT(*)::int FROM public.products p WHERE p.tenant_id = t.id AND p.status <> 'deleted') AS product_count,
          (SELECT COUNT(*)::int FROM public.xml_sources x WHERE x.tenant_id = t.id AND x.status <> 'deleted') AS xml_source_count
        FROM public.tenants t
      ) s
    ), '{}'::jsonb)
  );
END;
$$;

-- 3. Kiracı Bazlı İzole Meta State Okuma RPC'si (17 indeksi aktif kullanır)
CREATE OR REPLACE FUNCTION public.sopyo_get_tenant_state(
  p_secret TEXT,
  p_tenant_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, pg_temp
AS $$
BEGIN
  PERFORM private.assert_server_secret(p_secret);

  RETURN jsonb_build_object(
    'tenants', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', t.id,
        'name', t.name,
        'slug', t.slug,
        'plan', t.plan,
        'licenseExpiresAt', to_char(t.license_expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'isActive', t.is_active,
        'maxXmlSources', t.max_xml_sources,
        'maxProducts', t.max_products,
        'companyPhone', t.company_phone,
        'companyEmail', t.company_email,
        'companyAddress', t.company_address,
        'companyWebsite', t.company_website,
        'defaultVatRate', t.default_vat_rate,
        'maskInvoiceProductNames', t.mask_invoice_product_names,
        'defaultMaskedProductName', t.default_masked_product_name,
        'cargoLabelTemplate', t.cargo_label_template,
        'cargoLabelShowStock', t.cargo_label_show_stock,
        'cargoLabelShowProducts', t.cargo_label_show_products,
        'cargoLabelShowPrice', t.cargo_label_show_price,
        'cargoLabelShowSku', t.cargo_label_show_sku,
        'cargoLabelFontSize', t.cargo_label_font_size::float8,
        'trendyolInvoiceNote', t.trendyol_invoice_note,
        'hepsiburadaInvoiceNote', t.hepsiburada_invoice_note,
        'generalSettings', COALESCE(t.general_settings, '{}'::jsonb),
        'createdAt', to_char(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
      )) FROM public.tenants t WHERE t.id = p_tenant_id
    ), '[]'::jsonb),

    'users', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', u.id,
        'authUid', u.auth_uid::text,
        'tenantId', u.tenant_id,
        'email', u.email,
        'fullName', u.full_name,
        'phone', u.phone,
        'role', u.role,
        'password', u.password_hash,
        'isActive', u.is_active,
        'createdAt', to_char(u.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
      ) ORDER BY u.created_at ASC) FROM public.user_profiles u WHERE u.tenant_id = p_tenant_id
    ), '[]'::jsonb),

    'marketplaceAccounts', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', m.id,
        'tenantId', m.tenant_id,
        'marketplace', m.marketplace,
        'storeName', m.store_name,
        'supplierOrMerchantId', m.supplier_or_merchant_id,
        'apiKey', m.api_key,
        'apiSecret', m.api_secret,
        'isActive', m.is_active,
        'autoConfirmOrders', m.auto_confirm_orders,
        'shipmentProviderId', m.shipment_provider_id,
        'shipmentProviderName', m.shipment_provider_name,
        'shipmentAddressId', m.shipment_address_id,
        'shipmentAddressText', m.shipment_address_text,
        'returningAddressId', m.returning_address_id,
        'returningAddressText', m.returning_address_text,
        'dispatchTimeHours', m.dispatch_time_hours,
        'hbOrderPullStatus', m.hb_order_pull_status,
        'stockCodeType', m.stock_code_type,
        'descriptionPrefixHtml', m.description_prefix_html,
        'descriptionSuffixHtml', m.description_suffix_html,
        'lastTestedAt', CASE WHEN m.last_tested_at IS NOT NULL THEN to_char(m.last_tested_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') ELSE NULL END,
        'connectionStatus', m.connection_status
      ) ORDER BY m.created_at ASC) FROM public.marketplace_accounts m WHERE m.tenant_id = p_tenant_id
    ), '[]'::jsonb),

    'xmlSources', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', x.id,
        'tenantId', x.tenant_id,
        'xmlIdNumber', x.xml_id_number,
        'name', x.name,
        'url', x.url,
        'providerType', x.provider_type,
        'extraNotes', x.extra_notes,
        'stockCodePrefix', x.stock_code_prefix,
        'generateBarcode', x.generate_barcode,
        'disableStockSync', x.disable_stock_sync,
        'disablePriceSync', x.disable_price_sync,
        'disableNewProducts', x.disable_new_products,
        'criticalStockEnabled', x.critical_stock_enabled,
        'criticalStockAmount', x.critical_stock_amount,
        'autoPublishEnabled', x.auto_publish_enabled,
        'autoPublishChannels', x.auto_publish_channels,
        'salePriceTag', x.sale_price_tag,
        'buyingPriceTag', x.buying_price_tag,
        'marketPriceTag', x.market_price_tag,
        'taxIncludedMode', x.tax_included_mode,
        'fixedTaxRate', x.fixed_tax_rate,
        'useCurrencyConversion', x.use_currency_conversion,
        'priceRoundEnabled', x.price_round_enabled,
        'priceRoundType', x.price_round_type,
        'priceRoundWay', x.price_round_way,
        'priceRuleType', x.price_rule_type,
        'fixedPriceRule', x.fixed_price_rule,
        'dynamicPriceRules', x.dynamic_price_rules,
        'marketplacePriceRules', x.marketplace_price_rules,
        'customTagMapping', x.custom_tag_mapping,
        'totalProductCount', x.total_product_count,
        'totalVariantCount', x.total_variant_count,
        'status', x.status,
        'lastCheckedAt', to_char(COALESCE(x.last_checked_at, x.created_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'createdAt', to_char(x.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
      ) ORDER BY x.created_at ASC) FROM public.xml_sources x WHERE x.tenant_id = p_tenant_id AND x.status <> 'deleted'
    ), '[]'::jsonb),

    'xmlReports', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', r.id,
        'tenantId', r.tenant_id,
        'xmlSourceId', r.xml_source_id,
        'xmlSourceName', r.xml_source_name,
        'sourceProductCount', r.source_product_count,
        'stockUpdatedCount', r.stock_updated_count,
        'priceUpdatedCount', r.price_updated_count,
        'newlyAddedCount', r.newly_added_count,
        'deletedCount', r.deleted_count,
        'startedAt', to_char(r.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'completedAt', to_char(r.completed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'itemsSummary', r.items_summary
      )) FROM (
        SELECT * FROM public.xml_sync_reports
        WHERE tenant_id = p_tenant_id
        ORDER BY completed_at DESC
        LIMIT 50
      ) r
    ), '[]'::jsonb),

    'categories', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', c.id,
        'tenantId', c.tenant_id,
        'name', c.name,
        'xmlCategoryTree', c.xml_category_tree,
        'sourceName', c.source_name,
        'productCount', c.product_count,
        'trendyolCategoryId', c.trendyol_category_id,
        'trendyolCategoryName', c.trendyol_category_name,
        'trendyolStatus', c.trendyol_status,
        'trendyolAttributes', c.trendyol_attributes,
        'hepsiburadaCategoryId', c.hepsiburada_category_id,
        'hepsiburadaCategoryName', c.hepsiburada_category_name,
        'hepsiburadaStatus', c.hepsiburada_status,
        'hepsiburadaAttributes', c.hepsiburada_attributes
      ) ORDER BY c.product_count DESC, c.name ASC) FROM public.categories c WHERE c.tenant_id = p_tenant_id
    ), '[]'::jsonb),

    'brands', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', b.id,
        'tenantId', b.tenant_id,
        'name', b.name,
        'productCount', b.product_count,
        'trendyolBrandId', b.trendyol_brand_id,
        'trendyolBrandName', b.trendyol_brand_name,
        'hepsiburadaBrandName', b.hepsiburada_brand_name,
        'isMapped', b.is_mapped
      ) ORDER BY b.product_count DESC, b.name ASC) FROM public.brands b WHERE b.tenant_id = p_tenant_id
    ), '[]'::jsonb),

    'variantGroups', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', v.id,
        'tenantId', v.tenant_id,
        'name', v.name,
        'productCount', v.product_count,
        'trendyolMapped', v.trendyol_mapped,
        'hepsiburadaMapped', v.hepsiburada_mapped,
        'valuesList', v.values_list
      ) ORDER BY v.created_at ASC) FROM public.variant_groups v WHERE v.tenant_id = p_tenant_id
    ), '[]'::jsonb),

    'tags', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', tg.id,
        'tenantId', tg.tenant_id,
        'name', tg.name,
        'color', tg.color,
        'productCount', tg.product_count
      ) ORDER BY tg.created_at ASC) FROM public.tags tg WHERE tg.tenant_id = p_tenant_id
    ), '[]'::jsonb),

    'syncBatches', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', sb.id,
        'tenantId', sb.tenant_id,
        'batchNumber', sb.batch_number,
        'marketplace', sb.marketplace,
        'operationType', sb.operation_type,
        'remoteBatchId', sb.remote_batch_id,
        'attemptedCount', sb.attempted_count,
        'successCount', sb.success_count,
        'errorCount', sb.error_count,
        'status', sb.status,
        'createdAt', to_char(sb.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'errors', sb.errors
      )) FROM (
        SELECT * FROM public.sync_batches
        WHERE tenant_id = p_tenant_id
        ORDER BY created_at DESC
        LIMIT 50
      ) sb
    ), '[]'::jsonb),

    'priceRobotItems', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', pr.id,
        'tenantId', pr.tenant_id,
        'productId', pr.product_id,
        'stockCode', pr.stock_code,
        'productTitle', pr.product_title,
        'marketplace', pr.marketplace,
        'marketplaceSkuOrUrl', pr.marketplace_sku_or_url,
        'currentPrice', pr.current_price::float8,
        'buyboxPrice', pr.buybox_price::float8,
        'minFloorPrice', pr.min_floor_price::float8,
        'maxCeilingPrice', pr.max_ceiling_price::float8,
        'stepAmount', pr.step_amount::float8,
        'buyboxRank', pr.buybox_rank,
        'competitorStore', pr.competitor_store,
        'excludedStores', pr.excluded_stores,
        'isActive', pr.is_active,
        'lastCheckedAt', to_char(pr.last_checked_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
      ) ORDER BY pr.created_at DESC) FROM public.price_robot_items pr WHERE pr.tenant_id = p_tenant_id
    ), '[]'::jsonb),

    'orders', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', o.id,
        'tenantId', o.tenant_id,
        'orderNumber', o.order_number,
        'marketplace', o.marketplace,
        'customerName', o.customer_name,
        'customerEmail', o.customer_email,
        'customerPhone', o.customer_phone,
        'shippingAddress', o.shipping_address,
        'shippingCity', o.shipping_city,
        'shippingDistrict', o.shipping_district,
        'cargoCompany', o.cargo_company,
        'cargoTrackingNumber', o.cargo_tracking_number,
        'cargoBarcode', o.cargo_barcode,
        'totalAmount', o.total_amount::float8,
        'commissionAmount', o.commission_amount::float8,
        'shippingCost', o.shipping_cost::float8,
        'status', o.status,
        'invoiceStatus', o.invoice_status,
        'invoiceNumber', o.invoice_number,
        'labelPrinted', o.label_printed,
        'stockDeducted', o.stock_deducted,
        'crossSyncLog', o.cross_sync_log,
        'items', o.items,
        'orderDate', to_char(o.order_date AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
      ) ORDER BY o.order_date DESC) FROM public.orders o WHERE o.tenant_id = p_tenant_id
    ), '[]'::jsonb),

    'claims', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', cl.id,
        'tenantId', cl.tenant_id,
        'claimNumber', cl.claim_number,
        'orderNumber', cl.order_number,
        'marketplace', cl.marketplace,
        'customerName', cl.customer_name,
        'productTitle', cl.product_title,
        'sku', cl.sku,
        'quantity', cl.quantity,
        'reason', cl.reason,
        'status', cl.status,
        'restockOnApprove', cl.restock_on_approve,
        'amount', cl.amount::float8,
        'claimDate', to_char(cl.claim_date AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
      ) ORDER BY cl.claim_date DESC) FROM public.claims cl WHERE cl.tenant_id = p_tenant_id
    ), '[]'::jsonb),

    'operationLogs', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', ol.id,
        'tenantId', ol.tenant_id,
        'type', ol.type,
        'channel', ol.channel,
        'summary', ol.summary,
        'status', ol.status,
        'details', ol.details,
        'createdAt', to_char(ol.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
      )) FROM (
        SELECT * FROM public.operation_logs
        WHERE tenant_id = p_tenant_id
        ORDER BY created_at DESC
        LIMIT 150
      ) ol
    ), '[]'::jsonb)
  );
END;
$$;

-- 4. Kiracı Bazlı İzole Ürün Okuma RPC'si
CREATE OR REPLACE FUNCTION public.sopyo_get_tenant_products_chunk(
  p_secret TEXT,
  p_tenant_id TEXT,
  p_offset INT DEFAULT 0,
  p_limit INT DEFAULT 500
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, pg_temp
AS $$
DECLARE
  v_total INT;
  v_items JSONB;
BEGIN
  PERFORM private.assert_server_secret(p_secret);

  SELECT COUNT(*) INTO v_total
  FROM public.products
  WHERE tenant_id = p_tenant_id
    AND status <> 'deleted';

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', p.id,
    'tenantId', p.tenant_id,
    'xmlSourceId', p.xml_source_id,
    'sourceName', p.source_name,
    'externalId', p.external_id,
    'stockCode', p.stock_code,
    'supplierStockCode', p.supplier_stock_code,
    'barcode', p.barcode,
    'title', p.title,
    'subtitle', p.subtitle,
    'invoiceTitle', p.invoice_title,
    'descriptionHtml', p.description_html,
    'brandName', p.brand_name,
    'categoryName', p.category_name,
    'categoryTree', p.category_tree,
    'images', p.images,
    'videoUrl', p.video_url,
    'vatRate', p.vat_rate,
    'desi', p.desi::float8,
    'preparationDays', p.preparation_days,
    'warrantyMonths', p.warranty_months,
    'stockDeductionPerSale', p.stock_deduction_per_sale,
    'maxPurchaseQty', p.max_purchase_qty,
    'xmlPriceLock', p.xml_price_lock,
    'status', p.status,
    'buyingPrice', p.buying_price::float8,
    'marketPrice', p.market_price::float8,
    'salePrice', p.sale_price::float8,
    'minPrice', CASE WHEN p.min_price IS NOT NULL THEN p.min_price::float8 ELSE NULL END,
    'marketplaceDescriptions', COALESCE(p.marketplace_descriptions, '{}'::jsonb),
    'trendyolListPrice', p.trendyol_list_price::float8,
    'trendyolSalePrice', p.trendyol_sale_price::float8,
    'hepsiburadaSalePrice', p.hepsiburada_sale_price::float8,
    'totalXmlStock', p.total_xml_stock,
    'reservedOrderStock', p.reserved_order_stock,
    'netAvailableStock', p.net_available_stock,
    'trendyolSyncStatus', p.trendyol_sync_status,
    'trendyolErrorMessage', p.trendyol_error_message,
    'hepsiburadaSyncStatus', p.hepsiburada_sync_status,
    'hepsiburadaErrorMessage', p.hepsiburada_error_message,
    'tags', p.tags,
    'productUrl', p.product_url,
    'variants', p.variants_json,
    'updatedAt', to_char(p.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
  )), '[]'::jsonb) INTO v_items
  FROM (
    SELECT
      id, tenant_id, xml_source_id, source_name, external_id, stock_code, supplier_stock_code,
      barcode, title, subtitle, invoice_title, description_html, brand_name, category_name,
      category_tree, images, video_url, vat_rate, desi, preparation_days, warranty_months,
      stock_deduction_per_sale, max_purchase_qty, xml_price_lock, status,
      buying_price, market_price, sale_price, min_price, marketplace_descriptions,
      trendyol_list_price, trendyol_sale_price, hepsiburada_sale_price,
      total_xml_stock, reserved_order_stock, net_available_stock,
      trendyol_sync_status, trendyol_error_message, hepsiburada_sync_status, hepsiburada_error_message,
      tags, product_url, variants_json, updated_at
    FROM public.products
    WHERE tenant_id = p_tenant_id
      AND status <> 'deleted'
    ORDER BY id ASC
    OFFSET p_offset
    LIMIT p_limit
  ) p;

  RETURN jsonb_build_object('total', v_total, 'items', v_items);
END;
$$;

-- 5. Kiracı Bazlı İzole Meta State Yazma RPC'si (Lost Update çözümü + tam orders upsert + silme senkronu)
CREATE OR REPLACE FUNCTION public.sopyo_save_tenant_meta_state(
  p_secret TEXT,
  p_tenant_id TEXT,
  p_payload JSONB
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, pg_temp
AS $$
DECLARE
  r JSONB;
BEGIN
  PERFORM private.assert_server_secret(p_secret);

  IF p_tenant_id IS NULL OR trim(p_tenant_id) = '' THEN
    RAISE EXCEPTION 'p_tenant_id zorunludur';
  END IF;

  -- Yalnızca ilgili kiracının tenant kaydını güncelle/ekle
  FOR r IN
    SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'tenants', '[]'::jsonb))
    WHERE value->>'id' = p_tenant_id
  LOOP
    INSERT INTO public.tenants (
      id, name, slug, plan, license_expires_at, is_active, max_xml_sources, max_products,
      company_phone, company_email, company_address, company_website, default_vat_rate,
      mask_invoice_product_names, default_masked_product_name, cargo_label_template,
      cargo_label_show_stock, cargo_label_show_products, cargo_label_show_price,
      cargo_label_show_sku, cargo_label_font_size, trendyol_invoice_note, hepsiburada_invoice_note,
      general_settings, created_at
    ) VALUES (
      r->>'id', r->>'name', r->>'slug', COALESCE(r->>'plan', 'professional'),
      COALESCE((r->>'licenseExpiresAt')::timestamptz, '2027-12-31T23:59:59Z'::timestamptz),
      COALESCE((r->>'isActive')::boolean, TRUE), COALESCE((r->>'maxXmlSources')::int, 10),
      COALESCE((r->>'maxProducts')::int, 50000), COALESCE(r->>'companyPhone', ''),
      COALESCE(r->>'companyEmail', ''), COALESCE(r->>'companyAddress', ''), COALESCE(r->>'companyWebsite', ''),
      COALESCE((r->>'defaultVatRate')::int, 20), COALESCE((r->>'maskInvoiceProductNames')::boolean, FALSE),
      COALESCE(r->>'defaultMaskedProductName', ''), COALESCE(r->>'cargoLabelTemplate', 'quad'),
      COALESCE((r->>'cargoLabelShowStock')::boolean, FALSE), COALESCE((r->>'cargoLabelShowProducts')::boolean, TRUE),
      COALESCE((r->>'cargoLabelShowPrice')::boolean, TRUE), COALESCE((r->>'cargoLabelShowSku')::boolean, TRUE),
      COALESCE((r->>'cargoLabelFontSize')::numeric, 7.7), COALESCE(r->>'trendyolInvoiceNote', ''),
      COALESCE(r->>'hepsiburadaInvoiceNote', ''), COALESCE(r->'generalSettings', '{}'::jsonb),
      COALESCE((r->>'createdAt')::timestamptz, NOW())
    )
    ON CONFLICT (id) DO UPDATE SET
      name = EXCLUDED.name, slug = EXCLUDED.slug, plan = EXCLUDED.plan,
      license_expires_at = EXCLUDED.license_expires_at, is_active = EXCLUDED.is_active,
      max_xml_sources = EXCLUDED.max_xml_sources, max_products = EXCLUDED.max_products,
      company_phone = EXCLUDED.company_phone, company_email = EXCLUDED.company_email,
      company_address = EXCLUDED.company_address, company_website = EXCLUDED.company_website,
      default_vat_rate = EXCLUDED.default_vat_rate,
      mask_invoice_product_names = EXCLUDED.mask_invoice_product_names,
      default_masked_product_name = EXCLUDED.default_masked_product_name,
      cargo_label_template = EXCLUDED.cargo_label_template,
      cargo_label_show_stock = EXCLUDED.cargo_label_show_stock,
      cargo_label_show_products = EXCLUDED.cargo_label_show_products,
      cargo_label_show_price = EXCLUDED.cargo_label_show_price,
      cargo_label_show_sku = EXCLUDED.cargo_label_show_sku,
      cargo_label_font_size = EXCLUDED.cargo_label_font_size,
      trendyol_invoice_note = EXCLUDED.trendyol_invoice_note,
      hepsiburada_invoice_note = EXCLUDED.hepsiburada_invoice_note,
      general_settings = EXCLUDED.general_settings,
      updated_at = NOW();
  END LOOP;

  -- Yalnızca p_tenant_id kullanıcıları
  FOR r IN
    SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'users', '[]'::jsonb))
    WHERE value->>'tenantId' = p_tenant_id
  LOOP
    INSERT INTO public.user_profiles (
      id, auth_uid, tenant_id, email, full_name, phone, role, password_hash, is_active, created_at
    ) VALUES (
      r->>'id',
      NULLIF(r->>'authUid', '')::uuid,
      p_tenant_id,
      r->>'email',
      r->>'fullName',
      COALESCE(r->>'phone', ''),
      COALESCE(r->>'role', 'owner'),
      CASE WHEN COALESCE((r->>'clearPassword')::boolean, FALSE) THEN NULL ELSE NULLIF(r->>'password', '') END,
      COALESCE((r->>'isActive')::boolean, TRUE),
      COALESCE((r->>'createdAt')::timestamptz, NOW())
    )
    ON CONFLICT (id) DO UPDATE SET
      auth_uid = COALESCE(EXCLUDED.auth_uid, user_profiles.auth_uid),
      tenant_id = p_tenant_id,
      email = EXCLUDED.email,
      full_name = EXCLUDED.full_name,
      phone = EXCLUDED.phone,
      role = EXCLUDED.role,
      password_hash = CASE
        WHEN COALESCE((r->>'clearPassword')::boolean, FALSE) THEN NULL
        ELSE COALESCE(EXCLUDED.password_hash, user_profiles.password_hash)
      END,
      is_active = EXCLUDED.is_active;
  END LOOP;

  -- Pazaryeri hesapları (sadece p_tenant_id)
  FOR r IN
    SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'marketplaceAccounts', '[]'::jsonb))
    WHERE value->>'tenantId' = p_tenant_id
  LOOP
    INSERT INTO public.marketplace_accounts (
      id, tenant_id, marketplace, store_name, supplier_or_merchant_id, api_key, api_secret,
      is_active, auto_confirm_orders, shipment_provider_id, shipment_provider_name,
      shipment_address_id, shipment_address_text, returning_address_id, returning_address_text,
      dispatch_time_hours, hb_order_pull_status, stock_code_type, description_prefix_html,
      description_suffix_html, last_tested_at, connection_status
    ) VALUES (
      r->>'id', p_tenant_id, r->>'marketplace', r->>'storeName', r->>'supplierOrMerchantId',
      COALESCE(r->>'apiKey', ''), COALESCE(r->>'apiSecret', ''), COALESCE((r->>'isActive')::boolean, TRUE),
      COALESCE((r->>'autoConfirmOrders')::boolean, FALSE), COALESCE(r->>'shipmentProviderId', '7'),
      COALESCE(r->>'shipmentProviderName', 'Aras Kargo Marketplace'), COALESCE(r->>'shipmentAddressId', ''),
      COALESCE(r->>'shipmentAddressText', ''), COALESCE(r->>'returningAddressId', ''),
      COALESCE(r->>'returningAddressText', ''), COALESCE((r->>'dispatchTimeHours')::int, 24),
      COALESCE(r->>'hbOrderPullStatus', 'ready_to_ship'), COALESCE(r->>'stockCodeType', 'modelCode'),
      COALESCE(r->>'descriptionPrefixHtml', ''), COALESCE(r->>'descriptionSuffixHtml', ''),
      CASE WHEN r->>'lastTestedAt' IS NOT NULL AND r->>'lastTestedAt' <> '' THEN (r->>'lastTestedAt')::timestamptz ELSE NULL END,
      COALESCE(r->>'connectionStatus', 'connected')
    )
    ON CONFLICT (tenant_id, marketplace) DO UPDATE SET
      store_name = EXCLUDED.store_name, supplier_or_merchant_id = EXCLUDED.supplier_or_merchant_id,
      api_key = EXCLUDED.api_key, api_secret = EXCLUDED.api_secret, is_active = EXCLUDED.is_active,
      auto_confirm_orders = EXCLUDED.auto_confirm_orders, shipment_provider_id = EXCLUDED.shipment_provider_id,
      shipment_provider_name = EXCLUDED.shipment_provider_name, shipment_address_id = EXCLUDED.shipment_address_id,
      shipment_address_text = EXCLUDED.shipment_address_text, returning_address_id = EXCLUDED.returning_address_id,
      returning_address_text = EXCLUDED.returning_address_text, dispatch_time_hours = EXCLUDED.dispatch_time_hours,
      hb_order_pull_status = EXCLUDED.hb_order_pull_status, stock_code_type = EXCLUDED.stock_code_type,
      description_prefix_html = EXCLUDED.description_prefix_html, description_suffix_html = EXCLUDED.description_suffix_html,
      last_tested_at = EXCLUDED.last_tested_at, connection_status = EXCLUDED.connection_status, updated_at = NOW();
  END LOOP;

  -- XML kaynakları (sadece p_tenant_id kapsamında soft-delete + upsert)
  IF p_payload ? 'xmlSources' THEN
    UPDATE public.xml_sources
    SET status = 'deleted', updated_at = NOW()
    WHERE tenant_id = p_tenant_id
      AND status <> 'deleted'
      AND NOT (id = ANY(ARRAY(
        SELECT x->>'id'
        FROM jsonb_array_elements(COALESCE(p_payload->'xmlSources', '[]'::jsonb)) x
        WHERE x->>'tenantId' = p_tenant_id
      )));
  END IF;

  FOR r IN
    SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'xmlSources', '[]'::jsonb))
    WHERE value->>'tenantId' = p_tenant_id
  LOOP
    INSERT INTO public.xml_sources (
      id, tenant_id, xml_id_number, name, url, provider_type, extra_notes, stock_code_prefix,
      generate_barcode, disable_stock_sync, disable_price_sync, disable_new_products,
      critical_stock_enabled, critical_stock_amount, auto_publish_enabled, auto_publish_channels,
      sale_price_tag, buying_price_tag, market_price_tag, tax_included_mode, fixed_tax_rate,
      use_currency_conversion, price_round_enabled, price_round_type, price_round_way,
      price_rule_type, fixed_price_rule, dynamic_price_rules, marketplace_price_rules,
      custom_tag_mapping, total_product_count, total_variant_count, status, last_checked_at, created_at
    ) VALUES (
      r->>'id', p_tenant_id, COALESCE((r->>'xmlIdNumber')::int, 10001), r->>'name', r->>'url',
      COALESCE(r->>'providerType', 'ticimax'), COALESCE(r->>'extraNotes', ''), COALESCE(r->>'stockCodePrefix', ''),
      COALESCE((r->>'generateBarcode')::boolean, TRUE), COALESCE((r->>'disableStockSync')::boolean, FALSE),
      COALESCE((r->>'disablePriceSync')::boolean, FALSE), COALESCE((r->>'disableNewProducts')::boolean, FALSE),
      COALESCE((r->>'criticalStockEnabled')::boolean, TRUE), COALESCE((r->>'criticalStockAmount')::int, 3),
      COALESCE((r->>'autoPublishEnabled')::boolean, TRUE), COALESCE(r->'autoPublishChannels', '[]'::jsonb),
      COALESCE(r->>'salePriceTag', 'SatisFiyati'), COALESCE(r->>'buyingPriceTag', 'SatisFiyati'),
      COALESCE(r->>'marketPriceTag', ''), COALESCE((r->>'taxIncludedMode')::int, 0),
      COALESCE((r->>'fixedTaxRate')::int, 20), COALESCE((r->>'useCurrencyConversion')::boolean, FALSE),
      COALESCE((r->>'priceRoundEnabled')::boolean, FALSE), COALESCE(r->>'priceRoundType', 'x9'),
      COALESCE(r->>'priceRoundWay', 'round'), COALESCE((r->>'priceRuleType')::int, 3),
      COALESCE(r->'fixedPriceRule', '{}'::jsonb), COALESCE(r->'dynamicPriceRules', '[]'::jsonb),
      COALESCE(r->'marketplacePriceRules', '{}'::jsonb), COALESCE(r->'customTagMapping', '{}'::jsonb),
      COALESCE((r->>'totalProductCount')::int, 0), COALESCE((r->>'totalVariantCount')::int, 0),
      COALESCE(r->>'status', 'active'), COALESCE((r->>'lastCheckedAt')::timestamptz, NOW()),
      COALESCE((r->>'createdAt')::timestamptz, NOW())
    )
    ON CONFLICT (id) DO UPDATE SET
      name = EXCLUDED.name, url = EXCLUDED.url, provider_type = EXCLUDED.provider_type,
      extra_notes = EXCLUDED.extra_notes, stock_code_prefix = EXCLUDED.stock_code_prefix,
      generate_barcode = EXCLUDED.generate_barcode, disable_stock_sync = EXCLUDED.disable_stock_sync,
      disable_price_sync = EXCLUDED.disable_price_sync, disable_new_products = EXCLUDED.disable_new_products,
      critical_stock_enabled = EXCLUDED.critical_stock_enabled, critical_stock_amount = EXCLUDED.critical_stock_amount,
      auto_publish_enabled = EXCLUDED.auto_publish_enabled, auto_publish_channels = EXCLUDED.auto_publish_channels,
      sale_price_tag = EXCLUDED.sale_price_tag, buying_price_tag = EXCLUDED.buying_price_tag,
      market_price_tag = EXCLUDED.market_price_tag, tax_included_mode = EXCLUDED.tax_included_mode,
      fixed_tax_rate = EXCLUDED.fixed_tax_rate, use_currency_conversion = EXCLUDED.use_currency_conversion,
      price_round_enabled = EXCLUDED.price_round_enabled, price_round_type = EXCLUDED.price_round_type,
      price_round_way = EXCLUDED.price_round_way, price_rule_type = EXCLUDED.price_rule_type,
      fixed_price_rule = EXCLUDED.fixed_price_rule, dynamic_price_rules = EXCLUDED.dynamic_price_rules,
      marketplace_price_rules = EXCLUDED.marketplace_price_rules, custom_tag_mapping = EXCLUDED.custom_tag_mapping,
      total_product_count = EXCLUDED.total_product_count, total_variant_count = EXCLUDED.total_variant_count,
      status = EXCLUDED.status, last_checked_at = EXCLUDED.last_checked_at, updated_at = NOW();
  END LOOP;

  -- XML senkron raporları
  FOR r IN
    SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'xmlReports', '[]'::jsonb))
    WHERE value->>'tenantId' = p_tenant_id
  LOOP
    INSERT INTO public.xml_sync_reports (
      id, tenant_id, xml_source_id, xml_source_name, source_product_count,
      stock_updated_count, price_updated_count, newly_added_count, deleted_count,
      items_summary, started_at, completed_at
    ) VALUES (
      r->>'id', p_tenant_id, r->>'xmlSourceId', COALESCE(r->>'xmlSourceName', ''),
      COALESCE((r->>'sourceProductCount')::int, 0), COALESCE((r->>'stockUpdatedCount')::int, 0),
      COALESCE((r->>'priceUpdatedCount')::int, 0), COALESCE((r->>'newlyAddedCount')::int, 0),
      COALESCE((r->>'deletedCount')::int, 0), COALESCE(r->'itemsSummary', '{}'::jsonb),
      COALESCE((r->>'startedAt')::timestamptz, NOW()), COALESCE((r->>'completedAt')::timestamptz, NOW())
    )
    ON CONFLICT (id) DO NOTHING;
  END LOOP;

  -- Kategoriler
  FOR r IN
    SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'categories', '[]'::jsonb))
    WHERE value->>'tenantId' = p_tenant_id
  LOOP
    INSERT INTO public.categories (
      id, tenant_id, name, xml_category_tree, source_name, product_count,
      trendyol_category_id, trendyol_category_name, trendyol_status, trendyol_attributes,
      hepsiburada_category_id, hepsiburada_category_name, hepsiburada_status, hepsiburada_attributes
    ) VALUES (
      r->>'id', p_tenant_id, r->>'name', COALESCE(r->>'xmlCategoryTree', ''),
      COALESCE(r->>'sourceName', ''), COALESCE((r->>'productCount')::int, 0),
      NULLIF(r->>'trendyolCategoryId', '')::int, r->>'trendyolCategoryName',
      COALESCE(r->>'trendyolStatus', 'unmapped'), COALESCE(r->'trendyolAttributes', '[]'::jsonb),
      r->>'hepsiburadaCategoryId', r->>'hepsiburadaCategoryName',
      COALESCE(r->>'hepsiburadaStatus', 'unmapped'), COALESCE(r->'hepsiburadaAttributes', '[]'::jsonb)
    )
    ON CONFLICT (tenant_id, name) DO UPDATE SET
      xml_category_tree = EXCLUDED.xml_category_tree, product_count = EXCLUDED.product_count,
      trendyol_category_id = EXCLUDED.trendyol_category_id, trendyol_category_name = EXCLUDED.trendyol_category_name,
      trendyol_status = EXCLUDED.trendyol_status, trendyol_attributes = EXCLUDED.trendyol_attributes,
      hepsiburada_category_id = EXCLUDED.hepsiburada_category_id, hepsiburada_category_name = EXCLUDED.hepsiburada_category_name,
      hepsiburada_status = EXCLUDED.hepsiburada_status, hepsiburada_attributes = EXCLUDED.hepsiburada_attributes,
      updated_at = NOW();
  END LOOP;

  -- Markalar
  FOR r IN
    SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'brands', '[]'::jsonb))
    WHERE value->>'tenantId' = p_tenant_id
  LOOP
    INSERT INTO public.brands (
      id, tenant_id, name, product_count, trendyol_brand_id, trendyol_brand_name, hepsiburada_brand_name, is_mapped
    ) VALUES (
      r->>'id', p_tenant_id, r->>'name', COALESCE((r->>'productCount')::int, 0),
      NULLIF(r->>'trendyolBrandId', '')::int, r->>'trendyolBrandName',
      r->>'hepsiburadaBrandName', COALESCE((r->>'isMapped')::boolean, FALSE)
    )
    ON CONFLICT (tenant_id, name) DO UPDATE SET
      product_count = EXCLUDED.product_count, trendyol_brand_id = EXCLUDED.trendyol_brand_id,
      trendyol_brand_name = EXCLUDED.trendyol_brand_name, hepsiburada_brand_name = EXCLUDED.hepsiburada_brand_name,
      is_mapped = EXCLUDED.is_mapped;
  END LOOP;

  -- Varyant grupları
  FOR r IN
    SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'variantGroups', '[]'::jsonb))
    WHERE value->>'tenantId' = p_tenant_id
  LOOP
    INSERT INTO public.variant_groups (id, tenant_id, name, values_list, product_count, trendyol_mapped, hepsiburada_mapped)
    VALUES (
      r->>'id', p_tenant_id, r->>'name', COALESCE(r->'valuesList', '[]'::jsonb),
      COALESCE((r->>'productCount')::int, 0), COALESCE((r->>'trendyolMapped')::boolean, FALSE),
      COALESCE((r->>'hepsiburadaMapped')::boolean, FALSE)
    )
    ON CONFLICT (tenant_id, name) DO UPDATE SET
      values_list = EXCLUDED.values_list, product_count = EXCLUDED.product_count,
      trendyol_mapped = EXCLUDED.trendyol_mapped, hepsiburada_mapped = EXCLUDED.hepsiburada_mapped;
  END LOOP;

  -- Etiketler (silinen etiketleri kiracı bazlı temizle + upsert)
  IF p_payload ? 'tags' THEN
    DELETE FROM public.tags
    WHERE tenant_id = p_tenant_id
      AND NOT (id = ANY(ARRAY(
        SELECT tg->>'id'
        FROM jsonb_array_elements(COALESCE(p_payload->'tags', '[]'::jsonb)) tg
        WHERE tg->>'tenantId' = p_tenant_id
      )));
  END IF;

  FOR r IN
    SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'tags', '[]'::jsonb))
    WHERE value->>'tenantId' = p_tenant_id
  LOOP
    INSERT INTO public.tags (id, tenant_id, name, color, product_count)
    VALUES (
      r->>'id', p_tenant_id, r->>'name', COALESCE(r->>'color', '#4f46e5'), COALESCE((r->>'productCount')::int, 0)
    )
    ON CONFLICT (tenant_id, name) DO UPDATE SET
      color = EXCLUDED.color, product_count = EXCLUDED.product_count;
  END LOOP;

  -- Senkronizasyon batchleri
  FOR r IN
    SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'syncBatches', '[]'::jsonb))
    WHERE value->>'tenantId' = p_tenant_id
  LOOP
    INSERT INTO public.sync_batches (
      id, tenant_id, batch_number, marketplace, operation_type, remote_batch_id,
      attempted_count, success_count, error_count, status, errors, created_at
    ) VALUES (
      r->>'id', p_tenant_id, COALESCE((r->>'batchNumber')::int, 803255), r->>'marketplace',
      r->>'operationType', COALESCE(r->>'remoteBatchId', ''), COALESCE((r->>'attemptedCount')::int, 0),
      COALESCE((r->>'successCount')::int, 0), COALESCE((r->>'errorCount')::int, 0),
      COALESCE(r->>'status', 'completed'), COALESCE(r->'errors', '[]'::jsonb),
      COALESCE((r->>'createdAt')::timestamptz, NOW())
    )
    ON CONFLICT (id) DO UPDATE SET
      success_count = EXCLUDED.success_count, error_count = EXCLUDED.error_count,
      status = EXCLUDED.status, errors = EXCLUDED.errors;
  END LOOP;

  -- Rekabet robotu kalemleri (silinen satırları kiracı bazlı temizle + tam upsert)
  IF p_payload ? 'priceRobotItems' THEN
    DELETE FROM public.price_robot_items
    WHERE tenant_id = p_tenant_id
      AND NOT (id = ANY(ARRAY(
        SELECT pr->>'id'
        FROM jsonb_array_elements(COALESCE(p_payload->'priceRobotItems', '[]'::jsonb)) pr
        WHERE pr->>'tenantId' = p_tenant_id
      )));
  END IF;

  FOR r IN
    SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'priceRobotItems', '[]'::jsonb))
    WHERE value->>'tenantId' = p_tenant_id
  LOOP
    INSERT INTO public.price_robot_items (
      id, tenant_id, product_id, stock_code, product_title, marketplace, marketplace_sku_or_url,
      current_price, buybox_price, min_floor_price, max_ceiling_price, step_amount,
      buybox_rank, competitor_store, excluded_stores, is_active, last_checked_at
    ) VALUES (
      r->>'id', p_tenant_id, r->>'productId', COALESCE(r->>'stockCode', ''),
      COALESCE(r->>'productTitle', ''), r->>'marketplace', r->>'marketplaceSkuOrUrl',
      COALESCE((r->>'currentPrice')::numeric, 0), COALESCE((r->>'buyboxPrice')::numeric, 0),
      COALESCE((r->>'minFloorPrice')::numeric, 0), COALESCE((r->>'maxCeilingPrice')::numeric, 0),
      COALESCE((r->>'stepAmount')::numeric, 1), COALESCE((r->>'buyboxRank')::int, 1),
      COALESCE(r->>'competitorStore', ''), COALESCE(r->'excludedStores', '[]'::jsonb),
      COALESCE((r->>'isActive')::boolean, TRUE), COALESCE((r->>'lastCheckedAt')::timestamptz, NOW())
    )
    ON CONFLICT (id) DO UPDATE SET
      current_price = EXCLUDED.current_price,
      buybox_price = EXCLUDED.buybox_price,
      min_floor_price = EXCLUDED.min_floor_price,
      max_ceiling_price = EXCLUDED.max_ceiling_price,
      step_amount = EXCLUDED.step_amount,
      buybox_rank = EXCLUDED.buybox_rank,
      competitor_store = EXCLUDED.competitor_store,
      excluded_stores = EXCLUDED.excluded_stores,
      is_active = EXCLUDED.is_active,
      last_checked_at = EXCLUDED.last_checked_at;
  END LOOP;

  -- Siparişler (eksik kargo/stok/kalem sütunları dahil tam upsert)
  FOR r IN
    SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'orders', '[]'::jsonb))
    WHERE value->>'tenantId' = p_tenant_id
  LOOP
    INSERT INTO public.orders (
      id, tenant_id, order_number, marketplace, customer_name, customer_email, customer_phone,
      shipping_address, shipping_city, shipping_district, cargo_company, cargo_tracking_number,
      cargo_barcode, total_amount, commission_amount, shipping_cost, status, invoice_status,
      invoice_number, label_printed, stock_deducted, cross_sync_log, items, order_date
    ) VALUES (
      r->>'id', p_tenant_id, r->>'orderNumber', r->>'marketplace', r->>'customerName',
      COALESCE(r->>'customerEmail', ''), COALESCE(r->>'customerPhone', ''), COALESCE(r->>'shippingAddress', ''),
      COALESCE(r->>'shippingCity', ''), COALESCE(r->>'shippingDistrict', ''), COALESCE(r->>'cargoCompany', 'Aras Kargo Marketplace'),
      COALESCE(r->>'cargoTrackingNumber', ''), COALESCE(r->>'cargoBarcode', ''),
      COALESCE((r->>'totalAmount')::numeric, 0), COALESCE((r->>'commissionAmount')::numeric, 0),
      COALESCE((r->>'shippingCost')::numeric, 0), COALESCE(r->>'status', 'ready_to_ship'),
      COALESCE(r->>'invoiceStatus', 'unissued'), r->>'invoiceNumber', COALESCE((r->>'labelPrinted')::boolean, FALSE),
      COALESCE((r->>'stockDeducted')::boolean, TRUE), COALESCE(r->>'crossSyncLog', ''),
      COALESCE(r->'items', '[]'::jsonb), COALESCE((r->>'orderDate')::timestamptz, NOW())
    )
    ON CONFLICT (tenant_id, marketplace, order_number) DO UPDATE SET
      cargo_company = EXCLUDED.cargo_company,
      cargo_tracking_number = EXCLUDED.cargo_tracking_number,
      cargo_barcode = EXCLUDED.cargo_barcode,
      status = EXCLUDED.status,
      invoice_status = EXCLUDED.invoice_status,
      invoice_number = EXCLUDED.invoice_number,
      label_printed = EXCLUDED.label_printed,
      stock_deducted = EXCLUDED.stock_deducted,
      cross_sync_log = EXCLUDED.cross_sync_log,
      items = EXCLUDED.items;
  END LOOP;

  -- İadeler
  FOR r IN
    SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'claims', '[]'::jsonb))
    WHERE value->>'tenantId' = p_tenant_id
  LOOP
    INSERT INTO public.claims (
      id, tenant_id, claim_number, order_number, marketplace, customer_name, product_title,
      sku, quantity, reason, status, restock_on_approve, amount, claim_date
    ) VALUES (
      r->>'id', p_tenant_id, r->>'claimNumber', r->>'orderNumber', r->>'marketplace',
      r->>'customerName', r->>'productTitle', r->>'sku', COALESCE((r->>'quantity')::int, 1),
      r->>'reason', COALESCE(r->>'status', 'pending'), COALESCE((r->>'restockOnApprove')::boolean, TRUE),
      COALESCE((r->>'amount')::numeric, 0), COALESCE((r->>'claimDate')::timestamptz, NOW())
    )
    ON CONFLICT (id) DO UPDATE SET
      status = EXCLUDED.status, restock_on_approve = EXCLUDED.restock_on_approve;
  END LOOP;

  -- İşlem logları
  FOR r IN
    SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'operationLogs', '[]'::jsonb))
    WHERE value->>'tenantId' = p_tenant_id
  LOOP
    INSERT INTO public.operation_logs (id, tenant_id, type, channel, summary, status, details, created_at)
    VALUES (
      r->>'id', p_tenant_id, r->>'type', r->>'channel', r->>'summary',
      COALESCE(r->>'status', 'success'), COALESCE(r->>'details', ''),
      COALESCE((r->>'createdAt')::timestamptz, NOW())
    )
    ON CONFLICT (id) DO NOTHING;
  END LOOP;

  RETURN TRUE;
END;
$$;

-- 6. sopyo_upsert_products_chunk içindeki sabit 'ariasclosetx' / 'Aria''s Closet' varsayılanlarını nötrle
CREATE OR REPLACE FUNCTION public.sopyo_upsert_products_chunk(p_secret TEXT, p_products JSONB)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, pg_temp
AS $$
DECLARE
  v_count INT := 0;
BEGIN
  PERFORM private.assert_server_secret(p_secret);

  WITH deduped AS (
    SELECT DISTINCT ON (elem->>'tenantId', elem->>'stockCode') elem AS p
    FROM jsonb_array_elements(COALESCE(p_products, '[]'::jsonb)) WITH ORDINALITY AS t(elem, ord)
    ORDER BY elem->>'tenantId', elem->>'stockCode', ord DESC
  ),
  upserted AS (
    INSERT INTO public.products (
      id, tenant_id, xml_source_id, source_name, external_id, stock_code, supplier_stock_code,
      barcode, title, subtitle, invoice_title, description_html, brand_name, category_name,
      category_tree, images, video_url, vat_rate, desi, preparation_days, warranty_months,
      stock_deduction_per_sale, max_purchase_qty, xml_price_lock, status,
      buying_price, market_price, sale_price, min_price, marketplace_descriptions,
      trendyol_list_price, trendyol_sale_price, hepsiburada_sale_price,
      total_xml_stock, reserved_order_stock, net_available_stock,
      trendyol_sync_status, trendyol_error_message, hepsiburada_sync_status, hepsiburada_error_message,
      tags, product_url, variants_json, updated_at
    )
    SELECT
      p->>'id',
      p->>'tenantId',
      COALESCE(p->>'xmlSourceId', ''),
      COALESCE(p->>'sourceName', ''),
      COALESCE(p->>'externalId', ''),
      p->>'stockCode',
      COALESCE(p->>'supplierStockCode', ''),
      COALESCE(p->>'barcode', ''),
      p->>'title',
      COALESCE(p->>'subtitle', ''),
      COALESCE(p->>'invoiceTitle', ''),
      COALESCE(p->>'descriptionHtml', ''),
      COALESCE(p->>'brandName', ''),
      COALESCE(p->>'categoryName', 'Genel'),
      COALESCE(p->>'categoryTree', ''),
      COALESCE(p->'images', '[]'::jsonb),
      COALESCE(p->>'videoUrl', ''),
      COALESCE((p->>'vatRate')::int, 10),
      COALESCE((p->>'desi')::numeric, 1),
      COALESCE((p->>'preparationDays')::int, 1),
      COALESCE((p->>'warrantyMonths')::int, 0),
      COALESCE((p->>'stockDeductionPerSale')::int, 1),
      COALESCE((p->>'maxPurchaseQty')::int, 0),
      COALESCE((p->>'xmlPriceLock')::boolean, FALSE),
      COALESCE(p->>'status', 'active'),
      COALESCE((p->>'buyingPrice')::numeric, 0),
      COALESCE((p->>'marketPrice')::numeric, 0),
      COALESCE((p->>'salePrice')::numeric, 0),
      NULLIF(p->>'minPrice', '')::numeric,
      COALESCE(p->'marketplaceDescriptions', '{}'::jsonb),
      COALESCE((p->>'trendyolListPrice')::numeric, 0),
      COALESCE((p->>'trendyolSalePrice')::numeric, 0),
      COALESCE((p->>'hepsiburadaSalePrice')::numeric, 0),
      COALESCE((p->>'totalXmlStock')::int, 0),
      COALESCE((p->>'reservedOrderStock')::int, 0),
      COALESCE((p->>'netAvailableStock')::int, 0),
      COALESCE(p->>'trendyolSyncStatus', 'not_sent'),
      p->>'trendyolErrorMessage',
      COALESCE(p->>'hepsiburadaSyncStatus', 'not_sent'),
      p->>'hepsiburadaErrorMessage',
      COALESCE(p->'tags', '[]'::jsonb),
      COALESCE(p->>'productUrl', ''),
      COALESCE(p->'variants', '[]'::jsonb),
      COALESCE((p->>'updatedAt')::timestamptz, NOW())
    FROM deduped
    ON CONFLICT (tenant_id, stock_code) DO UPDATE SET
      xml_source_id = EXCLUDED.xml_source_id,
      source_name = EXCLUDED.source_name,
      external_id = EXCLUDED.external_id,
      barcode = EXCLUDED.barcode,
      title = EXCLUDED.title,
      subtitle = EXCLUDED.subtitle,
      invoice_title = EXCLUDED.invoice_title,
      description_html = EXCLUDED.description_html,
      brand_name = EXCLUDED.brand_name,
      category_name = EXCLUDED.category_name,
      category_tree = EXCLUDED.category_tree,
      images = EXCLUDED.images,
      video_url = EXCLUDED.video_url,
      vat_rate = EXCLUDED.vat_rate,
      desi = EXCLUDED.desi,
      preparation_days = EXCLUDED.preparation_days,
      warranty_months = EXCLUDED.warranty_months,
      stock_deduction_per_sale = EXCLUDED.stock_deduction_per_sale,
      max_purchase_qty = EXCLUDED.max_purchase_qty,
      xml_price_lock = EXCLUDED.xml_price_lock,
      status = EXCLUDED.status,
      buying_price = EXCLUDED.buying_price,
      market_price = EXCLUDED.market_price,
      sale_price = EXCLUDED.sale_price,
      min_price = EXCLUDED.min_price,
      marketplace_descriptions = EXCLUDED.marketplace_descriptions,
      trendyol_list_price = EXCLUDED.trendyol_list_price,
      trendyol_sale_price = EXCLUDED.trendyol_sale_price,
      hepsiburada_sale_price = EXCLUDED.hepsiburada_sale_price,
      total_xml_stock = EXCLUDED.total_xml_stock,
      reserved_order_stock = EXCLUDED.reserved_order_stock,
      net_available_stock = EXCLUDED.net_available_stock,
      trendyol_sync_status = EXCLUDED.trendyol_sync_status,
      trendyol_error_message = EXCLUDED.trendyol_error_message,
      hepsiburada_sync_status = EXCLUDED.hepsiburada_sync_status,
      hepsiburada_error_message = EXCLUDED.hepsiburada_error_message,
      tags = EXCLUDED.tags,
      product_url = EXCLUDED.product_url,
      variants_json = EXCLUDED.variants_json,
      updated_at = EXCLUDED.updated_at
    RETURNING 1
  )
  SELECT COUNT(*) INTO v_count FROM upserted;

  RETURN v_count;
END;
$$;

-- 7. Kiracı Bazlı Paralel (Fan-Out) 3 Saatlik pg_cron Tetikleyicisi
CREATE OR REPLACE FUNCTION private.trigger_3h_xml_sync()
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = private, public, net, extensions, pg_temp
AS $$
DECLARE
  v_cron_secret TEXT;
  v_base_url TEXT;
  v_tenant RECORD;
  v_req_id BIGINT := NULL;
BEGIN
  SELECT value INTO v_cron_secret
  FROM private.server_config
  WHERE key = 'cron_secret'
  LIMIT 1;

  IF v_cron_secret IS NULL OR trim(v_cron_secret) = '' THEN
    RAISE WARNING '[sopyo pg_cron] cron_secret henüz private.server_config tablosunda tanımlı değil; tetikleme atlandı.';
    RETURN NULL;
  END IF;

  SELECT COALESCE(NULLIF(trim(value), ''), 'https://xml-entegrasyon-orcin.vercel.app')
  INTO v_base_url
  FROM private.server_config
  WHERE key = 'app_base_url'
  LIMIT 1;

  IF v_base_url IS NULL OR v_base_url = '' THEN
    v_base_url := 'https://xml-entegrasyon-orcin.vercel.app';
  END IF;

  -- Aktif ve lisansı geçerli her kiracı için ayrı paralel HTTP isteği (fan-out)
  FOR v_tenant IN
    SELECT id
    FROM public.tenants
    WHERE is_active = TRUE
      AND (license_expires_at IS NULL OR license_expires_at > NOW())
    ORDER BY created_at ASC
  LOOP
    SELECT net.http_get(
      url := rtrim(v_base_url, '/') || '/api/cron/sync?tenantId=' || replace(v_tenant.id, ' ', '%20'),
      headers := jsonb_build_object(
        'Authorization', 'Bearer ' || trim(v_cron_secret),
        'Accept', 'application/json',
        'User-Agent', 'Sopyo-Supabase-pg_cron/2.0'
      ),
      timeout_milliseconds := 180000
    ) INTO v_req_id;
  END LOOP;

  RETURN v_req_id;
END;
$$;

-- 8. Tüm yeni/güncellenen RPC izinlerini yalnızca service_role olarak kilitle
REVOKE ALL ON FUNCTION public.sopyo_list_tenants_and_users(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sopyo_get_tenant_state(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sopyo_get_tenant_products_chunk(TEXT, TEXT, INT, INT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sopyo_save_tenant_meta_state(TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sopyo_upsert_products_chunk(TEXT, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.trigger_3h_xml_sync() FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.sopyo_list_tenants_and_users(TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.sopyo_get_tenant_state(TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.sopyo_get_tenant_products_chunk(TEXT, TEXT, INT, INT) TO service_role;
GRANT EXECUTE ON FUNCTION public.sopyo_save_tenant_meta_state(TEXT, TEXT, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.sopyo_upsert_products_chunk(TEXT, JSONB) TO service_role;
