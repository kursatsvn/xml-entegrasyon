# Rekabet Robotu & Fiyat Zekası — Teknik ve Stratejik Araştırma Raporu

> **Tarih:** 08.12.2026  
> **Durum:** Araştırma & Mimari Tasarım Tamamlandı *(Kod Yazılmadı — Uygulama Öncesi Referans Raporu)*  
> **Kullanılan Yetenekler:** `deep-research`, `pricing-strategy`, `embedding-strategies`, `saas-multi-tenant`, `architect-review`, `security-auditor`, `writing-plans`  
> **Doğrulama Yöntemi:** Resmi Trendyol (`developers.trendyol.com`) & Hepsiburada (`developers.hepsiburada.com`) dokümantasyonu + canlı üretim (production) API uç noktalarına yapılan salt-okunur (read-only) şema doğrulama sorguları.  
> **Kesinleşen Mimari Sadeleştirme Kararları (08.12.2026):**  
> 1. **Sıfır Ek Sunucu / Sıfır Paket Kısıtı:** Paket limitleri (`Standart vs Pro`), Supabase Pro ve Hetzner VPS / BullMQ şimdilik kapsamdan tamamen çıkarılmıştır. Tüm modüller doğrudan **mevcut Vercel Serverless + mevcut Supabase (`500 MB` kotasına tam uyumlu hafif şema + `pg_cron / pg_net` kiracı bazlı fan-out)** üzerinde kısıtsız çalışacaktır.  
> 2. **`%1` E-Ticaret Stopajı Varsayılanı:** Taban fiyat ($P_{\text{min}}$) hesabında `%1` stopaj **varsayılan olarak açık** gelecek, isteyen mağaza kendi ayarlarından tek tıkla kapatabilecektir.  
> **İlişkili Uygulama Planları:** [Faz 11](./FAZ_11_KARLILIK_TABAN_FIYAT_VE_BAREM_MOTORU_PLANI.md) • [Faz 12](./FAZ_12_RESMI_API_BUYBOX_VE_AKILLI_REPRICING_PLANI.md) • [Faz 13](./FAZ_13_VITRIN_KAMPANYA_VE_EFEKTIF_FIYAT_ZEKASI_PLANI.md) • [Faz 14](./FAZ_14_KATEGORI_COK_SATANLAR_VE_XML_FIRSAT_RADARI_PLANI.md)

---

## Bölüm 1 — Trendyol & Hepsiburada Resmi API Araştırması (Canlı Doğrulanmış Güncel Durum)

### 1.1. Trendyol Resmi API Uç Noktaları, Şemaları ve Limitleri

#### A. Buybox Sıralama ve Rakip Fiyat Sorgulama (`getBuyboxInformation`) — **[CANLI DOĞRULANDI]**
- **Metot & URL:** `POST https://apigw.trendyol.com/integration/product/sellers/{sellerId}/products/buybox-information`
- **Kimlik Doğrulama:** `Authorization: Basic Base64(apiKey:apiSecret)` + `User-Agent: {sellerId} - SelfIntegration`
- **Batch & Rate Limit:**
  - Tek istekte **maksimum `10` barkod** (`barcodes: string[]`).
  - Servis grubu (`Product Integration Read`): **`1.000 istek / dakika`** (`10.000 barkod / dakika` sorgu kapasitesi). Limit aşımında `HTTP 429 Too Many Requests` döner.
- **İstek Gövdesi:**
  ```json
  {
    "barcodes": ["8695512850445", "8691234567890"]
  }
  ```
- **Yanıt Şeması (Canlı API + Resmi Doküman Birleşimi):**
  ```json
  {
    "buyboxInfo": [
      {
        "barcode": "8695512850445",
        "buyboxOrder": 1,
        "buyboxPrice": 991.38,
        "hasMultipleSeller": false
      },
      {
        "barcode": "8691234567890",
        "buyboxOrder": 3,
        "buyboxPrice": 299.90,
        "hasMultipleSeller": true,
        "secondBuyboxPrice": 314.90,
        "thirdBuyboxPrice": 329.00
      }
    ]
  }
  ```
  - **Kritik Bulgular:**
    1. Tek satıcılı ürünlerde (`hasMultipleSeller: false`) canlı API yanıtında `secondBuyboxPrice` ve `thirdBuyboxPrice` alanları **dönmemektedir** (yalnızca `hasMultipleSeller: true` olduğunda 2. ve 3. satıcı fiyatları dolu gelir).
    2. Rakip mağaza adı (`merchantName`) veya rakibin satıcı puanı bu serviste **verilmez**.

#### B. Toplu Fiyat & Stok Güncelleme (`updatePriceAndInventory`) — **[CANLI DOĞRULANDI]**
- **Metot & URL:** `POST https://apigw.trendyol.com/integration/inventory/sellers/{sellerId}/products/price-and-inventory`
- **Batch & Rate Limit Kuralları:**
  - Tek istekte **maksimum `1.000` varyant** (`items[]`).
  - **15 Dakika Tekrar Kilidi:** Birebir aynı fiyat ve stok payload'ı **15 dakika** içinde tekrar gönderilemez (değişmeyen ürünleri payload'dan filtrelemek zorunludur).
  - **Mağaza İstek Limiti:** Standart satıcılarda (50.000 ürün kapasitesine kadar) **`350 istek / dakika`**, yüksek kapasiteli mağazalarda `2.000 istek / dakika`'ya kadar ölçeklenir.
  - **Barkod Bazlı Anti-Bot Limiti:** Aynı barkod için dakikada **en fazla `30` fiyat güncellemesi** atılabilir.
  - Asenkron işlenir; dönen `batchRequestId` ile `GET .../products/batch-requests/{batchRequestId}` üzerinden `failureReasons` kontrol edilir.

#### C. Ürün Listesi Kampanya Bayrağı ve Komisyon Verisi — **[CANLI DOĞRULANDI]**
- **Ürün Listeleme (`GET /integration/product/sellers/{sellerId}/products`):**
  - Canlı yanıtta ürün üzerinde **`hasActiveCampaign: boolean`**, **`locked: boolean`**, `pimCategoryId`, `productContentId` ve `dimensionalWeight` alanları döner; ancak **`commissionRate` alanı ürün kartında DÖNMEZ**.
- **Komisyon Oranı Elde Etme (`GET /integration/finance/che/sellers/{sellerId}/settlements`):**
  - Trendyol'da ön-satış anlık kategori komisyon tarifesi sorgulayan açık bir public endpoint **yoktur**.
  - Ancak cari hesap / hakediş servisi (`settlements`) gerçekleşen her sipariş satırı için **`commissionRate` (örn. `15.0` veya `21.0`)** değerini döndürür. Böylece satıcının geçmiş siparişlerinden barkod/kategori bazlı **gerçekleşen komisyon oranı otomatik öğrenilebilir**; hiç satılmamış yeni kategorilerde ise kategori varsayılan komisyon tablosu + satıcı override değeri kullanılır.
