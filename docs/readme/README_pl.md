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
  <b>Polski</b> ·
  <a href="README_ar.md">العربية</a> ·
  <a href="README_fa.md">فارسی</a> ·
  <a href="README_tr.md">Türkçe</a> ·
  <a href="README_vi.md">Tiếng Việt</a> ·
  <a href="README_id.md">Bahasa Indonesia</a>
</p>

# rj-sparky-fitness

Samodzielnie hostowana, stawiająca na prywatność alternatywa dla MyFitnessPal, Flo, Hevy, Shotsy i innych. Śledź odżywianie, ćwiczenia, pomiary ciała i dane zdrowotne, zachowując pełną kontrolę nad swoimi danymi.
<img width="5120" height="2880" alt="obraz" src="https://github.com/user-attachments/assets/d8b09f48-cb4d-41a6-b678-ac93e551f257" />

rj-sparky-fitness to samodzielnie hostowana platforma do śledzenia aktywności fizycznej, na którą składają się:

- Serwer backendowy (API + przechowywanie danych)
- Frontend dostępny w przeglądarce
- Natywne aplikacje mobilne na iOS i Androida
- Aplikacje towarzyszące na Apple Watch i Wear OS

Przechowuje dane zdrowotne i zarządza nimi na infrastrukturze, którą kontrolujesz, bez polegania na usługach firm trzecich.

## Home Assistant

