# Faz 10 — İlk Müşteri (2. Kiracı) Hazırlık Denetim Raporu ve Çok Kiracılı SaaS Geçiş Planı

> **Tarih:** 08.12.2026  
> **Kullanılan Yetenekler (Skills):** `saas-multi-tenant`, `architect-review`, `security-auditor`, `writing-plans`  
> **Kullanılan Canlı MCP Denetimleri:** `supabase_mcp` (`get_advisors` Security & Performance, `execute_sql` RPC/Cron/Boyut analizi) • `vercel-plugin_vercel` (`get_project`, `get_team`, `filter_project_envs`, `get_runtime_errors`)  
> **Hedef:** Sisteme dışarıdan gelecek **ilk ticari müşteriyi (2. kiracı/mağaza)** sıfır veri çakışması, sıfır marka/adres sızıntısı ve yüksek performansla canlıya almak.  
> **Uygulama Durumu:** **Faz 10A & Faz 10B Tamamlandı (08.12.2026)** *(Faz 10A canlı Production `bf50a63` üzerinde yayında; Faz 10B kurulum sihirbazı ve şifre sıfırlama akışı tamamlandı).*

---

## 0. Kesinleşen Mimari ve Ürün Kararları (08.12.2026)

1. **Kapalı (B2B) Müşteri Kabul Modeli:** `/login` ekranındaki herkese açık *"Ücretsiz Kayıt Ol"* sekmesi ve açık `action: 'register'` uç noktası tamamen kapatılacak; tüm yeni müşteri mağazaları ve kullanıcı hesapları **yalnızca Süper Admin panelinden** oluşturulacak.
2. **Müşteriye Özel Hepsiburada `_dev` Entegratör Bilgisi:** Yeni açılan mağazalarda Hepsiburada `Entegratör Kullanıcı Adı (User-Agent)` alanı boş (`''`) gelecek (yalnızca örnek placeholder gösterilecek); **her müşteri kendi `_dev` User-Agent bilgisini kendisi girecek** (mevcut LuneRose kaydı korunacak).
3. **Kategori Motoru Sektör Genişletmesi (Ertelendi — Not Alındı):** İlk müşterinin sektörü şu an belirsiz olduğu için **çok sektörlü kategori motoru genişletmesi müşteri sektörü netleştiğinde güncellenecek şekilde not alındı**. Faz 10A kapsamında yalnızca yeni müşterinin ürünlerine LuneRose'a ait sabit `"Aria's Closet"` markasının, `'AX'` stok kodu önekinin ve `7853340 / 7853341` Trendyol adres ID'lerinin sızması engellenecek.
4. **Uygulama Sırası:** Ek plan tamamlandıktan sonra **önce Faz 10A**, onun doğrulamasından sonra **Faz 10B** uygulanacak.

---

## 1. Yönetici Özeti: "Şu An İlk Müşteriyi Alabilir miyiz?"

**Kısa Yanıt:** Altyapının **%70'i hazır**, ancak **bugün hiçbir kod değişikliği yapmadan dışarıdan ilk müşteriyi içeri alırsak 4 kritik bloklayıcı (P0) hata yaşanır.** Bu 4 P0 maddesi yaklaşık **1–2 günlük odaklanmış bir geliştirme sprinti (Faz 10A)** ile kapatıldığında ilk müşteriyi güvenle canlıya alabiliriz.

| Katman | Mevcut Hazırlık | Durum Özeti |
| :--- | :---: | :--- |
| **Kimlik Doğrulama & Oturum (`@supabase/ssr`)** | `%80` | Sunucu doğrulamalı Auth, RLS ve imzalı Süper Admin mağaza geçişi hazır; ancak `/login` ekranında Süper Admin e-postası açık yazıyor ve kayıtlarda onay/davet kilidi yok. |
| **Veritabanı & Kiracı Veri İzolasyonu** | `%55` | 16 tabloda `tenant_id` ve RLS var; fakat sunucu RPC'leri tüm kiracıları tek seferde okuyup yazdığı için **eşzamanlı işlemlerde veri ezilmesi (Lost Update)** riski mevcut. |
| **3 Saatlik Otomatik Cron (`pg_cron + pg_net`)** | `%75` | Son 9 günde **83/83 (%100)** hatasız çalıştı (~36 sn/çalışma). Ancak çoklu kiracıda tek HTTP isteği içinde sıralı döngü yerine **kiracı bazlı paralel (fan-out) tetiklemeye** geçilmeli. |
| **Pazaryeri & Katalog Motoru (Trendyol / HB)** | `%45` | **En kritik engel:** Eşleşmeyen marka/kategoriler şu an sabit olarak LuneRose'a ait `"Aria's Closet"` markasına, `"Fantezi İç Çamaşır Takımı (3103)"` kategorisine ve `7853340` sevkiyat adres ID'sine düşüyor; HB otomatik eşleştirici ise `giyim` dışı sektörleri eliyor. |
| **Süper Admin, Lisans & Onboarding UX** | `%65` | Mağazalar arası geçiş çalışıyor; ancak Süper Admin arayüzünde müşteri ekleme/dondurma/paket düzenleme formu, `licenseExpiresAt` süre kontrolü ve boş mağaza kurulum sihirbazı eksik. |

