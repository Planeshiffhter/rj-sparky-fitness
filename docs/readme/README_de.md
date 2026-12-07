<p align="center">
  <a href="../../README.md">English</a> ·
  <a href="README_zh-CN.md">简体中文</a> ·
  <a href="README_zh-TW.md">繁體中文</a> ·
  <a href="README_ja.md">日本語</a> ·
  <a href="README_ko.md">한국어</a> ·
  <a href="README_hi.md">हिन्दी</a> ·
  <a href="README_th.md">ไทย</a> ·
  <a href="README_fr.md">Français</a> ·
  <b>Deutsch</b> ·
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
  <a href="README_id.md">Bahasa Indonesia</a>
</p>

# rj-sparky-fitness

Eine selbst gehostete, datenschutzorientierte Alternative zu MyFitnessPal, Flo, Hevy, Shotsy und mehr. Erfasse Ernährung, Training, Körpermaße und Gesundheitsdaten und behalte dabei die volle Kontrolle über deine Daten.
<img width="5120" height="2880" alt="Bild" src="https://github.com/user-attachments/assets/d8b09f48-cb4d-41a6-b678-ac93e551f257" />

rj-sparky-fitness ist eine selbst gehostete Fitness-Tracking-Plattform, bestehend aus:

- Einem Backend-Server (API + Datenspeicherung)
- Einem webbasierten Frontend
- Nativen Mobil-Apps für iOS und Android
- Begleit-Apps für Apple Watch und Wear OS

Sie speichert und verwaltet Gesundheitsdaten auf einer Infrastruktur, die du selbst kontrollierst, ohne auf Drittanbieterdienste angewiesen zu sein.

## Home Assistant

