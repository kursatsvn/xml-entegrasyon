# Faz 9 — Stoksuz / XML'den Kalkan Ürünlerin Kapatılması, Sabit Barkod Kimliği ve Çapraz Sipariş Stok Koruması

> **Tarih:** 29.11.2026  
> **Tetikleyici Olay:** Tedarikçide stoğu biten **`AXACRP-N9, S/M`** (*Özel Tasarım Beyaz Tüy İşlemeli Kırmızı Fantezi Mini Yılbaşı Gecelik*) ürününün Trendyol'da satışa açık kalıp satılması (`Sipariş #11882618095`)  
> **Durum:** Tamamlandı ve Canlıya Alındı

---

## 1. Tespit Edilen Kök Nedenler (Forensik Analiz)

Canlı Supabase veritabanı, `ariasclosetx` Ticimax XML kaynağı ve canlı Trendyol / Hepsiburada API kayıtları incelendiğinde **4 zincirleme kök neden** saptanmıştır:

1. **Ticimax XML'den Kaldırılan (`status = 'deleted'`) Ürünlerin Pazaryerlerinde Sıfırlanmaması (`AXACRP-N9` Olayının Doğrudan Sebebi):**
   - Tedarikçi (`ariasclosetx.com`) bir ürünün stoğu tamamen bittiğinde `<Urun>` düğümünü `<StokAdedi>0</StokAdedi>` olarak bırakmak yerine **XML akışından tamamen kaldırmaktadır** (`ACRP-N9` 23.11.2026'da, `ACRP-4075` 28.11.2026'da XML'den düşmüştür).
   - Mevcut sistem bu ürünleri Supabase'de `status = 'deleted'` olarak işaretleyip gizlemekte, ancak **Trendyol (`8691633537739` -> `qty: 9999`, `8691633537746` -> `qty: 9997`) ve Hepsiburada'ya `stok = 0` göndermemekteydi**. Sonraki 3 saatlik cron çalışmalarında `WHERE status <> 'deleted'` filtresi nedeniyle bu ürünler hiç okunmadığından pazaryerlerinde süresiz satışta kalmıştır.
2. **Stoğu `0`'a veya Kritik Stok (`<= 3`) Altına Düşüp `status = 'passive'` Olan Ürünlerin Stok Güncellemesinden Dışlanması:**
   - `xml-engine.ts` toplam net stoğu `0` olan ürünleri `status = 'passive'` yaparken, `/api/cron/sync` ve `sync_xml_source` yalnızca `p.status === 'active'` ürünleri `syncPriceAndInventoryToMarketplace` fonksiyonuna gönderiyordu. Bu yüzden kritik stok kuralıyla stoğu sıfırlanan ürünler pazaryerlerine `0` olarak iletilmiyordu.
3. **Çok Renkli XML Ürünlerinde `prodIdx` Kayması Nedeniyle Yetim Barkod Üretimi ve Rezerve Stok Kaybı:**
   - `xml-engine.ts` içinde aynı stok kodunu paylaşan farklı renk kartlarına `${baseStockCode}-${externalId}-${prodIdx}` formatıyla **XML dizi sırası (`prodIdx`)** ekleniyordu.
   - XML'in başından tek bir ürün eksildiğinde tüm sonraki ürünlerin `prodIdx` numarası kayıyor (`-301 -> -300 -> -299 -> -298`), sistem bunları yeni ürün sanıp **yeni EAN-13 barkod** üretiyor, eski barkodları Trendyol'da `qty: 10000` ile açık bırakıyor ve ürün üzerindeki `reservedOrderStock` değerini sıfırlıyordu.
4. **Çapraz Sipariş Stok Düşümünde Kritik Stok ve Durum/İptal Güncellemesi Eksikleri:**
   - Sipariş düşümü sonrası kalan stok `criticalStockAmount` (`<= 3`) altına indiğinde `0`'a çekilmiyor, kaynak pazaryerine geri bildirilmiyor; ayrıca mevcut siparişlerin kargo/teslimat/iptal durum geçişleri (`Created -> Shipped -> Delivered -> Cancelled`) güncellenmiyordu.

---

## 2. Uygulanan Kalıcı Çözümler

- **Sabit `externalId` Kimliği ve Silinen Ürün Takibi ([xml-engine.ts](file:///c:/Users/KURSAT/Desktop/xml-entegrasyon/src/lib/xml-engine.ts)):**
  - Mevcut ürünler önce `${xmlSource.id}::${externalId}` (`UrunKartiID`) ile eşleştirilerek `stockCode`, `barcode` ve `reservedStock` değerlerinin XML sıra değişimlerinden etkilenmesi tamamen engellendi (`prodIdx` kaldırıldı).
  - Tam XML çekimlerinde (`limit === 0`) XML'den kaldırılan ürünler `removedProducts` dizisi olarak döndürüldü.
- **Pasif / Silinen / 0 TL Ürün Sıfırlama + Canlı Yetim İlan Kalkanı ([marketplace-api.ts](file:///c:/Users/KURSAT/Desktop/xml-entegrasyon/src/lib/marketplace-api.ts), [hepsiburada-api.ts](file:///c:/Users/KURSAT/Desktop/xml-entegrasyon/src/lib/hepsiburada-api.ts)):**
  - `syncPriceAndInventoryToMarketplace` artık `passive`, `deleted` ve daha önce pazaryerine gönderilmiş olup XML fiyatı `0`'a düşen varyantlar için geçerli son fiyat üzerinden **`quantity: 0` / `AvailableStock: 0`** gönderir.
  - Yeni eklenen **`reconcileMarketplaceStaleOnSaleInventory`** her 3 saatlik cron ve toplu stok eşitlemede Trendyol (`onSale=true`) ve Hepsiburada (`salable-listings=true`) üzerindeki canlı ilanları tarar; güncel katalogda `netStock > 0` olmayan tüm varyantları anında `0` stoğa çeker ve yetim barkodları Trendyol'da arşivler.
- **Merkezi Çapraz Sipariş & Kritik Stok Uzlaştırma Motoru ([order-stock.ts](file:///c:/Users/KURSAT/Desktop/xml-entegrasyon/src/lib/order-stock.ts), [route.ts](file:///c:/Users/KURSAT/Desktop/xml-entegrasyon/src/app/api/cron/sync/route.ts), [route.ts](file:///c:/Users/KURSAT/Desktop/xml-entegrasyon/src/app/api/state/route.ts)):**
  - Yeni siparişlerde varyant bazlı `reservedStock` artırılırken `criticalStockEnabled` (`<= 3 -> 0`) kuralı uygulanır ve düşülmüş stok **tüm aktif pazaryerlerine (hem kaynak hem karşı pazaryeri)** anında gönderilir.
  - Mevcut siparişlerin kargo takip numarası ve durum geçişleri güncellenir; iptal edilen (`cancelled`) siparişlerin rezerve stoğu otomatik geri iade edilir.
- **Veritabanı Tutarlılığı ([0009_zero_deleted_product_stocks.sql](file:///c:/Users/KURSAT/Desktop/xml-entegrasyon/supabase/migrations/0009_zero_deleted_product_stocks.sql)):**
  - `sopyo_mark_missing_products_deleted` RPC fonksiyonu güncellenerek `status = 'deleted'` yapılan ürünlerin `total_xml_stock`, `net_available_stock` ve `variants_json` stok alanlarının veritabanında da `0` olarak kaydedilmesi sağlandı.
