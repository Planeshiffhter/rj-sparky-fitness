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
  <a href="README_tr.md">Türkçe</a> ·
  <a href="README_vi.md">Tiếng Việt</a> ·
  <b>Bahasa Indonesia</b>
</p>

# rj-sparky-fitness

Alternatif self-hosted yang mengutamakan privasi untuk MyFitnessPal, Flo, Hevy, Shotsy, dan lainnya. Lacak nutrisi, olahraga, metrik tubuh, dan data kesehatan sambil tetap memegang kendali penuh atas data Anda.
<img width="5120" height="2880" alt="gambar" src="https://github.com/user-attachments/assets/d8b09f48-cb4d-41a6-b678-ac93e551f257" />

rj-sparky-fitness adalah platform pelacakan kebugaran self-hosted yang terdiri dari:

- Server backend (API + penyimpanan data)
- Frontend berbasis web
- Aplikasi seluler native untuk iOS dan Android
- Aplikasi pendamping untuk Apple Watch dan Wear OS

Platform ini menyimpan dan mengelola data kesehatan di infrastruktur yang Anda kendalikan, tanpa bergantung pada layanan pihak ketiga.

## Home Assistant

Tampilkan kalori, makro, latihan, dan lainnya hari ini di [Home Assistant](https://www.home-assistant.io/), serta catat air, obat, menyikat gigi, dan berat badan dari otomatisasi Anda. Diperlukan server rj-sparky-fitness yang berjalan dan kunci API. Lihat [panduan penyiapan](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/home-assistant.md).

## Fitur Utama

- Pelacakan nutrisi, olahraga, hidrasi, tidur, puasa, suasana hati, dan ukuran tubuh
- Penetapan target dan check-in harian
- [Aplikasi Apple Watch dan Wear OS](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/mobile-app/watch-apps.md): target, air, berat badan, puasa, obat, latihan, dan komplikasi tampilan jam
- Grafik interaktif dan laporan jangka panjang
- Beberapa profil pengguna dan akses keluarga
- Tema terang dan gelap
- OIDC, TOTP, Passkey, MFA, dll.

## Perbandingan rj-sparky-fitness

**rj-sparky-fitness bersifat source-available, bukan open source** — [lisensinya](../../LICENSE) bersifat non-komersial dan memerlukan izin untuk penggunaan komersial.

Sebagian besar aplikasi hanya melakukan satu hal. Satu aplikasi nutrisi yang bagus berharga $40–$100 per tahun; untuk mencakup semua yang dicakup rj-sparky-fitness, Anda butuh tiga atau empat langganan per orang, dan tetap tidak ada satu laporan pun yang menyatukan semuanya. rj-sparky-fitness melakukannya dalam satu aplikasi, gratis, untuk seluruh anggota rumah tangga.

<sub>Harga resmi di AS, 14 Agustus 2026. [Rincian biaya lengkap →](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)</sub>

|                                                                            | **rj-sparky-fitness** | wger | MyFitnessPal | Cronometer | Hevy | Zero | Flo | Garmin Connect | Google Health |
| -------------------------------------------------------------------------- | :-------------------: | :--: | :----------: | :--------: | :--: | :--: | :-: | :------------: | :-----------: |
| Self-hosted, data tetap milik Anda                                         |          ⭐           |  ✅  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |
| Tanpa langganan, tanpa iklan                                               |          ✅           |  ✅  |      ❌      |     🟡     |  🟡  |  ❌  | ❌  |       ✅       |      🟡       |
| Nutrisi, latihan kekuatan, tidur, puasa, siklus & obat dalam satu tempat\* |          ⭐           |  🟡  |      🟡      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| Riwayat lengkap & laporan rentang tanggal kustom                           |       ✅ gratis       |  🟡  |      💰      |     💰     |  💰  |  💰  | 💰  |       ✅       |      💰       |
| Sinkronisasi perangkat wearable & platform kesehatan                       |     ✅ 8+ layanan     |  ❌  |      ✅      |     ⭐     |  ✅  |  🟡  | 🟡  |       🟡       |      ✅       |
| Berbagi dengan keluarga dengan izin terperinci                             |       ⭐ 7 izin       |  ❌  |      ❌      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| Impor CSV & ekspor data gratis                                             |          ✅           |  🟡  |      💰      |     ✅     |  ✅  |  🟡  | 🟡  |       🟡       |      ❌       |
| Server MCP + gunakan LLM Anda sendiri                                      |          ⭐           |  🟡  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |

⭐ unggulan &nbsp;•&nbsp; ✅ didukung &nbsp;•&nbsp; 🟡 sebagian &nbsp;•&nbsp; 💰 hanya paket berbayar &nbsp;•&nbsp; ❌ tidak didukung

<sub>\* Tahapan tidur, HRV, dan gula darah diimpor dari jam tangan, ponsel, atau alat ukur Anda. rj-sparky-fitness menyimpan, menganalisis, dan menampilkannya dalam grafik, bukan mengukurnya sendiri.</sub>

> **Tabel ini ditulis oleh proyek yang sedang dibandingkan, jadi bacalah dengan mempertimbangkan hal tersebut.** Diperiksa pada 14 Agustus 2026 berdasarkan dokumentasi resmi, repositori, dan halaman toko aplikasi; sebagian informasinya mungkin sudah usang. Jika ada sel yang salah atau tidak adil terhadap proyek lain, [buka issue](https://github.com/Planeshiffhter/rj-sparky-fitness/issues) — koreksi yang membuat rj-sparky-fitness terlihat _lebih buruk_ pun sama-sama kami sambut.

**[Lihat perbandingan lengkapnya →](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)** — 17 aplikasi dari kategori self-hosted, nutrisi, spesialis, dan ekosistem perangkat, beserta di mana masing-masing mengungguli kami.

## Integrasi Kesehatan, Perangkat & Data

rj-sparky-fitness terintegrasi dengan platform eksternal, perangkat wearable, dan basis data referensi di bidang kesehatan, nutrisi, dan kebugaran:

### Wearable & Platform Kesehatan

- **Apple Health** (iOS)
- **Google Health Connect** (Android)
- **Google Health API**
- **Garmin Connect**
- **Fitbit**
- **Polar Flow**
- **Oura**
- **Withings**
- **COROS**
- **Amazfit / Zepp** (eksperimental, melalui ZeppBridge)

### Latihan & Pelacakan Aktivitas

- **Strava** (diuji sebagian)
- **Hevy**
- **Liftosaur**
- **Intervals.icu**

### Basis Data Makanan & Nutrisi

Tiga belas penyedia tersedia di aplikasi: basis data di bawah ini (kecuali Nutritionix), ditambah Mealie dan Tandoor di bawah Pengelola Resep.

- **Open Food Facts**
- **USDA FoodData Central**
- **CookTool** (bahan referensi USDA)
- **NutrientGraph** (basis data graf multibahasa dengan dataset USDA & CIQUAL Prancis)
- **food-info.org** (panel komposisi makanan)
- **FatSecret**
- **Nutritionix** (lama; masih dapat dicari jika penyedia Nutritionix aktif sudah dikonfigurasi, tidak termasuk dalam 13)
- **Swiss Food Database**
- **Canadian Nutrient File (Health Canada)**
- **Swedish Food Agency (Livsmedelsverket)**
- **Norish**
- **Yazio** (menggunakan API tidak resmi)

### Pengelola Resep

- **Mealie**
- **Tandoor**

### Pustaka Latihan

- **Free Exercise DB** (GitHub)
- **Wger**

### Suplemen & Mikronutrien

- **NIH Dietary Supplement Label Database**

### Rute & Cuaca

- **Valhalla** (analisis elevasi & rute)
- **Open-Meteo** (cuaca historis & prakiraan)

Integrasi secara otomatis menyinkronkan data aktivitas seperti langkah, sesi latihan, dan tidur, beserta metrik kesehatan seperti berat badan dan ukuran tubuh, ke server rj-sparky-fitness Anda.

## Fitur AI Opsional (Beta)

SparkyAI menyediakan antarmuka percakapan untuk mencatat data dan meninjau kemajuan.

- Catat makanan, olahraga, statistik tubuh, dan langkah melalui chat
- Unggah foto makanan untuk pencatatan makanan otomatis
- Menyimpan riwayat percakapan untuk pertanyaan lanjutan

### Penyedia AI yang Didukung (BYOK & Lokal)

- **Lokal & Self-Hosted**: Ollama, kompatibel dengan OpenAI (LocalAI, vLLM, LM Studio)
- **Penyedia Cloud**: OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, Mistral, xAI (Grok), Perplexity

Catatan: Fitur AI sepenuhnya opsional.

## Instalasi

Pilih salah satu dari dua cara untuk menjalankan rj-sparky-fitness:

### 1. Self-Hosted

Jalankan server rj-sparky-fitness dalam hitungan menit menggunakan Docker Compose:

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

_Catatan: Untuk opsi konfigurasi lengkap, reverse proxy, dan metode instalasi alternatif, kunjungi [Situs Dokumentasi](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs)._

### 2. Cloud (untuk pengguna non-teknis)

Jika Anda bukan pengguna teknis dan lebih memilih untuk tidak menjalankan rj-sparky-fitness di server sendiri, Anda dapat menerapkan instance yang di-hosting di cloud menggunakan salah satu penyedia berikut.

<a href="https://www.pikapods.com/pods?run=sparkyfitness">
  <img src="https://www.pikapods.com/static/run-button.svg" height="70" width="150" alt="Jalankan di PikaPods">
</a>
<br>
<a href="https://zenith.hosting/host/sparkyfitness?ref=gh">
  <img src="https://cdn.zenith.hosting/buttons/deploy-with-zenith.svg" height="70" width="150" alt="Terapkan dengan Zenith">
</a>

> **Catatan:** Ini adalah layanan pihak ketiga yang independen. Kami menyarankan Anda menjelajahi fitur yang ditawarkan setiap penyedia untuk menentukan mana yang paling sesuai dengan kebutuhan Anda.

## 🎥 Video Tutorial

[![Tonton videonya](https://img.youtube.com/vi/B13IiL2DeQc/maxresdefault.jpg)](https://www.youtube.com/watch?v=B13IiL2DeQc)

Tutorial singkat 2 menit yang menunjukkan cara menginstal rj-sparky-fitness (pelacak kebugaran self-hosted).

## Dokumentasi

Untuk panduan instalasi lengkap, opsi konfigurasi, dan dokumentasi pengembangan, silakan kunjungi [Situs Dokumentasi](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs) kami.

### Tautan Cepat

- **[Panduan Instalasi](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/docker-compose.md)** - Deployment dan konfigurasi
- **[Generator .env Interaktif](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/env-generator.md)** - Pembuat konfigurasi `.env` di sisi klien
- **[Ikhtisar Fitur](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/index.md)** - Dokumentasi fitur lengkap
- **[Alur Kerja Pengembangan](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/developer/getting-started.md)** - Panduan pengembang dan proses kontribusi
- **[Info Aplikasi iOS](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Apple-Health-Integration)** dan **[Info Aplikasi Android](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Android-Mobile-App)**

### Butuh Bantuan?

- Kirim di issues/discussions Github.
- Untuk respons lebih cepat dan mendapatkan bantuan dari anggota komunitas lainnya, **[Gabung Discord kami](https://github.com/Planeshiffhter/rj-sparky-fitness/discussions)**

## Riwayat Bintang

## Terjemahan

**[Terjemahan Weblate](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/SparkyFitnessFrontend/public/locales)**

## Aktivitas repositori

## Kontributor

<a href="https://github.com/Planeshiffhter/rj-sparky-fitness/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=Planeshiffhter/rj-sparky-fitness" width="100%" alt="Kontributor rj-sparky-fitness"/>
</a>

## ⚠️ Masalah yang Diketahui / Fitur Beta ⚠️

rj-sparky-fitness sedang dalam pengembangan aktif.
Perubahan yang merusak kompatibilitas dapat terjadi antar rilis.

- Pembaruan kontainer otomatis tidak disarankan
- Selalu tinjau catatan rilis sebelum melakukan pembaruan

Fitur-fitur berikut saat ini masih dalam tahap beta dan mungkin belum diuji secara menyeluruh. Bersiaplah menghadapi kemungkinan bug atau fungsi yang belum lengkap:

- Chatbot AI
- Akses Keluarga & Teman
- Dokumentasi API

_Ini adalah terjemahan dari README berbahasa Inggris. Jika ada perbedaan, [versi bahasa Inggris](../../README.md) menjadi acuan._