Zeige die heutigen Kalorien, Makros, Workouts und mehr in [Home Assistant](https://www.home-assistant.io/) an und protokolliere Wasser, Medikamente, Zähneputzen und Gewicht aus deinen Automatisierungen. Du brauchst einen laufenden SparkyFitness-Server und einen API-Schlüssel. Siehe die [Einrichtungsanleitung](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/home-assistant.md).

## Kernfunktionen

- Erfassung von Ernährung, Training, Flüssigkeitszufuhr, Schlaf, Fasten, Stimmung und Körpermaßen
- Zielsetzung und tägliche Check-ins
- [Apps für Apple Watch und Wear OS](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/mobile-app/watch-apps.md): Ziele, Wasser, Gewicht, Fasten, Medikamente, Workouts und Zifferblatt-Komplikationen
- Interaktive Diagramme und Langzeitberichte
- Mehrere Benutzerprofile und Familienzugriff
- Helles und dunkles Design
- OIDC, TOTP, Passkey, MFA usw.

## Wie sich rj-sparky-fitness im Vergleich schlägt

**rj-sparky-fitness ist Source-Available, nicht Open Source** — die [Lizenz](../../LICENSE) ist nicht kommerziell und eine kommerzielle Nutzung erfordert eine Genehmigung.

Die meisten Apps können nur eine Sache. Eine gute Ernährungs-App kostet 40–100 $ pro Jahr; um alles abzudecken, was rj-sparky-fitness abdeckt, braucht man drei oder vier Abos, pro Person, und trotzdem keinen gemeinsamen Bericht über alle hinweg. rj-sparky-fitness erledigt das in einer einzigen App, kostenlos, für den ganzen Haushalt.

<sub>US-Listenpreise, 14. Aug. 2026. [Vollständige Kostenaufstellung →](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)</sub>

|                                                                                 | **rj-sparky-fitness** | wger | MyFitnessPal | Cronometer | Hevy | Zero | Flo | Garmin Connect | Google Health |
| ------------------------------------------------------------------------------- | :-------------------: | :--: | :----------: | :--------: | :--: | :--: | :-: | :------------: | :-----------: |
| Selbst gehostet, deine Daten bleiben deine                                      |          ⭐           |  ✅  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |
| Kein Abo, keine Werbung                                                         |          ✅           |  ✅  |      ❌      |     🟡     |  🟡  |  ❌  | ❌  |       ✅       |      🟡       |
| Ernährung, Krafttraining, Schlaf, Fasten, Zyklus und Medikamente an einem Ort\* |          ⭐           |  🟡  |      🟡      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| Vollständiger Verlauf und Berichte mit eigenem Zeitraum                         |     ✅ kostenlos      |  🟡  |      💰      |     💰     |  💰  |  💰  | 💰  |       ✅       |      💰       |
| Synchronisierung mit Wearables und Gesundheitsplattformen                       |     ✅ 8+ Dienste     |  ❌  |      ✅      |     ⭐     |  ✅  |  🟡  | 🟡  |       🟡       |      ✅       |
| Familienfreigabe mit detaillierten Berechtigungen                               |  ⭐ 7 Berechtigungen  |  ❌  |      ❌      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| CSV-Import und kostenloser Datenexport                                          |          ✅           |  🟡  |      💰      |     ✅     |  ✅  |  🟡  | 🟡  |       🟡       |      ❌       |
| MCP-Server + eigenes LLM nutzbar                                                |          ⭐           |  🟡  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |

⭐ herausragend &nbsp;•&nbsp; ✅ unterstützt &nbsp;•&nbsp; 🟡 teilweise &nbsp;•&nbsp; 💰 nur in kostenpflichtiger Version &nbsp;•&nbsp; ❌ nicht unterstützt

<sub>\* Schlafphasen, HRV und Blutzucker werden von deiner Uhr, deinem Smartphone oder Messgerät importiert. rj-sparky-fitness speichert, analysiert und visualisiert sie, misst sie aber nicht selbst.</sub>

> **Diese Tabelle stammt vom verglichenen Projekt selbst, lies sie also entsprechend.** Geprüft am 14. Aug. 2026 anhand offizieller Dokumentationen, Repositories und Store-Einträge; manches davon ist bereits veraltet. Wenn eine Zelle falsch oder einem anderen Projekt gegenüber unfair ist, [eröffne ein Issue](https://github.com/Planeshiffhter/rj-sparky-fitness/issues) — Korrekturen, durch die rj-sparky-fitness _schlechter_ dasteht, sind genauso willkommen.

**[Zum vollständigen Vergleich →](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)** — 17 Apps aus den Kategorien selbst gehostet, Ernährung, Spezial-Apps und Geräte-Ökosysteme, und wo jede von ihnen uns überlegen ist.

## Gesundheits-, Geräte- und Datenintegrationen

rj-sparky-fitness lässt sich mit externen Plattformen, Wearables und Referenzdatenbanken aus den Bereichen Gesundheit, Ernährung und Fitness verbinden:

### Wearables und Gesundheitsplattformen

- **Apple Health** (iOS)
- **Google Health Connect** (Android)
- **Google Health API**
- **Garmin Connect**
- **Fitbit**
- **Polar Flow**
- **Oura**
- **Withings**
- **COROS**
- **Amazfit / Zepp** (experimentell, über ZeppBridge)

### Workouts und Aktivitätstracking

- **Strava** (teilweise getestet)
- **Hevy**
- **Liftosaur**
- **Intervals.icu**

### Lebensmittel- und Nährwertdatenbanken

Dreizehn Anbieter stehen in der App zur Verfügung: die Datenbanken unten (außer Nutritionix) sowie Mealie und Tandoor unter Rezeptverwaltung.

- **Open Food Facts**
- **USDA FoodData Central**
- **CookTool** (USDA-Referenzzutaten)
- **NutrientGraph** (mehrsprachige Graphdatenbank mit Datensätzen von USDA und dem französischen CIQUAL)
- **food-info.org** (Panel zur Lebensmittelzusammensetzung)
- **FatSecret**
- **Nutritionix** (veraltet; durchsuchbar, wo bereits ein aktiver Nutritionix-Anbieter eingerichtet ist; nicht in den 13 enthalten)
- **Swiss Food Database**
- **Canadian Nutrient File (Health Canada)**
- **Swedish Food Agency (Livsmedelsverket)**
- **Norish**
- **Yazio** (nutzt eine inoffizielle API)

### Rezeptverwaltung

- **Mealie**
- **Tandoor**

### Übungsbibliotheken

- **Free Exercise DB** (GitHub)
- **Wger**

### Nahrungsergänzungsmittel und Mikronährstoffe

- **NIH Dietary Supplement Label Database**

### Routen und Wetter

- **Valhalla** (Höhen- und Routenanalyse)
- **Open-Meteo** (historisches Wetter und Vorhersagen)

Integrationen synchronisieren Aktivitätsdaten wie Schritte, Workouts und Schlaf sowie Gesundheitswerte wie Gewicht und Körpermaße automatisch mit deinem SparkyFitness-Server.

## Optionale KI-Funktionen (Beta)

SparkyAI bietet eine Chat-Oberfläche, um Daten zu erfassen und Fortschritte zu überprüfen.

- Mahlzeiten, Training, Körperwerte und Schritte per Chat erfassen
- Fotos von Mahlzeiten hochladen, um sie automatisch zu protokollieren
- Speichert den Gesprächsverlauf für Rückfragen

### Unterstützte KI-Anbieter (BYOK und lokal)

- **Lokal und selbst gehostet**: Ollama, OpenAI-kompatibel (LocalAI, vLLM, LM Studio)
- **Cloud-Anbieter**: OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, Mistral, xAI (Grok), Perplexity

Hinweis: Die KI-Funktionen sind vollständig optional.

## Installation

Wähle eine der beiden Möglichkeiten, rj-sparky-fitness zu betreiben:

### 1. Selbst gehostet

Bring einen SparkyFitness-Server in wenigen Minuten mit Docker Compose zum Laufen:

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

_Hinweis: Alle Konfigurationsoptionen, Reverse Proxies und alternative Installationsmethoden findest du auf der [Dokumentationsseite](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs)._

### 2. Cloud (für technisch weniger versierte Nutzer)

Wenn du technisch nicht versiert bist und rj-sparky-fitness nicht auf deinem eigenen Server betreiben möchtest, kannst du über einen der folgenden Anbieter eine gehostete Instanz in der Cloud bereitstellen.

<a href="https://www.pikapods.com/pods?run=sparkyfitness">
  <img src="https://www.pikapods.com/static/run-button.svg" height="70" width="150" alt="Auf PikaPods starten">
</a>
<br>
<a href="https://zenith.hosting/host/sparkyfitness?ref=gh">
  <img src="https://cdn.zenith.hosting/buttons/deploy-with-zenith.svg" height="70" width="150" alt="Mit Zenith bereitstellen">
</a>

> **Hinweis:** Dies sind unabhängige Drittanbieterdienste. Wir empfehlen dir, die Funktionen der einzelnen Anbieter zu vergleichen, um den für deine Bedürfnisse am besten geeigneten zu finden.

## 🎥 Video-Tutorial

[![Video ansehen](https://img.youtube.com/vi/B13IiL2DeQc/maxresdefault.jpg)](https://www.youtube.com/watch?v=B13IiL2DeQc)

Kurzes 2-Minuten-Tutorial, das zeigt, wie man rj-sparky-fitness (selbst gehosteter Fitness-Tracker) installiert.

## Dokumentation

Vollständige Installationsanleitungen, Konfigurationsoptionen und Entwicklerdokumentation findest du auf unserer [Dokumentationsseite](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs).

### Schnellzugriff

- **[Installationsanleitung](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/docker-compose.md)** - Bereitstellung und Konfiguration
- **[Interaktiver .env-Generator](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/env-generator.md)** - Clientseitiger Konfigurator für die `.env`
- **[Funktionsübersicht](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/index.md)** - Vollständige Dokumentation der Funktionen
- **[Entwicklungs-Workflow](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/developer/getting-started.md)** - Entwicklerhandbuch und Beitragsprozess
- **[Infos zur iOS-App](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Apple-Health-Integration)** und **[Infos zur Android-App](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Android-Mobile-App)**

### Brauchst du Hilfe?

- Schreibe in die GitHub-Issues oder -Diskussionen.
- Für schnellere Antworten und Hilfe von anderen Community-Mitgliedern **[tritt unserem Discord bei](https://github.com/Planeshiffhter/rj-sparky-fitness/discussions)**

## Sterne-Verlauf

## Übersetzungen

**[Übersetzungen auf Weblate](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/SparkyFitnessFrontend/public/locales)**

## Repository-Aktivität

## Mitwirkende

<a href="https://github.com/Planeshiffhter/rj-sparky-fitness/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=Planeshiffhter/rj-sparky-fitness" width="100%" alt="Mitwirkende an rj-sparky-fitness"/>
</a>

## ⚠️ Bekannte Probleme / Beta-Funktionen ⚠️

rj-sparky-fitness befindet sich in aktiver Entwicklung.
Zwischen Releases kann es zu inkompatiblen Änderungen kommen.

- Automatische Container-Updates werden nicht empfohlen
- Lies vor einem Upgrade immer die Release Notes

Die folgenden Funktionen befinden sich derzeit in der Beta-Phase und wurden möglicherweise nicht gründlich getestet. Rechne mit möglichen Fehlern oder unvollständiger Funktionalität:

- KI-Chatbot
- Zugriff für Familie und Freunde
- API-Dokumentation

_Dies ist eine Übersetzung der englischen README. Bei Abweichungen ist die [englische Version](../../README.md) maßgeblich._
