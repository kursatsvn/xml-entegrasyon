# FAZ 11 — Tam Doğruluklu Kârlılık, Taban Fiyat ($P_{\text{min}}$), Komisyon Öğrenme ve Kargo Barem Zekası Planı

> **Durum:** **Tamamlandı (08.12.2026)** *(Migration `0011_profit_and_fee_engine` canlı Supabase'e uygulandı; `profit-intelligence.ts` birim testleri, canlı HB/TY komisyon servisleri, `/api/profit/*` uçları ve arayüz tamamlandı).*
> **Tahmini Geliştirme Süresi:** 4 – 5 İş Günü  
- **Taban Fiyat (`%1` Stopaj Varsayılan Açık — Mağaza Ayarından Kapatılabilir):**
  - **Kesinleşen Karar (08.12.2026):** `%1` E-Ticaret Stopajı mağaza genel ayarlarında **varsayılan olarak açık (`includeWithholdingTax = true`)** gelir; vergi mahsubu yapan ve fiyata yansıtmak istemeyen mağazalar **Firma / Mağaza Ayarları** ekranından tek tıkla kapatabilir.
  - Paket limitleri (`Standart vs Pro`), Supabase Pro ve Hetzner/BullMQ kapsamdan çıkarılmıştır; tüm özellikler kısıtsız olarak mevcut **Vercel + mevcut Supabase (`500 MB` kotasına uyumlu hafif şema)** üzerinde çalışır.  
> **Ana Referans Rapor:** [REKABET_ROBOTU_VE_FIYAT_ZEKASI_ARASTIRMA_RAPORU.md](./REKABET_ROBOTU_VE_FIYAT_ZEKASI_ARASTIRMA_RAPORU.md)  
> **Uygulanan Yetenekler:** `pricing-strategy`, `saas-multi-tenant`, `architect-review`, `security-auditor`, `writing-plans`

---

## 1. Fazın Amacı ve Mevcut Sistemdeki Tespit Edilen Eksikler

Mevcut sistemde ([src/lib/pricing-engine.ts](../src/lib/pricing-engine.ts) `calculateProfitBreakdown` satır 127–148):
1. **Asimetrik KDV Hatası:** Kargo gideri ürünün kendi KDV oranıyla (`vatRate`, örn. tekstilde `%10`) çarpılıyor; oysa kargo, komisyon ve platform hizmet faturası pazaryeri tarafından her zaman **`%20` KDV** ile kesilir.
2. **Eksik Gider Kalemleri:** `1 Ocak 2025` (9284 sayılı CB Kararı) itibarıyla yürürlükte olan **`%1` E-Ticaret Stopajı**, **Platform Hizmet Bedeli** (Trendyol Standart `13,19 TL` / *Bugün Kargoda* `5,99 TL` KDV dahil), paketleme/operasyon maliyeti ve iade kargo yanma karşılığı hesapta yoktur.
3. **Sabit Kargo Varsayımı:** Satış fiyatına göre sıçrayan **Parçalı Kargo Baremi** ($B_1 = 200\text{ TL}$, $B_2 = 350\text{ TL}$ vb.) ve **Barem Ölü Bölge (`200,00 TL – 241,23 TL` $\rightarrow$ `199,90 TL`)** arbitrajı bulunmamaktadır.
4. **Statik Komisyon:** Hepsiburada'nın canlı `GET /commissions/merchantid/{merchantId}?skuList=...` servisi ve Trendyol'un `GET /integration/finance/che/sellers/{sellerId}/settlements` hakediş servisi üzerinden gerçek komisyon oranı otomatik çekilmemektedir.

Bu faz, **otonom fiyat kırmaya başlamadan önce** hiçbir ürünün tek kuruş zararına satılmamasını garantileyen matematiksel çekirdeği, komisyon öğreniciyi ve `(p, k, .90)` kural tavsiye simülatörünü inşa eder.

---

## 2. Aşamalı Uygulama Planı (5 Alt Aşama)

### Aşama 11.1 — Veritabanı Şeması, Parametrik Barem Tablosu ve RLS (`0011_profit_and_fee_engine.sql`)

- **Hedef Dosya:** `supabase/migrations/0011_profit_and_fee_engine.sql`
- **Oluşturulacak Tablolar:**
  1. **`public.marketplace_fee_schedules` (Versiyonlu Global Pazaryeri Gider & Barem Tablosu):**
     - Sütunlar:
       - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
       - `marketplace TEXT NOT NULL CHECK (marketplace IN ('Trendyol', 'Hepsiburada'))`
       - `carrier_code TEXT NOT NULL DEFAULT 'default'` (`'tex'`, `'hepsijet'`, `'aras'`, `'yurtici'`, `'ptt'`, `'surat'`)
       - `effective_from DATE NOT NULL DEFAULT CURRENT_DATE`
       - `is_active BOOLEAN NOT NULL DEFAULT true`
       - `barem_tier1_max_price NUMERIC(10,2) NOT NULL` *(örn. `200.00`)*
       - `barem_tier1_cost_excl_vat NUMERIC(10,2) NOT NULL` *(örn. `43.33`)*
       - `barem_tier2_max_price NUMERIC(10,2) NOT NULL` *(örn. `350.00`)*
       - `barem_tier2_cost_excl_vat NUMERIC(10,2) NOT NULL` *(örn. `74.16`)*
       - `barem_max_desi NUMERIC(6,2) NOT NULL DEFAULT 10.0`
       - `desi_rates_excl_vat JSONB NOT NULL DEFAULT '{}'::jsonb` *(`{"0_2": 82.50, "3_5": 98.00, "6_10": 124.00, ...}`)*
       - `service_fee_std_excl_vat NUMERIC(10,2) NOT NULL DEFAULT 10.99` *(`13.19 / 1.20`)*
       - `service_fee_fast_excl_vat NUMERIC(10,2) NOT NULL DEFAULT 4.99` *(`5.99 / 1.20`)*
       - `withholding_tax_rate NUMERIC(5,4) NOT NULL DEFAULT 0.0100` *(`%1` stopaj)*
       - `expense_vat_rate NUMERIC(5,4) NOT NULL DEFAULT 0.2000` *(`%20` gider faturası KDV)*
     - **RLS Politikası:** Tüm oturum açmış kullanıcılar `SELECT` yapabilir; yalnızca `super_admin` (`public.is_super_admin()`) `INSERT / UPDATE / DELETE` yapabilir.
     - **Seed Verisi:** Trendyol (TEX & standart kargolar) ve Hepsiburada (HepsiJet & anlaşmalı kargolar) güncel varsayılan barem tabloları migration içinde `INSERT ... ON CONFLICT DO NOTHING` ile yüklenir.
  2. **`public.product_cost_profiles` (Kiracı Bazlı Ürün Maliyet, Komisyon & Zarar Kilidi Tablosu):**
     - Sütunlar:
       - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
       - `tenant_id TEXT NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE`
       - `product_id TEXT NOT NULL REFERENCES public.products(id) ON DELETE CASCADE`
       - `marketplace TEXT NOT NULL CHECK (marketplace IN ('Trendyol', 'Hepsiburada'))`
       - `commission_rate NUMERIC(5,2) NOT NULL DEFAULT 21.00`
       - `commission_source TEXT NOT NULL DEFAULT 'category_default' CHECK (commission_source IN ('api', 'settlement', 'category_default', 'manual'))`
       - `payment_term_days INTEGER` *(HB `/commissions` yanıtındaki `paymentTermInDays`)*
       - `packaging_cost_excl_vat NUMERIC(10,2) NOT NULL DEFAULT 5.00`
       - `return_rate_pct NUMERIC(5,2) NOT NULL DEFAULT 3.00`
       - `include_withholding_tax BOOLEAN NOT NULL DEFAULT true` *(Mağaza ayarındaki `%1` stopaj varsayılanından miras alır; varsayılan `true`, mağaza ayarından kapatılabilir)*
       - `is_same_day_shipping BOOLEAN NOT NULL DEFAULT false`
       - `min_profit_tl NUMERIC(10,2) NOT NULL DEFAULT 25.00`
       - `min_profit_pct NUMERIC(5,2) NOT NULL DEFAULT 10.00`
       - `profit_target_mode TEXT NOT NULL DEFAULT 'max_of_both' CHECK (profit_target_mode IN ('fixed_tl', 'margin_pct', 'max_of_both'))`
       - `last_valid_xml_buying_price NUMERIC(10,2)` *(Ani XML düşüşü devre kesicisi için referans)*
       - `xml_cost_drop_locked BOOLEAN NOT NULL DEFAULT false`
       - `calculated_floor_price NUMERIC(10,2) NOT NULL DEFAULT 0`
       - `barem_deadzone_warning JSONB` *(`{"inDeadzone": true, "snapPrice": 199.90, "deadzoneUpper": 241.23, "extraProfitTl": 18.40}`)*
       - `learned_buybox_ceiling NUMERIC(10,2)`
       - `brand_authorized_confirmed BOOLEAN NOT NULL DEFAULT false`
       - `updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`
     - **İndeks & Kısıt:** `UNIQUE (tenant_id, product_id, marketplace)` + `(tenant_id, marketplace, xml_cost_drop_locked)`.
     - **RLS Politikası:** `tenant_id = public.current_tenant_id()` (`SELECT, INSERT, UPDATE, DELETE` + `WITH CHECK`).

---

### Aşama 11.2 — Matematiksel Taban Fiyat, Barem Ölü Bölge ve Simülasyon Çekirdeği (`src/lib/profit-intelligence.ts`)

- **Hedef Dosyalar:**
  - Yeni modül: `src/lib/profit-intelligence.ts`
  - Tip tanımları: `src/types/sopyo.ts` (`MarketplaceFeeSchedule`, `ProductCostProfile`, `ProfitEvaluationResult`, `RuleRevisionSuggestion`)
- **Uygulanacak Saf (Pure) Fonksiyonlar:**
  1. `computeMarginalRetentionAlpha({ productVatRate, commissionPct, withholdingTaxRate, includeWithholdingTax })`:
     $$\alpha = \frac{1 - s}{1 + v_p} - \frac{c}{1.20}$$
     *(Eğer $\alpha \le 0.05$ ise geçersiz komisyon/marj hatası fırlatarak sıfıra bölünmeyi önler).*
  2. `resolvePiecewiseShippingExclVat(salePriceInclVat, desi, schedule)`:
     - $d \le \text{barem\_max\_desi}$ ise $P < B_1 \Rightarrow S_1$, $B_1 \le P < B_2 \Rightarrow S_2$, $P \ge B_2 \Rightarrow S_{\text{desi}}(d)$; $d > \text{barem\_max\_desi}$ ise her fiyatta $S_{\text{desi}}(d)$.
  3. `evaluateNetProfitAtPrice(salePriceInclVat, input)`:
     - KDV hariç ürün tedarik maliyeti ($C_{\text{xml\_excl}}$ — XML kaynağı `taxIncludedMode`'a göre KDV'den arındırılmış), paketleme ($C_{\text{paket}}$), iade kargo karşılığı ($\frac{r}{1-r} \cdot 2 S(P, d)$), hizmet bedeli ($H$) ve net kâr $\Pi_{\text{net}}(P)$ ile net kâr marjı $\Pi_{\text{net}}(P) / P$ değerlerini kuruş hassasiyetinde döndürür.
  4. `calculateExactFloorPrice(input)`:
     - Her barem dilimi $i \in \{1, 2, 3\}$ için kapalı form $P_{\text{min}}^{(i)}$ adaylarını çözer, kendi dilim sınırlarıyla kesişimini kontrol eder ve hedef kâr koşulunu (`fixed_tl`, `margin_pct` veya `max_of_both`) sağlayan **en küçük KDV dahil satış fiyatını** bulur.
  5. `detectBaremDeadZone(currentOrTargetPrice, floorPrice, input)`:
     - Her barem eşiği $B_k \in \{B_1, B_2\}$ için $B_k^- = B_k - 0.10$ ve $P_{\text{ölü\_üst}}(B_k) = B_k^- + \frac{\Delta S_k}{\alpha}$ aralığını hesaplar.
     - Eğer $P \in [B_k, P_{\text{ölü\_üst}}(B_k))$ ve $B_k^- \ge P_{\text{min}}$ ise `snapToPrice = B_k^-` (`199.90` veya `349.90`) ve kazanılacak net kâr farkını (`profitGainTl`) döndürür.
  6. `suggestXmlRuleRevisions({ targetPrice, baseCost, currentRule, bracketProducts, costProfiles })`:
     - Hedef fiyata inmek/çıkmak için:
       - Seçenek A: Sadece yüzdeyi güncelle ($p_{\text{öneri}}$, $\Delta p$)
       - Seçenek B: Sadece ekstra TL'yi güncelle ($k_{\text{öneri}}$, $\Delta k$)
       - Seçenek C: Barem kırılım noktası (`.90`) psikolojik fiyatı
     - Aynı XML fiyat dilimindeki (`ruleMinPrice <= basePrice < ruleMaxPrice`) tüm ürünlerde kaç ürünün kârlı kalacağını, kaç ürünün $P_{\text{min}}$ altına düşeceğini simüle eder; zarara düşen ürün varsa `"Genel kuralı bozma -> Tekil Ürün Fiyat Kilidi uygula"` uyarısı üretir.
  7. `checkXmlCostDropCircuitBreaker(prevBuyingPrice, newBuyingPrice, thresholdPct = 35)`:
     - `newBuyingPrice <= 0` veya `(prevBuyingPrice - newBuyingPrice) / prevBuyingPrice >= 0.35` ise `xml_cost_drop_locked = true` döndürür (`XML entegrasyon motoruna` bağlanır).

---

### Aşama 11.3 — Canlı Pazaryeri Komisyon & Vade Öğrenme Servisleri

- **Hedef Dosyalar:**
  - `src/lib/hepsiburada-api.ts` $\rightarrow$ `fetchHepsiburadaCommissions(creds, hbSkus: string[])`
  - `src/lib/marketplace-api.ts` $\rightarrow$ `learnTrendyolCommissionsFromSettlements(creds, lookbackDays = 30)`
- **Teknik Detaylar:**
  1. **Hepsiburada Canlı Komisyon (`GET https://listing-external.hepsiburada.com/commissions/merchantid/{merchantId}?skuList=...`):**
     - Yalnızca `HBCV...` / `HBV...` (`hepsiburadaSku`) kabul ettiği canlı doğrulandığı için ürünleri `50`'şerli paketlere böler (`240 req/dk` rate-limit korumalı).
     - Dönen `commissions[].rate` ve `paymentTermInDays` değerlerini `product_cost_profiles` tablosuna `commission_source = 'api'` olarak yazar *(kullanıcı `commission_source = 'manual'` seçmişse ezmez)*.
  2. **Trendyol Hakediş Komisyon Öğrenici (`GET https://apigw.trendyol.com/integration/finance/che/sellers/{sellerId}/settlements`):**
     - Son 30 günlük `Sale` tipindeki hakediş kayıtlarını `15` günlük pencerelerle okur; her `barcode` için gerçekleşen en güncel `commissionRate` değerini çıkarır.
     - Aynı `pimCategoryId` / `categoryName` altındaki hiç satılmamış kardeş ürünlere medyan kategori komisyonunu `commission_source = 'settlement'` veya `'category_default'` olarak yayar.

---

### Aşama 11.4 — API Uç Noktaları ve Zod Şema Doğrulaması

- **Hedef Dosyalar:**
  - `src/lib/validators.ts` (Zod doğrulama şemaları)
  - `src/app/api/profit/evaluate/route.ts` *(Tekil/toplu taban fiyat, ölü bölge ve kural simülasyonu)*
  - `src/app/api/profit/sync-commissions/route.ts` *(HB `/commissions` + TY `settlements` komisyon senkronizasyonu)*
- **Güvenlik Kuralları:**
  - `requireAuthenticatedTenant(request)` zorunlu; `tenant_id` asla istemci body'sinden alınmaz, oturumdan bağlanır.
  - Tüm sayısal oranlar (`0 <= commissionRate <= 60`, `0 <= returnRatePct <= 40`, `minProfitTl >= -1000`) Zod ile sınırlandırılır.

---

### Aşama 11.5 — Kullanıcı Arayüzü: Gerçek Net Kâr Kırılımı, Barem Uyarı Rozeti ve Kural Tavsiye Simülatörü

- **Hedef Dosyalar:**
  - `src/components/views/BulkAndRobotView.tsx` (`Fiyat Robotu` & `Hızlı XML Fiyat Kuralı` kartı)
  - `src/components/views/ProductsView.tsx` (Ürün detay çekmecesindeki kârlılık sekmesi + liste görünümünde `"Ölü Bölge: 199,90 TL ile +18,40 TL Ek Kâr"` rozeti)
  - `src/components/views/GeneralSettingsPanel.tsx` (Mağaza bazlı **`"%1 E-Ticaret Stopajını Taban Fiyat Hesabına Dahil Et"`** anahtarı — varsayılan **Açık**, isteyen mağaza kapatabilir + varsayılan paketleme maliyeti ve kargo barem profili ayarları)
- **UX Standartları (Faz 7 Uyumu):**
  - Komisyon çekme ve toplu taban fiyat hesaplama butonları `useOperation().runOperation` (`OperationLockModal` + aşama ilerleme sayacı) ile çalışır.

---

## 3. Doğrulama ve Test Kriterleri (Definition of Done)

1. **Birim Matematik Testi (`node --experimental-strip-types`):**
   - `%10` ürün KDV'si, `%18` komisyon, `%1` stopaj, `10,99 TL` KDV hariç hizmet bedeli ve `200 TL` barem sıçraması senaryosunda $\alpha = 0.7500$, ölü bölge üst sınırının `241,23 TL` ve `215,00 TL` yerine `199,90 TL`'ye inildiğinde net kârın arttığının otomatik assertion ile doğrulanması.
   - XML alış fiyatı `200 TL`'den `90 TL`'ye (`%55` düşüş) çekildiğinde `xml_cost_drop_locked = true` devre kesicisinin tetiklenmesi.
2. **Canlı Salt-Okunur Entegrasyon Testi:**
   - Hepsiburada `/commissions` servisinden `50` SKU'luk paketin `HTTP 200` ile çekilip `product_cost_profiles` tablosuna yazılması ve RLS ile farklı kiracıdan erişilememesinin doğrulanması.
3. **Derleme Kontrolü:** `npm run build` ve TypeScript tip kontrolünün sıfır hata ile geçmesi.
