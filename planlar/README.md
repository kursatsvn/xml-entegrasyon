# Sopyo Enterprise — Proje Planları ve Geliştirme Kayıtları İndeksi

Bu klasör, **Sopyo Enterprise (Çok Kiracılı XML, Trendyol & Hepsiburada Entegrasyon Sistemi)** projesinde yapılan tüm güvenlik denetimlerini, mimari dönüşümleri, pazaryeri API entegrasyonlarını ve kullanıcı deneyimi/performans geliştirmelerini tek merkezde takip etmek amacıyla oluşturulmuştur.

---

## Hızlı Dosya Haritası

| Sıra | Dosya | Kapsam ve İçerik | Durum |
| :-: | :--- | :--- | :---: |
| **0** | [DENETIM_RAPORU_VE_TAKIP.md](./DENETIM_RAPORU_VE_TAKIP.md) | **Ana Denetim Raporu & Takip Matrisi:** 31 ana bulgu grubu (44 alt madde) ve Faz 1–8 genel tamamlanma durumu | **Tamamlandı (`%100`)** |
| **1** | [FAZ_1_ACIL_GUVENLIK_PLANI.md](./FAZ_1_ACIL_GUVENLIK_PLANI.md) | **Faz 1 — Acil Güvenlik Yamaları:** Oturum doğrulama, HMAC imzalı çerez, SSRF koruması (`url-guard.ts`), HTML/XSS sanitizer, `server_config` RLS ve RPC yetki kısıtları | **Tamamlandı** |
| **2** | [FAZ_2_AUTH_RLS_ZOD_PLANI.md](./FAZ_2_AUTH_RLS_ZOD_PLANI.md) | **Faz 2 — Kimlik Doğrulama, RLS & Zod:** `@supabase/ssr` geçişi, şifre güvenliği, kiracı bazlı sıkı RLS (`WITH CHECK`) ve tüm API uçlarında Zod şema doğrulaması (`validators.ts`) | **Tamamlandı** |
| **3** | [FAZ_3_VERI_PERFORMANS_HATA_PLANI.md](./FAZ_3_VERI_PERFORMANS_HATA_PLANI.md) | **Faz 3 — Veri Mimarisi, Performans & Hata Yönetimi:** Merkezi `apiPost()`, chunk'lı ürün okuma/yazma, `minPrice` & `marketplaceDescriptions` şema uyumu ve Lost Update koruması | **Tamamlandı** |
| **4** | [FAZ_4_UI_STATE_IS_MANTIGI_PLANI.md](./FAZ_4_UI_STATE_IS_MANTIGI_PLANI.md) | **Faz 4 — Güvenli UI State & İş Mantığı:** Mağaza değişiminde state izolasyonu, `Europe/Istanbul` tarih formatlayıcı (`date-format.ts`) ve kiracı bazlı dinamik veriler | **Tamamlandı** |
| **5** | [FAZ_5_TASARIM_UI_UX_APP_ROUTER_PLANI.md](./FAZ_5_TASARIM_UI_UX_APP_ROUTER_PLANI.md) | **Faz 5 — Tasarım, UI/UX & App Router Standartları:** Tailwind v4 `@theme` token'ları, `next/dynamic` code-splitting, `error.tsx`/`loading.tsx` sınırları, mobil kartlar ve yazdırma uyumu | **Tamamlandı** |
| **6** | [FAZ_6_HEPSIBURADA_API_TAM_ENTEGRASYON_PLANI.md](./FAZ_6_HEPSIBURADA_API_TAM_ENTEGRASYON_PLANI.md) | **Faz 6 — Hepsiburada API v1.0 Tam Entegrasyonu:** Trendyol ile %100 özellik eşitliği (MPOP katalog/import/tracking, Listing stok-fiyat/satışa aç-kapat/Buybox, OMS sipariş/etiket/iade) + XML `2.8.b/c` kuralları | **Tamamlandı** |
| **7** | [FAZ_7_ISLEM_GERIBILDIRIM_VE_SAYFA_KORUMA_PLANI.md](./FAZ_7_ISLEM_GERIBILDIRIM_VE_SAYFA_KORUMA_PLANI.md) | **Faz 7 — İşlem Geri Bildirimi & Sayfa Çıkış Koruması:** Tüm 10 sayfada merkezi `OperationLockModal` (süre sayacı + aşama bilgisi), `beforeunload` & menü navigasyon kilidi, `Dirty Form` uyarısı ve `ConfirmModal` | **Tamamlandı** |
| **8** | [FAZ_8_PG_CRON_VE_HEPSIBURADA_PERFORMANS_PLANI.md](./FAZ_8_PG_CRON_VE_HEPSIBURADA_PERFORMANS_PLANI.md) | **Faz 8 — Supabase `pg_cron` 3 Saatlik Zamanlayıcı & Performans:** `pg_cron + pg_net` dakik 3 saatlik tetikleyici, `/api/cron/sync` paralel + fark bazlı DB yazımı, çapraz sipariş stok düşümü ve HB 250'li retry paketleme | **Tamamlandı** |
| **9** | [FAZ_9_STOK_SIFIRLAMA_VE_CAPRAZ_SIPARIS_KORUMASI.md](./FAZ_9_STOK_SIFIRLAMA_VE_CAPRAZ_SIPARIS_KORUMASI.md) | **Faz 9 — Stoksuz/XML'den Kalkan Ürün Kapatma & Çapraz Sipariş Koruması:** XML'den düşen/pasif ürünlerin pazaryerinde `0` stoğa çekilmesi, canlı yetim barkod kalkanı, sabit `externalId` kimliği ve kritik stok uyumlu sipariş düşümü | **Tamamlandı** |
| **10** | [FAZ_10_COK_KIRACILI_ILK_MUSTERI_HAZIRLIK_RAPORU_VE_PLANI.md](./FAZ_10_COK_KIRACILI_ILK_MUSTERI_HAZIRLIK_RAPORU_VE_PLANI.md) | **Faz 10 (10A & 10B) — İlk Müşteri (2. Kiracı) Hazırlık Raporu & SaaS Geçiş Planı:** Kiracı bazlı izole RPC/Cron fan-out mimarisi, açık kayıt kapatma + Süper Admin müşteri yönetimi, müşteri bazlı HB `_dev` User-Agent, API sır şifreleme, 4 adımlı kurulum sihirbazı ve şifre sıfırlama | **Tamamlandı (10A & 10B)** |
| **Rapor-1** | [REKABET_ROBOTU_VE_FIYAT_ZEKASI_ARASTIRMA_RAPORU.md](./REKABET_ROBOTU_VE_FIYAT_ZEKASI_ARASTIRMA_RAPORU.md) | **Rekabet Robotu & Fiyat Zekası Ana Araştırma Raporu:** Canlı doğrulanmış Trendyol & Hepsiburada API şemaları, paylaşımlı vitrin önbellek analizi, KDV/`%1` stopaj/barem ölü bölge matematiği, rakip benchmark ve mevcut Vercel + Supabase (`500 MB` uyumlu) mimarisi | **Araştırma Tamamlandı** |
| **Rapor-2** | [MUSTERI_REKABET_ROBOTU_TANITIM_RAPORU.md](./MUSTERI_REKABET_ROBOTU_TANITIM_RAPORU.md) | **Müşteri Sunum & Tanıtım Raporu:** Müşteriye doğrudan sunulabilecek sade dille 7 temel yetenek, `199,90 TL` barem kâr örneği, klasik botlarla karşılaştırma, 3 adımlı kullanım ve SSS | **Hazır** |
| **11** | [FAZ_11_KARLILIK_TABAN_FIYAT_VE_BAREM_MOTORU_PLANI.md](./FAZ_11_KARLILIK_TABAN_FIYAT_VE_BAREM_MOTORU_PLANI.md) | **Faz 11 — Tam Doğruluklu Kârlılık, Taban Fiyat ($P_{\text{min}}$) & Barem Zekası:** Asimetrik KDV + `%1` stopaj (varsayılan açık, ayardan kapatılabilir) + hizmet bedeli + parçalı kargo baremi, `199,90 TL` ölü bölge yakalayıcı, HB `/commissions` & TY `settlements` komisyon öğrenme | **Tamamlandı** |
| **12** | [FAZ_12_RESMI_API_BUYBOX_VE_AKILLI_REPRICING_PLANI.md](./FAZ_12_RESMI_API_BUYBOX_VE_AKILLI_REPRICING_PLANI.md) | **Faz 12 — Resmi API Otonom Buybox & Smart Up-Repricing:** TY `buybox-information` + HB `buybox-orders` (`variants[].buyboxOrders` canlı şema düzeltmesi), kampanya kilidi koruması, 2. satıcıya göre kademeli yukarı fiyatlama ve `pg_cron` kiracı fan-out güncelleyici | **Tamamlandı** |
| **13** | [FAZ_13_VITRIN_KAMPANYA_VE_EFEKTIF_FIYAT_ZEKASI_PLANI.md](./FAZ_13_VITRIN_KAMPANYA_VE_EFEKTIF_FIYAT_ZEKASI_PLANI.md) | **Faz 13 — Vitrin Kampanya, Kupon & Efektif Fiyat Zekası:** Harici VPS/BullMQ olmadan mevcut Vercel + Supabase `shared_market_intel` paylaşımlı önbelleği üzerinde olay-güdümlü rakip kupon ve sepet indirimi algılama | **Tamamlandı** |
| **14** | [FAZ_14_KATEGORI_COK_SATANLAR_VE_XML_FIRSAT_RADARI_PLANI.md](./FAZ_14_KATEGORI_COK_SATANLAR_VE_XML_FIRSAT_RADARI_PLANI.md) | **Faz 14 — Kategori Çok Satanlar (`P25/P50/P75`) & XML Fırsat Radarı:** Tekil barkodlu XML satıcıları için kategori fiyat bandı + 64-bit görsel `dHash` ve Supabase `pgvector halfvec(512)` ile çok satan fırsat eşleştirme motoru | **Tamamlandı** |
| **15** | [FAZ_15_REKABET_ROBOTU_UX_VE_GUVENLI_ONIZLEME_PLANI.md](./FAZ_15_REKABET_ROBOTU_UX_VE_GUVENLI_ONIZLEME_PLANI.md) | **Faz 15 — Rekabet Robotu UX Sadeleştirme & Güvenli Önizleme:** `dryRun` 2 aşamalı Buybox önizleme/onay modalı, otomatik komisyon birleştirme, tüm taramalara `OperationLockModal` pop-up ve sade Türkçe etiketler | **Tamamlandı** |
| **Ek-1** | [SOPYO_FIRMA_AYARLARI_PLAN.md](./SOPYO_FIRMA_AYARLARI_PLAN.md) | **Genel Firma Ayarları Referans Planı:** 9 sekme / 65 ayar alanı (`GeneralSettingsPanel.tsx`) ve gizli paketleme/kargo etiketi entegrasyonu | **Tamamlandı** |
| **Ek-2** | [MOBIL_UYUMLULUK_PLANI.md](./MOBIL_UYUMLULUK_PLANI.md) | **Mobil & PWA Uyumluluk Planı:** iOS safe-area, mobil alt navigasyon barı, tablo → kart dönüşümleri ve PWA kurulum desteği | **Tamamlandı** |

---

## Sıradaki Kilitli Uygulama Sırası (Execution Roadmap)

1. **Faz 10A** — Çok kiracılı veri/cron izolasyonu, açık kayıt sekmesinin kapatılması, müşteri bazlı HB `_dev` User-Agent ve LuneRose marka sızıntılarının temizlenmesi
2. **Faz 10B** — Süper Admin müşteri oluşturma/yönetim paneli ve API sır şifreleme
3. **Faz 11** — Tam doğruluklu maliyet, canlı komisyon öğrenme, taban fiyat ($P_{\text{min}}$) ve kargo barem ölü bölge motoru (`Ek maliyet: 0 USD`)
4. **Faz 12** — Resmi API Buybox takibi, kampanya kilidi koruması ve Smart Up-Repricing MVP (`Ek maliyet: 0 USD`)
5. **Faz 13** — Mevcut Vercel + Supabase `shared_market_intel` üzerinde vitrin kupon/sepet efektif fiyat zekası (`Hetzner/BullMQ yok`)
6. **Faz 14** — Kategori Çok Satanlar (`P25/P50/P75`) fiyat bandı ve tekil barkodlu satıcılar için `dHash + pgvector` XML Fırsat Radarı
