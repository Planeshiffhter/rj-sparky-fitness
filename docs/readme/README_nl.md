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
  <b>Nederlands</b> ·
  <a href="README_pl.md">Polski</a> ·
  <a href="README_ar.md">العربية</a> ·
  <a href="README_fa.md">فارسی</a> ·
  <a href="README_tr.md">Türkçe</a> ·
  <a href="README_vi.md">Tiếng Việt</a> ·
  <a href="README_id.md">Bahasa Indonesia</a>
</p>

# rj-sparky-fitness

Een zelf-gehost, privacygericht alternatief voor MyFitnessPal, Flo, Hevy, Shotsy en meer. Houd voeding, training, lichaamsmetingen en gezondheidsgegevens bij en behoud volledige controle over je data.
<img width="5120" height="2880" alt="afbeelding" src="https://github.com/user-attachments/assets/d8b09f48-cb4d-41a6-b678-ac93e551f257" />

rj-sparky-fitness is een zelf-gehost platform voor het bijhouden van fitness, bestaande uit:

- Een backendserver (API + gegevensopslag)
- Een webgebaseerde frontend
- Native mobiele apps voor iOS en Android
- Begeleidende apps voor Apple Watch en Wear OS

Het slaat gezondheidsgegevens op en beheert ze op infrastructuur die jij beheert, zonder afhankelijk te zijn van diensten van derden.

## Home Assistant

Toon de calorieën, macro's, trainingen en meer van vandaag in [Home Assistant](https://www.home-assistant.io/) en registreer water, medicatie, tandenpoetsen en gewicht vanuit je automatiseringen. Je hebt een draaiende SparkyFitness-server en een API-sleutel nodig. Zie de [installatiehandleiding](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/home-assistant.md).

## Kernfuncties

- Bijhouden van voeding, training, hydratatie, slaap, vasten, stemming en lichaamsmaten
- Doelen stellen en dagelijkse check-ins
- [Apps voor Apple Watch en Wear OS](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/mobile-app/watch-apps.md): doelen, water, gewicht, vasten, medicatie, workouts en complicaties op de wijzerplaat
- Interactieve grafieken en langetermijnrapporten
- Meerdere gebruikersprofielen en toegang voor het gezin
- Lichte en donkere thema's
- OIDC, TOTP, Passkey, MFA enz.

## Hoe rj-sparky-fitness zich verhoudt

**rj-sparky-fitness is source-available, geen open source** — de [licentie](../../LICENSE) is niet-commercieel en vereist toestemming voor commercieel gebruik.

De meeste apps doen één ding. Eén goede voedingsapp kost $40–$100 per jaar; alles afdekken wat rj-sparky-fitness afdekt betekent drie of vier abonnementen, per persoon, en nog steeds geen enkel rapport dat alles samenbrengt. rj-sparky-fitness doet het in één app, gratis, voor het hele huishouden.

<sub>Amerikaanse catalogusprijzen, 14 aug 2026. [Volledig kostenoverzicht →](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)</sub>

|                                                                           | **rj-sparky-fitness** | wger | MyFitnessPal | Cronometer | Hevy | Zero | Flo | Garmin Connect | Google Health |
| ------------------------------------------------------------------------- | :-------------------: | :--: | :----------: | :--------: | :--: | :--: | :-: | :------------: | :-----------: |
| Zelf-gehost, je data blijft van jou                                       |          ⭐           |  ✅  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |
| Geen abonnement, geen advertenties                                        |          ✅           |  ✅  |      ❌      |     🟡     |  🟡  |  ❌  | ❌  |       ✅       |      🟡       |
| Voeding, krachttraining, slaap, vasten, cyclus en medicatie op één plek\* |          ⭐           |  🟡  |      🟡      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| Volledige geschiedenis en rapporten met aangepaste periode                |       ✅ gratis       |  🟡  |      💰      |     💰     |  💰  |  💰  | 💰  |       ✅       |      💰       |
| Synchronisatie met wearables en gezondheidsplatforms                      |    ✅ 8+ diensten     |  ❌  |      ✅      |     ⭐     |  ✅  |  🟡  | 🟡  |       🟡       |      ✅       |
| Delen met het gezin met fijnmazige rechten                                |     ⭐ 7 rechten      |  ❌  |      ❌      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| CSV-import en gratis gegevensexport                                       |          ✅           |  🟡  |      💰      |     ✅     |  ✅  |  🟡  | 🟡  |       🟡       |      ❌       |
| MCP-server + gebruik je eigen LLM                                         |          ⭐           |  🟡  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |

