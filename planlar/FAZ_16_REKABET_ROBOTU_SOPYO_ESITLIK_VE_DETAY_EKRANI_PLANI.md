# FAZ 16 — Rekabet Robotu Sopyo Eşitliği: 3 Sekmeli Detay Ekranı, 24 Saatlik Grafik, Stoğa Göre Rekabet ve Otomatik Çalışma Anahtarı Uygulama Planı

> **Execution:** Follow this plan task-by-task within the user-authorized scope. If the installed environment provides an `executing-plans` skill, read it before use.  
> **Kullanılan Yetenekler (Skills):** `@writing-plans`, `@concise-planning`, `@supabase-production`, `@frontend-design`  
> **Durum:** Tamamlandı *(0016 migration canlı Supabase'e uygulandı, 4/4 birim testi ve `npm run build` doğrulandı)*  
> **Referans Karşılaştırma Raporu:** [SOPYO_REKABET_ROBOTU_KARSILASTIRMA_VE_EKSIK_RAPORU.md](./SOPYO_REKABET_ROBOTU_KARSILASTIRMA_VE_EKSIK_RAPORU.md)  
> **Ek Altyapı Maliyeti:** `0 USD / ay` *(Mevcut Vercel Serverless + Mevcut Supabase 500 MB + `pg_cron`)*

**Goal:** Sopyo'nun canlı Fiyat Rekabet Robotu ekranlarındaki tüm pratik UX, kural esnekliği ve şeffaflık özelliklerini (E-Posta Bildirimi ve Amazon TR hariç **7 tam madde**) mevcut kârlılık/barem motorumuzun üstüne inşa ederek hem arayüzde %100 eşitlik hem de matematiksel zekâda açık ara üstünlük sağlamak.

**Architecture:** Mevcut `public.price_robot_items` tablosu geriye dönük uyumlu 3 sütunla (`step_type`, `stop_undercut_below_stock`, `last_error_message`) genişletilir ve Faz 12'de eklenip RPC'lerde eksik kalan tüm robot sütunları `sopyo_get_tenant_state` / `sopyo_save_tenant_meta_state` içine tam bağlanır. Karar motoru (`repricing-engine.ts`) yüzdesel (`%`) adım ve düşük stok koruma kilidi (`low_stock_guard`) kazanır; yeni kiracı-izole `/api/repricing/events` ucu `public.price_change_events` tablosundan son 24 saatlik saf SVG fiyat grafiğini ve zaman çizelgesini besler; `pg_cron` + `/api/repricing/run` çift katmanlı `autoRepricingEnabled === true` kontrolüyle varsayılan **KAPALI** otomatik periyodik çalışmayı güvenli biçimde sunar.

**Tech Stack:** Next.js 15.5 (App Router, Route Handlers), React 19, TypeScript 5, Zod, Tailwind CSS v4, Saf Responsive SVG (sıfır ek grafik paketi), Supabase PostgreSQL 17 (`SECURITY DEFINER` RPC, `pg_cron`, `pg_net`).

---

## 1. Kapsam Sınırları (In / Out)

### Dahil (In — Onaylanan 7 Madde)
1. **Stoğa Göre Rekabet Et (`stopUndercutBelowStock`):** Ürün net stoğu (`netAvailableStock`) belirlenen kritik adedin altına veya eşitine indiğinde (örn. `<= 3`) robot fiyat kırmayı otomatik durdurur (`low_stock_guard`), eldeki son stokları yüksek marjla korur. (Acil zarar kurtarma `emergency_floor_rescue` her zaman aktif kalır.)
2. **Robot Listesi Durum Sekmeleri, Arama, Kanal Filtresi, "Hatalı Robot" Üst Uyarı Bandı & `Buybox'a X ₺` Fark Rozeti:**
   - En üstte yalnızca hatalı kural varken görünen **"X robot çalışamıyor — Hataları Göster"** uyarı bandı.
   - Sayaçlı sekmeler: `Tümü (N)` | `Aktif (N)` | `Hatalı (N)` | `Pasif (N)`.
   - `Ürün adı, stok kodu veya barkod...` anlık arama kutusu + `Tüm Kanallar / Trendyol / Hepsiburada` filtresi.
   - Buybox sütununda sıra rozetinin altında net **`Buybox'a 8,10 ₺`** fark etiketi (`1. Sıra` ise `Buybox Sizde` veya `!hasMultipleSellers` ise `Tek Satıcı`).
3. **3 Sekmeli Ürün Detay Modalı (`Sıralama | Ayarlar | Geçmiş`) + Son 24 Saat Saf SVG Fiyat Grafiği:**
   - Her robot satırında **`İncele`** butonuyla açılan modüler `RobotItemDetailModal.tsx` bileşeni.
   - Üst KPI şeridi (`Buybox Sırası`, `Mevcut Fiyatımız`, `Buybox Fiyatı`, `Zarar Sınırı / Taban`, `Son Kontrol`).
   - **Sekme 1 (`Sıralama`):** `En Düşük / Ortalama / En Yüksek` fiyat barı, 1. / 2. / 3. satıcı fiyat kartları, kargo/puan sinyali ve hariç tutulan mağazalar için `Rekabet Dışı` rozeti.
   - **Sekme 2 (`Ayarlar`):** Ürünü silip yeniden eklemeye gerek kalmadan tüm kuralları düzenleme, kaydetme, robotu duraklatma (`Pasife Al`) veya silme.
   - **Sekme 3 (`Geçmiş`):** `public.price_change_events` verisinden beslenen **Son 24 Saat Fiyat Grafiği** (`Sizin Fiyatınız` mavi çizgi, `Rakip Buybox` turuncu çizgi, kesikli `Tavan` ve `Taban` sınır çizgileri, hover/mobil dokunma bilgi kartı) + altında Türkçe okunabilir zaman damgalı olay akışı.
4. **Hariç Tutulan Mağazalar (`excludedStores`) Chip / Tag Arayüzü:** Hem *"Robota Ürün Ekle"* hem de *"İncele -> Ayarlar"* ekranında `Marka Resmi Mağazası ✕` chip listesi ve `Enter` / `+ Ekle` butonuyla rakip mağaza hariç tutma.
5. **Sabit (`₺`) veya Yüzdesel (`%`) Değişim Türü (`stepType: 'tl' | 'percent'`):** Rakibin örn. `1,00 ₺` altına in veya `%1,5` altına in seçimi.
6. **Açık Kural Toggle Anahtarları (UI):**
   - `Buybox'ı Al ve Koru` (`strategyMode: 'win_buybox'` vs `'match_buybox'`)
   - `Rakip Yoksa veya Pahalıysa Fiyatı Yukarı Çek (+Kâr)` (`enableUpRepricing`)
   - `Kargo Barem Ölü Bölge (199,90 / 349,90 ₺) Koruması` (`respectBaremDeadzone`)
   - `Maliyetten Otomatik Zarar Sınırı Hesapla` (`autoFloorFromCost`)
7. **Mağaza Bazlı Otomatik 3 Saatlik Çalışma Anahtarı (`autoRepricingEnabled` — Varsayılan `false` / KAPALI):**
   - Robot başlığında açık durum göstergeli anahtar: **Kapalıyken** hiçbir fiyat arka planda kendiliğinden değişmez (yalnızca `Önizle & Çalıştır`).
   - Satıcı anahtarı **Açık** konuma getirmek istediğinde `confirmDialog` ile net onay alınır; onaylandığında `pg_cron` (`15 */3 * * *`) yalnızca bu mağaza için 3 saatte bir otomatik Buybox optimizasyonu çalıştırır.

### Hariç (Out — Kesin Kapsam Dışı)
- **E-Posta Bildirimi** *(kullanıcı kararıyla şimdilik kapsam dışı)*
- **Amazon TR Pazaryeri**
- Paket kademesi / ürün limiti kısıtlamaları, Supabase Pro veya harici VPS / Redis / BullMQ *(sıfır ek maliyet kuralı)*

---

## 2. Kod İncelemesinde Yakalanan 4 Kritik Mimari Bulgular ve Çözümleri

Plan hazırlığı sırasında mevcut kod tabanı satır satır incelenerek uygulama sırasında hata çıkarabilecek **4 kritik teknik nokta** önceden tespit edilmiş ve plana dahil edilmiştir:

1. **Bulgu 1 — `pg_cron` HTTP Metodu Uyuşmazlığı (`POST` vs `GET`):**
   - `0010` migration'ındaki `private.trigger_3h_xml_sync()` fonksiyonu `net.http_get` kullanıyor; ancak `src/app/api/repricing/run/route.ts` yalnızca `POST` export ediyor! `net.http_get` çağrılırsa `405 Method Not Allowed` döner.
   - **Çözüm:** `private.trigger_auto_repricing()` içinde `net.http_post(url := ..., body := '{}'::jsonb, headers := ...)` kullanılacak **VE** `/api/repricing/run/route.ts` içindeki cron dalına çift güvenlik (`defense-in-depth`) olarak `mergeTenantGeneralSettings(t).autoRepricingEnabled === true` şartı eklenecek.
2. **Bulgu 2 — `0010` RPC'lerinde Faz 12 Robot Sütunlarının Eksikliği:**
   - `public.sopyo_get_tenant_state` (`0010:319-339`) ve `public.sopyo_save_tenant_meta_state` (`0010:831-859`) şu an yalnızca ilk 17 temel robot sütununu okuyor/yazıyor; Faz 12'de tabloya eklenen `strategy_mode`, `enable_up_repricing`, `respect_barem_deadzone`, `auto_floor_from_cost`, `second_seller_price`, `third_seller_price`, `has_multiple_sellers`, `lock_reason`, `consecutive_undercut_count`, `cooldown_until`, `last_pushed_payload_hash`, `last_price_changed_at` sütunları RPC JSON çıktısında yoktu!
   - **Çözüm:** `0016` migration'ında her iki RPC de Faz 12 + Faz 16'nın **tüm 36 sütununu** eksiksiz okuyup `ON CONFLICT (id) DO UPDATE` ile güncelleyecek şekilde yenilenecek (`@supabase-production` geriye dönük imza uyumluluğu korunarak: `(p_secret TEXT, p_tenant_id TEXT)`).
3. **Bulgu 3 — `add_price_robot_item` Barkod / HB SKU Çözümlemesi (`src/app/api/state/route.ts:1789`):**
   - Mevcut ekleme aksiyonu `marketplaceSkuOrUrl` alanına `prod.stockCode` ve sahte `buyboxPrice: currentPrice - 5` yazıyordu. Oysa Trendyol Buybox API barkod (`prod.barcode`), Hepsiburada Buybox API ise `HB...` SKU bekliyor! Ayrıca aynı ürün+pazaryeri çifti mükerrer eklenebiliyordu.
   - **Çözüm:** `add_price_robot_item` Trendyol için `prod.barcode || prod.variants[0]?.barcode`, Hepsiburada için `prod.variants.find(v => v.hepsiburadaSku)?.hepsiburadaSku || prod.barcode` değerini otomatik seçecek, mükerrer kayıt kontrolü yapacak ve yeni Faz 16 kural parametrelerini (`stepType`, `stopUndercutBelowStock`, `excludedStores`, toggle'lar) ilk ekleme anında kaydedecek.
4. **Bulgu 4 — `BulkAndRobotView` İçinde `tenant` Prop Eksikliği (`src/app/page.tsx:951-968`):**
   - Mağaza bazlı `autoRepricingEnabled` anahtarını okumak ve `update_tenant_settings` ile güncellemek için `src/app/page.tsx:962` üzerinden `BulkAndRobotView` bileşenine `tenant={data.tenant}` prop'u geçirilecek.

---

## 3. UI / UX Tasarım Yönü (`@frontend-design`)

- **Estetik Yön:** *High-Trust Financial Control Room* (Mevcut Sopyo Enterprise `slate / blue / emerald / amber / rose` tasarım sistemiyle %100 uyumlu, gereksiz süslemeden uzak, rakamların `font-mono tabular-nums` ile hizalandığı yüksek okunabilirlikli finansal kontrol paneli).
- **Görsel Çapa (Differentiation Anchor):** `İncele` modalındaki **Son 24 Saat Saf SVG Fiyat & Kâr Sınırı Grafiği** — yatay kesikli kırmızı `Zarar Sınırı (Taban)` ve yeşil `Tavan` koridoru içinde `Sizin Fiyatınız` (mavi) ile `Rakip Buybox` (turuncu) hareketini tek bakışta gösteren interaktif grafik + üst KPI şeridi.
- **Erişilebilirlik & Mobil Uyum:** Tüm sekmelerde `role="tablist"` / `aria-selected`, toggle anahtarlarında `role="switch"` / `aria-checked`, `Esc` ile modal kapatma, `OperationLockModal` ile çift tıklama koruması ve `390px` mobil ekranda yatay taşmasız (`overflow-x-hidden`) kart/çekmece görünümü.

---

## 4. Görev Bazlı Uygulama Planı (`@writing-plans` — 5 Atomik Görev)

### Task 1: Veritabanı Şeması, Tam Robot RPC Senkronu ve Opt-In `pg_cron` (`0016_robot_ux_rules_and_auto_cron.sql`)

**Files:**
- Create: `supabase/migrations/0016_robot_ux_rules_and_auto_cron.sql`
- Referans: `supabase/migrations/0010_tenant_scoped_rpcs_and_security.sql`, `supabase/migrations/0012_repricing_rules_and_events.sql`

**Step 1: `public.price_robot_items` yeni sütunlarını ve indeksini tanımla (idempotent DDL)**
```sql
ALTER TABLE public.price_robot_items
  ADD COLUMN IF NOT EXISTS step_type TEXT NOT NULL DEFAULT 'tl'
    CHECK (step_type IN ('tl', 'percent')),
  ADD COLUMN IF NOT EXISTS stop_undercut_below_stock INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_error_message TEXT;

CREATE INDEX IF NOT EXISTS idx_price_events_robot_item_created
  ON public.price_change_events (tenant_id, robot_item_id, created_at DESC);
```

**Step 2: `sopyo_get_tenant_state(p_secret TEXT, p_tenant_id TEXT)` ve `sopyo_save_tenant_meta_state(p_secret TEXT, p_tenant_id TEXT, p_payload JSONB)` fonksiyonlarını güncelle**
- Fonksiyon parametre imzalarını birebir koru (`@supabase-production` Kural 8: sıfır kesinti uyumluluk penceresi).
- `priceRobotItems` okuma ve `ON CONFLICT (id) DO UPDATE` yazma bloklarına tüm Faz 12 + Faz 16 alanlarını ekle:
  - `stepType` (`step_type`), `stopUndercutBelowStock` (`stop_undercut_below_stock`), `lastErrorMessage` (`last_error_message`)
  - `strategyMode` (`strategy_mode`), `enableUpRepricing` (`enable_up_repricing`), `respectBaremDeadzone` (`respect_barem_deadzone`), `autoFloorFromCost` (`auto_floor_from_cost`)
  - `hasMultipleSellers` (`has_multiple_sellers`), `secondSellerPrice` (`second_seller_price`), `thirdSellerPrice` (`third_seller_price`), `competitorRating` (`competitor_rating`), `competitorDispatchDays` (`competitor_dispatch_days`)
  - `campaignLocked` (`campaign_locked`), `lockReason` (`lock_reason`), `consecutiveUndercutCount` (`consecutive_undercut_count`), `cooldownUntil` (`cooldown_until`), `lastPushedPayloadHash` (`last_pushed_payload_hash`), `lastPriceChangedAt` (`last_price_changed_at`), `brandAuthorizedConfirmed` (`brand_authorized_confirmed`).
- `REVOKE ALL ... FROM PUBLIC, anon, authenticated` ve `GRANT EXECUTE ... TO service_role` izinlerini koru.

**Step 3: Opt-In `private.trigger_auto_repricing()` ve `pg_cron` (`15 */3 * * *`) kur**
- Yalnızca `is_active = TRUE`, `(license_expires_at IS NULL OR license_expires_at > NOW())` **VE** `COALESCE((general_settings->>'autoRepricingEnabled')::boolean, FALSE) = TRUE` olan kiracılar için `net.http_post` ile `/api/repricing/run?tenantId=...` çağır:
```sql
SELECT net.http_post(
  url := rtrim(v_base_url, '/') || '/api/repricing/run?tenantId=' || replace(v_tenant.id, ' ', '%20'),
  body := '{}'::jsonb,
  headers := jsonb_build_object(
    'Authorization', 'Bearer ' || trim(v_cron_secret),
    'Content-Type', 'application/json',
    'Accept', 'application/json',
    'User-Agent', 'Sopyo-Supabase-pg_cron/2.0'
  ),
  timeout_milliseconds := 180000
) INTO v_req_id;
```
- `sopyo-auto-3h-repricing` cron işini `15 */3 * * *` (XML senkronundan 15 dk sonra) olarak idempotent zamanla.

**Step 4: Migration doğrulama sorgusu**
- `price_robot_items` sütunlarını ve `cron.job` tablosundaki `sopyo-auto-3h-repricing` kaydını doğrula; varsayılan durumda `autoRepricingEnabled` kapalı olduğu için hiçbir kiracıda otomatik istek atılmadığını teyit et.

---

### Task 2: Karar Motoru (`%` Adım + `low_stock_guard`) ve Birim Testleri

**Files:**
- Modify: `src/types/sopyo.ts:96-105` ve `src/types/sopyo.ts:389-425`
- Modify: `src/lib/general-settings.ts:118-127`
- Modify: `src/lib/repricing-engine.ts:15-284`
- Modify: `src/lib/repricing-runner.ts:117-405`

**Step 1: Tip tanımlarını ve varsayılan mağaza ayarını genişlet**
- `TenantGeneralSettings` içine `autoRepricingEnabled?: boolean;` ekle ve `createDefaultGeneralSettings` içinde `autoRepricingEnabled: false` olarak başlat.
- `PriceRobotItem` içine `stepType?: 'tl' | 'percent'`, `stopUndercutBelowStock?: number`, `lastErrorMessage?: string | null` ve yeni `PriceChangeEventItem` arayüzünü ekle.

**Step 2: `src/lib/repricing-engine.ts` içine `%` adım ve `low_stock_guard` ekle**
- `RepricingReasonCode` birliğine `'low_stock_guard'` ekle.
- `RepricingDecisionInput` içine `stepType?: 'tl' | 'percent'` ve `stopUndercutBelowStock?: number` ekle.
- Yardımcı adım hesaplayıcı:
  ```ts
  const stepType = input.stepType === 'percent' ? 'percent' : 'tl';
  const resolveStepDelta = (referencePrice: number): number =>
    stepType === 'percent'
      ? round2(Math.max(0.1, referencePrice * (step / 100)))
      : step;
  ```
- **Düşük Stok Koruması (`low_stock_guard`):** `1. Acil Zarar Koruması` (`emergency_floor_rescue`) kontrolünden **hemen sonra**, `input.buyboxRank > 1` fiyat kırma bloğuna girmeden önce:
  ```ts
  const minStockGuard = Math.max(0, Math.floor(Number(input.stopUndercutBelowStock) || 0));
  if (minStockGuard > 0 && qty <= minStockGuard && input.buyboxRank > 1) {
    return finalize(currentPrice, 'low_stock_guard', 'low_stock_guard', prevUndercuts, null);
  }
  ```
  *(Not: `buyboxRank === 1` iken Smart Up-Repricing yukarı fiyat artışı düşük stokta da çalışmaya devam eder — son stokları daha yüksek kârla satar!)*
- `undercut_competitor`, `stay_above` ve `up_reprice_second_seller` hesaplarında `resolveStepDelta(input.buyboxPrice)` / `resolveStepDelta(p2)` kullan.

**Step 3: `src/lib/repricing-runner.ts` hata yakalama ("Hatalı" sekmesi beslemesi) ve Trendyol mağaza hariç tutma**
- Aktif robot satırlarını işlerken şu durumlarda `item.lastErrorMessage` alanını doldur (sorun çözüldüğünde `null` yap):
  1. Ürün katalogda bulunamadıysa veya `prod.status === 'passive'` ise: `"Ürün katalogda pasif veya silinmiş."`
  2. `prod.netAvailableStock <= 0` ise: `"Ürün stoğu tükendi (Net stok: 0)."`
  3. Kanal API hesabı aktif değilse veya barkod/HB SKU boşsa: `"Pazaryeri barkod / HB SKU eşleşmesi eksik."`
  4. Canlı Buybox API sorgusunda ilgili barkod/SKU için kayıt dönmediyse: `"Pazaryerinde aktif ilan / Buybox verisi bulunamadı."`
- `decideOptimalPrice` çağrısına `stepType: item.stepType || 'tl'` ve `stopUndercutBelowStock: item.stopUndercutBelowStock ?? 0` parametrelerini geçir.
- `RepricingRunSummary` içine `lowStockProtectedCount` ve `errorItemCount` sayaçlarını ekle.

**Step 4: Karar motoru doğrulama testi**
- Sabit `TL` adım, yüzdesel `%` adım (`1000 TL` rakipte `%1.5` adım -> `985.00 TL`), düşük stok kilidi (`qty: 2, stopUndercutBelowStock: 3` -> `shouldUpdate: false, reasonCode: 'low_stock_guard'`) ve düşük stokta acil zarar kurtarma (`currentPrice < floor` -> `emergency_floor_rescue` çalışır) senaryolarını doğrula.

---

### Task 3: `/api/repricing/events` Geçmiş API'si, Cron Çift Güvenliği ve Robot CRUD Aksiyonları

**Files:**
- Create: `src/app/api/repricing/events/route.ts`
- Modify: `src/app/api/repricing/run/route.ts:21-44`
- Modify: `src/lib/validators.ts:335-344` (ve `StateActionSchema` union listesi)
- Modify: `src/app/api/state/route.ts:1774-1804`

**Step 1: `src/app/api/repricing/events/route.ts` (`GET`) uç noktasını oluştur**
- `resolveAuthenticatedContext` ile aktif oturumun `tenantId` bilgisini doğrula (başka kiracının `robotItemId` verisi asla okunamaz).
- Sorgu parametreleri: `robotItemId` (zorunlu), `hours` (varsayılan `24`, maks `336` / 14 gün).
- `public.price_change_events` tablosundan `tenant_id = auth.tenantId AND robot_item_id = robotItemId` filtreli son 100 olayı çek.
- Son 24 saatlik SVG grafik için zaman sıralı `chartPoints: { timestamp: string; myPrice: number; buyboxPrice: number | null; secondSellerPrice: number | null; reasonCode: string }[]` dizisini üret (son 24 saatte hiç olay yoksa mevcut `item.currentPrice` ve `item.buyboxPrice` ile başlangıç-bitiş düz referans çizgisi üret ki grafik hiçbir zaman boş/kırık görünmesin).

**Step 2: `src/app/api/repricing/run/route.ts` cron dalına `autoRepricingEnabled` çift güvenliği ekle**
- `isAuthorizedCron(req)` bloğunda `mergeTenantGeneralSettings(t).autoRepricingEnabled === true` olmayan hiçbir mağazayı otomatik çalıştırma (`skippedDisabledTenants` sayısıyla raporla).

**Step 3: `validators.ts` ve `/api/state` içine `add_price_robot_item` genişletmesi + `update_price_robot_item` + `delete_price_robot_item` ekle**
- `AddPriceRobotItemSchema`: `stepType ('tl' | 'percent')`, `stopUndercutBelowStock (0..100000)`, `excludedStores (string[])`, `strategyMode`, `enableUpRepricing`, `respectBaremDeadzone`, `autoFloorFromCost` alanlarını kabul et. Mükerrer `(productId, marketplace)` eklenmesini engelle; barkod / `hepsiburadaSku` değerini doğru ata; `lastErrorMessage: null` başlat.
- `UpdatePriceRobotItemSchema` (`action: 'update_price_robot_item'`): `robotItemId` ile yalnızca `auth.tenantId`'ye ait robot kuralının fiyat sınırlarını, `stepType`/`stepAmount` değerini, `excludedStores` dizisini, `stopUndercutBelowStock` değerini, kural toggle'larını ve `isActive` (Aktif/Pasif) durumunu günceller.
- `DeletePriceRobotItemSchema` (`action: 'delete_price_robot_item'`): `robotItemId` ile kuralı kiracı-izole siler (`sopyo_save_tenant_meta_state` zaten silinen satırları DB'den temizliyor).

---

### Task 4: Robot Listesi Yenilemesi, Hata Bandı, Sekmeler, `Buybox'a X ₺` ve Otomatik Çalışma Anahtarı

**Files:**
- Modify: `src/app/page.tsx:951-969` (`tenant={data.tenant}` prop ekle)
- Modify: `src/components/views/BulkAndRobotView.tsx:48-70`, `461-584`, `1702-2000`

**Step 1: `tenant` prop bağlantısı ve Otomatik 3 Saatlik Robot Anahtarı**
- `BulkAndRobotViewProps` içine `tenant?: Tenant` ekle.
- `autoRepricingEnabled = Boolean(tenant?.generalSettings?.autoRepricingEnabled)` durumunu oku.
- Anahtar tıklandığında:
  - Kapalıdan **Açığa** alınıyorsa `confirmDialog` aç: *"Otomatik 3 Saatlik Rekabet Robotunu açmak istediğinize emin misiniz? Açıldığında aktif robot ürünleriniz 3 saatte bir Zarar Sınırı (Taban Fiyat) altına asla inmeden pazaryerinde otomatik güncellenir. İstediğiniz an kapatabilirsiniz."*
  - Onaylandığında `runOperation({ mode: 'blocking' })` içinde `apiPost('/api/state', { action: 'update_tenant_settings', settings: { generalSettings: { ...tenant?.generalSettings, autoRepricingEnabled: nextValue } } })` çağır ve `onRefresh()` çalıştır.

**Step 2: Üst "Hatalı Robot Uyarı Bandı" + Sayaçlı Sekmeler + Arama & Kanal Filtresi**
- Her satır için türetilmiş durum (`getRobotItemStatus(item, productById)`):
  - `!item.isActive` -> `'passive'`
  - `item.isActive && (Boolean(item.lastErrorMessage) || !prod || prod.status === 'passive' || prod.netAvailableStock <= 0)` -> `'error'`
  - Aksi halde -> `'active'`
- `errorCount > 0` ise liste üstünde kırmızı/kehribar uyarı bandı: **`"⚠️ X robot çalışamıyor (stok tükendi, ürün pasif veya barkod eşleşmesi eksik)."`** + sağda **`Hataları Göster`** butonu (`setRobotStatusTab('error')`).
- Sayaçlı sekme çubuğu: `Tümü (total)` | `Aktif (activeCount)` | `Hatalı (errorCount)` | `Pasif (passiveCount)`.
- Hemen yanında anlık arama input'u (`Ürün adı, stok kodu veya barkod ara...`) ve kanal seçici (`Tüm Kanallar` / `Trendyol` / `Hepsiburada`).

**Step 3: Zenginleştirilmiş Tablo & Mobil Kart Satırları (`Buybox'a X ₺` + Kural Rozetleri + `İncele`)**
- Buybox Sırası sütunu:
  - `item.buyboxRank === 1` -> Yeşil `1. Sırada` + altında `!item.hasMultipleSellers ? 'Tek Satıcı' : 'Buybox Sizde'`
  - `item.buyboxRank > 1 && item.buyboxPrice > 0 && item.currentPrice > item.buyboxPrice` -> Kehribar `{item.buyboxRank}. Sırada` + altında **`Buybox'a {(item.currentPrice - item.buyboxPrice).toFixed(2)} ₺`**
  - Kilit/Durum rozeti: `low_stock_guard` (`Stok Korumasında`), `floor_reached` (`Zarar Sınırında`), `lastErrorMessage` (kırmızı hata etiketi), `stepType === 'percent'` (`%{stepAmount} Adım`).
- Sağda işlem sütunu: **`İncele`** butonu (`selectedRobotItemId` modalını açar) + hızlı Aktif/Pasif duraklatma.
- *"Robota Ürün Ekle"* modalına da ürün arama filtresi, `₺ / %` adım seçici, `Stoğa Göre Rekabet` adedi ve `Hariç Tutulan Mağaza` ekleme alanlarını ekle.

---

### Task 5: 3 Sekmeli Ürün Detay Modalı (`Sıralama | Ayarlar | Geçmiş`) ve 24 Saatlik Saf SVG Fiyat Grafiği

**Files:**
- Create: `src/components/views/RobotItemDetailModal.tsx`
- Modify: `src/components/views/BulkAndRobotView.tsx` (modal bağlantısı + `low_stock_guard` Türkçe açıklama)

**Step 1: Üst Başlık & 4'lü KPI Şeridi**
- Ürün görseli, başlık, stok kodu, barkod/HB SKU, pazaryeri rozeti ve durum etiketi (`Aktif` / `Hatalı` / `Pasif`).
- 4 KPI kutusu (`tabular-nums`):
  1. **Buybox Sırası:** `1. Sıra (Buybox Sizde)` veya `2. Sıra (Buybox'a X,XX ₺)`
  2. **Mevcut Fiyatımız:** `X,XX ₺` *(Net Stok: `N` adet)*
  3. **Buybox Fiyatı:** `X,XX ₺` *(Rakip: `Mağaza Adı`)*
  4. **Zarar Sınırı / Tavan:** `Dip: X,XX ₺` • `Tavan: Y,YY ₺` *(Son kontrol saati)*

**Step 2: Sekme 1 — `Sıralama` (Canlı Satıcı & Fiyat Konumu)**
- Üstte 3'lü piyasa özeti: **En Düşük Fiyat**, **Ortalama Fiyat**, **En Yüksek Fiyat** (bilinen `buyboxPrice`, `secondSellerPrice`, `thirdSellerPrice`, `currentPrice` değerlerinden hesaplanır).
- Bilinen teklif satırları (1. Sıra Buybox, 2. Sıra Satıcı, 3. Sıra Satıcı ve Sizin Konumunuz): fiyat farkı, varsa satıcı puanı / kargo hazırlık günü ve `excludedStores` içindeyse **`Rekabet Dışı`** rozeti.
- Hatalı durum varsa (`lastErrorMessage`) net çözüm önerisi kutusu.

**Step 3: Sekme 2 — `Ayarlar` (Tam Kural Düzenleyici)**
- **Değişim Türü & Miktarı:** Segmented buton `Fiyat (₺)` / `Yüzde (%)` + adım input'u.
- **Fiyat Koridoru:** `En Düşük (Dip) Fiyat (₺)` ve `En Yüksek (Tavan) Fiyat (₺)`.
- **Stoğa Göre Rekabet Et:** Switch toggle + açıkken `Kritik Stok Eşiğinde Durdur (Adet)` sayı kutusu (örn. `3` -> *"Stok 3 veya altına düştüğünde robot fiyat indirmeyi durdurur"*).
- **Hariç Tutulan Mağazalar (`excludedStores`):** Mevcut mağazalar için `Mağaza Adı ✕` chip etiketleri + metin kutusu ve `+ Mağaza Ekle` butonu.
- **4 Akıllı Strateji Toggle Anahtarı:**
  1. *Buybox'ı Al ve Koru* (`win_buybox` vs `match_buybox`)
  2. *Rakip Yoksa / Pahalıysa Fiyatı Yukarı Çek (+Kâr)* (`enableUpRepricing`)
  3. *Kargo Barem Ölü Bölge (199,90 / 349,90 ₺) Avantajı* (`respectBaremDeadzone`)
  4. *Maliyetten Otomatik Zarar Sınırı Koruması* (`autoFloorFromCost`)
- Alt aksiyon barı (`OperationLockModal` korumalı): **Ayarları Kaydet**, **Robotu Duraklat / Etkinleştir**, **Robottan Kaldır** (`confirmDialog` onaylı).

**Step 4: Sekme 3 — `Geçmiş` & Son 24 Saat Saf SVG Fiyat Grafiği**
- Sekme açıldığında `/api/repricing/events?robotItemId=...&hours=24` çağrılır.
- **Saf SVG Responsive Çizgi Grafik (`viewBox="0 0 640 220"`):**
  - Sıfır harici kütüphane (`recharts` vb. kurmadan sıfır bundle şişmesi).
  - Y ekseninde otomatik ölçeklenen fiyat aralığı (`min(floor, prices) * 0.97` – `max(ceiling, prices) * 1.03`), X ekseninde son 24 saatlik saat dilimleri (`-24s`, `-18s`, `-12s`, `-6s`, `Şimdi`).
  - Kesikli kırmızı yatay çizgi: `Dip Fiyat (Zarar Sınırı)`; kesikli yeşil yatay çizgi: `Tavan Fiyat`.
  - Düz kalın mavi step-line + nokta işaretleri: **Sizin Fiyatınız**; turuncu kesikli/düz çizgi: **Rakip Buybox Fiyatı**.
  - Nokta üzerine gelindiğinde (veya mobilde dokunulduğunda) saat, eski->yeni fiyat, rakip fiyatı ve karar sebebini gösteren üst bilgi çubuğu.
- Grafiğin altında zaman damgalı Türkçe olay geçmişi listesi (örn. *"08.12.2026 18:45 — Rakip 449,90 ₺ seviyesindeyken fiyatınız 459,00 ₺ -> 448,90 ₺ olarak güncellendi (Tahmini Net Kâr: +94,20 ₺)"*).

---

## 5. Doğrulama, Test ve Yayın Kontrol Listesi

- [ ] **Birim Testi:** `decideOptimalPrice` üzerinde `%` yüzdesel adım, `low_stock_guard` (düşük stokta indirim kilidi) ve düşük stokta `emergency_floor_rescue` önceliğinin Node test komutuyla doğrulanması.
- [ ] **Veritabanı & Cron Doğrulaması:** `0016_robot_ux_rules_and_auto_cron.sql` migration'ının uygulanması; `sopyo_get_tenant_state` ve `sopyo_save_tenant_meta_state` RPC'lerinin yeni sütunları kayıpsız yazıp okuduğunun ve `sopyo-auto-3h-repricing` işinin varsayılan kapalı mağazaları tetiklemediğinin SQL ile doğrulanması.
- [ ] **Derleme & Tip Kontrolü:** `npm run build` komutunun **0 TypeScript ve Next.js derleme hatasıyla (`Exit 0`)** tamamlanması.
- [ ] **Dokümantasyon:** `planlar/README.md` indeksinin güncellenmesi.
