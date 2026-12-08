# FAZ 14 — Kategori Çok Satanlar Fiyat Bandı (`P25/P50/P75`) ve Tekil Barkodlu XML Satıcıları İçin "XML Fırsat Radarı" Planı

> **Durum:** **Tamamlandı (08.12.2026)** *(Migration `0014_pgvector_opportunity_radar` canlı Supabase'e uygulandı; `opportunity-radar.ts`, `/api/opportunities` ve `OpportunityRadarPanel.tsx` tamamlandı).*
> **Tahmini Geliştirme Süresi:** 6 – 7 İş Günü  
> **Ek API / Altyapı Maliyeti:** `~0 – 2 USD / ay` *(Görsel `dHash` tamamen ücretsizdir; `text-embedding-3-small` `halfvec(512)` mevcut Supabase `500 MB` kotası içinde yalnızca `< 15 MB` yer kaplar, paket kısıtlaması yoktur)*  
> **Ana Referans Rapor:** [REKABET_ROBOTU_VE_FIYAT_ZEKASI_ARASTIRMA_RAPORU.md](./REKABET_ROBOTU_VE_FIYAT_ZEKASI_ARASTIRMA_RAPORU.md)  
> **Uygulanan Yetenekler:** `embedding-strategies`, `pricing-strategy`, `saas-multi-tenant`, `architect-review`, `writing-plans`

---

## 1. Fazın Amacı: Rakiplerin Hiçbirinde Olmayan "XML Satıcısı" Problemini Çözmek

Sopyo, Entegra, Dopigo, PraPazar ve StockMount'un rekabet robotları **yalnızca ortak barkodlu ürünlerde (`hasMultipleSeller === true`)** çalışır. Oysa Türkiye'deki XML dropshipping / tedarikçi entegrasyonu kullanan mağazaların büyük çoğunluğu pazaryeri çakışmalarından kaçınmak için **kendi barkodunu üretir (`generateBarcode: true`)** ve tekil ürün kartı açar.

Bu mağazalarda Buybox'ta 2. satıcı görünmediği için klasik robotlar tamamen işlevsiz kalır. Faz 14, tekil barkodlu XML satıcılarına iki benzersiz rekabet üstünlüğü kazandırır:
1. **Kategori Çok Satanlar Fiyat Bandı (`P25 / Medyan P50 / P75`):** Ürünü bulunduğu yaprak kategorideki en çok satan ürünlerin gerçek fiyat dağılımına göre otomatik konumlandırır.
2. **3 Aşamalı "XML Fırsat Radarı" (`Yaprak Kategori` $\rightarrow$ `64-bit Görsel dHash` $\rightarrow$ `pgvector halfvec(512)`):** Satıcının XML kataloğundaki binlerce ürünü pazaryerinin "Çok Satanlar" listesiyle eşleştirerek **"Tedarikçinizde mevcut, kategoride çok satıyor ve sizin maliyet tabanınız ($P_{\text{min}}$) çok satan rakibin `%18` altında!"** fırsatlarını otomatik keşfeder.

---

## 2. Aşamalı Uygulama Planı (5 Alt Aşama)

### Aşama 14.1 — `pgvector` Kurulumu, `halfvec(512)` HNSW İndeksi ve Çok Satanlar Şeması (`0014_pgvector_opportunity_radar.sql`)

- **Hedef Dosya:** `supabase/migrations/0014_pgvector_opportunity_radar.sql`
- **Veritabanı Tasarımı (Mevcut Supabase 500 MB Disk Dostu `halfvec` Mimarisi):**
  1. **Eklenti Kurulumu:**
     ```sql
     CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;
     ```
  2. **`public.shared_category_bestsellers` (Paylaşımlı Kategori Fiyat Bandı — `~40 MB`):**
     - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
     - `marketplace TEXT NOT NULL CHECK (marketplace IN ('Trendyol', 'Hepsiburada'))`
     - `category_id TEXT NOT NULL`
     - `category_name TEXT NOT NULL`
     - `sample_size INTEGER NOT NULL DEFAULT 0`
     - `p25_price NUMERIC(10,2) NOT NULL` *(Rekabetçi giriş çeyreği)*
     - `p50_median_price NUMERIC(10,2) NOT NULL` *(Kategori medyanı)*
     - `p75_price NUMERIC(10,2) NOT NULL` *(Premium üst çeyrek)*
     - `captured_at TIMESTAMPTZ NOT NULL DEFAULT now()`
     - `UNIQUE (marketplace, category_id)`
  3. **`public.shared_bestseller_products` (Paylaşımlı Çok Satan Ürün Vektör & Görsel Hash Havuzu — `~80 MB`):**
     - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
     - `marketplace TEXT NOT NULL`
     - `category_id TEXT NOT NULL`
     - `external_product_key TEXT NOT NULL`
     - `bestseller_rank INTEGER NOT NULL` *(1..100)*
     - `title TEXT NOT NULL`
     - `normalized_match_text TEXT NOT NULL`
     - `effective_price NUMERIC(10,2) NOT NULL`
     - `rating_score NUMERIC(3,2)`
     - `review_count_bucket TEXT` *(`'0_10' | '10_100' | '100_1000' | '1000_plus'`)*
     - `image_dhash BIGINT` *(64-bit algısal görsel özeti — PostgreSQL `bit_count` ile `< 1 ms` Hamming mesafesi)*
     - `semantic_embedding extensions.halfvec(512)` *(`vector(1536)` yerine `halfvec(512)` kullanılarak `%83` disk ve RAM tasarrufu sağlanır!)*
     - `updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`
     - **İndeksler:**
       - `UNIQUE (marketplace, external_product_key)`
       - `CREATE INDEX idx_bestseller_cat_dhash ON public.shared_bestseller_products (marketplace, category_id, image_dhash);`
       - `CREATE INDEX idx_bestseller_hnsw ON public.shared_bestseller_products USING hnsw (semantic_embedding extensions.halfvec_cosine_ops) WITH (m = 16, ef_construction = 64);`
  4. **`public.tenant_xml_opportunities` (Kiracıya Özel Keşfedilen Fırsat Ürünleri — RLS Korumalı):**
     - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`, `tenant_id TEXT NOT NULL`, `product_id TEXT NOT NULL`, `marketplace TEXT NOT NULL`, `matched_bestseller_id UUID NOT NULL`, `match_method TEXT NOT NULL CHECK (match_method IN ('exact_image_dhash', 'semantic_vector', 'hybrid_both'))`, `similarity_score NUMERIC(5,4) NOT NULL`, `our_floor_price NUMERIC(10,2) NOT NULL`, `recommended_sale_price NUMERIC(10,2) NOT NULL`, `competitor_effective_price NUMERIC(10,2) NOT NULL`, `expected_net_profit_tl NUMERIC(10,2) NOT NULL`, `expected_margin_pct NUMERIC(5,2) NOT NULL`, `opportunity_score INTEGER NOT NULL` (`0..100`), `status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'applied', 'dismissed'))`.
     - **RLS Politikası:** `tenant_id = public.current_tenant_id()`.

---

### Aşama 14.2 — 64-Bit Algısal Görsel Özeti (`dHash`) ve Metin Normalizasyon Motoru

- **Hedef Dosya:** `src/lib/perceptual-hash.ts`
- **Neden Görsel `dHash` İlk Sırada Çalışır?**
  - Türkiye'de XML tedarikçilerinden (Ticimax/IdeaSoft toptancıları) ürün çeken rakip mağazalar ürün başlığını değiştirip kendi barkodunu üretse bile **tedarikçinin stüdyo fotoğrafını değiştirmeden** yükler.
  - Ürün ana görseli `9x8` gri tonlamalı matrise küçültülüp yatay komşu piksel parlaklık farklarından **64-bit `BIGINT` `dHash`** üretilir.
  - PostgreSQL içinde iki `BIGINT` arasındaki Hamming mesafesi `bit_count((a # b)::bit(64)) <= 6` sorgusuyla **sıfır yapay zeka maliyetiyle ve milisaniyenin altında** birebir aynı tedarikçi ürününü yakalar!

---

### Aşama 14.3 — Matryoshka `halfvec(512)` Semantik Eşleştirme ve Fırsat Skorlama Motoru (`src/lib/opportunity-radar.ts`)

- **Hedef Dosya:** `src/lib/opportunity-radar.ts`
- **3 Aşamalı Eşleştirme Algoritması:**
  1. **Aşama 1 — Yaprak Kategori & Sert Nitelik Ön Filtresi:**
     - Kiracının `category_mappings` tablosunda eşleşmiş olduğu `trendyolCategoryId` / `hepsiburadaCategoryId` yaprak kategorisi dışındaki ürünler elenir (yanlış kategorideki benzer kelimeler birbirine karışmaz).
  2. **Aşama 2 — Görsel `dHash` Eşleşmesi (`Hamming <= 6`):**
     - Eşleşme bulunursa `match_method = 'exact_image_dhash'`, `similarity_score = 1.0 - (hamming / 64)` atanır ve embedding API çağrısına gerek kalmaz.
  3. **Aşama 3 — Semantik Vektör Eşleşmesi (`text-embedding-3-small`, `dimensions: 512`):**
     - Görseli farklı muadil ürünler için ürün metni normalize edilir: mağaza marka ön eki (`LuneRose`, `AX...` stok kodları, HTML etiketleri, promosyon sıfatları) temizlenip `"[Yaprak Kategori] | [Ürün Başlığı] | [Materyal/Renk/Kesim Nitelikleri]"` şablonu oluşturulur.
     - Yalnızca başlığı değişen ürünler batch halinde (`100`'lü dizi) gömülür; Supabase RPC (`match_category_bestsellers`) ile aynı `category_id` içinde `1 - (semantic_embedding <=> query_vec) >= 0.86` olan en yüksek skorlu çok satan ürün bulunur.
- **Fırsat Skoru (`0–100`) Formülü:**
  - Yalnızca `netAvailableStock >= 5` ve Faz 11 taban fiyatı $P_{\text{min}} < P_{\text{çok\_satan}}$ olan ürünler değerlendirilir:
    $$\text{Skor} = 0.40 \cdot S_{\text{marj\_avantajı}} + 0.30 \cdot S_{\text{çok\_satan\_sırası}} + 0.20 \cdot S_{\text{eşleşme\_güveni}} + 0.10 \cdot S_{\text{stok\_derinliği}}$$
  - Önerilen satış fiyatı $P_{\text{öneri}}$: $\max\bigl(P_{\text{min}}, \; \min(P_{50}, \; 0.92 \cdot P_{\text{çok\_satan}})\bigr)$ hesaplanıp Faz 11 **Barem Ölü Bölge** filtresinden (`.90` snap) geçirilir.

---

### Aşama 14.4 — Tekil Barkodlu Ürünler İçin `category_band` Fiyatlama Stratejisi

- **Hedef Dosya:** `src/lib/repricing-engine.ts` (`strategy_mode === 'category_band'`)
- **Çalışma Mantığı:**
  - `hasMultipleSeller === false` olan (kendi barkodunu üreten) ürünlerde satıcı `"Kategori Çok Satanlar Bandına Göre Fiyatla"` modunu seçtiğinde:
    - Yeni ürün (henüz satış/yorum yok): $P_{\text{hedef}} = \max(P_{\text{min}}, \; P_{25})$ (Hızlı sıralama kazanma giriş bandı).
    - Düzenli satan ürün (son 14 günde $\ge 3$ sipariş): $P_{\text{hedef}} = \max(P_{\text{min}}, \; P_{50})$ (Kategori medyanında kâr optimizasyonu).
    - Barem ölü bölge kontrolü yine otomatik uygulanır.

---

### Aşama 14.5 — "XML Fırsat Radarı" Kullanıcı Arayüzü (Tüm Mağazalara Açık)

- **Hedef Dosyalar:**
  - `src/components/views/OpportunityRadarView.tsx` *(veya `BulkAndRobotView.tsx` içinde `"🔥 XML Fırsat Radarı"` ana sekmesi)*
  - `src/app/api/opportunities/route.ts`
- **Ekran Özellikleri:**
  - Kategori bazlı `P25 / Medyan P50 / P75` canlı fiyat cetveli ve mağaza ürünlerinin bu cetveldeki dağılım grafiği.
  - Fırsat kartları: Sol tarafta mağazanın kendi XML ürünü (stok adedi, alış fiyatı, $P_{\text{min}}$ taban fiyatı), sağ tarafta eşleşen Çok Satan pazaryeri ürünü (sırası, satış fiyatı, eşleşme tipi: `Birebir Görsel` veya `%91 Semantik Muadil`), ortada **Önerilen Fiyat, Barem Avantajı ve Sipariş Başı Net Kâr (`+₺ / %`)** ve **"Tek Tıkla Fiyatı Uygula & Yayına/Robota Al"** aksiyon butonu.

---

## 3. Doğrulama ve Test Kriterleri (Definition of Done)

1. **Görsel `dHash` Doğruluk Testi:**
   - Aynı tedarikçi görselinin farklı boyutlandırılmış (`800x1200` vs `500x750`) ve hafif JPEG sıkıştırmalı iki versiyonunda Hamming mesafesinin `<= 4` çıktığının; tamamen farklı ürün görsellerinde `>= 18` çıktığının doğrulanması.
2. **Semantik Eşleştirme & Disk Bütçesi Testi:**
   - `halfvec(512)` HNSW indeksli 50.000 ürünlük örneklemde kategori filtreli kosinüs benzerlik sorgusunun `< 15 ms` sürede döndüğünün ve tablo + indeks boyutunun `< 100 MB` kaldığının doğrulanması.
3. **İş Kuralı Testi:**
   - $P_{\text{min}}$ taban fiyatı çok satan rakip fiyatından yüksek olan (kârsız) hiçbir ürünün yanlışlıkla "Fırsat" olarak önerilmediğinin doğrulanması.
