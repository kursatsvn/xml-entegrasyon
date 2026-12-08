# FAZ 13 — Vitrin Kampanya, Kupon ve Efektif Fiyat Zekası Planı *(Mevcut Vercel + Supabase Mimarisi)*

> **Durum:** **Tamamlandı (08.12.2026)** *(Migration `0013_shared_market_intel` canlı Supabase'e uygulandı; `storefront-intel.ts`, `/api/storefront/intel` ve `repricing-runner.ts` efektif fiyat entegrasyonu tamamlandı).*
> **Tahmini Geliştirme Süresi:** 4 – 5 İş Günü  
> **Altyapı Kararı (08.12.2026):** Harici Hetzner VPS, Redis/BullMQ, Supabase Pro ve paket limitleri kapsamdan çıkarılmıştır. Tüm yapı doğrudan **mevcut Vercel Serverless + mevcut Supabase (`pg_cron` + `shared_market_intel` tablosu)** üzerinde sıfır ek sunucu maliyetiyle çalışacak şekilde sadeleştirilmiştir.  
> **Ana Referans Rapor:** [REKABET_ROBOTU_VE_FIYAT_ZEKASI_ARASTIRMA_RAPORU.md](./REKABET_ROBOTU_VE_FIYAT_ZEKASI_ARASTIRMA_RAPORU.md)

---

## 1. Fazın Amacı

Resmi Trendyol ve Hepsiburada Buybox API'leri rakibin liste/satış fiyatını (`300,00 TL`) verirken vitrindeki **"Sepette %10 İndirim"**, **"40 TL Satıcı Kuponu"** veya **"3 Al 2 Öde"** kampanyalarını döndürmez. Bu faz, herhangi bir harici kuyruk sunucusu kurmadan, doğrudan PostgreSQL üzerinde **mağazalar arası paylaşımlı önbellek (`shared_market_intel`)** ve olay-güdümlü hafif kontrol ile rakibin gerçek **efektif müşteri fiyatını** Faz 12 karar motoruna besler.

---

## 2. Aşamalı Uygulama Planı (4 Alt Aşama)

### Aşama 13.1 — Paylaşımlı Vitrin Önbellek Şeması ve 500 MB Kota Koruması (`0013_shared_market_intel.sql`)

- **Hedef Dosya:** `supabase/migrations/0013_shared_market_intel.sql`
- **Tablo: `public.shared_market_intel`**
  - Kiracıdan bağımsız (`tenant_id` sütunu yok), `UNIQUE (marketplace, external_product_key)` anahtarıyla tutulur; birden fazla mağaza aynı ürünü takip ettiğinde tek satır güncellenir (`< 5 MB` disk kullanımı).
  - Sütunlar:
    - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
    - `marketplace TEXT NOT NULL CHECK (marketplace IN ('Trendyol', 'Hepsiburada'))`
    - `external_product_key TEXT NOT NULL` *(Trendyol `contentId` / `barcode`; Hepsiburada `hbSku`)*
    - `category_id TEXT`
    - `product_url TEXT`
    - `list_price NUMERIC(10,2)`
    - `effective_price NUMERIC(10,2)` *(Kupon ve tekil sepet indirimi düşülmüş efektif fiyat)*
    - `coupon_amount NUMERIC(10,2) NOT NULL DEFAULT 0`
    - `coupon_min_spend NUMERIC(10,2)`
    - `basket_discount_pct NUMERIC(5,2) NOT NULL DEFAULT 0`
    - `multi_buy_offer TEXT`
    - `has_flash_badge BOOLEAN NOT NULL DEFAULT false`
    - `has_free_shipping_badge BOOLEAN NOT NULL DEFAULT false`
    - `low_stock_signal INTEGER`
    - `fetch_status TEXT NOT NULL DEFAULT 'ok' CHECK (fetch_status IN ('ok', 'skipped_waf', 'not_found', 'stale'))`
    - `locked_until TIMESTAMPTZ` *(Eşzamanlı iki Serverless çağrısının aynı ürünü aynı anda çekmesini önleyen atomik PostgreSQL kilidi)*
    - `expires_at TIMESTAMPTZ NOT NULL`
    - `updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`
  - **Otomatik Temizlik (`pg_cron`):** 7 gündür hiçbir aktif robot kuralı tarafından sorgulanmayan bayat (`expires_at < now() - interval '7 days'`) vitrin satırları her gece otomatik silinerek mevcut Supabase disk kotası temiz tutulur.
  - **RLS & KVKK:** Sıfır kişisel veri (yorum yazarı/müşteri verisi parse edilmez). Oturum açmış mağazalar yalnızca `SELECT` yapabilir; yazma yalnızca sunucu tarafındadır.

---

### Aşama 13.2 — Olay-Güdümlü Hafif Vitrin Okuyucu ve Katı WAF/Etik Koruması (`src/lib/storefront-intel.ts`)

- **Hedef Dosya:** `src/lib/storefront-intel.ts`
- **Çalışma Prensibi:**
  1. **Ücretsiz Resmi API Ön Elemesi (`%85+` Tasarruf):**
     - Tek satıcılı (`hasMultipleSeller === false`) ürünlerde vitrin sorgusu **hiç çalıştırılmaz**.
     - Yalnızca resmi API'de `buyboxOrder > 1` olan veya `buyboxPrice` değişimi tespit edilen ve `expires_at < now()` olan ürünler (çalışma başına en fazla `15` sıcak ürün, `60 dk TTL`) kontrol edilir.
  2. **PostgreSQL Atomik Tekilleştirme (`UPDATE ... WHERE locked_until IS NULL OR locked_until < now()`):**
     - Redis kullanmadan doğrudan Postgres satır kilidiyle aynı ürün için mükerrer istek atılması engellenir.
  3. **Katı Anti-Bot / CAPTCHA Politikası:**
     - İsteklerde görsel/CSS/font indirilmez (`~20 KB` hafif yanıt).
     - Herhangi bir Cloudflare Turnstile, CAPTCHA veya anti-bot doğrulama kapısı görülürse sistem bunu çözmeye veya aşmaya **kesinlikle çalışmaz**; kaydı anında `fetch_status = 'skipped_waf'` (`expires_at = now() + 2 hours`) işaretler ve Faz 12 karar motoru kesintisiz şekilde **resmi API `buyboxPrice`** verisiyle (`fallback`) çalışmaya devam eder.
     - Opsiyonel `STOREFRONT_PROXY_URL` ortam değişkeni tanımlıysa vitrin okumaları bu kanaldan geçer; tanımlı değilse vitrin katmanı devre dışı kalıp yalnızca resmi API kullanılır.

---

### Aşama 13.3 — Karar Motoruna Efektif Fiyat Entegrasyonu (`src/lib/repricing-engine.ts`)

- **Hedef Dosya:** `src/lib/repricing-engine.ts`
- `shared_market_intel` üzerinde taze (`fetch_status === 'ok'` ve `expires_at > now()`) bir `effective_price` varsa:
  - Rakip hedef fiyatı olarak resmi liste fiyatı yerine `effective_price` baz alınır (ancak Faz 11 maliyet tabanı $P_{\text{min}}$ kilidi yine **asla delinmez**).
  - Rakip çoklu alım (`3 Al 2 Öde`) yapıyorsa tekil birim fiyatı kırmak yerine kullanıcı panelinde `"Rakip Çoklu Alım Kampanyasında"` bilgi rozeti gösterilir.

---

### Aşama 13.4 — Arayüzde Kampanya & Efektif Fiyat Rozetleri (`BulkAndRobotView.tsx`)

- **Hedef Dosya:** `src/components/views/BulkAndRobotView.tsx`
- Rekabet Robotu tablosunda rakip fiyat sütununun altına:
  - `"Liste: 300 ₺ → Kuponlu Efektif: 260 ₺"`
  - `"Sepette %10 İndirim"` / `"Flaş Ürün"` uyarı etiketleri eklenir.

---

## 3. Doğrulama ve Test Kriterleri (Definition of Done)

1. **Tekilleştirme & Kota Testi:** Aynı barkodu takip eden 2 farklı mağaza için `expires_at` süresi dolmadan ikinci kez dış istek atılmadığının ve 7 gün sonunda bayat önbellek kayıtlarının temizlendiğinin doğrulanması.
2. **Kesintisiz Fallback Testi:** `skipped_waf` veya zaman aşımı (`3 sn` sıkı timeout) durumunda hiçbir hata fırlatılmadan resmi API `buyboxPrice` ile fiyat kararının üretildiğinin doğrulanması.