---

## 2. Canlı MCP Altyapı Denetimi Kanıtları (08.12.2026)

### 2.1. Supabase MCP (`zyxehisqqbofetepcdmb`) Canlı Telemetri
- **Veritabanı Boyutu ve Kayıtlar:** `34 MB` toplam boyut • `1` kiracı (`LuneRose`), `1` kullanıcı, `1.436` aktif/pasif ürün (`7.431` varyant), `2.322` arşiv/silinmiş ürün, `15` sipariş, `146` işlem logu.
- **Zamanlayıcı Güvenilirliği (`cron.job_run_details` & `net._http_response`):** `83` toplam çalışma -> **`83` başarılı, `0` hata**. Tek kiracı ortalama çalışma süresi **`35,9 sn – 36,5 sn`** (`pg_net` zaman aşımı limiti: `180 sn`).
- **Performance Advisor Bulgusu (`17` adet `unused_index`):**
  - `idx_products_tenant`, `idx_orders_tenant_date`, `idx_operation_logs_tenant_created`, `idx_sync_batches_tenant_created`, `idx_xml_sync_reports_tenant_completed` indekslerinin kullanım sayısı **`0`**.
  - **Kök Neden Kanıtı:** `sopyo_get_meta_state` ve `sopyo_get_products_chunk` fonksiyonları `p_tenant_id` filtresi kullanmadan tüm tabloyu tarıyor (`Full Table Scan`).