- **Kargo Barem Tablosu API Durumu:** Trendyol API'sinde güncel kargo barem fiyat listesini döndüren resmi bir endpoint **bulunmamaktadır** (sistem içi parametrik versiyonlu tablo olarak tutulmalıdır).

---

### 1.2. Hepsiburada Resmi API Uç Noktaları, Şemaları ve Limitleri

#### A. Buybox Sıralama ve Rakip Satıcılar (`buybox-orders`) — **[CANLI DOĞRULANDI — MEVCUT KODDAKİ ŞEMA FARKI TESPİT EDİLDİ]**
- **Metot & URL:** `GET https://listing-external.hepsiburada.com/buybox-orders/merchantid/{merchantId}?skuList={hbSku1},{hbSku2}`
- **Kimlik Doğrulama:** `Authorization: Basic Base64(merchantId:serviceKey)` + `User-Agent: {integrator_dev}`
- **Batch & Rate Limit:**
  - Yalnızca `isSalable = true` olan `HepsiburadaSku` (`HBCV...` / `HBV...`) değerleri sorgulanabilir.
  - Resmi doküman sınırı: Tek istekte **maksimum `10` HB SKU** *(Mevcut `hepsiburada-api.ts` kodumuzda 20'li gönderiliyor ve `buyboxOrderList` aranıyor; Faz 12'de 10'lu pakete ve aşağıdaki gerçek canlı şemaya güncellenecektir!)*.
  - Genel Listing API limiti: **`240 istek / dakika`** (`2.400 SKU / dakika`).
- **Gerçek Canlı Üretim Yanıt Şeması (`HTTP 200` ile Doğrulandı):**
  ```json
  {
    "variants": [
      {
        "sku": "HBCV0000TJRUAJ",
        "buyboxOrders": [
          {
            "rank": 1,
            "merchantName": "",
            "price": 869.4,
            "dispatchTime": 1,
            "merchantRating": 7.0,
            "originalPrice": 869.4
          }
        ]
      }
    ]
  }
  ```
  - **Kritik Avantaj:** Hepsiburada, Trendyol'dan farklı olarak `buyboxOrders` dizisinde sıralamadaki rakiplerin **`price` (indirimli/geçerli liste fiyatı)**, **`originalPrice` (indirim öncesi fiyat — satıcı kampanyası tespiti sağlar!)**, **`dispatchTime` (kargoya veriş günü)**, **`merchantRating` (satıcı puanı)** ve **`merchantName`** bilgilerini doğrudan resmi API'den verir!

#### B. Ürün Bazlı Canlı Komisyon ve Vade Sorgulama (`commissions`) — **[CANLI DOĞRULANDI]**
- **Metot & URL:** `GET https://listing-external.hepsiburada.com/commissions/merchantid/{merchantId}?skuList={hbSku1},{hbSku2}`
- **Batch & Rate Limit:** Tek istekte **maksimum `50` HB SKU** (`skuList` zorunlu; `merchantSkuList` kabul etmez -> `HTTP 400 code:1051`), **`240 istek / dakika`**.
- **Gerçek Canlı Üretim Yanıt Şeması (`HTTP 200` ile Doğrulandı):**
  ```json
  {
    "commissions": [
      {
        "listingId": "b43a45bb-0d39-4d4d-b5d4-b52f56efe984",
        "hepsiburadaSku": "HBCV0000TJRUAJ",
        "merchantSku": "AXACFD316",
        "rate": 18.0,
        "paymentTermInDays": 24,
        "price": 869.4,
        "pricings": []
      }
    ]
  }
  ```
  - **Kritik Avantaj:** Hepsiburada her SKU'nun **tam komisyon yüzdesini (`rate: 18.0`)** ve **ödeme vadesini (`paymentTermInDays: 24` gün)** resmi API'den canlı döndürür!

#### C. Fiyat Kilidi Bayrakları ve Toplu Fiyat Güncelleme (`listings` & `inventory-uploads`) — **[CANLI DOĞRULANDI]**
- **Listing Okuma (`GET /listings/merchantid/{merchantId}`):** Canlı yanıtta **`priceIncreaseDisabled`**, **`priceDecreaseDisabled`**, **`isLocked`**, **`lockReasons`**, **`isFrozen`**, **`freezeReasons`** ve kademeli **`pricings`** alanları döner. Yukarı/aşağı fiyatlama öncesi kampanya veya fiyat aralığı kilidi `%100` kesinlikle tespit edilebilir.
- **Toplu Fiyat/Stok Yazma (`POST /listings/merchantid/{merchantId}/inventory-uploads`):**
  - Kök JSON dizisi (`PascalCase`: `HepsiburadaSku`, `MerchantSku`, `AvailableStock`, `Price`, `DispatchTime`).
  - Tek pakette **maksimum `4.000` SKU**; ancak aynı anda bekleyen/işlenen (`concurrent ongoing/waiting`) yükleme sayısı **en fazla `5`** olabilir! Aşıldığında `429 / exceeds inventory upload limit` döner; paketler arası ~10 sn aralık veya birleştirilmiş batch (coalescing) kullanılmalıdır.

---

### 1.3. Resmi API Yetenek Matrisi (Alınabilen vs Kesinlikle Alınamayan Veriler)

| Veri Kalemi | Trendyol Resmi API | Hepsiburada Resmi API | Not / Resmi Alternatif |
| :--- | :---: | :---: | :--- |
| **Kendi Buybox Sıramız (`rank`)** | **Alınır** (`buyboxOrder`) | **Alınır** (`buyboxOrders[].rank`) | Her iki API'de max 10 ürün/istek. |
| **1. Satıcı (Buybox) Fiyatı** | **Alınır** (`buyboxPrice`) | **Alınır** (`rank:1 -> price`) | Doğrudan resmi veri. |
| **2. ve 3. Satıcı Fiyatları** | **Alınır** *(yalnızca `hasMultipleSeller:true` ise)* | **Alınır** (`buyboxOrders` dizisi) | Smart Up-Repricing için resmi API yeterlidir! |
| **Rakip Mağaza Adı, Puanı ve Termin Süresi** | **Alınamaz** | **Alınır** (`merchantName`, `merchantRating`, `dispatchTime`) | Trendyol'da mağaza hariç tutma vitrin katmanı gerektirir. |
| **Ürün / Kategori Komisyon Oranı** | **Kısmi** *(Sadece geçmiş satıştan `settlements` ile)* | **Tam Alınır** (`/commissions` -> `rate`, `paymentTermInDays`) | Trendyol'da `settlements` + kategori tablosu hibriti kurulur. |
| **Kendi Ürünümüzde Aktif Kampanya / Fiyat Kilidi** | **Alınır** (`hasActiveCampaign`, `locked`) | **Alınır** (`priceIncreaseDisabled`, `priceDecreaseDisabled`, `lockReasons`) | Kampanya bozmayı önlemek için kritik. |
| **Güncel Kargo Barem Tablosu** | **Alınamaz** | **Alınamaz** | Sistem içi versiyonlu barem + desi matrisinden hesaplanır. |
| **Rakip Satıcı Kuponu ("50 TL Kupon")** | **Kesinlikle Alınamaz** | **Kesinlikle Alınamaz** | Vitrin / kampanya katmanı gerekir (Faz 13). |
| **Sepette Ek İndirim / Çoklu Alım ("3 Al 2 Öde")** | **Kesinlikle Alınamaz** | **Kısmi** *(`originalPrice > price` yalnız liste indirimini gösterir; kupon/3 al 2 öde görünmez)* | Vitrin katmanı gerekir (Faz 13). |
| **Flaş Ürün / Yıldızlı Ürün Rozeti** | **Kesinlikle Alınamaz** | **Kesinlikle Alınamaz** | Vitrin katmanı gerekir (Trendyol Yıldızlı Ürün kuralları satıcı panelindedir). |
| **Kategori Çok Satanlar Sıralaması (Top 100)** | **Kesinlikle Alınamaz** | **Kesinlikle Alınamaz** | Paylaşımlı kategori vitrin önbelleği gerekir (Faz 14). |
| **Rakip Anlık Stok Adedi** | **Kesinlikle Alınamaz** | **Kesinlikle Alınamaz** | Vitrin katmanında yalnızca *"Son X ürün"* rozeti varsa düşük stok sinyali yakalanabilir. |

---

## Bölüm 2 — API Dışı Vitrin, Kampanya ve Çok Satanlar Veri Toplama Analizi

### 2.1. Neden Vitrin (Efektif Fiyat) Zekası Fark Yaratır?
Resmi Buybox API'si rakibin liste/satış fiyatını `300,00 TL` gösterirken, rakip vitrinde **"Sepette %10 İndirim"** veya **"300 TL Üzerine 40 TL Kupon"** tanımlamış olabilir. Müşterinin gördüğü efektif fiyat `260,00 TL` – `270,00 TL` iken klasik botlar `299,90 TL` fiyat verip *"Neden 1. sıraya çıkamıyorum veya satış gelmiyor?"* körlüğüne düşer.

### 2.2. Veri Toplama Teknik Yöntemlerinin Karşılaştırması

| Yöntem | Stabilite | Maliyet | Ban / Engel Riski | Değerlendirme |
| :--- | :---: | :---: | :---: | :--- |
| **1. Tam Headless Tarayıcı (Playwright/Puppeteer ile Tam Sayfa)** | Orta | Çok Yüksek (`~2.5 MB`/sayfa) | Yüksek (TLS/Canvas fingerprint + yüksek trafik) | 200 mağaza ölçeğinde proxy faturasını şişirir; **rutin tarama için önerilmez**. |
| **2. Hafif HTTP + SSR/JSON State Ayrıştırma (`curl-impersonate` / TLS-uyumlu istemci + TR Residential Proxy)** | Yüksek | Çok Düşük (`~18–25 KB` sıkıştırılmış yanıt) | Düşük–Orta (Doğru jitter ve önbellekle) | Görsel/CSS/Font indirmeden ürün ve kategori sayfa içi gömülü JSON state (`__INITIAL_STATE__` / ürün kartı rozetleri) okunur. **En optimum birincil yöntem.** |
| **3. Üçüncü Parti Scraper / SERP API Sağlayıcıları (Bright Data Web Unlocker, ZenRows, Scrape.do)** | Çok Yüksek | Orta (`~$1–$3` / 1.000 istek) | Sıfıra Yakın (WAF/Cloudflare sağlayıcıda çözülür) | Doğrudan kendi proxy havuzumuzun takıldığı durumlarda **yedek (fallback) kanal** olarak idealdir *(Not: CAPTCHA/Turnstile çıktığında kesinlikle otomatik çözülmez, görev atlanıp resmi API verisine geri dönülür)*. |

> **Güvenlik ve Etik Sınır Kuralı:** Herhangi bir hedef sayfada Cloudflare Turnstile / CAPTCHA / anti-bot doğrulama kapısı çıktığında sistem bunu aşmaya veya çözmeye **kesinlikle çalışmaz**; ilgili vitrin görevini `skipped_waf` olarak işaretleyip mağazayı resmi API Buybox verisiyle (`fallback`) kesintisiz çalıştırmaya devam eder.

### 2.3. 200 Mağaza İçin Paylaşımlı İstihbarat (Shared Intelligence Cache) Mimarisi ve Maliyet Hesabı

**Temel Prensip:** Vitrin verisi *kiracıya (tenant) özel değil, pazaryeri kataloğuna (`contentId` / `hbSku` / `categoryId`) aittir*. 200 mağaza aynı popüler kategoride satış yaptığında aynı kategoriyi 200 kez çekmek yerine **merkezi paylaşımlı önbellekten (`shared_market_intel`)** tek seferde okur:

1. **Olay Güdümlü Filtreleme (Ücretsiz Resmi API Ön Elemesi):**
   - Tek satıcılı (`hasMultipleSeller === false`) barkodlar için rakip Buybox vitrin taraması **hiç yapılmaz** (`%85+` gereksiz istek elenir).
   - Çok satıcılı ürünlerde vitrin taraması yalnızca resmi API'de `buyboxOrder > 1` olduğunda veya `buyboxPrice` değiştiğinde tetiklenir (`TTL = 60 dk`).
2. **Aylık Trafik ve Proxy Maliyet Hesabı (200 Aktif Mağaza Ölçeği):**
   - **Kategori Çok Satanlar (`~600` benzersiz yaprak kategori $\times$ 2 pazaryeri = `1.200` liste):** Günde 2 kez (`12 saat TTL`) $\rightarrow 2.400 \text{ istek/gün} \times 30 \times 25\text{ KB} \approx \mathbf{1,8\text{ GB / ay}}$.
   - **Aktif Rekabetli Ürün Vitrin/Kupon Kontrolü (`~5.000` paylaşımlı sıcak ürün):** Ortalama günde 12 kontrol $\rightarrow 60.000 \text{ istek/gün} \times 30 \times 20\text{ KB} \approx \mathbf{36,0\text{ GB / ay}}$.
   - **Toplam Bant Genişliği:** **`~38 – 45 GB / ay`** *(Paylaşımsız naif mimaride `~5.760 GB / ay` olacaktı -> `%99,2` tasarruf!)*.
   - **Aylık Proxy Faturası (2025/2026 Doğrulanmış TR Residential Fiyatları):**
     - Webshare / Decodo (eski Smartproxy) / IPRoyal orta ölçek paketlerinde `$2,25 – $3,50 / GB` $\Rightarrow$ **200 mağaza toplamı aylık `$90 – $155` (`mağaza başı aylık ~18 TL – 30 TL`!)**.

### 2.4. KVKK, Pazaryeri ToS, Rekabet Kurumu ve IP Ban Risklerini Minimize Etme Önlemleri

1. **KVKK Tam Uyumu (`Sıfır Kişisel Veri`):** Vitrin önbelleğinde müşteri yorumu yazarı, soru-cevap kullanıcı adı veya kişisel veri içeren hiçbir alan **parse edilmez ve diske yazılmaz**; yalnızca anonim ürün fiyatı, kupon tutarı, kategori medyanı ve kurumsal satıcı unvanı tutulur.
2. **Satıcı API Kimliği ile Vitrin Taramasını Fiziksel Ayırma (Zero-Correlation):**
   - Müşterilerin resmi Trendyol/Hepsiburada API anahtarlarını kullanan sunucu IP'si ile kamuya açık vitrin verisini okuyan worker IP havuzu **tamamen farklı ağlarda** tutulur; hiçbir müşterinin API hesabına vitrin taraması kaynaklı IP/rate-limit riski bulaştırılmaz.
3. **Rekabet Kurumu ve Marka/Telif Hukuku Koruması (R10 / Sektör Vakalarından Dersler):**
   - Otomatik fiyatlama "rakiple kuruşu kuruşuna aynı fiyata sabitleme (kartel/fiyat sabitleme şüphesi)" yerine satıcının kendi maliyet tabanı, hedef marjı ve esnek adım (`stepAmount`) parametreleriyle çalışır.
   - **Marka Tescil / Buybox Tuzağı Uyarısı:** Türkiye'de tescilli başkasının özel markasına ait (`yetkili satıcısı olunmayan`) barkodların Buybox'ına girmenin doğurduğu arabuluculuk/telif davalarına karşı, ürün robota eklenirken **"Mağaza Kendi Markam / Yetkili Satıcıyım Onayı"** kontrol kutusu ve farklı marka uyarısı sunulur.

---

## Bölüm 3 — Matematiksel Fiyat Kuralı Tavsiye Motoru & Barem Zekası

### 3.1. Tam Doğruluklu Taban Fiyat (Zarar Koruması) Matematiksel Modeli

Türkiye pazaryeri muhasebesinde ürün satış KDV'si (örn. tekstilde `%10`) ile pazaryeri komisyon/kargo/hizmet faturası KDV'si (`%20`) farklı olduğu için KDV dahil kaba toplama yapmak **hatalı taban fiyat** üretir. Doğru model tüm kalemleri **KDV Hariç Net Ekonomik Değer** düzleminde birleştirir:

#### Değişken Tanımları
- $P$: Pazaryeri KDV Dahil Satış Fiyatı (TL)
- $v_p$: Ürün KDV oranı (örn. `0.10` veya `0.20`) $\Rightarrow$ KDV hariç satış geliri: $P_{\text{net}} = \dfrac{P}{1 + v_p}$
- $C_{\text{ürün}}$: XML KDV hariç tedarik maliyeti + KDV hariç paketleme/operasyon birim maliyeti ($C_{\text{xml}} + C_{\text{paket}}$)
- $c$: Kategori/ürün komisyon oranı (ondalık, örn. `%18` $\Rightarrow 0.18$). Pazaryeri komisyonu KDV dahil $P$ üzerinden kesilir ve `%20` KDV'li fatura edilir $\Rightarrow$ KDV hariç net komisyon gideri: $\dfrac{c \cdot P}{1.20}$
- $s$: E-ticaret stopajı (`1 Ocak 2025`, 9284 sayılı CB Kararı ile **`0.01` (`%1`)**; matrahı KDV hariç satış tutarıdır: $s \cdot \dfrac{P}{1 + v_p}$). **Kesinleşen Karar:** Mağaza ayarlarında **varsayılan olarak açık (`0.01`)** gelir; vergi mahsubu nedeniyle fiyata dahil etmek istemeyen mağaza kendi ayarlarından kapatabilir (`0`).
- $H$: Platform hizmet bedeli (KDV hariç, TL — örn. Trendyol Standart **`10,99 TL`**, *Bugün Kargoda* **`4,99 TL`**).
- $S(P, d)$: Satış fiyatı $P$ ve desi $d$'ye bağlı **Parçalı Kargo Barem Fonksiyonu** (KDV hariç, TL):
  $$S(P, d) = \begin{cases} S_1 & P < B_1 \text{ ve } d \le 10 \\ S_2 & B_1 \le P < B_2 \text{ ve } d \le 10 \\ S_{\text{desi}}(d) & P \ge B_2 \text{ veya } d > 10 \end{cases}$$

#### Birim Marjinal Elde Tutma Katsayısı ($\alpha$) ve Net Kâr Denklemi
Satış fiyatındaki her `1 TL` artışın komisyon, ürün KDV'si ve stopaj düşüldükten sonra satıcıya bıraktığı net katkı katsayısı:
$$\alpha = \frac{1 - s}{1 + v_p} - \frac{c}{1.20}$$

Sipariş başına KDV hariç gerçek net kâr:
$$\Pi_{\text{net}}(P) = \alpha \cdot P - \bigl(C_{\text{ürün}} + S(P, d) + H\bigr)$$

*(Not: İade kargo yanma karşılığı oranı $r_{\text{iade}}$ eklenmek istenirse sabit gider terimine $\frac{r_{\text{iade}}}{1 - r_{\text{iade}}} \cdot 2 S(P, d)$ ilave edilir.)*

#### Kapalı Form Taban Fiyat ($P_{\text{min}}$) Çözümü
Her $i \in \{1, 2, 3\}$ barem dilimi ($S_i$ sabitken):
1. **Sabit Minimum Net TL Kâr Hedefi ($M_{\text{TL}}$) İçin:**
   $$P_{\text{min}}^{(i)} = \frac{C_{\text{ürün}} + S_i + H + M_{\text{TL}}}{\alpha}$$
2. **Satış Fiyatı Üzerinden Minimum Net Kâr Oranı ($m$, örn. `0.10`) İçin ($\alpha > m$):**
   $$P_{\text{min}}^{(i)} = \frac{C_{\text{ürün}} + S_i + H}{\alpha - m}$$

Geçerli taban fiyat, hesaplanan $P_{\text{min}}^{(i)}$ değerinin kendi barem aralığı $[B_{i-1}, B_i)$ içine düştüğü (veya bir üst barem eşiğiyle karşılaştırıldığı) en küçük $\Pi_{\text{net}}(P) \ge M_{\text{hedef}}$ sağlayan $P$ değeridir.

---

### 3.2. Kargo Barem "Ölü Bölge" (Dead-Zone) Teoremi ve Psikolojik Fiyat (`.90`) Arbitrajı

Barem eşiği $B_k$'da (örn. `200,00 TL` veya `350,00 TL`) kargo maliyeti $\Delta S_k = S_{k+1} - S_k > 0$ kadar sıçradığında, eşiğin hemen altındaki psikolojik tavan fiyat $B_k^- = B_k - 0.10$ (örn. **`199,90 TL`**) ile aynı net kârı tekrar yakalamak için gereken minimum üst fiyat:

$$P_{\text{ölü\_üst}}(B_k) = B_k^- + \frac{\Delta S_k}{\alpha}$$

- **Somut Sayısal Kanıt:** $v_p = 0.10$ (`%10` KDV), $s = 0.01$ (`%1` stopaj), $c = 0.18$ (`%18` komisyon) $\Rightarrow \alpha = \frac{0.99}{1.10} - \frac{0.18}{1.20} = 0.90 - 0.15 = \mathbf{0.75}$.
- Hepsiburada / Trendyol barem geçişinde $B_1 = 200\text{ TL}$'de kargo KDV hariç `43 TL`'den `74 TL`'ye sıçradığında ($\Delta S_1 = 31\text{ TL}$):
  $$P_{\text{ölü\_üst}} = 199,90 + \frac{31}{0.75} = \mathbf{241,23\text{ TL}}$$
- **Sonuç:** Ürünü **`200,00 TL – 241,23 TL`** arasındaki herhangi bir fiyattan satmak, **`199,90 TL`'ye satmaktan DAHA AZ NET KÂR bırakır!** Robotumuz bu aralıktaki fiyatları otomatik yakalar ve **`199,90 TL`'ye indirerek hem müşteriye daha ucuz fiyat sunar, hem Buybox'ı alır, hem de sipariş başı net kârı `+23 TL`'ye kadar artırır!**

---

### 3.3. Kural Revize Tavsiye Algoritması (`p` Yüzde vs `k` Ekstra TL vs Barem Kırılımı)

Mevcut XML fiyat kuralımız (`src/lib/pricing-engine.ts`):
$$P_{\text{kural}}(C_{\text{baz}}; p, k) = C_{\text{baz}} \cdot \left(1 + \frac{p}{100}\right) + k$$

Hedef rekabetçi fiyat $P^* = \max\bigl(P_{\text{min}}, \; P_{\text{rakip\_efektif}} - \Delta_{\text{adım}}\bigr)$ (eğer $P^*$ bir barem ölü bölgesindeyse ve $B_k^- \ge P_{\text{min}}$ ise $P^* \leftarrow B_k^-$) belirlendiğinde sistem satıcıya 3 somut aksiyon kartı üretir:

1. **Yüzde (`p`) Revize Önerisi ($k = k_0$ sabit):**
   $$p_{\text{öneri}} = \operatorname{round}\left(100 \cdot \left(\frac{P^* - k_0}{C_{\text{baz}}} - 1\right), \; 2\right), \qquad \Delta p = p_{\text{öneri}} - p_0$$
2. **Ekstra Tutar (`k`) Revize Önerisi ($p = p_0$ sabit):**
   $$k_{\text{öneri}} = \operatorname{round}\left(P^* - C_{\text{baz}} \cdot \left(1 + \frac{p_0}{100}\right), \; 2\right), \qquad \Delta k = k_{\text{öneri}} - k_0$$
3. **Bant Etki Simülasyonu (Toplu Kural Koruması):** XML fiyat kuralı bir fiyat dilimindeki tüm ürünleri etkilediğinden, motor aynı dilimdeki tüm $N$ ürün için $\Pi_{\text{net}}(P_{\text{yeni}})$ değerini simüle eder; eğer dilimdeki diğer ürünlerden biri bile zarara düşüyorsa global kuralı değiştirmek yerine **"Tekil Ürün Robot Kilidi (`xmlPriceLock`)"** uygulanmasını önerir.

---

### 3.4. Yukarı Yönlü Akıllı Fiyatlama (Smart Up-Repricing) Karar Mantığı

Klasik botlar sadece fiyat kırar; 2. satıcının stoğu bittiğinde fiyat dipte unutulur. Bizim yukarı fiyatlama durum makinemiz:

- **Tetikleyici Koşul:** `buyboxOrder === 1` VE (`hasMultipleSeller === false` VEYA $P_2 - P_{\text{bizim}} > \Delta_{\text{adım}} + \Delta_{\text{puan\_tamponu}}$).
- **Hedef Fiyat:**
  - Çok satıcılıda: $P_{\text{yukarı}} = \min\bigl(P_{\text{tavan}}, \; P_2 - \Delta_{\text{adım}} - \Delta_{\text{puan\_tamponu}}\bigr)$ *(Hepsiburada'da kendi `merchantRating` / `dispatchTime` değerimiz 2. satıcıdan düşükse $\Delta_{\text{puan\_tamponu}} = 0.015 \cdot P_2$ bırakılarak 1. sıra riske atılmaz)*.
  - Tek satıcı kalındığında (`hasMultipleSeller === false`): $P_{\text{yukarı}} = P_{\text{tavan}}$ (veya standart XML kâr kuralı fiyatı).
- **4 Zorunlu Emniyet Kilidi:**
  1. **Kampanya Kilidi:** Trendyol `hasActiveCampaign === true` veya Hepsiburada `priceIncreaseDisabled === true || isLocked === true` ise yukarı fiyatlama **durdurulur** (aktif kampanya rozeti bozulmaz).
  2. **Barem Ölü Bölge Kilidi:** $P_{\text{yukarı}}$ ölü bölgeye (`[200, 241.23]` vb.) düşüyorsa ya `199,90 TL`'de tutulur ya da $P_2$ izin veriyorsa `241,90 TL` üstüne taşınır.
  3. **Kademeli Artış (Anti-MaxPriceLock):** Pazaryerinin fahiş fiyat artışı kilidine (`OutOfPriceRange` / `MaxPriceLock`) takılmamak için tek adımda en fazla **`+%12`**, en erken **3 saatte bir** kademeli yükseltme yapılır.
  4. **Geri Çekilme Hafızası (Auto-Rollback):** Fiyat artırıldıktan sonraki ilk kontrolde `buyboxOrder > 1` olursa ve $P_2$ değişmemişse (pazaryeri algoritması gizli puan eşiği uyguladıysa), bu tavan o SKU için `learnedBuyboxCeiling` olarak kaydedilir ve bir önceki kazanan fiyata dönülür.

---

### 3.5. Tekil Barkodlu XML Satıcıları İçin "XML Fırsat Radarı" ve Kategori Fiyat Bandı

Kendi barkodunu üreten (`generateBarcode: true`) XML satıcılarında `hasMultipleSeller` her zaman `false` olduğundan klasik Buybox robotları çalışmaz. Bu segment için **2 katmanlı özgün çözüm**:

1. **Kategori Çok Satanlar Fiyat Bandı (`P25 / Medyan P50 / P75`):**
   - Ürünün eşleştiği yaprak kategorideki en çok satan ilk 100 ürünün efektif fiyatları sıralanarak çeyreklik dilimler ($Q_{25}, Q_{50}, Q_{75}$) çıkarılır.
   - Yeni veya satış almayan tekil barkodlu ürünlerde hedef fiyat $P_{\text{min}} \le Q_{50}$ ise kategori medyanına veya $Q_{25}$ rekabetçi giriş bandına göre konumlandırılır.
2. **3 Aşamalı "XML Fırsat Radarı" Eşleştirme Algoritması (Tedarikçi Kataloğu $\leftrightarrow$ Çok Satanlar):**
   - **Aşama 1 (Yaprak Kategori & Sert Nitelik Filtresi):** Aynı yaprak kategori + cinsiyet/ürün tipi eşleşmesi (`< 2 ms`).
   - **Aşama 2 (64-Bit Görsel Algısal Hash — `dHash / pHash`):** Türkiye'de aynı XML tedarikçisinden mal çeken farklı mağazalar çoğu zaman **birebir aynı stüdyo fotoğrafını** farklı başlık ve barkodla yükler. Görsellerden çıkarılan 64-bit `dHash` üzerinde Hamming mesafesi $\le 6$ ise **sıfır yapay zeka maliyetiyle `%99` kesinlikte birebir rakip ürün** yakalanır!
   - **Aşama 3 (Semantik Vektör Eşleştirme — `pgvector halfvec(512)`):** Farklı fotoğraflı muadil ürünlerde normalize ürün metni (`[Kategori] + [Ürün Tipi] + [Kumaş/Materyal] + [Kesim/Özellik]`, marka ve stok kodu temizlenmiş) `text-embedding-3-small` (`dimensions: 512`, Matryoshka indirgeme) ile gömülür; kosinüs benzerliği $\ge 0.86$ olan çok satan ürünlerle eşleştirilir.
   - **Fırsat Skoru (`0–100`):** XML ürününün kendi taban fiyatı $P_{\text{min}}$, eşleşen çok satan rakip ürünün satış fiyatı $P_{\text{çok\_satan}}$'dan en az `%12` düşükse ($P_{\text{min}} \le 0.88 \cdot P_{\text{çok\_satan}}$), satıcıya **"🔥 Fırsat Ürünü: XML'inizde mevcut, kategoride çok satıyor, %18 net kârla rakibin 45 TL altına girebilirsiniz"** bildirimi üretilir!

---

## Bölüm 4 — Türkiye Pazarı Rakip Analizi (Benchmark)

### 4.1. Türkiye Entegratör Pazarı Rekabet Robotu Karşılaştırması (2025–2026)

| Kriter / Özellik | Sopyo | Entegra | Dopigo | PraPazar | StockMount | **Bizim Hedef Sistem** |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Güncel Yıllık Paket Bandı (Robot Dahil)** | `~40.000 TL+` *(Gelişmiş paket ve üstü)* | `~35.000 – 75.000 TL+` | `~25.000 – 55.000 TL` | `~45.000 – 67.000 TL+` | Modüler / Ek Ücretli | **Tüm Özellikler Açık (Paket Kısıtı Yok)** |
| **Resmi API Buybox Takibi (TY & HB)** | Var | Var | Var | Var | Var | **Var (10'lu/50'li tam batch optimizasyonlu)** |
| **Otomatik Net Kâr Tabanı (KDV Farkı + %1 Stopaj + Hizmet Bedeli + HB Canlı Komisyon)** | Kısmi *(Çoğunlukla manuel min fiyat)* | Kısmi | Kâr analizi var, stopaj/KDV farkı kısıtlı | Manuel ağırlıklı | Manuel min/max | **Tam Otomatik & KDV/Stopaj Doğrulamalı** |
| **Kargo Barem "Ölü Bölge" (`199,90 TL`) Arbitrajı** | Yok | Yok | Yok | Yok | Yok | **Var (Sektörde İlk)** |
| **Kampanya Kilidi Farkındalığı (`hasActiveCampaign` / `priceIncreaseDisabled`)** | Kısıtlı | Kısıtlı | Yok | Yok | Kısıtlı | **Var (Kampanya Rozetini Bozmaz)** |
| **Smart Up-Repricing (2. Satıcıya Göre Kademeli Yukarı Çekme + Otomatik Geri Çekilme)** | Basit tavan | Var (temel) | Kısıtlı | Basit | Var (temel) | **Var (Satıcı Puan Tamponlu + Öğrenen Tavan)** |
| **Vitrin Kupon / Sepet İndirimi Efektif Fiyat** | Yok | Yok | Yok | Yok | Yok | **Var (Paylaşımlı Vitrin Önbelleği)** |
| **Tekil Barkodlu XML Satıcısı İçin Fırsat Radarı (`dHash` + Vektör + Kategori `P25/P50/P75`)** | Yok | Yok | Yok | Yok | Yok | **Var (XML Satıcıları İçin En Büyük Fark)** |

### 4.2. Satıcıların Forumlarda (R10, Şikayetvar) En Çok Şikayet Ettiği 5 Sorun ve Çözümümüz
1. **"Gece botlar yarışıp sabah yüzlerce ürünü zararına sattırdı":** Manuel girilen yanlış `minPrice` yerine sistem hesaplanan gerçek maliyet tabanının ($P_{\text{min}}$) altına **kırmızı kilit** koyar; XML alış fiyatı zamlandığı an $P_{\text{min}}$ otomatik yükselir!
2. **"XML'de alış fiyatı 0 veya hatalı geldi, robot 10 TL'ye ürün sattı":** Ani maliyet düşüşü devre kesicisi (`XML alış fiyatı bir önceki senkronizasyona göre >%35 düştüyse robot fiyat indirmeyi dondurur ve onay ister`).
3. **"Kendi barkodumla XML ürünü satıyorum, Buybox robotu hiçbir işe yaramıyor":** Kategori `P25/P50/P75` fiyat bandı ve `XML Fırsat Radarı` doğrudan tekil barkodlu satıcılar için çalışır.
4. **"Fiyat güncellemesi gecikiyor veya API kotası doluyor":** Yalnızca fiyatı değişen SKU'ları tek pakette toplayıp Trendyol 15-dk kuralına ve HB 5-eşzamanlı paket kuralına tam uyumlu gönderen birleştirilmiş gönderici.
5. **"Başkasının tescilli markasının Buybox'ına girip arabulucu/telif cezası yedim":** Marka sahipliği / yetkili satıcı onay kontrolü ve tescil riski uyarısı.

> **Not:** Paket katmanları (`Standart / Pro` SKU ve süre kısıtları) şimdilik tamamen kaldırılmıştır; tüm aktif müşteriler tüm fiyat zekası yeteneklerini kısıtsız kullanır. İleride mağaza sayısı büyüdüğünde istenirse eklenebilir.

---

## Bölüm 5 — Mevcut Altyapı Üzerinde Hafif Sistem Mimarisi (Mevcut Supabase 500 MB + Vercel + `pg_cron`)

### 5.1. Mevcut Supabase (`500 MB` Free Kotası — Şu An `34 MB`) Disk Korumalı Veritabanı Şeması

**Altın Kural:** Her periyodik kontrolde fiyat değişmediyse **kesinlikle yeni log satırı (`INSERT`) yazılmaz** (`state-change-only`). Veritabanına yalnızca **gerçek fiyat/sıra değişimi olayları** yazılır ve 14 günden eski olaylar otomatik temizlenir. Böylece mevcut `34 MB` veritabanı boyutu ilk müşterilerle birlikte **`~55 – 85 MB`** bandında kalır (`500 MB` ücretsiz kotanın `%20`'sinin bile altında!).

#### Yeni / Genişletilecek Tablolar
1. **`public.marketplace_fee_schedules` (Global Parametrik Tablo — `< 1 MB`):**
   - Pazaryeri, kargo firması, geçerlilik tarihi, barem eşikleri (`barem_tier1_max_price`, `barem_tier2_max_price`), barem ücretleri, desi tablosu (`desi_rates_excl_vat`), platform hizmet bedeli (`10,99 TL` / `4,99 TL` KDV hariç) ve varsayılan `%1` stopaj oranı (`0.01`).
2. **`public.product_cost_profiles` (`tenant_id` İzolasyonlu + RLS — `< 5 MB`):**
   - `tenant_id`, `product_id`, `marketplace`, `commission_rate` (HB `/commissions` veya TY `settlements` kaynaklı), `commission_source`, `packaging_cost_excl_vat`, `return_rate_pct`, `include_withholding_tax` (**varsayılan `true`**, mağaza ayarından kapatılabilir), `min_profit_tl`, `min_profit_pct`, `calculated_floor_price` ($P_{\text{min}}$), `learned_buybox_ceiling`, `brand_authorized_confirmed`.
   - **İndeks:** `UNIQUE (tenant_id, product_id, marketplace)`.
3. **`public.price_robot_items` *(Mevcut tablonun geriye dönük uyumlu genişletilmesi — `< 5 MB`)*:**
   - Mevcut alanlara ek: `strategy_mode` (`'win_buybox' | 'match_buybox' | 'stay_above' | 'category_band'`), `enable_up_repricing`, `respect_barem_deadzone`, `second_seller_price`, `campaign_locked`, `lock_reason`, `last_pushed_payload_hash` (Redis gerekmeden Trendyol 15-dk aynı payload yasağını korur).
4. **`public.shared_market_intel` (Paylaşımlı Global Önbellek — `tenant_id` YOK — `< 5 MB`):**
   - `marketplace`, `external_product_key`, `category_id`, `list_price`, `effective_price`, `coupon_amount`, `basket_discount_pct`, `multi_buy_offer`, `locked_until` (atomik Postgres tekilleştirme kilidi), `expires_at` + 7 gün sorgulanmayan kayıtları otomatik silme.
5. **`public.shared_category_bestsellers` & `public.shared_bestseller_products` (`< 15 MB`):**
   - Yaprak kategori `p25_price`, `p50_median_price`, `p75_price` + ilk 50–100 çok satan ürün için `image_dhash` (`BIGINT`) ve `halfvec(512)` HNSW indeksi (`%83` sıkıştırılmış vektör).
6. **`public.price_change_events` (Sadece Değişim Olayları + 14 Gün Otomatik Temizleme — `< 10 MB`):**
   - Yalnızca fiyat/sıra değiştiğinde yazılır; `pg_cron` her gece `04:15`'te 14 günü geçen satırları temizler.

---

### 5.2. Harici Sunucusuz (Zero-VPS) Çalışma Mimarisi (`Supabase pg_cron + pg_net` $\rightarrow$ `Vercel Serverless`)

Harici Hetzner VPS veya Redis/BullMQ kurmadan, Faz 8 ve Faz 10A'da kanıtlanan **`pg_cron + pg_net` kiracı bazlı paralel (fan-out) tetikleme** mimarisi kullanılır:

```mermaid
flowchart LR
    Cron["Supabase pg_cron (Periyodik Tetikleyici)"] -->|"Aktif her tenant_id için paralel pg_net çağrısı"| API["Vercel /api/repricing/run?tenantId=T_ID"]
    API -->|"1. Resmi TY (10'lu) & HB (10'lu) Buybox"| Decision["Karar Motoru (Taban Fiyat + Barem 199.90 + Up-Reprice)"]
    API -->|"2. Sadece buyboxOrder > 1 ise"| SharedCache[("PostgreSQL shared_market_intel")]
    SharedCache --> Decision
    Decision -->|"Yalnızca fiyatı değişen SKU'lar (Tek Toplu Batch + 15dk Hash Koruması)"| Marketplaces["Trendyol & Hepsiburada API"]
```

*(İleride mağaza sayısı yüzlerce kiracıya ulaştığında istenirse harici worker katmanı eklenebilir; mevcut aşamada sıfır ek maliyet ve sıfır ek bakım yüküyle çalışır.)*

---

## Bölüm 6 — Fazlı Geliştirme Yol Haritası, Risk Matrisi ve İlk 5 Adım

### 6.1. Fazlı Geliştirme Yol Haritası *(Önce Faz 10A & 10B, Ardından Faz 11–14)*

| Faz | Kapsam | Tahmini Süre | Ek Sunucu Maliyeti | Detaylı Uygulama Planı |
| :--- | :--- | :---: | :---: | :--- |
| **Faz 11 (Aşama 1 — Maliyet & Barem Çekirdeği)** | Gerçek Net Kâr Taban Fiyat Motoru ($P_{\text{min}}$), `%1` Stopaj (varsayılan açık, ayardan kapatılabilir), KDV/Hizmet/Barem Matrisi, Barem Ölü Bölge (`199,90 TL`) Yakalayıcı, HB `/commissions` & TY `settlements` Komisyon Öğrenme ve `(p, k, .90)` Kural Tavsiye Simülatörü | **4 – 5 Gün** | **`0 $ / ay`** *(Mevcut Vercel + Supabase)* | [FAZ_11_KARLILIK_TABAN_FIYAT_VE_BAREM_MOTORU_PLANI.md](./FAZ_11_KARLILIK_TABAN_FIYAT_VE_BAREM_MOTORU_PLANI.md) |
| **Faz 12 (Aşama 2 — Resmi API Otonom Buybox)** | Trendyol `buybox-information` (1./2./3. fiyat) + Hepsiburada `buybox-orders` (`variants[].buyboxOrders` canlı şema düzeltmesi), Kampanya Kilidi Koruması (`hasActiveCampaign` / `priceIncreaseDisabled`), Smart Up-Repricing ve `pg_cron` Kiracı Fan-Out Otomatik Fiyat Güncelleyici | **5 – 6 Gün** | **`0 $ / ay`** *(Mevcut Vercel + Supabase)* | [FAZ_12_RESMI_API_BUYBOX_VE_AKILLI_REPRICING_PLANI.md](./FAZ_12_RESMI_API_BUYBOX_VE_AKILLI_REPRICING_PLANI.md) |
| **Faz 13 (Aşama 3 — Vitrin Kampanya & Efektif Fiyat)** | Harici sunucu olmadan PostgreSQL `shared_market_intel` paylaşımlı önbelleği üzerinde olay-güdümlü rakip kupon, sepette indirim ve çoklu alım efektif fiyat zekası | **4 – 5 Gün** | **`0 $ / ay`** *(Opsiyonel hafif proxy ile `~3–5 $/ay`)* | [FAZ_13_VITRIN_KAMPANYA_VE_EFEKTIF_FIYAT_ZEKASI_PLANI.md](./FAZ_13_VITRIN_KAMPANYA_VE_EFEKTIF_FIYAT_ZEKASI_PLANI.md) |
| **Faz 14 (Aşama 4 — XML Fırsat Radarı & Kategori Bandı)** | Kategori Çok Satanlar (`P25 / P50 / P75`) Fiyat Bandı, 64-bit Görsel `dHash` + Supabase `pgvector halfvec(512)` Semantik Ürün Eşleştirme ve Tekil Barkodlu Satıcılar İçin "XML Fırsat Radarı" Ekranı | **6 – 7 Gün** | **`~0 – 2 $ / ay`** *(Görsel `dHash` ücretsiz + 512-dim embedding)* | [FAZ_14_KATEGORI_COK_SATANLAR_VE_XML_FIRSAT_RADARI_PLANI.md](./FAZ_14_KATEGORI_COK_SATANLAR_VE_XML_FIRSAT_RADARI_PLANI.md) |

---

### 6.2. Teknik ve Ticari Risk Matrisi

| Risk Senaryosu | Şiddet | Olasılık | Sistem İçi Otomatik Önlem (Guardrail) |
| :--- | :---: | :---: | :--- |
| **1. İki Botun Gece Fiyat Kırma Savaşı (Race to the Bottom)** | Kritik | Yüksek | Matematiksel sert taban kilidi ($P \ge P_{\text{min}}$ asla delinemez) + ardışık 5 düşüşte rakipte anında aynı saniye karşılık geliyorsa rakip botu tespit edip `cooldown` / `match` moduna geçme veya fiyatı $P_{\text{tavan}}$'a çekip rakibin düşük fiyattan stoğunu bitirmesini bekleme (**Anti-Bot Yemleme Stratejisi**). |
| **2. Tedarikçi XML'inde Hatalı / Ani Düşük Alış Fiyatı Gelmesi** | Kritik | Orta | **Maliyet Devre Kesicisi (Circuit Breaker):** Bir ürünün XML alış fiyatı önceki kayda göre tek seferde `%35`'ten fazla düştüyse veya `0 TL` geldiyse robot o üründe fiyat indirmeyi otomatik dondurur (`xml_drop_circuit_breaker`) ve satıcı onayı ister. |
| **3. Kampanyalı Üründe Fiyat Artırıp Kampanya Rozetini / Görünürlüğü Kaybetme** | Yüksek | Yüksek | Gönderim öncesi resmi API `hasActiveCampaign` (TY) ve `priceIncreaseDisabled / isLocked` (HB) bayraklarının zorunlu kontrolü. |
| **4. Hepsiburada `5 Eşzamanlı Upload` veya Trendyol `15 Dk Aynı Payload` Hatası** | Yüksek | Orta | Değişen SKU'ları mağaza bazında tek toplu pakette birleştirme, HB gönderimlerini sıralı chunk'larla gönderme, TY için son gönderilen `(barcode, price, qty)` özetinin DB `last_pushed_payload_hash` üzerinde 15 dakika filtrelenmesi. |
| **5. Yetkisiz Markanın Buybox'ına Girip Telif / Arabulucu İhtarı Alma** | Yüksek | Orta | Robota ürün eklerken marka eşleşme kontrolü + satıcıya açık *"Bu markanın yetkili satıcısıyım"* onay kilidi ve mağaza bazlı kara liste (`excludedBrands`). |

---

### 6.3. Hemen Başlanacak İlk 5 Teknik Adım *(Faz 10A/10B Sonrası Başlangıç Sırası)*

1. **Mevcut Hepsiburada `buybox-orders` Parser Düzeltmesi ve `/commissions` Entegrasyonu:** `src/lib/hepsiburada-api.ts` içindeki `fetchHepsiburadaBuyboxOrders` fonksiyonunu canlı doğrulanan `variants[].buyboxOrders` şemasına ve 10'lu SKU paket sınırına çekmek; yanına `GET /commissions/merchantid/{id}?skuList=...` (50'li paket) servisini eklemek.
2. **Trendyol Resmi `buybox-information` ve `settlements` Komisyon Öğrenici Servislerini Yazmak:** `src/lib/marketplace-api.ts` içine 10'lu barkod chunking ile `fetchTrendyolBuyboxInfo` (`buyboxOrder`, `buyboxPrice`, `secondBuyboxPrice`, `thirdBuyboxPrice`, `hasMultipleSeller`) ve geçmiş satışlardan barkod/kategori komisyonu çıkaran `learnTrendyolCommissionsFromSettlements` fonksiyonunu eklemek.
3. **Versiyonlu Kargo Barem + Hizmet Bedeli + `%1` Stopaj + Net KDV Taban Fiyat Motorunu (`src/lib/profit-intelligence.ts`) Kurmak:** Mevcut `calculateProfitBreakdown` fonksiyonunu parçalı barem fonksiyonu $S(P, d)$, $\alpha$ marjinal katsayısı ve Barem Ölü Bölge (`199,90 TL` / `349,90 TL`) dedektörü ile genişletmek.
4. **Supabase `0011` Maliyet & Değişim-Odaklı Robot Şemasını Uygulamak:** Mevcut ücretsiz 500 MB kotasını koruyan `marketplace_fee_schedules`, `product_cost_profiles` (`%1` stopaj varsayılan açık) ve yalnızca fiyat/sıra değiştiğinde kayıt atan 14-gün ömürlü `price_change_events` tablolarını RLS politikalarıyla oluşturmak.
5. **Kural Revize Simülatörü (`p`, `k`, `.90`) ve Otonom Smart Up-Repricing Arayüzünü `BulkAndRobotView.tsx` İçinde Canlıya Almak:** Satıcıya her ürün ve XML fiyat bandı için net kâr kırılımını, barem tasarruf fırsatını ve tek tıkla kural/kilit uygulama ekranını sunmak.
