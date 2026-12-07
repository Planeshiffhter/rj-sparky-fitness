<p align="center">
  <a href="../../README.md">English</a> ·
  <a href="README_zh-CN.md">简体中文</a> ·
  <a href="README_zh-TW.md">繁體中文</a> ·
  <a href="README_ja.md">日本語</a> ·
  <a href="README_ko.md">한국어</a> ·
  <a href="README_hi.md">हिन्दी</a> ·
  <a href="README_th.md">ไทย</a> ·
  <a href="README_fr.md">Français</a> ·
  <a href="README_de.md">Deutsch</a> ·
  <a href="README_es.md">Español</a> ·
  <a href="README_it.md">Italiano</a> ·
  <a href="README_ru.md">Русский</a> ·
  <a href="README_pt-BR.md">Português (Brasil)</a> ·
  <a href="README_nl.md">Nederlands</a> ·
  <a href="README_pl.md">Polski</a> ·
  <a href="README_ar.md">العربية</a> ·
  <a href="README_fa.md">فارسی</a> ·
  <b>Türkçe</b> ·
  <a href="README_vi.md">Tiếng Việt</a> ·
  <a href="README_id.md">Bahasa Indonesia</a>
</p>

# rj-sparky-fitness

MyFitnessPal, Flo, Hevy, Shotsy ve daha fazlasına kendi sunucunuzda barındırılan, gizliliği ön planda tutan bir alternatif. Beslenmeyi, egzersizi, vücut ölçümlerini ve sağlık verilerini takip edin; verilerinizin kontrolü tamamen sizde kalsın.
<img width="5120" height="2880" alt="görsel" src="https://github.com/user-attachments/assets/d8b09f48-cb4d-41a6-b678-ac93e551f257" />

rj-sparky-fitness, kendi sunucunuzda barındırılan bir fitness takip platformudur ve şunlardan oluşur:

- Bir arka uç sunucusu (API + veri depolama)
- Web tabanlı bir ön yüz
- iOS ve Android için yerel mobil uygulamalar
- Apple Watch ve Wear OS için yardımcı uygulamalar

Sağlık verilerini üçüncü taraf hizmetlere bağımlı olmadan, sizin kontrol ettiğiniz altyapıda depolar ve yönetir.

## Home Assistant