Pokazuj dzisiejsze kalorie, makroskładniki, treningi i więcej w [Home Assistant](https://www.home-assistant.io/) oraz zapisuj wodę, leki, mycie zębów i wagę z poziomu automatyzacji. Potrzebny jest działający serwer rj-sparky-fitness i klucz API. Zobacz [przewodnik konfiguracji](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/home-assistant.md).

## Główne funkcje

- Śledzenie odżywiania, ćwiczeń, nawodnienia, snu, postu, nastroju i pomiarów ciała
- Wyznaczanie celów i codzienne podsumowania
- [Aplikacje na Apple Watch i Wear OS](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/mobile-app/watch-apps.md): cele, woda, waga, post, leki, treningi i komplikacje tarczy zegarka
- Interaktywne wykresy i raporty długoterminowe
- Wiele profili użytkowników i dostęp dla rodziny
- Jasny i ciemny motyw
- OIDC, TOTP, Passkey, MFA itd.

## Jak rj-sparky-fitness wypada na tle innych

**rj-sparky-fitness jest source-available, a nie open source** — [licencja](../../LICENSE) jest niekomercyjna i wymaga zgody na użycie komercyjne.

Większość aplikacji robi jedną rzecz. Jedna dobra aplikacja do odżywiania kosztuje 40–100 USD rocznie; pokrycie wszystkiego, co oferuje rj-sparky-fitness, oznacza trzy lub cztery subskrypcje na osobę, a i tak bez jednego wspólnego raportu. rj-sparky-fitness robi to w jednej aplikacji, za darmo, dla całego domu.

<sub>Ceny katalogowe w USA, 14 sie 2026. [Pełne zestawienie kosztów →](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)</sub>

|                                                                     | **rj-sparky-fitness** | wger | MyFitnessPal | Cronometer | Hevy | Zero | Flo | Garmin Connect | Google Health |
| ------------------------------------------------------------------- | :-------------------: | :--: | :----------: | :--------: | :--: | :--: | :-: | :------------: | :-----------: |
| Samodzielny hosting, Twoje dane pozostają Twoje                     |          ⭐           |  ✅  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |
| Bez subskrypcji, bez reklam                                         |          ✅           |  ✅  |      ❌      |     🟡     |  🟡  |  ❌  | ❌  |       ✅       |      🟡       |
| Odżywianie, siła, sen, post, cykl i leki w jednym miejscu\*         |          ⭐           |  🟡  |      🟡      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| Pełna historia i raporty z dowolnego zakresu dat                    |      ✅ za darmo      |  🟡  |      💰      |     💰     |  💰  |  💰  | 💰  |       ✅       |      💰       |
| Synchronizacja z urządzeniami ubieralnymi i platformami zdrowotnymi |      ✅ 8+ usług      |  ❌  |      ✅      |     ⭐     |  ✅  |  🟡  | 🟡  |       🟡       |      ✅       |
| Udostępnianie rodzinie ze szczegółowymi uprawnieniami               |    ⭐ 7 uprawnień     |  ❌  |      ❌      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| Import CSV i darmowy eksport danych                                 |          ✅           |  🟡  |      💰      |     ✅     |  ✅  |  🟡  | 🟡  |       🟡       |      ❌       |
| Serwer MCP + własny LLM                                             |          ⭐           |  🟡  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |

⭐ wyróżnienie &nbsp;•&nbsp; ✅ obsługiwane &nbsp;•&nbsp; 🟡 częściowo &nbsp;•&nbsp; 💰 tylko w płatnym planie &nbsp;•&nbsp; ❌ nieobsługiwane

<sub>\* Fazy snu, HRV i poziom glukozy we krwi są importowane z zegarka, telefonu lub glukometru. rj-sparky-fitness je przechowuje, analizuje i przedstawia na wykresach, ale sam ich nie mierzy.</sub>

> **Tę tabelę napisał projekt, który jest w niej porównywany, więc tak ją czytaj.** Sprawdzono 14 sie 2026 na podstawie oficjalnej dokumentacji, repozytoriów i opisów w sklepach; część informacji jest już nieaktualna. Jeśli jakaś komórka jest błędna lub niesprawiedliwa wobec innego projektu, [zgłoś issue](https://github.com/Planeshiffhter/rj-sparky-fitness/issues) — poprawki, przez które rj-sparky-fitness wypada _gorzej_, są równie mile widziane.

**[Zobacz pełne porównanie →](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)** — 17 aplikacji z kategorii samodzielnie hostowanych, żywieniowych, specjalistycznych i ekosystemów urządzeń, wraz z tym, w czym każda z nich nas przewyższa.

## Integracje ze zdrowiem, urządzeniami i danymi

rj-sparky-fitness integruje się z zewnętrznymi platformami, urządzeniami ubieralnymi i referencyjnymi bazami danych z zakresu zdrowia, żywienia i fitnessu:

### Urządzenia ubieralne i platformy zdrowotne

- **Apple Health** (iOS)
- **Google Health Connect** (Android)
- **Google Health API**
- **Garmin Connect**
- **Fitbit**
- **Polar Flow**
- **Oura**
- **Withings**
- **COROS**
- **Amazfit / Zepp** (eksperymentalnie, przez ZeppBridge)

### Treningi i śledzenie aktywności

- **Strava** (częściowo przetestowane)
- **Hevy**
- **Liftosaur**
- **Intervals.icu**

### Bazy danych żywności i żywienia

W aplikacji dostępnych jest trzynastu dostawców: poniższe bazy danych (z wyjątkiem Nutritionix), a także Mealie i Tandoor w sekcji Menedżery przepisów.

- **Open Food Facts**
- **USDA FoodData Central**
- **CookTool** (referencyjne składniki USDA)
- **NutrientGraph** (wielojęzyczna grafowa baza danych z zestawami danych USDA i francuskiego CIQUAL)
- **food-info.org** (panel składu żywności)
- **FatSecret**
- **Nutritionix** (przestarzały; nadal można go przeszukiwać tam, gdzie skonfigurowano już aktywnego dostawcę Nutritionix; nie wlicza się do 13)
- **Swiss Food Database**
- **Canadian Nutrient File (Health Canada)**
- **Swedish Food Agency (Livsmedelsverket)**
- **Norish**
- **Yazio** (korzysta z nieoficjalnego API)

### Menedżery przepisów

- **Mealie**
- **Tandoor**

### Biblioteki ćwiczeń

- **Free Exercise DB** (GitHub)
- **Wger**

### Suplementy i mikroelementy

- **NIH Dietary Supplement Label Database**

### Trasy i pogoda

- **Valhalla** (analiza wysokości i tras)
- **Open-Meteo** (pogoda historyczna i prognozy)

Integracje automatycznie synchronizują z Twoim serwerem rj-sparky-fitness dane o aktywności, takie jak kroki, treningi i sen, a także wskaźniki zdrowotne, takie jak waga i pomiary ciała.

## Opcjonalne funkcje AI (beta)

SparkyAI zapewnia konwersacyjny interfejs do rejestrowania danych i przeglądania postępów.

- Rejestruj jedzenie, ćwiczenia, parametry ciała i kroki przez czat
- Przesyłaj zdjęcia jedzenia, aby automatycznie rejestrować posiłki
- Zachowuje historię rozmowy na potrzeby dalszych pytań

### Obsługiwani dostawcy AI (BYOK i lokalnie)

- **Lokalnie i na własnym serwerze**: Ollama, zgodne z OpenAI (LocalAI, vLLM, LM Studio)
- **Dostawcy chmurowi**: OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, Mistral, xAI (Grok), Perplexity

Uwaga: funkcje AI są całkowicie opcjonalne.

## Instalacja

Wybierz jeden z dwóch sposobów uruchomienia rj-sparky-fitness:

### 1. Samodzielny hosting

Uruchom serwer rj-sparky-fitness w kilka minut za pomocą Docker Compose:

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

_Uwaga: pełne opcje konfiguracji, reverse proxy i alternatywne metody instalacji znajdziesz na [stronie dokumentacji](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs)._

### 2. Chmura (dla użytkowników nietechnicznych)

Jeśli nie jesteś osobą techniczną i wolisz nie uruchamiać rj-sparky-fitness na własnym serwerze, możesz wdrożyć hostowaną instancję w chmurze u jednego z poniższych dostawców.

<a href="https://www.pikapods.com/pods?run=sparkyfitness">
  <img src="https://www.pikapods.com/static/run-button.svg" height="70" width="150" alt="Uruchom na PikaPods">
</a>
<br>
<a href="https://zenith.hosting/host/sparkyfitness?ref=gh">
  <img src="https://cdn.zenith.hosting/buttons/deploy-with-zenith.svg" height="70" width="150" alt="Wdróż z Zenith">
</a>

> **Uwaga:** są to niezależne usługi firm trzecich. Zachęcamy do zapoznania się z funkcjami oferowanymi przez każdego dostawcę, aby wybrać tego, który najlepiej odpowiada Twoim potrzebom.

## 🎥 Samouczek wideo

[![Obejrzyj wideo](https://img.youtube.com/vi/B13IiL2DeQc/maxresdefault.jpg)](https://www.youtube.com/watch?v=B13IiL2DeQc)

Krótki, 2-minutowy samouczek pokazujący, jak zainstalować rj-sparky-fitness (samodzielnie hostowany tracker fitness).

## Dokumentacja

Pełne przewodniki instalacji, opcje konfiguracji i dokumentację dla programistów znajdziesz na naszej [stronie dokumentacji](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs).

### Szybkie linki

- **[Przewodnik instalacji](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/docker-compose.md)** - Wdrożenie i konfiguracja
- **[Interaktywny generator .env](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/env-generator.md)** - Kreator konfiguracji `.env` działający po stronie klienta
- **[Przegląd funkcji](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/index.md)** - Pełna dokumentacja funkcji
- **[Proces rozwoju](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/developer/getting-started.md)** - Przewodnik dla programistów i proces wnoszenia wkładu
- **[Informacje o aplikacji na iOS](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Apple-Health-Integration)** i **[Informacje o aplikacji na Androida](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Android-Mobile-App)**

### Potrzebujesz pomocy?

- Napisz w issues lub dyskusjach na GitHubie.
- Aby szybciej uzyskać odpowiedź i pomoc od innych członków społeczności, **[dołącz do naszego Discorda](https://github.com/Planeshiffhter/rj-sparky-fitness/discussions)**

## Historia gwiazdek

## Tłumaczenia

**[Tłumaczenia w Weblate](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/SparkyFitnessFrontend/public/locales)**

## Aktywność repozytorium

## Współtwórcy

<a href="https://github.com/Planeshiffhter/rj-sparky-fitness/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=Planeshiffhter/rj-sparky-fitness" width="100%" alt="Współtwórcy rj-sparky-fitness"/>
</a>

## ⚠️ Znane problemy / funkcje w wersji beta ⚠️

rj-sparky-fitness jest aktywnie rozwijany.
Między wydaniami mogą pojawiać się zmiany niekompatybilne wstecz.

- Automatyczne aktualizowanie kontenerów nie jest zalecane
- Zawsze czytaj informacje o wydaniu przed aktualizacją

Poniższe funkcje są obecnie w wersji beta i mogły nie zostać dokładnie przetestowane. Należy liczyć się z możliwymi błędami lub niepełną funkcjonalnością:

- Chatbot AI
- Dostęp dla rodziny i znajomych
- Dokumentacja API

_To jest tłumaczenie angielskiego pliku README. W razie rozbieżności obowiązuje [wersja angielska](../../README.md)._
