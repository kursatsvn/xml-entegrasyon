# FAZ 12 — Resmi API Otonom Buybox Takibi ve Akıllı Yukarı/Aşağı Fiyatlama (MVP) Planı

> **Durum:** **Tamamlandı (08.12.2026)** *(Migration `0012_repricing_rules_and_events` canlı Supabase'e uygulandı; HB `variants[].buyboxOrders` 10-SKU düzeltmesi, TY `buybox-information`, `repricing-engine.ts` Smart Up-Repricing durum makinesi, `repricing-runner.ts` ve `/api/repricing/run` tamamlandı).*
> **Tahmini Geliştirme Süresi:** 5 – 6 İş Günü  
> **Ek Sunucu / Proxy Maliyeti:** `0 USD / ay` *(Mevcut Supabase `pg_cron + pg_net` kiracı bazlı fan-out + Vercel Serverless üzerinde çalışır; Hetzner/BullMQ veya paket sınırı yoktur)*  
> **Ana Referans Rapor:** [REKABET_ROBOTU_VE_FIYAT_ZEKASI_ARASTIRMA_RAPORU.md](./REKABET_ROBOTU_VE_FIYAT_ZEKASI_ARASTIRMA_RAPORU.md)  
> **Ön Koşul:** Faz 11 (`calculated_floor_price`, barem ölü bölge dedektörü ve XML maliyet devre kesicisi aktif olmalıdır).

---

## 1. Fazın Amacı ve Kapsamı

Resmi Trendyol ve Hepsiburada API'lerinden alınan **%100 yasal, sıfır ban riskli, sıfır proxy maliyetli** verilerle çalışan çekirdek **Rekabet Robotu MVP** katmanını devreye almaktır. Bu faz ayrıca mevcut kod tabanımızda tespit edilen **Hepsiburada `buybox-orders` şema uyumsuzluğunu** düzeltir ve rakiplerin en büyük eksiği olan **Kampanya Kilidi Korumalı Smart Up-Repricing (Yukarı Yönlü Kâr Maksimizasyonu)** motorunu canlıya taşır.

### Mevcut Kodda Tespit Edilen ve Bu Fazda Düzeltilecek Kritik Bulgu
- [src/lib/hepsiburada-api.ts](../src/lib/hepsiburada-api.ts) içindeki mevcut `fetchHepsiburadaBuyboxOrders` fonksiyonu SKU'ları `20`'şerli gönderip yanıtta `res.data?.buyboxOrderList` dizisini aramaktadır.
- Canlı üretim API doğrulamamızda Hepsiburada'nın resmi paket sınırının **`10` SKU** olduğu ve gerçek yanıt şemasının `{"variants": [{"sku": "HBCV...", "buyboxOrders": [{"rank": 1, "merchantName": "...", "price": 869.4, "dispatchTime": 1, "merchantRating": 7.0, "originalPrice": 869.4}]}]}` olduğu kanıtlanmıştır.

---

## 2. Aşamalı Uygulama Planı (5 Alt Aşama)

### Aşama 12.1 — Veritabanı Evrimi ve Değişim-Odaklı Olay Tablosu (`0012_repricing_rules_and_events.sql`)

- **Hedef Dosya:** `supabase/migrations/0012_repricing_rules_and_events.sql`
- **Şema Güncellemeleri (Geriye Dönük Tam Uyumlu):**
  1. **`public.price_robot_items` Tablosunun Genişletilmesi (`ALTER TABLE ... ADD COLUMN IF NOT EXISTS`):**
     - `strategy_mode TEXT NOT NULL DEFAULT 'win_buybox' CHECK (strategy_mode IN ('win_buybox', 'match_buybox', 'stay_above', 'profit_guard_only'))`
     - `enable_up_repricing BOOLEAN NOT NULL DEFAULT true`
     - `respect_barem_deadzone BOOLEAN NOT NULL DEFAULT true`
     - `auto_floor_from_cost BOOLEAN NOT NULL DEFAULT true` *(Açıkken Faz 11 `calculated_floor_price` altına manuel bile inilemez)*
     - `poll_tier TEXT NOT NULL DEFAULT 'warm_60m' CHECK (poll_tier IN ('hot_15m', 'warm_60m', 'cold_6h'))`
     - `has_multiple_sellers BOOLEAN NOT NULL DEFAULT false`
     - `second_seller_price NUMERIC(10,2)`
     - `third_seller_price NUMERIC(10,2)`
     - `competitor_rating NUMERIC(4,2)`
     - `competitor_dispatch_days INTEGER`
     - `campaign_locked BOOLEAN NOT NULL DEFAULT false`
     - `lock_reason TEXT` *(`'none' | 'trendyol_active_campaign' | 'hb_price_increase_disabled' | 'hb_locked' | 'floor_reached' | 'xml_drop_circuit_breaker' | 'bot_war_cooldown'`)*
     - `consecutive_undercut_count INTEGER NOT NULL DEFAULT 0`
     - `cooldown_until TIMESTAMPTZ`
     - `last_pushed_payload_hash TEXT` *(Redis olmadan doğrudan DB üzerinde Trendyol 15-dakika aynı payload yasağını korur)*
     - `last_price_changed_at TIMESTAMPTZ`
     - **Performans İndeksi:** `CREATE INDEX IF NOT EXISTS idx_price_robot_poll ON public.price_robot_items (tenant_id, is_active, marketplace, poll_tier);`
  2. **`public.price_change_events` (Mevcut Supabase 500 MB Kota Korumalı — Yalnızca Değişim Olayları Tablosu):**
     - Fiyat ve sıra değişmediğinde **asla satır yazılmaz** (`state-change-only`).
     - Sütunlar: `id UUID PRIMARY KEY`, `tenant_id TEXT NOT NULL`, `robot_item_id TEXT NOT NULL`, `product_id TEXT NOT NULL`, `marketplace TEXT NOT NULL`, `old_price NUMERIC(10,2)`, `new_price NUMERIC(10,2)`, `buybox_price NUMERIC(10,2)`, `second_seller_price NUMERIC(10,2)`, `old_rank INTEGER`, `new_rank INTEGER`, `expected_net_profit_tl NUMERIC(10,2)`, `reason_code TEXT NOT NULL`, `remote_batch_id TEXT`, `status TEXT NOT NULL DEFAULT 'applied'`, `error_message TEXT`, `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`.
     - **RLS Politikası:** `tenant_id = public.current_tenant_id()`.
     - **14 Günlük Otomatik Temizleme (`pg_cron`):** Mevcut ücretsiz Supabase disk kotasını şişirmemek için her gece `04:15`'te `created_at < now() - interval '14 days'` kayıtlarını temizleyen bakım fonksiyonu (`public.prune_old_price_change_events()`).

---

### Aşama 12.2 — Trendyol & Hepsiburada Resmi Buybox ve Kampanya Kilidi İstemcileri

- **Hedef Dosyalar:**
  - `src/lib/marketplace-api.ts`
  - `src/lib/hepsiburada-api.ts`
- **Uygulanacak Fonksiyonlar:**
  1. **Trendyol `fetchTrendyolBuyboxInformation(creds, barcodes: string[])`:**
     - `POST https://apigw.trendyol.com/integration/product/sellers/{sellerId}/products/buybox-information`
     - Barkodları **`10`'arlı** paketlere böler; dakikada güvenli `600 istek/dk` token-bucket sınırıyla çalıştırır.
     - Dönen `buyboxInfo[]` içinden `barcode`, `buyboxOrder`, `buyboxPrice`, `hasMultipleSeller`, `secondBuyboxPrice` (yoksa `null`), `thirdBuyboxPrice` (yoksa `null`) alanlarını normalize eder.
     - Ürün senkronizasyonundan gelen `hasActiveCampaign` ve `locked` bayraklarını `campaign_locked` kontrolüne bağlar.
  2. **Hepsiburada `fetchHepsiburadaBuyboxOrders(creds, hbSkus: string[])` (Canlı Şema Düzeltmesi):**
     - `GET https://listing-external.hepsiburada.com/buybox-orders/merchantid/{merchantId}?skuList=...`
     - Yalnızca `isSalable` ve geçerli `HBCV...`/`HBV...` kodlarını **`10`'arlı** paketlere böler (`180 istek/dk` güvenli limit).
     - `variants[].buyboxOrders[]` dizisini okur:
       - Kendi mağaza adımızla (`merchantName`) veya kendi güncel fiyatımızla eşleşen sırayı (`myRank`), 1. satıcıyı (`rank === 1`), 2. satıcıyı (`rank === 2`) ve ` excludedStores` (hariç tutulan rakipler) filtresinden sonraki **hedef rakibi** çıkarır.
       - `originalPrice > price` ise rakibin liste indirimi uyguladığını işaretler.
     - Listing servisindeki `priceIncreaseDisabled`, `priceDecreaseDisabled`, `isLocked`, `isFrozen` bayraklarını okur.

---

### Aşama 12.3 — Karar Motoru ve Smart Up-Repricing Durum Makinesi (`src/lib/repricing-engine.ts`)

- **Hedef Dosya:** `src/lib/repricing-engine.ts`
- **Karar Akışı (`decideOptimalPrice` — Saf ve Test Edilebilir Durum Makinesi):**
  1. **Ön Emniyet Kontrolleri (Hard Stops):**
     - `xml_cost_drop_locked === true` $\rightarrow$ Fiyat indirmeyi reddet (`reason: 'xml_drop_circuit_breaker'`).
     - `brand_authorized_confirmed === false` ve ürün markası mağazanın kendi markası değilse $\rightarrow$ Yalnızca `profit_guard_only` moduna izin ver, agresif Buybox kırmayı engelle.
     - Etkin taban fiyat: $P_{\text{floor}} = \text{autoFloorFromCost} ? \max(\text{minFloorPrice}, \; P_{\text{min\_hesaplanan}}) : \text{minFloorPrice}$. Mevcut fiyat $P_{\text{cur}} < P_{\text{floor}}$ ise rakibe bakmaksızın derhal $P_{\text{floor}}$'a yukarı çek (`reason: 'emergency_floor_rescue'`)!
  2. **Durum A — Buybox Bizde Değil (`buyboxRank > 1`):**
     - Hariç tutulan mağazalar elendikten sonraki en ucuz rakip fiyatı $P_{\text{comp}}$.
     - `strategy_mode === 'win_buybox'` $\Rightarrow P_{\text{raw}} = P_{\text{comp}} - \Delta_{\text{step}}$; `'match_buybox'` $\Rightarrow P_{\text{raw}} = P_{\text{comp}}$.
     - Eğer $P_{\text{raw}} < P_{\text{floor}}$ ise:
       - Rakip zararına satıyor! Fiyatı $P_{\text{floor}}$'a (veya rakibin stoğu bitene kadar marj korumalı $P_{\text{ceiling}}$ / standart kural fiyatına) sabitle (`lock_reason: 'floor_reached'`).
     - **Anti-Fiyat Savaşı (Bot Koruması):** Son 2 saatte `consecutive_undercut_count >= 5` olduysa (rakip bot saniyesinde kırıyorsa), `30 dk` `cooldown_until` uygula veya `match_buybox` moduna geçerek kâr erimesini durdur.
  3. **Durum B — Buybox 1. Sıra Bizde (`buyboxRank === 1`) & `enable_up_repricing === true`:**
     - **Kampanya Kilidi Kontrolü:** Trendyol `hasActiveCampaign` veya HB `priceIncreaseDisabled || isLocked` aktifse yukarı fiyatlama yapma (`lock_reason: 'campaign_locked'`).
     - **Tek Satıcı Kalındıysa (`hasMultipleSeller === false`):** Hedef $P_{\text{raw}} = P_{\text{ceiling}}$.
     - **2. Satıcı Varsa ($P_2 > P_{\text{cur}} + \Delta_{\text{step}}$):**
       - Hepsiburada'da rakibin `merchantRating` puanı bizden yüksekse veya `dispatchTime` süresi bizden kısaysa $\Delta_{\text{puan\_tamponu}} = 0.015 \cdot P_2$ güvenli marj bırakarak $P_{\text{raw}} = \min(P_{\text{ceiling}}, \; P_2 - \Delta_{\text{step}} - \Delta_{\text{puan\_tamponu}})$.
       - `learned_buybox_ceiling` varsa $P_{\text{raw}} \le \text{learned\_buybox\_ceiling}$.
     - **Kademeli Yükseltme Sınırı:** Pazaryeri `OutOfPriceRange` kilidine takılmamak için tek seferde en fazla `P_cur * 1.12` (`+%12`) artış uygula ve son artıştan bu yana en az `3 saat` geçmiş olmasını şart koş.
  4. **Durum C — Otomatik Geri Çekilme (Auto-Rollback):**
     - Son işlem `up_reprice` idiyse, aradan `< 45 dk` geçtiyse, $P_2$ düşmediği halde `buyboxRank > 1` olduysa: önceki fiyata geri dön ve başarısız olunan fiyatı `learned_buybox_ceiling` olarak kaydet.
  5. **Barem Ölü Bölge Son Dokunuşu:**
     - `respect_barem_deadzone === true` ve hesaplanan $P_{\text{raw}}$ ölü bölgedeyse (`[200.00, 241.23)` vb.) ve `199.90 >= P_floor` ise $P_{\text{final}} = 199.90$ (`reason: 'barem_snap_199_90'`).

---

### Aşama 12.4 — Güvenli Toplu Fiyat Gönderici ve Cron / Manuel Tetikleyici

- **Hedef Dosyalar:**
  - `src/lib/repricing-runner.ts` *(Kiracı bazlı orkestratör)*
  - `src/app/api/repricing/run/route.ts` *(Manuel tek mağaza çalıştırma & `CRON_SECRET` korumalı zamanlayıcı ucu)*
- **Pazaryeri Yazma Korumaları:**
  - **Değişim Filtresi:** `Math.abs(newPrice - currentPrice) < 0.05` olan ürünler API gönderim paketine dahil edilmez (Trendyol **15 dakika aynı payload yasağına** `%100` uyum).
  - **Tek Toplu Paket:** Bir mağazanın aynı çalışmada değişen tüm Trendyol fiyatları tek `price-and-inventory` (`max 1.000`) isteğinde, tüm Hepsiburada fiyatları tek `inventory-uploads` (`max 4.000`, eşzamanlı `< 5` kontrolüyle) isteğinde gönderilir.
  - Gönderilen ürünlerde `xmlPriceLock = true` işaretlenerek 3 saatlik rutin XML senkronizasyonunun robotun belirlediği rekabetçi fiyatı yanlışlıkla ezmesi engellenir *(ancak Faz 11 taban fiyatı $P_{\text{min}}$ her XML senkronunda güncellenmeye devam eder!)*.

---

### Aşama 12.5 — Rekabet Robotu Kontrol Paneli Güncellemesi (`BulkAndRobotView.tsx`)

- **Hedef Dosya:** `src/components/views/BulkAndRobotView.tsx` (`tab === 'robot'`)
- **Yeni Arayüz Yetenekleri:**
  - Ürün ekleme modalında **Canlı Net Kâr & Otomatik Taban Fiyat ($P_{\text{min}}$) Önizlemesi** + **"Bu markanın sahibi veya yetkili satıcısıyım"** onay kutusu.
  - Robot tablosunda: `1. Satıcı Fiyatı`, `2. Satıcı Fiyatı`, `Tahmini Net Kâr (₺ / %)`, `Strateji Rozeti` (`Buybox Kazan`, `Yukarı Kâr Maksimizasyonu`, `Barem 199,90 Koruması`), `Kilit Durumu` (`Kampanya Kilitli`, `Taban Fiyatta Durdu`, `Rakip Bot Beklemede`).
  - Son 30 günlük fiyat değişim zaman çizelgesi (`price_change_events` çekmecesi).

---

## 3. Doğrulama ve Test Kriterleri (Definition of Done)

1. **Durum Makinesi Senaryo Testleri (`12` Senaryo):**
   - Zararına rakip fiyatında $P_{\text{floor}}$ altına inmeme, 2. satıcı `380 TL` iken `310 TL`'deki 1. sıra fiyatımızı `+%12` adımla yukarı çekme, aktif kampanyada yukarı fiyatlamayı durdurma, barem ölü bölgesinde `199,90 TL`'ye snap etme ve 5 ardışık bot kırılımında `cooldown` moduna girme testlerinin tamamının geçmesi.
2. **Canlı Salt-Okunur Buybox Testi:**
   - Trendyol `buybox-information` (10 barkod) ve düzeltilmiş Hepsiburada `buybox-orders` (10 HB SKU, `variants[].buyboxOrders` şeması) sorgularının sıfır parse hatasıyla gerçek sıra ve 1./2. satıcı fiyatlarını döndürmesi.
3. **XML Çakışma Testi:**
   - Robotta aktif olan bir üründe 3 saatlik XML senkronizasyonu çalıştığında stok güncellenirken robot fiyatının ezilmediğinin; ancak XML alış maliyetine zam geldiğinde $P_{\text{floor}}$ yükseldiği için robotun fiyatı yeni tabanın üstüne çıkardığının doğrulanması.
