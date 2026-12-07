<!-- ha-marketplace:exclude-start -->
<p align="center">
  <b>English</b> ·
  <a href="docs/readme/README_zh-CN.md">简体中文</a> ·
  <a href="docs/readme/README_zh-TW.md">繁體中文</a> ·
  <a href="docs/readme/README_ja.md">日本語</a> ·
  <a href="docs/readme/README_ko.md">한국어</a> ·
  <a href="docs/readme/README_hi.md">हिन्दी</a> ·
  <a href="docs/readme/README_th.md">ไทย</a> ·
  <a href="docs/readme/README_fr.md">Français</a> ·
  <a href="docs/readme/README_de.md">Deutsch</a> ·
  <a href="docs/readme/README_es.md">Español</a> ·
  <a href="docs/readme/README_it.md">Italiano</a> ·
  <a href="docs/readme/README_ru.md">Русский</a> ·
  <a href="docs/readme/README_pt-BR.md">Português (Brasil)</a> ·
  <a href="docs/readme/README_nl.md">Nederlands</a> ·
  <a href="docs/readme/README_pl.md">Polski</a> ·
  <a href="docs/readme/README_ar.md">العربية</a> ·
  <a href="docs/readme/README_fa.md">فارسی</a> ·
  <a href="docs/readme/README_tr.md">Türkçe</a> ·
  <a href="docs/readme/README_vi.md">Tiếng Việt</a> ·
  <a href="docs/readme/README_id.md">Bahasa Indonesia</a>
</p>
<!-- ha-marketplace:exclude-end -->

# rj-sparky-fitness

A self-hosted, privacy-first alternative to MyFitnessPal, Flo, Hevy, Shotsy & more. Track nutrition, exercise, body metrics, and health data while keeping full control of your data.
<!-- ha-marketplace:exclude-start -->
<img width="5120" height="2880" alt="image" src="https://github.com/user-attachments/assets/d8b09f48-cb4d-41a6-b678-ac93e551f257" />
<!-- ha-marketplace:exclude-end -->

rj-sparky-fitness is a self-hosted fitness tracking platform made up of:

- A backend server (API + data storage)
- A web-based frontend
- Native mobile apps for iOS and Android
- Companion apps for Apple Watch and Wear OS

It stores and manages health data on infrastructure you control, without relying on third party services.

## Home Assistant

Show today's calories, macros, workouts and more in [Home Assistant](https://www.home-assistant.io/), and log water, medication, brushing and weight from your automations. It needs a running rj-sparky-fitness server and an API key. See the [setup guide](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/home-assistant.md).

## Core Features

- Nutrition, exercise, hydration, sleep, fasting, mood and body measurement tracking
- Goal setting and daily check-ins
- [Apple Watch and Wear OS apps](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/mobile-app/watch-apps.md): goals, water, weight, fasting, medications, workouts and watch face complications
- Interactive charts and long-term reports
- Multiple user profiles and family access
- Light and dark themes
- OIDC, TOTP, Passkey, MFA etc.

## How rj-sparky-fitness Compares

**rj-sparky-fitness is source-available, not open source** — the [license](LICENSE) is non-commercial and requires permission for commercial use.

Most apps do one thing. One good nutrition app runs $40–$100 a year; covering everything rj-sparky-fitness covers means three or four subscriptions, per person, and still no single report across them. rj-sparky-fitness does it in one app, free, for the whole household.

<sub>US list prices, 14 Aug 2026. [Full cost breakdown →](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)</sub>

|                                                                  | **rj-sparky-fitness** | wger | MyFitnessPal | Cronometer | Hevy | Zero | Flo | Garmin Connect | Google Health |
| ---------------------------------------------------------------- | :-------------------: | :--: | :----------: | :--------: | :--: | :--: | :-: | :------------: | :-----------: |
| Self-hosted, your data stays yours                               |          ⭐           |  ✅  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |
| No subscription, no ads                                          |          ✅           |  ✅  |      ❌      |     🟡     |  🟡  |  ❌  | ❌  |       ✅       |      🟡       |
| Nutrition, strength, sleep, fasting, cycle & meds in one place\* |          ⭐           |  🟡  |      🟡      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| Full history & custom date-range reports                         |        ✅ free        |  🟡  |      💰      |     💰     |  💰  |  💰  | 💰  |       ✅       |      💰       |
| Wearable & health-platform sync                                  |    ✅ 8+ services     |  ❌  |      ✅      |     ⭐     |  ✅  |  🟡  | 🟡  |       🟡       |      ✅       |
| Family sharing with granular permissions                         |   ⭐ 7 permissions    |  ❌  |      ❌      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| CSV import & free data export                                    |          ✅           |  🟡  |      💰      |     ✅     |  ✅  |  🟡  | 🟡  |       🟡       |      ❌       |
| MCP server + bring your own LLM                                  |          ⭐           |  🟡  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |

⭐ standout &nbsp;•&nbsp; ✅ supported &nbsp;•&nbsp; 🟡 partial &nbsp;•&nbsp; 💰 paid tier only &nbsp;•&nbsp; ❌ not supported

<sub>\* Sleep stages, HRV and blood glucose are imported from your watch, phone or meter. rj-sparky-fitness stores, analyses and charts them rather than measuring them itself.</sub>