- **Security Advisor Bulguları:**
  1. `WARN` — **Leaked Password Protection Disabled:** Supabase Auth üzerinde sızdırılmış parola koruması (HaveIBeenPwned) kapalı ([Çözüm Kılavuzu](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection)).
  2. `WARN` — **Extension in Public (`pg_net`):** `pg_net` eklentisi `public` şemasında kurulu ([Çözüm Kılavuzu](https://supabase.com/docs/guides/database/database-linter?lint=0014_extension_in_public)).
  3. `INFO` — **RLS Enabled No Policy (`private.server_config`):** Dış erişime tamamen kapalı sistem tablosu; açık `USING (false)` politikası eklenerek uyarı sıfırlanabilir ([Çözüm Kılavuzu](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy)).

### 2.2. Vercel MCP (`prj_WE67wmOJAUdjlhez1UNfF2jxG8nH`) Canlı Telemetri
- **Çalışma Zamanı Sağlığı (`get_runtime_errors`):** Son pencerede **`0` runtime hatası**.
- **Ortam Değişkenleri (`filter_project_envs`):** `19` adet şifreli/hassas değişken (`CRON_SECRET`, `SESSION_SECRET`, `SUPABASE_SERVER_SECRET`, `SUPABASE_SERVICE_ROLE_KEY` vb.) tanımlı; LuneRose'a ait pazaryeri anahtarları Vercel ortam değişkenlerine gömülü değil, veritabanından okunuyor (çok kiracılı yapıya uygun).
- **Domain & Erişim:** Canlı adres `xml-entegrasyon-orcin.vercel.app`; `ssoProtection: all_except_custom_domains` aktif. Ticari müşteri öncesi özel domain (`panel.<marka>.com`) bağlanması önerilir.

---

## 3. Detaylı Bulgular ve Risk Analizi

### 3.1. 🔴 P0 — İlk Müşteri Öncesi Mutlaka Çözülmesi Gereken Bloklayıcılar

#### [P0-1] LuneRose / İç Giyim Sabit Varsayılanlarının (Hardcoded Defaults) Müşteri Kataloğuna Sızması
- **Etkilenen Dosyalar:**
  - [category-matcher.ts](file:///c:/Users/KURSAT/Desktop/xml-entegrasyon/src/lib/category-matcher.ts#L304-L314): `resolveTrendyolBrandId` eşleşmeyen her markayı `995293` (**Aria's Closet**) ID'sine yönlendiriyor.
  - [category-matcher.ts](file:///c:/Users/KURSAT/Desktop/xml-entegrasyon/src/lib/category-matcher.ts#L680-L698) & [marketplace-api.ts](file:///c:/Users/KURSAT/Desktop/xml-entegrasyon/src/lib/marketplace-api.ts#L501): Eşleşmeyen tüm kategoriler `3103` (**Fantezi İç Çamaşır Takımı**) kategorisine düşüyor.
  - [hepsiburada-catalog.ts](file:///c:/Users/KURSAT/Desktop/xml-entegrasyon/src/lib/hepsiburada-catalog.ts#L322-L324) & [route.ts](file:///c:/Users/KURSAT/Desktop/xml-entegrasyon/src/app/api/state/route.ts#L761): `!catPath.startsWith('giyim')` kontrolü giyim dışı tüm Hepsiburada kategorilerini reddediyor.
  - [marketplace-api.ts](file:///c:/Users/KURSAT/Desktop/xml-entegrasyon/src/lib/marketplace-api.ts#L565-L567): Müşteri Trendyol sevkiyat/iade adres ID'sini girmezse LuneRose'un `7853340` / `7853341` ID'leri kullanılıyor.
  - [xml-engine.ts](file:///c:/Users/KURSAT/Desktop/xml-entegrasyon/src/lib/xml-engine.ts#L206) & [route.ts](file:///c:/Users/KURSAT/Desktop/xml-entegrasyon/src/app/api/state/route.ts#L197-L262): Varsayılan stok kodu öneki `'AX'`, varsayılan marka `"Aria's Closet"` ve sabit `+%105 / +%120` kar marjı kuralları yeni müşteriye otomatik atanıyor.
- **İş Etkisi:** Farklı sektörde (veya farklı markayla) satış yapan ilk müşterinin ürünleri yanlış marka/kategori altında açılır veya pazaryeri tarafından reddedilir.

#### [P0-2] Giriş Ekranında Süper Admin İfşası ve Kontrolsüz Açık Kayıt (`register`)
- **Etkilenen Dosyalar:**
  - [page.tsx](file:///c:/Users/KURSAT/Desktop/xml-entegrasyon/src/app/login/page.tsx#L10-L11) & [page.tsx](file:///c:/Users/KURSAT/Desktop/xml-entegrasyon/src/app/login/page.tsx#L333-L346): E-posta alanında varsayılan olarak `zekihamdicinarr@gmail.com` yazılı geliyor ve altta Süper Admin bilgi kutusu yer alıyor.
  - [route.ts](file:///c:/Users/KURSAT/Desktop/xml-entegrasyon/src/app/api/auth/route.ts#L283-L410): `/api/auth` `register` aksiyonu davet kodu veya yönetici onayı olmadan herkese anında aktif `professional` (`25.000` ürün) mağaza açıyor.
- **İş Etkisi:** Hem ana yönetici hesabı dışarıya ifşa olur hem de internetteki rastgele kişiler sunucu/cron kaynağını tüketebilir.

#### [P0-3] Global `readDbAsync()` / `writeDbAsync()` Nedeniyle Kiracılar Arası Veri Ezilmesi (Lost Update)
- **Etkilenen Dosyalar:**
  - [store.ts](file:///c:/Users/KURSAT/Desktop/xml-entegrasyon/src/lib/store.ts#L1178-L1373), [0006_phase2_auth_rls_hardening.sql](file:///c:/Users/KURSAT/Desktop/xml-entegrasyon/supabase/migrations/0006_phase2_auth_rls_hardening.sql#L225-L600), [0007_phase3_perf_and_schema.sql](file:///c:/Users/KURSAT/Desktop/xml-entegrasyon/supabase/migrations/0007_phase3_perf_and_schema.sql#L35-L121).
- **Teknik Kök Neden:** İki farklı mağaza (veya 3 saatlik cron ile bir mağaza) aynı anda işlem yaptığında her ikisi de tüm veritabanını belleğe alıp iş bitiminde tüm meta tabloları (`tenants`, `orders`, `categories`, `brands`, `xml_sources`) üzerine yazar. Ayrıca `operationLogs.slice(0, 150)` ve `syncBatches.slice(0, 50)` tüm kiracılar genelinde kesildiği için aktif bir müşteri diğer müşterinin işlem geçmişini listeden düşürür.

#### [P0-4] `/api/cron/sync` Sıralı Çoklu Kiracı Döngüsünün Zaman Aşımı (Timeout) Riski
- **Etkilenen Dosyalar:**
  - [route.ts](file:///c:/Users/KURSAT/Desktop/xml-entegrasyon/src/app/api/cron/sync/route.ts#L90-L320), [0008_pg_cron_3h_xml_sync.sql](file:///c:/Users/KURSAT/Desktop/xml-entegrasyon/supabase/migrations/0008_pg_cron_3h_xml_sync.sql).
- **Teknik Kök Neden:** Tüm kiracılar tek bir Serverless çağrısında sırayla işleniyor ve `writeDbAsync` döngünün en sonunda tek kez çağrılıyor. 2. veya 3. müşterinin büyük bir XML'i `180 sn` (`pg_net`) sınırını aşarsa önceki müşterilerin senkronizasyonu da kaydedilemez.

---

### 3.2. 🟠 P1 — Güvenlik, Veri Bütünlüğü ve Operasyonel Yönetim Eksikleri

1. **[P1-1] `sopyo_save_meta_state` Sipariş & Koleksiyon Silme Eksikleri:**
   - `public.orders` `ON CONFLICT DO UPDATE` cümlesi `cargo_tracking_number`, `cargo_barcode`, `stock_deducted`, `cross_sync_log` ve `items` sütunlarını güncellemiyor.
   - Rekabet robotu kalemi silme ve etiket silme aksiyonları DB'den satır silmediği için bir sonraki okumada geri gelebiliyor.
2. **[P1-2] Pazaryeri API Sırlarının (`api_secret`) Diskte Şifrelenmesi (Encryption-at-Rest) & Rate Limiting:**
   - `marketplace_accounts.api_secret` sütunu AES-256-GCM (`CREDENTIALS_ENCRYPTION_KEY`) ile şifrelenerek saklanmalı; `/api/auth` uç noktasına IP bazlı giriş/kayıt hız sınırı eklenmeli.
3. **[P1-3] Süper Admin Müşteri Yaşam Döngüsü Paneli:**
   - [SettingsAndAdminView.tsx](file:///c:/Users/KURSAT/Desktop/xml-entegrasyon/src/components/views/SettingsAndAdminView.tsx#L624-L709) içine: **Yeni Müşteri & Mağaza Oluştur**, **Mağazayı Askıya Al / Aktifleştir (`isActive`)**, **Ürün & XML Limitlerini / Paket Bitiş Tarihini Düzenle** ve **Davet Kodu Üret** kontrolleri eklenmeli.
4. **[P1-4] Sektör-Bağımsız Yeni Müşteri Kurulum Sihirbazı (Onboarding Checklist):**
   - Hiç XML veya pazaryeri bağlı olmayan yeni mağaza giriş yaptığında Dashboard'da 4 adımlı interaktif başlangıç rehberi gösterilmeli; sipariş çekimindeki sabit `65 TL` kargo ve `%20` komisyon değerleri mağaza ayarlarından okunmalı.

### 3.3. 🟡 P2 — Ticarileşme ve Ölçeklenme Geliştirmeleri

1. **[P2-1] Lisans Bitiş Tarihi (`licenseExpiresAt`) Kontrolü:** Süresi dolan mağazalarda otomatik cron ve pazaryeri gönderiminin durdurulup yenileme uyarısı gösterilmesi.
2. **[P2-2] Şifre Sıfırlama ("Şifremi Unuttum") & Özel Alan Adı (`panel.<domain>.com`):** Supabase Auth `resetPasswordForEmail` akışı ve kurumsal domain bağlantısı.
3. **[P2-3] Mağaza İçi Alt Rol Yetkilendirmesi (`owner` vs `staff`):** Kargo/depo personelinin API anahtarları ve fiyat kurallarına erişiminin kısıtlanması.

---

## 4. Hedef Çok Kiracılı Mimari Akışı

```mermaid
flowchart TD
    Cron["Supabase pg_cron (0 */3 * * *)"] -->|"Aktif her tenant_id için ayrı paralel pg_net GET"| CronAPI["/api/cron/sync?tenantId=T_ID"]
    UserA["LuneRose (Süper Admin)"] -->|"SSR Auth Cookie"| StateAPI["/api/state (Kiracı İzolasyonlu)"]
    UserB["İlk Müşteri (Mağaza #2)"] -->|"SSR Auth Cookie"| StateAPI

    CronAPI --> TenantStore["readTenantDbAsync(tenantId) / writeTenantDbAsync(tenantId)"]
    StateAPI --> TenantStore

    TenantStore -->|"WHERE tenant_id = p_tenant_id (17 İndeks Aktif)"| PG[("Supabase PostgreSQL + RLS + AES-256 API Secrets")]

    CronAPI --> DynCat["Canlı Trendyol & Hepsiburada Kategori / Marka / Adres API"]
    StateAPI --> DynCat
```

---

## 5. Adım Adım Uygulama Planı (Uygulamaya Hazır Görev Listesi)

### Faz 10A — İlk Müşteri Kabulü İçin Zorunlu Çekirdek Dönüşüm (P0 + Kritik P1)

#### Görev 1: Kiracı Bazlı İzole Veritabanı Okuma/Yazma RPC'leri (`Lost Update` Çözümü)
- **Dosyalar:**
  - Oluştur: `supabase/migrations/0010_tenant_scoped_rpcs_and_security.sql`
  - Güncelle: `src/lib/store.ts`
  - Güncelle: `src/app/api/state/route.ts`
- **Adımlar:**
  1. `sopyo_get_tenant_state(p_secret, p_tenant_id)` ve `sopyo_get_tenant_products_chunk(p_secret, p_tenant_id, p_offset, p_limit)` RPC'lerini oluştur (`WHERE tenant_id = p_tenant_id` ile yalnızca ilgili müşterinin verisini okur; 17 performans indeksini aktif kullanır).
  2. `sopyo_save_tenant_meta_state(p_secret, p_tenant_id, p_payload)` RPC'sini oluştur:
     - Yalnızca `p_tenant_id` satırlarına dokunur (diğer müşterilerin sipariş/ayar/kategori verisini asla ezmez).
     - `public.orders` `ON CONFLICT DO UPDATE` içine `cargo_tracking_number`, `cargo_barcode`, `stock_deducted`, `cross_sync_log`, `items` alanlarını ekler.
     - Log (`150`) ve batch (`50`) saklama limitini global değil **kiracı başına (`per-tenant`)** uygular.
     - `private.server_config` için açık `FOR ALL USING (false)` RLS politikası ekler.
  3. Süper Admin'in mağaza listesini görebilmesi için hafif `sopyo_list_tenants_and_users(p_secret)` özet RPC'sini ekle.

#### Görev 2: Kiracı Bazlı Paralel (Fan-Out) 3 Saatlik Cron Mimarisi
- **Dosyalar:**
  - Oluştur / Güncelle: `supabase/migrations/0010_tenant_scoped_rpcs_and_security.sql` (`private.trigger_3h_xml_sync` güncellemesi)
  - Güncelle: `src/app/api/cron/sync/route.ts`
- **Adımlar:**
  1. `/api/cron/sync` uç noktasına opsiyonel `?tenantId=` sorgu parametresi desteği ekle: `tenantId` verildiğinde yalnızca o kiracının verisini `readTenantDbAsync(tenantId)` ile okuyup iş bitiminde `writeTenantDbAsync(tenantId)` ile kaydet. Also `licenseExpiresAt < NOW()` olan kiracıları otomatik atla.
  2. `private.trigger_3h_xml_sync()` PL/pgSQL fonksiyonunu `SELECT id FROM public.tenants WHERE is_active = TRUE AND license_expires_at > NOW()` üzerinde dönecek ve her kiracı için ayrı `net.http_get(v_url || '?tenantId=' || encode_tenant_id, ...)` çağrısı başlatacak şekilde güncelle.

#### Görev 3: LuneRose Sabit Marka/Adres/Önek Sızıntılarının Temizlenmesi *(Kategori Motoru Sektör Güncellemesi Müşteri Sektörü Netleşince Yapılacak)*
- **Dosyalar:**
  - Güncelle: `src/lib/category-matcher.ts`
  - Güncelle: `src/lib/marketplace-api.ts`
  - Güncelle: `src/lib/xml-engine.ts`
  - Güncelle: `src/components/views/SettingsAndAdminView.tsx`
- **Adımlar:**
  1. **Dinamik Trendyol Marka Çözümleme:** `resolveTrendyolBrandId` içinden sabit `995293 (Aria's Closet)` fallback'ini kaldır; Trendyol resmi `GET /integration/product/brands/by-name?name=...` uç noktasıyla müşterinin XML markasını canlı eşleştirip `brands` tablosuna kaydet. Eşleşmeyen markalarda ürünü yanlış markayla göndermek yerine net uyarı döndür.
  2. **Dinamik Trendyol Sevkiyat/İade Adresi:** `marketplace-api.ts` içinden sabit `7853340 / 7853341` adres ID'lerini kaldır. Müşteri Trendyol API hesabını kaydettiğinde `GET /integration/sellers/{supplierId}/addresses` çağrısıyla müşterinin kendi varsayılan sevkiyat ve iade adres ID'lerini otomatik doldur (veya adres ID boşsa uyarı ver).
  3. **Müşteriye Özel Hepsiburada `_dev` User-Agent & Nötr Varsayılanlar:** `SettingsAndAdminView.tsx` içinde yeni mağazalar için sabit `apiKey: 'kodanka_dev'` ön-dolgusunu kaldır (`apiKey: ''` bırak, müşteri kendi `_dev` bilgisini girsin). Yeni XML kaynağında sabit `'AX'` öneki ve `"Aria's Closet"` markası yerine nötr/boş önek ve XML'deki `<Marka>` değerini kullan.
  4. **📌 Ertelenen Not (Kategori Motoru):** İlk müşterinin sektörü belli olduğunda `category-matcher.ts` ve `hepsiburada-catalog.ts` o sektöre (veya canlı kategori ağacına) göre genişletilecek.

#### Görev 4: Giriş Ekranı Gizliliği, Kapalı B2B Kayıt (Sadece Süper Admin Müşteri Açma) ve API Sırlarını Şifreleme
- **Dosyalar:**
  - Oluştur: `src/lib/crypto-secrets.ts`
  - Güncelle: `src/app/login/page.tsx`
  - Güncelle: `src/app/api/auth/route.ts`
  - Güncelle: `src/app/api/state/route.ts`
  - Güncelle: `src/components/views/SettingsAndAdminView.tsx`
  - Güncelle: `src/lib/validators.ts`
- **Adımlar:**
  1. `src/app/login/page.tsx` içindeki *"Ücretsiz Kayıt Ol"* sekmesini, varsayılan `zekihamdicinarr@gmail.com` e-postasını ve alttaki Süper Admin bilgi kutusunu tamamen kaldır (yalnızca kurumsal Giriş Yap ekranı kalsın + `/api/auth` login rate-limit ekle).
  2. `/api/auth` içindeki herkese açık `action: 'register'` işlemini kapat; müşteri oluşturma yetkisini yalnızca `role === 'super_admin'` kontrolüne bağla.
  3. Süper Admin paneline (`SettingsAndAdminView.tsx`) **"Yeni Müşteri & Mağaza Oluştur"** formu (Mağaza Adı, Yetkili Ad Soyad, E-posta, Telefon, Geçici Şifre, Paket, XML/Ürün Limiti, Lisans Bitiş Tarihi) ile mevcut mağazaları **Askıya Alma / Aktifleştirme (`isActive`)** ve **Limit/Süre Güncelleme** kontrollerini ekle.
  4. `crypto-secrets.ts` ile `marketplace_accounts.api_secret` alanını AES-256-GCM ile şifreleyerek kaydet (mevcut LuneRose anahtarlarını okurken geriye dönük uyumlu çöz).

### Faz 10B — İlk Müşteri Kullanıcı Deneyimi (Onboarding) & Ticarileşme (P1 / P2)

#### Görev 5: Yeni Müşteri 4 Adımlı Kurulum Sihirbazı ve Şifre Sıfırlama
- **Dosyalar:**
  - Oluştur: `src/components/views/OnboardingChecklistBanner.tsx`
  - Güncelle: `src/app/page.tsx`, `src/app/login/page.tsx`
- **Adımlar:**
  1. Pazaryeri veya XML kaynağı henüz tanımlanmamış yeni mağazalarda Yönetim Paneli'nin en üstünde 4 adımlı ilerleme kartı (*1. Firma Ayarları -> 2. Trendyol/HB API Bağla -> 3. XML Kaynağı Ekle -> 4. Kategori Eşleştir & İlk Ürün Gönder*) göster.
  2. `/login` sayfasına Supabase Auth üzerinden çalışan **"Şifremi Unuttum"** sıfırlama akışı ekle.
  3. Supabase Dashboard üzerinden **Leaked Password Protection** ayarını aktif et ve kurumsal özel domain (`panel.<marka>.com`) bağlantısını tamamla.