Bugünün kalorilerini, makrolarını, antrenmanlarını ve daha fazlasını [Home Assistant](https://www.home-assistant.io/) içinde gösterin; otomasyonlarınızdan su, ilaç, diş fırçalama ve kilo kaydedin. Çalışan bir rj-sparky-fitness sunucusu ve bir API anahtarı gerekir. [Kurulum kılavuzuna](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/home-assistant.md) bakın.

## Temel Özellikler

- Beslenme, egzersiz, su tüketimi, uyku, oruç, ruh hali ve vücut ölçüsü takibi
- Hedef belirleme ve günlük check-in'ler
- [Apple Watch ve Wear OS uygulamaları](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/mobile-app/watch-apps.md): hedefler, su, kilo, oruç, ilaçlar, antrenmanlar ve saat kadranı komplikasyonları
- Etkileşimli grafikler ve uzun vadeli raporlar
- Birden fazla kullanıcı profili ve aile erişimi
- Açık ve koyu temalar
- OIDC, TOTP, Passkey, MFA vb.

## rj-sparky-fitness'ın Karşılaştırması

**rj-sparky-fitness kaynağı erişilebilir bir yazılımdır, açık kaynak değildir** — [lisans](../../LICENSE) ticari olmayan kullanım içindir ve ticari kullanım için izin gerektirir.

Çoğu uygulama tek bir iş yapar. İyi bir beslenme uygulaması yılda 40–100 $ tutar; rj-sparky-fitness'ın kapsadığı her şeyi karşılamak kişi başına üç ya da dört abonelik demektir ve yine de hepsini kapsayan tek bir rapor elde edemezsiniz. rj-sparky-fitness bunu tek bir uygulamada, ücretsiz ve tüm hane için yapar.

<sub>ABD liste fiyatları, 14 Ağustos 2026. [Ayrıntılı maliyet dökümü →](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)</sub>

|                                                            | **rj-sparky-fitness** | wger | MyFitnessPal | Cronometer | Hevy | Zero | Flo | Garmin Connect | Google Health |
| ---------------------------------------------------------- | :-------------------: | :--: | :----------: | :--------: | :--: | :--: | :-: | :------------: | :-----------: |
| Kendi sunucunuzda, verileriniz sizde kalır                 |          ⭐           |  ✅  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |
| Abonelik yok, reklam yok                                   |          ✅           |  ✅  |      ❌      |     🟡     |  🟡  |  ❌  | ❌  |       ✅       |      🟡       |
| Beslenme, kuvvet, uyku, oruç, döngü ve ilaçlar tek yerde\* |          ⭐           |  🟡  |      🟡      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| Tam geçmiş ve özel tarih aralığı raporları                 |      ✅ ücretsiz      |  🟡  |      💰      |     💰     |  💰  |  💰  | 💰  |       ✅       |      💰       |
| Giyilebilir cihaz ve sağlık platformu senkronizasyonu      |     ✅ 8+ hizmet      |  ❌  |      ✅      |     ⭐     |  ✅  |  🟡  | 🟡  |       🟡       |      ✅       |
| Ayrıntılı izinlerle aile paylaşımı                         |       ⭐ 7 izin       |  ❌  |      ❌      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| CSV içe aktarma ve ücretsiz veri dışa aktarma              |          ✅           |  🟡  |      💰      |     ✅     |  ✅  |  🟡  | 🟡  |       🟡       |      ❌       |
| MCP sunucusu + kendi LLM'inizi getirin                     |          ⭐           |  🟡  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |

⭐ öne çıkan &nbsp;•&nbsp; ✅ destekleniyor &nbsp;•&nbsp; 🟡 kısmi &nbsp;•&nbsp; 💰 yalnızca ücretli planda &nbsp;•&nbsp; ❌ desteklenmiyor

<sub>\* Uyku evreleri, HRV ve kan şekeri saatinizden, telefonunuzdan veya ölçüm cihazınızdan içe aktarılır. rj-sparky-fitness bunları kendisi ölçmez; depolar, analiz eder ve grafiklere döker.</sub>

> **Bu tablo, karşılaştırılan projenin kendisi tarafından yazılmıştır; bunu göz önünde bulundurarak okuyun.** 14 Ağustos 2026'da resmi belgeler, depolar ve mağaza sayfalarıyla karşılaştırılarak kontrol edilmiştir; bir kısmı şimdiden güncelliğini yitirmiş olabilir. Bir hücre yanlışsa veya başka bir projeye haksızlık ediyorsa [bir issue açın](https://github.com/Planeshiffhter/rj-sparky-fitness/issues) — rj-sparky-fitness'ı _daha kötü_ gösteren düzeltmeler de aynı derecede memnuniyetle karşılanır.

**[Tam karşılaştırmayı görün →](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)** — kendi sunucunuzda barındırılan, beslenme, uzmanlık ve cihaz ekosistemi kategorilerinde 17 uygulama ve her birinin bizi nerede geride bıraktığı.

## Sağlık, Cihaz ve Veri Entegrasyonları

rj-sparky-fitness; sağlık, beslenme ve fitness alanlarında harici platformlar, giyilebilir cihazlar ve referans veritabanlarıyla entegre olur:

### Giyilebilir Cihazlar ve Sağlık Platformları

- **Apple Health** (iOS)
- **Google Health Connect** (Android)
- **Google Health API**
- **Garmin Connect**
- **Fitbit**
- **Polar Flow**
- **Oura**
- **Withings**
- **COROS**
- **Amazfit / Zepp** (deneysel, ZeppBridge üzerinden)

### Antrenmanlar ve Aktivite Takibi

- **Strava** (kısmen test edildi)
- **Hevy**
- **Liftosaur**
- **Intervals.icu**

### Gıda ve Beslenme Veritabanları

Uygulamada on üç sağlayıcı kullanılabilir: aşağıdaki veritabanları (Nutritionix hariç) ile Tarif Yöneticileri altındaki Mealie ve Tandoor.

- **Open Food Facts**
- **USDA FoodData Central**
- **CookTool** (USDA referans malzemeleri)
- **NutrientGraph** (USDA ve Fransız CIQUAL veri setlerini içeren çok dilli graf veritabanı)
- **food-info.org** (gıda bileşimi paneli)
- **FatSecret**
- **Nutritionix** (eski; etkin bir Nutritionix sağlayıcısının zaten yapılandırıldığı yerde hâlâ aranabilir, 13'e dahil değildir)
- **Swiss Food Database**
- **Canadian Nutrient File (Health Canada)**
- **Swedish Food Agency (Livsmedelsverket)**
- **Norish**
- **Yazio** (resmi olmayan API kullanır)

### Tarif Yöneticileri

- **Mealie**
- **Tandoor**

### Egzersiz Kütüphaneleri

- **Free Exercise DB** (GitHub)
- **Wger**

### Takviyeler ve Mikro Besinler

- **NIH Dietary Supplement Label Database**

### Rota ve Hava Durumu

- **Valhalla** (yükselti ve rota analizi)
- **Open-Meteo** (geçmiş ve tahmini hava durumu)

Entegrasyonlar adım, antrenman ve uyku gibi aktivite verilerini; kilo ve vücut ölçüleri gibi sağlık metrikleriyle birlikte rj-sparky-fitness sunucunuza otomatik olarak senkronize eder.

## İsteğe Bağlı Yapay Zekâ Özellikleri (Beta)

SparkyAI, veri kaydetmek ve ilerlemenizi incelemek için sohbet tabanlı bir arayüz sunar.

- Yemek, egzersiz, vücut istatistikleri ve adımları sohbet üzerinden kaydedin
- Otomatik öğün kaydı için yemek fotoğrafları yükleyin
- Takip soruları için sohbet geçmişini saklar

### Desteklenen Yapay Zekâ Sağlayıcıları (BYOK ve Yerel)

- **Yerel ve Kendi Sunucunda**: Ollama, OpenAI uyumlu (LocalAI, vLLM, LM Studio)
- **Bulut Sağlayıcıları**: OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, Mistral, xAI (Grok), Perplexity

Not: Yapay zekâ özellikleri tamamen isteğe bağlıdır.

## Kurulum

rj-sparky-fitness'ı çalıştırmanın iki yolundan birini seçin:

### 1. Kendi Sunucunuzda

Docker Compose ile dakikalar içinde bir rj-sparky-fitness sunucusu çalıştırın:

```bash
git clone https://github.com/Planeshiffhter/rj-sparky-fitness.git
cd rj-sparky-fitness
cp docker/.env.simple.example docker/.env
# Set SPARKY_FITNESS_DB_USER, SPARKY_FITNESS_DB_PASSWORD,
# SPARKY_FITNESS_API_ENCRYPTION_KEY, BETTER_AUTH_SECRET,
# and SPARKY_FITNESS_FRONTEND_URL in docker/.env.
# Generate keys locally: openssl rand -hex 32; openssl rand -base64 32
docker compose -f docker/docker-compose.prod.yml up -d --build
# Open http://localhost:3004 (or your configured frontend URL).
```

_Not: Tüm yapılandırma seçenekleri, ters vekil sunucular ve alternatif kurulum yöntemleri için [Dokümantasyon Sitesi](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs)'ni ziyaret edin._

### 2. Bulut (teknik olmayan kullanıcılar için)

Teknik bir kullanıcı değilseniz ve rj-sparky-fitness'ı kendi sunucunuzda çalıştırmak istemiyorsanız, aşağıdaki sağlayıcılardan birini kullanarak bulutta barındırılan bir örnek dağıtabilirsiniz.

<a href="https://www.pikapods.com/pods?run=sparkyfitness">
  <img src="https://www.pikapods.com/static/run-button.svg" height="70" width="150" alt="PikaPods üzerinde çalıştırın">
</a>
<br>
<a href="https://zenith.hosting/host/sparkyfitness?ref=gh">
  <img src="https://cdn.zenith.hosting/buttons/deploy-with-zenith.svg" height="70" width="150" alt="Zenith ile dağıtın">
</a>

> **Not:** Bunlar bağımsız üçüncü taraf hizmetlerdir. İhtiyaçlarınıza en uygun olanı belirlemek için her sağlayıcının sunduğu özellikleri incelemenizi öneririz.

## 🎥 Video Eğitimi

[![Videoyu izleyin](https://img.youtube.com/vi/B13IiL2DeQc/maxresdefault.jpg)](https://www.youtube.com/watch?v=B13IiL2DeQc)

rj-sparky-fitness'ın (kendi sunucunuzda barındırılan fitness takipçisi) nasıl kurulacağını gösteren 2 dakikalık kısa bir eğitim.

## Dokümantasyon

Ayrıntılı kurulum kılavuzları, yapılandırma seçenekleri ve geliştirme belgeleri için lütfen [Dokümantasyon Sitemizi](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs) ziyaret edin.

### Hızlı Bağlantılar

- **[Kurulum Kılavuzu](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/docker-compose.md)** - Dağıtım ve yapılandırmalar
- **[Etkileşimli .env Oluşturucu](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/env-generator.md)** - İstemci tarafında `.env` yapılandırma oluşturucu
- **[Özelliklere Genel Bakış](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/index.md)** - Eksiksiz özellik dokümantasyonu
- **[Geliştirme Akışı](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/developer/getting-started.md)** - Geliştirici kılavuzu ve katkı süreci
- **[iOS Uygulama Bilgisi](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Apple-Health-Integration)** ve **[Android Uygulama Bilgisi](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Android-Mobile-App)**

### Yardıma mı İhtiyacınız Var?

- Github issues/discussions bölümünde paylaşın.
- Daha hızlı yanıt almak ve diğer topluluk üyelerinden yardım almak için **[Discord'umuza katılın](https://github.com/Planeshiffhter/rj-sparky-fitness/discussions)**

## Yıldız Geçmişi

## Çeviriler

**[Weblate Çevirileri](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/SparkyFitnessFrontend/public/locales)**

## Depo etkinliği

## Katkıda Bulunanlar

<a href="https://github.com/Planeshiffhter/rj-sparky-fitness/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=Planeshiffhter/rj-sparky-fitness" width="100%" alt="rj-sparky-fitness katkıda bulunanları"/>
</a>

## ⚠️ Bilinen Sorunlar / Beta Özellikleri ⚠️

rj-sparky-fitness aktif olarak geliştirilmektedir.
Sürümler arasında geriye dönük uyumsuz değişiklikler olabilir.

- Konteynerlerin otomatik güncellenmesi önerilmez
- Yükseltmeden önce her zaman sürüm notlarını inceleyin

Aşağıdaki özellikler şu anda beta aşamasındadır ve kapsamlı biçimde test edilmemiş olabilir. Olası hatalar veya eksik işlevler bekleyin:

- Yapay Zekâ Sohbet Botu
- Aile ve Arkadaş erişimi
- API dokümantasyonu

_Bu, İngilizce README'nin bir çevirisidir. Herhangi bir farklılık olması durumunda [İngilizce sürüm](../../README.md) esas alınır._