⭐ uitblinker &nbsp;•&nbsp; ✅ ondersteund &nbsp;•&nbsp; 🟡 gedeeltelijk &nbsp;•&nbsp; 💰 alleen in betaald abonnement &nbsp;•&nbsp; ❌ niet ondersteund

<sub>\* Slaapfasen, HRV en bloedglucose worden geïmporteerd vanaf je horloge, telefoon of meter. rj-sparky-fitness slaat ze op, analyseert ze en zet ze in grafieken, maar meet ze niet zelf.</sub>

> **Deze tabel is geschreven door het project dat wordt vergeleken, dus lees hem ook zo.** Gecontroleerd op 14 aug 2026 aan de hand van officiële documentatie, repositories en storevermeldingen; een deel ervan is al verouderd. Als een cel onjuist of oneerlijk is tegenover een ander project, [open dan een issue](https://github.com/Planeshiffhter/rj-sparky-fitness/issues) — correcties waardoor rj-sparky-fitness er _slechter_ uitziet, zijn net zo welkom.

**[Bekijk de volledige vergelijking →](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)** — 17 apps in de categorieën zelf-gehost, voeding, specialistisch en apparaat-ecosystemen, plus waar elk ervan beter is dan wij.

## Integraties met gezondheidsplatforms, apparaten en gegevensbronnen

rj-sparky-fitness integreert met externe platforms, wearables en referentiedatabases op het gebied van gezondheid, voeding en fitness:

### Wearables en gezondheidsplatforms

- **Apple Health** (iOS)
- **Google Health Connect** (Android)
- **Google Health API**
- **Garmin Connect**
- **Fitbit**
- **Polar Flow**
- **Oura**
- **Withings**
- **COROS**
- **Amazfit / Zepp** (experimenteel, via ZeppBridge)

### Workouts en activiteiten bijhouden

- **Strava** (gedeeltelijk getest)
- **Hevy**
- **Liftosaur**
- **Intervals.icu**

### Databases voor voeding en levensmiddelen

Dertien aanbieders zijn beschikbaar in de app: de databases hieronder (behalve Nutritionix), plus Mealie en Tandoor onder Receptbeheerders.

- **Open Food Facts**
- **USDA FoodData Central**
- **CookTool** (referentie-ingrediënten van de USDA)
- **NutrientGraph** (meertalige grafendatabase met datasets van de USDA en het Franse CIQUAL)
- **food-info.org** (paneel voor voedingssamenstelling)
- **FatSecret**
- **Nutritionix** (verouderd; nog doorzoekbaar waar al een actieve Nutritionix-aanbieder is ingesteld, niet meegeteld in de 13)
- **Swiss Food Database**
- **Canadian Nutrient File (Health Canada)**
- **Swedish Food Agency (Livsmedelsverket)**
- **Norish**
- **Yazio** (gebruikt een onofficiële API)

### Receptbeheerders

- **Mealie**
- **Tandoor**

### Oefeningenbibliotheken

- **Free Exercise DB** (GitHub)
- **Wger**

### Supplementen en micronutriënten

- **NIH Dietary Supplement Label Database**

### Routes en weer

- **Valhalla** (hoogte- en routeanalyse)
- **Open-Meteo** (historisch weer en weersverwachting)

Integraties synchroniseren automatisch activiteitsgegevens zoals stappen, trainingen en slaap, samen met gezondheidsmetingen zoals gewicht en lichaamsmaten, naar je SparkyFitness-server.

## Optionele AI-functies (bèta)

SparkyAI biedt een conversationele interface om gegevens te registreren en je voortgang te bekijken.

- Registreer voeding, training, lichaamswaarden en stappen via chat
- Upload foto's van eten om maaltijden automatisch te registreren
- Bewaart de gespreksgeschiedenis voor vervolgvragen

### Ondersteunde AI-providers (BYOK en lokaal)

- **Lokaal en zelf gehost**: Ollama, OpenAI-compatibel (LocalAI, vLLM, LM Studio)
- **Cloudproviders**: OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, Mistral, xAI (Grok), Perplexity

Let op: AI-functies zijn volledig optioneel.

## Installatie

Kies een van de twee manieren om rj-sparky-fitness te draaien:

### 1. Zelf-gehost

Zet binnen enkele minuten een SparkyFitness-server op met Docker Compose:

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

_Let op: bezoek de [documentatiesite](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs) voor alle configuratieopties, reverse proxies en alternatieve installatiemethoden._

### 2. Cloud (voor niet-technische gebruikers)

Als je geen technische gebruiker bent en rj-sparky-fitness liever niet op je eigen server draait, kun je een gehoste instantie in de cloud uitrollen via een van de volgende aanbieders.

<a href="https://www.pikapods.com/pods?run=sparkyfitness">
  <img src="https://www.pikapods.com/static/run-button.svg" height="70" width="150" alt="Draaien op PikaPods">
</a>
<br>
<a href="https://zenith.hosting/host/sparkyfitness?ref=gh">
  <img src="https://cdn.zenith.hosting/buttons/deploy-with-zenith.svg" height="70" width="150" alt="Uitrollen met Zenith">
</a>

> **Let op:** dit zijn onafhankelijke diensten van derden. We raden je aan de functies van elke aanbieder te verkennen om te bepalen welke het best bij je behoeften past.

## 🎥 Videotutorial

[![Bekijk de video](https://img.youtube.com/vi/B13IiL2DeQc/maxresdefault.jpg)](https://www.youtube.com/watch?v=B13IiL2DeQc)

Korte tutorial van 2 minuten die laat zien hoe je rj-sparky-fitness installeert (zelf-gehoste fitnesstracker).

## Documentatie

Bezoek onze [documentatiesite](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs) voor volledige installatiehandleidingen, configuratieopties en ontwikkelaarsdocumentatie.

### Snelle links

- **[Installatiehandleiding](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/docker-compose.md)** - Uitrol en configuraties
- **[Interactieve .env-generator](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/env-generator.md)** - Client-side bouwer voor de `.env`-configuratie
- **[Overzicht van functies](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/index.md)** - Volledige documentatie van de functies
- **[Ontwikkelworkflow](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/developer/getting-started.md)** - Ontwikkelaarshandleiding en bijdrageproces
- **[Info over de iOS-app](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Apple-Health-Integration)** en **[Info over de Android-app](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Android-Mobile-App)**

### Hulp nodig?

- Plaats een bericht in de GitHub-issues of -discussies.
- Voor een sneller antwoord en hulp van andere communityleden: **[word lid van onze Discord](https://github.com/Planeshiffhter/rj-sparky-fitness/discussions)**

## Stergeschiedenis

## Vertalingen

**[Vertalingen op Weblate](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/SparkyFitnessFrontend/public/locales)**

## Activiteit in de repository

## Bijdragers

<a href="https://github.com/Planeshiffhter/rj-sparky-fitness/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=Planeshiffhter/rj-sparky-fitness" width="100%" alt="Bijdragers aan rj-sparky-fitness"/>
</a>

## ⚠️ Bekende problemen / bètafuncties ⚠️

rj-sparky-fitness wordt actief ontwikkeld.
Tussen releases kunnen ingrijpende wijzigingen optreden.

- Automatisch bijwerken van containers wordt afgeraden
- Lees altijd de release notes voordat je upgradet

De volgende functies zijn momenteel in bèta en zijn mogelijk niet grondig getest. Houd rekening met mogelijke bugs of onvolledige functionaliteit:

- AI-chatbot
- Toegang voor familie en vrienden
- API-documentatie

_Dit is een vertaling van de Engelse README. Als er iets afwijkt, is de [Engelse versie](../../README.md) leidend._
