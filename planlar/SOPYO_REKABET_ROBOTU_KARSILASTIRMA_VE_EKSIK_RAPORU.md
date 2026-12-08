# Sopyo Fiyat Rekabet Robotu vs Bizim Sistemimiz — Canlı Chrome DevTools Karşılaştırma ve Eksik Analizi Raporu

> **Tarih:** 08.12.2026  
> **İncelenen Canlı Sayfalar (Chrome DevTools ile Tam DOM & UI Mockup İncelemesi):**  
> 1. `https://www.sopyo.com/cozumler/fiyat-rekabeti` (`HTTP 200`, engelsiz)  
> 2. `https://www.sopyo.com/fiyat-rekabet-robotu` (`HTTP 200`, engelsiz)  
> **Kullanılan Yetenekler:** `chrome-devtools`, `ui-ux-pro-max`, `concise-planning`

---

## 1. Yönetici Özeti

Sopyo'nun iki sayfasındaki canlı uygulama ekran görüntüleri (`app.sopyo.com/rekabet-robotu`), kural sihirbazı, ürün detay sekmeleri (`Sıralama | Ayarlar | Geçmiş`) ve 8 SSS maddesi bizim mevcut sistemimizle (`Faz 11 – Faz 15`) birebir karşılaştırıldı.

- **Ana Çıkarım:**
  - **Matematiksel motor ve kârlılık zekâsı tarafında biz Sopyo'nun açık ara önündeyiz** (Otomatik KDV/Stopaj/Hizmet/Barem taban fiyatı, `199,90 TL` ölü bölge arbitrajı, canlı HB/TY komisyon öğrenme, XML `>%35` düşüş devre kesicisi, 2. satıcıya göre Smart Up-Repricing, güvenli `dryRun` önizleme ve tekil barkodlu XML Fırsat Radarı Sopyo'da yok).
  - **Arayüz (UI) görünürlüğü ve 3-4 pratik kural ayarı tarafında Sopyo'nun çok güçlü olduğu ve bizde eksik kalan 9 somut alan tespit edildi** (özellikle *"Stoğa göre rekabet"*, *"3 sekmeli ürün detay çekmecesi: Sıralama / Ayarlar / Geçmiş + 24 saatlik grafik"*, *"Hatalı robotlar üst uyarı bandı & durum sekmeleri"* ve *"Hariç tutulan mağazalar UI alanı"*).

---

## 2. Sopyo'da Olup Bizde Eksik Olan 9 Somut Madde (Öncelik Sırasıyla)

### 🔴 Yüksek Öncelikli Eksikler (Müşteri Deneyimini Doğrudan Etkileyenler)

| # | Eksik Özellik | Sopyo'da Nasıl Çalışıyor? | Bizim Mevcut Durumumuz | Kapatma Eforu |
| :-: | :--- | :--- | :--- | :---: |
| **1** | **Stoğa Göre Rekabet Et (`Min Stok Kilidi`)** | Stok belirlenen adedin altına (örn. son 3 adet) inince robot fiyat düşürmeyi otomatik bırakır. | **Eksik.** Stok son 1-2 adede düşse bile fiyat kırmaya devam edebilir. | **Çok Düşük** *(1 alan + 5 satır kural)* |
| **2** | **Robot Listesinde Durum Sekmeleri, Arama, Kanal Filtresi & "Hatalı Robot" Uyarı Bandı** | Sayaçlı sekmeler (`Tümü / Aktif / Hatalı / Pasif`), arama kutusu, kanal filtresi, en üstte *"2 robot çalışamıyor — Hataları göster"* bandı ve `Buybox Sırası (2/6 · buybox'a 8,10 ₺)` gösterimi. | **Eksik.** Şu an düz tablo var; sekme/arama/filtre, üst hata bandı ve Buybox'a kalan `₺` farkı yok. | **Düşük–Orta** *(Yalnızca UI)* |
| **3** | **3 Sekmeli Ürün Detay Ekranı (`Sıralama \| Ayarlar \| Geçmiş`) & 24 Saatlik Grafik** | Her satırdaki `İncele` butonuyla açılır: (1) İlandaki tüm satıcıların listesi (`En düşük / Ort. / En yüksek`), (2) Kural düzenleme, (3) Zaman damgalı işlem geçmişi (`"18:58 — Rakip 2.359 ₺'ye indirdi..."`) + **Son 24 Saat Fiyat Grafiği**. | **Veritabanı hazır, UI eksik!** `price_change_events` tablosunu Faz 12'de kurduk ama ekranda gösteren `İncele` çekmecesi ve 24 saatlik grafik henüz yapılmadı. | **Orta** *(Yeni bileşen + `/api/repricing/events`)* |
| **4** | **Hariç Tutulan Mağazalar (`excludedStores`) UI Yönetimi** | `Markanın resmi mağazası ✕` ve `+ Mağaza ekle` etiket (chip) arayüzüyle rekabet dışı bırakılacak mağazalar kolayca eklenir. | **Backend hazır, UI eksik!** `repricing-runner.ts` içinde `excludedStores` filtresi çalışıyor ama arayüzde giriş kutusu yok. | **Çok Düşük** *(UI chip alanı)* |

---

### 🟠 Orta Öncelikli Eksikler (Kural Esnekliği & Otomasyon)