> **This table is written by the project being compared, so read it that way.** Checked 14 Aug 2026 against official docs, repos and store listings; some of it is already out of date. If a cell is wrong or unfair to another project, [open an issue](https://github.com/Planeshiffhter/rj-sparky-fitness/issues) — corrections that make rj-sparky-fitness look _worse_ are just as welcome.

**[See the full comparison →](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)** — 17 apps across self-hosted, nutrition, specialist and device-ecosystem categories, plus where each of them beats us.

## Health, Device & Data Integrations

rj-sparky-fitness integrates with external platforms, wearables, and reference databases across health, nutrition, and fitness:

### Wearables & Health Platforms

- **Apple Health** (iOS)
- **Google Health Connect** (Android)
- **Google Health API**
- **Garmin Connect**
- **Fitbit**
- **Polar Flow**
- **Oura**
- **Withings**
- **COROS**
- **Amazfit / Zepp** (experimental, via ZeppBridge)

### Workouts & Activity Tracking

- **Strava** (partially tested)
- **Hevy**
- **Liftosaur**
- **Intervals.icu**

### Food & Nutrition Databases

Thirteen providers are available in the app: the databases below except Nutritionix, plus Mealie and Tandoor under Recipe Managers.

- **Open Food Facts**
- **USDA FoodData Central**
- **CookTool** (USDA reference ingredients)
- **NutrientGraph** (Multilingual graph database with USDA & French CIQUAL datasets)
- **food-info.org** (Food composition panel)
- **FatSecret**
- **Nutritionix** (legacy; still searchable where an active Nutritionix provider is already configured, not counted in the 13)
- **Swiss Food Database**
- **Canadian Nutrient File (Health Canada)**
- **Swedish Food Agency (Livsmedelsverket)**
- **Norish**
- **Yazio** (uses unofficial API)

### Recipe Managers

- **Mealie**
- **Tandoor**

### Exercise Libraries

- **Free Exercise DB** (GitHub)
- **Wger**

### Supplements & Micronutrients

- **NIH Dietary Supplement Label Database**

### Routing & Weather

- **Valhalla** (Elevation & route analysis)
- **Open-Meteo** (Historical & forecast weather)

Integrations automatically sync activity data such as steps, workouts, and sleep, along with health metrics like weight and body measurements, to your rj-sparky-fitness server.

## Optional AI Features (Beta)

SparkyAI provides a conversational interface for logging data and reviewing progress.

- Log food, exercise, body stats, and steps via chat
- Upload food images for automatic meal logging
- Retains conversation history for follow ups

### Supported AI Providers (BYOK & Local)

- **Local & Self-Hosted**: Ollama, OpenAI-Compatible (LocalAI, vLLM, LM Studio)
- **Cloud Providers**: OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, Mistral, xAI (Grok), Perplexity

Note: AI features are completely optional.

<!-- ha-marketplace:exclude-start -->

## Installation

Choose one of the two ways to run rj-sparky-fitness:

### 1. Self-Hosted

Get a rj-sparky-fitness server running in minutes using Docker Compose:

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

_Note: For complete configuration options, reverse proxies, and alternative install methods, visit the [Documentation Site](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs)._

### 2. Cloud (for non-technical users)

If you are not a technical user and prefer not to run rj-sparky-fitness on your own server, you can deploy a hosted instance in the cloud using one of the following providers.

<a href="https://www.pikapods.com/pods?run=sparkyfitness">
  <img src="https://www.pikapods.com/static/run-button.svg" height="70" width="150" alt="Run on PikaPods">
</a>
<br>
<a href="https://zenith.hosting/host/sparkyfitness?ref=gh">
  <img src="https://cdn.zenith.hosting/buttons/deploy-with-zenith.svg" height="70" width="150" alt="Deploy with Zenith">
</a>

> **Note:** These are independent third-party services. We encourage you to explore features provided by each provider to determine the one that best fits your needs.

## 🎥 Video Tutorial

[![Watch the video](https://img.youtube.com/vi/B13IiL2DeQc/maxresdefault.jpg)](https://www.youtube.com/watch?v=B13IiL2DeQc)

Quick 2-minute tutorial showing how to install rj-sparky-fitness (self-hosted fitness tracker).

<!-- ha-marketplace:exclude-end -->

## Documentation

For full installation guides, configuration options, and development docs, please visit our [Documentation Site](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs).

### Quick Links

- **[Installation Guide](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/docker-compose.md)** - Deployment and configurations
- **[Interactive .env Generator](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/env-generator.md)** - Client-side `.env` configuration builder
- **[Features Overview](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/index.md)** - Complete feature documentation
- **[Development Workflow](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/developer/getting-started.md)** - Developer guide and contribution process
- **[iOS App Info](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Apple-Health-Integration)** and **[Android App Info](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Android-Mobile-App)**

### Need Help?

- Post in Github issues/discussion.
- For faster response and get help from other community memebers **[Repository discussions](https://github.com/Planeshiffhter/rj-sparky-fitness/discussions)**

<!-- ha-marketplace:exclude-start -->

## Star History

## Translations

**[Translations](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/SparkyFitnessFrontend/public/locales)**

## Repository activity

## Contributors

<a href="https://github.com/Planeshiffhter/rj-sparky-fitness/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=Planeshiffhter/rj-sparky-fitness" width="100%" alt="rj-sparky-fitness contributors"/>
</a>

<!-- ha-marketplace:exclude-end -->

## ⚠️ Known Issues / Beta Features ⚠️

rj-sparky-fitness is under active development.
Breaking changes may occur between releases.

- Auto-updating containers is not recommended
- Always review release notes before upgrading

The following features are currently in beta and may not have been thoroughly tested. Expect potential bugs or incomplete functionality:

- AI Chatbot
- Family & Friends access
- API documentation
