# Akıllı Rekabet Robotu & Fiyat Zekası — Müşteri Tanıtım Raporu

> **Trendyol ve Hepsiburada Mağazaları İçin Zarar Korumalı, Barem Zekalı ve Kâr Odaklı Otomatik Fiyatlandırma Sistemi**

---

## 1. Neden Klasik Rekabet Robotları Yetersiz Kalır?

Piyasadaki klasik Buybox robotları yalnızca tek bir iş yapar: **rakibin fiyatını görüp 1 TL altına inmek.** Bu yaklaşım e-ticaret satıcılarında 4 büyük soruna yol açar:

1. **Gizli Zarar:** KDV oranları (`%10` ürün KDV'si vs `%20` kargo/komisyon faturası), `%1` e-ticaret stopajı, platform hizmet bedeli, paketleme ve iade kargo maliyetleri hesaba katılmadığı için satıcı kâr ettiğini sanırken her siparişte zarar edebilir.
2. **Kargo Barem Tuzağı:** Ürünü `215 TL`'ye satmak, kargo barem sıçraması yüzünden aynı ürünü `199,90 TL`'ye satmaktan daha az kâr bırakabilir; klasik botlar bunu göremez.
3. **Dipte Unutulan Fiyatlar:** Rakibin stoğu bittiğinde veya fiyatı yükseldiğinde klasik botlar fiyatı dipte bırakır; mağaza kazanabileceği ekstra kârı masada bırakır.
4. **Tekil Barkodlu XML Satıcılarının Dışarıda Kalması:** Kendi barkodunu üreten XML satıcılarında ürün kartında 2. satıcı olmadığı için klasik Buybox robotları hiçbir işe yaramaz.

**Yeni Akıllı Rekabet Robotumuz**, bu 4 sorunu tek panelde ve kuruşu kuruşuna matematiksel korumayla çözer.

---

## 2. Sistemin 7 Temel Yeteneği (Müşteriye Sağladığı Somut Kazançlar)

### 1. Gerçek Net Kâr & Zarar Koruma Kalkanı (Taban Fiyat)
Robot, hiçbir ürünü belirlediğiniz gerçek net kârın altına **asla indirmez**. Taban fiyat hesaplanırken şu kalemlerin tamamı otomatik dahil edilir:
- XML tedarik alış maliyeti
- Pazaryerinin gerçek komisyon oranı
- Satış fiyatına ve desiye göre **parçalı kargo baremi**
- Platform hizmet bedeli *(Standart veya Bugün Kargoda indirimli tutar)*
- Paketleme maliyeti ve tahmini iade kargo karşılığı
- **`%1` E-Ticaret Stopajı** *(Varsayılan olarak açıktır; vergi mahsubu nedeniyle fiyata yansıtmak istemeyen mağazalar **Genel Ayarlar** ekranından tek tıkla kapatabilir)*
- Ürün KDV'si ile gider faturası (`%20`) arasındaki **gerçek KDV farkı**

> **Sonuç:** Rakip zararına fiyat kırsa bile robotunuz taban fiyatta durur; gece siz uyurken zararına satış yapmazsınız.

---

### 2. Kargo Barem "Ölü Bölge" Fırsatı (Daha Ucuza Sat, Daha Çok Kazan!)
Trendyol ve Hepsiburada'da satış fiyatı barem eşiğini (örneğin `200,00 TL` veya `350,00 TL`) geçtiğinde kargo maliyeti bir anda sıçrar.

**Gerçek Matematiksel Örnek:**
- Ürün KDV'si `%10`, komisyon `%18`, stopaj `%1` iken `200 TL` barem geçişinde kargo `31 TL` arttığında, **`200,00 TL – 241,23 TL`** arasındaki her fiyat **"Ölü Bölge"** olur.
- Ürünü **`215,00 TL`** yerine **`199,90 TL`**'ye sattığınızda:
  - Müşteri ürünü **`15,10 TL` daha ucuza** görür (dönüşüm ve Buybox şansı artar),
  - Kargo baremi düştüğü için sizin cebinize sipariş başına **`+19,68 TL` DAHA FAZLA net kâr** kalır!

Robotumuz kataloğunuzu tarar, ölü bölgede kalan tüm ürünleri tek ekranda listeler ve otomatik olarak en kârlı `.90` fiyatına taşır.

---

### 3. Sadece İndiren Değil, Kârı Yükselten Robot (Akıllı Yukarı Fiyatlama)
Buybox'ta **1. sıradayken**:
- 2. satıcının fiyatı sizden belirgin şekilde yüksekse veya 2. satıcının stoğu bitip tek satıcı kaldıysanız, robot fiyatı otomatik olarak yukarı çeker.
- Pazaryerinin "ani fiyat artışı" kilidine takılmamak için artışı tek seferde en fazla **`+%12`** kademelerle ve güvenli zaman aralıklarıyla yapar.
- Ürününüz aktif bir pazaryeri kampanyasındaysa **Kampanya Kilidi** devreye girer ve kampanya rozetinizi bozacak şekilde fiyatı yükseltmez.

---

### 4. Canlı Komisyon & Ödeme Vadesi Öğrenme
Komisyon oranlarını tek tek elle girmenize gerek yoktur:
- **Hepsiburada:** Resmi komisyon servisinden her ürünün güncel komisyon oranını ve ödeme vadesini (gün) tek tıkla çeker.
- **Trendyol:** Geçmiş satış hakediş kayıtlarından barkod ve kategori bazında gerçekleşen komisyon oranlarını otomatik öğrenir.

---

### 5. Hatalı XML Fiyatı & Gece Bot Savaşı Koruması
- **XML Devre Kesici:** Tedarikçinin XML dosyasında yanlışlıkla alış fiyatı `0 TL` gelirse veya bir önceki güne göre tek seferde **`%35`'ten fazla** düşerse, sistem bunu "hatalı tedarikçi fiyatı" olarak algılar ve fiyat indirmeyi otomatik kilitler.
- **Bot Savaşı Soğutması:** Rakip bir bot saniyesinde arka arkaya 5 kez fiyatınızı kırarsa, kâr erimesini durdurmak için `30 dakika` soğutma korumasına geçer.
- **XML Fiyat Kilidi:** Robotun belirlediği rekabetçi fiyatlar 3 saatlik rutin XML güncellemelerinde yanlışlıkla ezilmez; stoklar güncel kalırken robot fiyatınız korunur.

---

### 6. Kural Revize Simülatörü (`% Yüzde` ve `Ekstra TL` Önerisi)
Bir üründe hedeflediğiniz rakip fiyatına ulaşmak için XML fiyat kuralınızda:
- *"Sadece yüzdeyi kaç puan değiştirmeliyim?"*
- *"Sadece ekstra TL tutarını kaç TL değiştirmeliyim?"*
- *"Barem kırılımıyla hangi `.90` fiyata inersem en çok kârı ederim?"*

sorularının cevabını tek tıkla canlı olarak gösterir.

---

### 7. Kendi Barkodunu Üreten XML Satıcıları İçin "XML Fırsat Radarı"
Kendi barkodunuzla satış yaptığınız (Buybox'ta başka satıcı olmayan) ürünlerde de sistem çalışmaya devam eder:
- Her kategorideki ürünlerin **P25 (rekabetçi giriş)**, **P50 (kategori medyanı)** ve **P75 (üst segment)** fiyat bantlarını çıkarır.
- Stoklu XML ürünleriniz arasında taban fiyatı kategori referansının altında kalan, yüksek net kâr potansiyelli ürünleri **`0 – 100` Fırsat Skoru** ile sıralar.
- Beğendiğiniz fırsat ürününün önerilen fiyatını tek tıkla uygulayabilirsiniz.

---

## 3. Klasik Rekabet Robotları ile Karşılaştırma

| Özellik | Klasik Buybox Botları | Bizim Akıllı Rekabet Robotumuz |
| :--- | :---: | :---: |
| **Trendyol & Hepsiburada Resmi API Buybox Takibi** | Var | **Var (1./2./3. satıcı fiyatlarıyla)** |
| **KDV Farkı + `%1` Stopaj + Hizmet Bedeli + Paketleme Dahil Net Kâr Tabanı** | Yok / Manuel | **Tam Otomatik** |
| **Kargo Barem "Ölü Bölge" (`199,90 TL`) Ek Kâr Yakalayıcı** | Yok | **Var** |
| **Canlı Komisyon Öğrenme (HB API & TY Hakediş)** | Yok | **Var** |
| **Kampanya Kilidi Korumalı Akıllı Yukarı Fiyatlama** | Kısıtlı | **Var (Kademeli `+%12`)** |
| **Hatalı XML Alış Fiyatı Devre Kesicisi (`>%35` Düşüş Koruması)** | Yok | **Var** |
| **Vitrin Kupon / Sepet İndirimi Efektif Fiyat Desteği** | Yok | **Var** |
| **Tekil Barkodlu XML Satıcıları İçin "XML Fırsat Radarı"** | Yok | **Var (`P25/P50/P75` + Skor)** |

---

## 4. Mağazanızda 3 Adımda Nasıl Kullanırsınız?

1. **Adım 1 — Mağaza Maliyet Tercihlerinizi Kontrol Edin (`Ayarlar → Genel Ayarlar`):**
   - Varsayılan paketleme tutarınızı, tahmini iade oranınızı, minimum hedef kârınızı (`₺` ve `%`) ve `%1` stopaj tercihinizi (açık/kapalı) belirleyip kaydedin.
2. **Adım 2 — Komisyonları Çekin ve Kârlılık Taraması Yapın (`Toplu İşlemler → Fiyat Robotu`):**
   - **"Canlı Komisyonları Çek"** butonuna basın; ardından **"Kârlılık & Barem Taraması Yap"** ile ölü bölgedeki `199,90 TL` fırsatlarınızı ve taban fiyat altındaki riskli ürünlerinizi anında görün.
3. **Adım 3 — Buybox Robotunu ve XML Fırsat Radarını Çalıştırın:**
   - Ortak barkodlu ürünlerinizi robota ekleyip **"Robotu Şimdi Çalıştır"** ile otonom fiyatlamayı başlatın.
   - Tekil barkodlu XML ürünleriniz için hemen alttaki **"XML Fırsatlarını Tara"** butonuyla en kârlı ürünleri keşfedip tek tıkla fiyat uygulayın.

---

## 5. Sık Sorulan Sorular (SSS)

- **Robot gece ben uyurken zarar ettirir mi?**  
  Hayır. Sistem her ürün için tüm vergi, komisyon, kargo baremi ve operasyon giderlerini düşerek sert bir taban fiyat kilidi koyar; bu sınırın altına kesinlikle inmez.
- **3 saatte bir çalışan XML güncellemesi robotun koyduğu fiyatı bozar mı?**  
  Hayır. Robot fiyat güncellediği üründe otomatik olarak **XML Fiyat Kilidi** açar; 3 saatlik senkronizasyon yalnızca stokları günceller, robot fiyatınızı korur.
- **Kendi barkodumla satış yapıyorum, bu modül işime yarar mı?**  
  Evet. **Kârlılık & Barem Ölü Bölge Motoru** tüm ürünlerinizde gizli zararları ve `199,90 TL` kargo avantajlarını yakalar; **XML Fırsat Radarı** ise kendi barkodlu kataloğunuzdaki en kârlı fırsat ürünlerini skorlayarak öne çıkarır.
- **`%1` e-ticaret stopajını fiyata dahil etmek istemiyorum, kapatabilir miyim?**  
  Evet. **Genel Ayarlar** ekranındaki tek bir anahtarla istediğiniz zaman açıp kapatabilirsiniz.