| # | Eksik Özellik | Sopyo'da Nasıl Çalışıyor? | Bizim Mevcut Durumumuz | Kapatma Eforu |
| :-: | :--- | :--- | :--- | :---: |
| **5** | **Yüzdesel (`%`) Değişim Türü** | Robot oluştururken `Fiyat (₺)` veya `Yüzde (%)` seçilebiliyor (örn. rakibin `%1` altına in). | Şu an yalnızca sabit `TL` (`stepAmount`) adımı var. | **Çok Düşük** |
| **6** | **Kural Seçeneklerinin UI Toggle'ları (`Buybox'ı Koru` / `Yukarı Fiyatlama`)** | Kural ekranında `Buybox'ı al ve her durumda koru` ve `Rakip kalmadığında en yüksek fiyata çek` ayrı toggle olarak açılıp kapatılabiliyor. | Backend'de `strategyMode` ve `enableUpRepricing` var ama UI'da satıcıya açık toggle olarak sunulmuyor. | **Düşük** |
| **7** | **Otomatik Periyodik Çalışma Anahtarı (Mağaza Bazlı Aç/Kapat)** | Örnek akışta ~3 saatlik periyotlarla arka planda otomatik çalışır (*"siz uyurken bile"*). | `/api/repricing/run` cron desteği hazır; ancak şu an bilerek **sadece manuel** (`Önizle & Çalıştır`) modda. İsteyen mağaza için *"Otomatik Çalıştır (3 Saatte Bir / Saatte Bir)"* anahtarı eklenebilir. | **Düşük** |
| **8** | **Rakip Fiyat Artırınca Bildirim (E-Posta / Panel Bildirimi)** | `Rakip fiyat artırırsa e-postayla haber ver` seçeneği var. | Yukarı fiyatlamayı otomatik yapabiliyoruz ama e-posta/panel bildirimi henüz yok. | **Orta** |

---

### 🟡 Düşük Öncelikli / İleride Değerlendirilecek

| # | Eksik Özellik | Sopyo'da Durum | Bizim Durumumuz |
| :-: | :--- | :--- | :--- |
| **9** | **Amazon TR Pazaryeri Desteği** | Trendyol + Hepsiburada + Amazon | Trendyol + Hepsiburada *(Amazon TR müşteri talebi geldiğinde ayrı faz olarak eklenebilir).* |

---

## 3. Bizde Olup Sopyo'da HİÇ OLMAYAN 7 Büyük Üstünlüğümüz

| # | Özelliğimiz | Sopyo'da Durumu | Müşteriye Sağladığı Fark |
| :-: | :--- | :---: | :--- |
| **1** | **Kargo Barem "Ölü Bölge" (`199,90 TL / 349,90 TL`) Arbitrajı** | Yok | `215 TL` yerine `199,90 TL`'ye satıp hem daha ucuz görünerek hem sipariş başı `+19,68 TL` fazla net kâr. |
| **2** | **Otomatik Gerçek Net Kâr Taban Fiyatı (KDV Farkı + `%1` Stopaj + Hizmet + İade + Barem)** | Yok *(Manuel min fiyat giriliyor)* | Satıcı elle yanlış min fiyat girse bile zararına satış imkânsız. |
| **3** | **Canlı Komisyon & Ödeme Vadesi Öğrenme (`HB /commissions` & `TY settlements`)** | Yok | Komisyon oranları elle girilmez, doğrudan pazaryerinden otomatik öğrenilir. |
| **4** | **Hatalı XML Maliyeti Devre Kesicisi (`>%35` Düşüş Koruması) & Bot Savaşı `30 dk` Soğutma** | Yok | XML'de yanlış `0 TL` alış fiyatı gelse bile gece zararına satış yapılmaz. |
| **5** | **2. Satıcıya Göre Kademeli (`+%12`) Smart Up-Repricing + Kampanya Kilidi** | Kısıtlı *(Sadece rakip yokken tavan)* | 2. satıcı pahalıysa 1. sırayı kaybetmeden kârı artırır; kampanya rozetini bozmaz. |
| **6** | **2 Aşamalı Güvenli `Önizle & Çalıştır` (`dryRun`) Modalı** | Yok | Canlı fiyatları değiştirmeden önce hangi ürünün kaça inip çıkacağını tablo halinde görme ve onaylama. |
| **7** | **Tekil Barkodlu XML Satıcıları İçin "XML Fırsat Radarı" & Kategori Fiyat Bantları** | Yok | Kendi barkodunu üreten XML satıcılarında bile kârlı fırsat ürünlerini `0–100` skorla bulma. |

---

## 4. Önerilen Kapatma Sırası (Faz 16 Önerisi — Onay Bekliyor)

Yukarıdaki 9 eksiğin **ilk 6'sı** (`Stoğa Göre Rekabet`, `Sekme/Arama/Hata Bandı + Buybox'a X ₺ Kaldı`, `3 Sekmeli İncele Çekmecesi: Sıralama / Ayarlar / Geçmiş + 24 Saatlik Grafik`, `Hariç Tutulan Mağazalar UI`, `₺ / % Değişim Türü` ve `Kural Toggle'ları`) veritabanı değişikliği neredeyse gerektirmeden **1–2 günlük temiz bir Faz 16 sprintiyle** tamamen kapatılabilir ve arayüzde Sopyo ile **%100 eşitlik + 7 alanda açık ara üstünlük** sağlanır.
