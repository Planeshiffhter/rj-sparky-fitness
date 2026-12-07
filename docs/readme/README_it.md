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
  <b>Italiano</b> ·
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

Un'alternativa self-hosted e incentrata sulla privacy a MyFitnessPal, Flo, Hevy, Shotsy e altro ancora. Monitora alimentazione, allenamento, misure corporee e dati sulla salute mantenendo il pieno controllo dei tuoi dati.
<img width="5120" height="2880" alt="immagine" src="https://github.com/user-attachments/assets/d8b09f48-cb4d-41a6-b678-ac93e551f257" />

rj-sparky-fitness è una piattaforma self-hosted per il monitoraggio del fitness composta da:

- Un server backend (API + archiviazione dei dati)
- Un frontend web
- App mobili native per iOS e Android
- App complementari per Apple Watch e Wear OS

Archivia e gestisce i dati sulla salute su un'infrastruttura che controlli tu, senza dipendere da servizi di terze parti.

## Home Assistant

Mostra le calorie, i macro, gli allenamenti e altro di oggi in [Home Assistant](https://www.home-assistant.io/) e registra acqua, farmaci, lavaggio dei denti e peso dalle tue automazioni. Servono un server rj-sparky-fitness in esecuzione e una chiave API. Consulta la [guida alla configurazione](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/home-assistant.md).

## Funzionalità principali

- Monitoraggio di alimentazione, allenamento, idratazione, sonno, digiuno, umore e misure corporee
- Definizione degli obiettivi e check-in giornalieri
- [App per Apple Watch e Wear OS](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/mobile-app/watch-apps.md): obiettivi, acqua, peso, digiuno, farmaci, allenamenti e complicazioni del quadrante
- Grafici interattivi e report a lungo termine
- Più profili utente e accesso per la famiglia
- Temi chiaro e scuro
- OIDC, TOTP, Passkey, MFA ecc.

## Il confronto con rj-sparky-fitness

**rj-sparky-fitness è source-available, non open source**: la [licenza](../../LICENSE) è non commerciale e richiede un'autorizzazione per l'uso commerciale.

La maggior parte delle app fa una cosa sola. Una buona app per l'alimentazione costa dai 40 ai 100 $ all'anno; coprire tutto ciò che copre rj-sparky-fitness significa tre o quattro abbonamenti, a persona, e comunque nessun report unico che li riunisca. rj-sparky-fitness fa tutto in un'unica app, gratis, per tutta la famiglia.

<sub>Prezzi di listino negli USA, 14 agosto 2026. [Dettaglio completo dei costi →](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)</sub>

|                                                                           | **rj-sparky-fitness** | wger | MyFitnessPal | Cronometer | Hevy | Zero | Flo | Garmin Connect | Google Health |
| ------------------------------------------------------------------------- | :-------------------: | :--: | :----------: | :--------: | :--: | :--: | :-: | :------------: | :-----------: |
| Self-hosted, i tuoi dati restano tuoi                                     |          ⭐           |  ✅  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |
| Nessun abbonamento, nessuna pubblicità                                    |          ✅           |  ✅  |      ❌      |     🟡     |  🟡  |  ❌  | ❌  |       ✅       |      🟡       |
| Alimentazione, forza, sonno, digiuno, ciclo e farmaci in un unico posto\* |          ⭐           |  🟡  |      🟡      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| Cronologia completa e report su intervalli di date personalizzati         |       ✅ gratis       |  🟡  |      💰      |     💰     |  💰  |  💰  | 💰  |       ✅       |      💰       |
| Sincronizzazione con wearable e piattaforme per la salute                 |  ✅ oltre 8 servizi   |  ❌  |      ✅      |     ⭐     |  ✅  |  🟡  | 🟡  |       🟡       |      ✅       |
| Condivisione familiare con permessi granulari                             |     ⭐ 7 permessi     |  ❌  |      ❌      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| Importazione CSV ed esportazione dei dati gratuita                        |          ✅           |  🟡  |      💰      |     ✅     |  ✅  |  🟡  | 🟡  |       🟡       |      ❌       |
| Server MCP + usa il tuo LLM                                               |          ⭐           |  🟡  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |

⭐ punto di forza &nbsp;•&nbsp; ✅ supportato &nbsp;•&nbsp; 🟡 parziale &nbsp;•&nbsp; 💰 solo nel piano a pagamento &nbsp;•&nbsp; ❌ non supportato

<sub>\* Le fasi del sonno, l'HRV e la glicemia vengono importate dal tuo orologio, telefono o glucometro. rj-sparky-fitness le archivia, le analizza e le rappresenta in grafici, ma non le misura direttamente.</sub>

> **Questa tabella è scritta dal progetto stesso che viene confrontato, quindi leggila tenendone conto.** Verificata il 14 agosto 2026 rispetto a documentazione ufficiale, repository e schede degli store; una parte è già superata. Se una cella è sbagliata o ingiusta verso un altro progetto, [apri una issue](https://github.com/Planeshiffhter/rj-sparky-fitness/issues): le correzioni che fanno apparire rj-sparky-fitness _peggiore_ sono altrettanto benvenute.

**[Guarda il confronto completo →](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)**: 17 app nelle categorie self-hosted, alimentazione, specialistiche ed ecosistemi di dispositivi, oltre ai punti in cui ognuna di esse ci batte.

## Integrazioni con salute, dispositivi e dati

rj-sparky-fitness si integra con piattaforme esterne, dispositivi indossabili e database di riferimento per salute, nutrizione e fitness:

### Dispositivi indossabili e piattaforme per la salute

- **Apple Health** (iOS)
- **Google Health Connect** (Android)
- **Google Health API**
- **Garmin Connect**
- **Fitbit**
- **Polar Flow**
- **Oura**
- **Withings**
- **COROS**
- **Amazfit / Zepp** (sperimentale, tramite ZeppBridge)

### Allenamenti e monitoraggio dell'attività

- **Strava** (testato parzialmente)
- **Hevy**
- **Liftosaur**
- **Intervals.icu**

### Database di alimenti e nutrizione

Nell'app sono disponibili tredici provider: i database qui sotto (tranne Nutritionix), più Mealie e Tandoor tra i gestori di ricette.

- **Open Food Facts**
- **USDA FoodData Central**
- **CookTool** (ingredienti di riferimento USDA)
- **NutrientGraph** (database a grafo multilingue con i dataset USDA e del CIQUAL francese)
- **food-info.org** (pannello di composizione degli alimenti)
- **FatSecret**
- **Nutritionix** (obsoleto; ancora ricercabile dove è già configurato un provider Nutritionix attivo, non incluso nei 13)
- **Swiss Food Database**
- **Canadian Nutrient File (Health Canada)**
- **Swedish Food Agency (Livsmedelsverket)**
- **Norish**
- **Yazio** (usa un'API non ufficiale)

### Gestori di ricette

- **Mealie**
- **Tandoor**

### Librerie di esercizi

- **Free Exercise DB** (GitHub)
- **Wger**

### Integratori e micronutrienti

- **NIH Dietary Supplement Label Database**

### Percorsi e meteo

- **Valhalla** (analisi di altitudine e percorsi)
- **Open-Meteo** (meteo storico e previsioni)

Le integrazioni sincronizzano automaticamente sul tuo server rj-sparky-fitness i dati di attività come passi, allenamenti e sonno, insieme a parametri di salute come il peso e le misure corporee.

## Funzionalità IA opzionali (beta)

SparkyAI offre un'interfaccia conversazionale per registrare i dati e controllare i progressi.

- Registra cibo, allenamenti, dati corporei e passi tramite chat
- Carica foto del cibo per registrare automaticamente i pasti
- Conserva la cronologia della conversazione per i messaggi successivi

### Provider IA supportati (BYOK e locali)

- **Locali e self-hosted**: Ollama, compatibili con OpenAI (LocalAI, vLLM, LM Studio)
- **Provider cloud**: OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, Mistral, xAI (Grok), Perplexity

Nota: le funzionalità IA sono del tutto facoltative.

## Installazione

Scegli uno dei due modi per eseguire rj-sparky-fitness:

### 1. Self-hosted

Avvia un server rj-sparky-fitness in pochi minuti con Docker Compose:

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

_Nota: per tutte le opzioni di configurazione, i reverse proxy e i metodi di installazione alternativi, visita il [sito della documentazione](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs)._

### 2. Cloud (per utenti non tecnici)

Se non sei un utente tecnico e preferisci non eseguire rj-sparky-fitness sul tuo server, puoi distribuire un'istanza ospitata nel cloud con uno dei seguenti provider.

<a href="https://www.pikapods.com/pods?run=sparkyfitness">
  <img src="https://www.pikapods.com/static/run-button.svg" height="70" width="150" alt="Esegui su PikaPods">
</a>
<br>
<a href="https://zenith.hosting/host/sparkyfitness?ref=gh">
  <img src="https://cdn.zenith.hosting/buttons/deploy-with-zenith.svg" height="70" width="150" alt="Distribuisci con Zenith">
</a>

> **Nota:** si tratta di servizi di terze parti indipendenti. Ti invitiamo a esplorare le funzionalità offerte da ciascun provider per individuare quello più adatto alle tue esigenze.

## 🎥 Video tutorial

[![Guarda il video](https://img.youtube.com/vi/B13IiL2DeQc/maxresdefault.jpg)](https://www.youtube.com/watch?v=B13IiL2DeQc)

Breve tutorial di 2 minuti che mostra come installare rj-sparky-fitness (fitness tracker self-hosted).

## Documentazione

Per guide di installazione complete, opzioni di configurazione e documentazione per sviluppatori, visita il nostro [sito della documentazione](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs).

### Link rapidi

- **[Guida all'installazione](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/docker-compose.md)** - Distribuzione e configurazioni
- **[Generatore interattivo di .env](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/env-generator.md)** - Strumento lato client per creare la configurazione `.env`
- **[Panoramica delle funzionalità](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/index.md)** - Documentazione completa delle funzionalità
- **[Flusso di sviluppo](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/developer/getting-started.md)** - Guida per sviluppatori e processo di contribuzione
- **[Info sull'app iOS](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Apple-Health-Integration)** e **[info sull'app Android](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Android-Mobile-App)**

### Serve aiuto?

- Scrivi nelle issue o nelle discussioni su Github.
- Per una risposta più rapida e per ricevere aiuto dagli altri membri della community, **[unisciti al nostro Discord](https://github.com/Planeshiffhter/rj-sparky-fitness/discussions)**

## Cronologia delle stelle

## Traduzioni

**[Traduzioni su Weblate](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/SparkyFitnessFrontend/public/locales)**

## Attività del repository

## Contributori

<a href="https://github.com/Planeshiffhter/rj-sparky-fitness/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=Planeshiffhter/rj-sparky-fitness" width="100%" alt="Collaboratori di rj-sparky-fitness"/>
</a>

## ⚠️ Problemi noti / Funzionalità in beta ⚠️

rj-sparky-fitness è in fase di sviluppo attivo.
Tra una release e l'altra possono verificarsi modifiche incompatibili.

- L'aggiornamento automatico dei container è sconsigliato
- Leggi sempre le note di rilascio prima di aggiornare

Le seguenti funzionalità sono attualmente in beta e potrebbero non essere state testate a fondo. Aspettati possibili bug o funzionalità incomplete:

- Chatbot IA
- Accesso per famiglia e amici
- Documentazione dell'API

_Questa è una traduzione del README in inglese. In caso di differenze, fa fede la [versione inglese](../../README.md)._
