<p align="center">
  <a href="../../README.md">English</a> ·
  <a href="README_zh-CN.md">简体中文</a> ·
  <a href="README_zh-TW.md">繁體中文</a> ·
  <a href="README_ja.md">日本語</a> ·
  <a href="README_ko.md">한국어</a> ·
  <a href="README_hi.md">हिन्दी</a> ·
  <a href="README_th.md">ไทย</a> ·
  <b>Français</b> ·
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
  <a href="README_id.md">Bahasa Indonesia</a>
</p>

# rj-sparky-fitness

Une alternative auto-hébergée et respectueuse de la vie privée à MyFitnessPal, Flo, Hevy, Shotsy et bien d'autres. Suivez votre nutrition, votre activité physique, vos mesures corporelles et vos données de santé tout en gardant le contrôle total de vos données.
<img width="5120" height="2880" alt="image" src="https://github.com/user-attachments/assets/d8b09f48-cb4d-41a6-b678-ac93e551f257" />

rj-sparky-fitness est une plateforme de suivi de forme auto-hébergée composée de :

- Un serveur backend (API + stockage des données)
- Une interface web
- Des applications mobiles natives pour iOS et Android
- Des applications compagnons pour Apple Watch et Wear OS

Elle stocke et gère les données de santé sur une infrastructure que vous contrôlez, sans dépendre de services tiers.

## Home Assistant

Affichez les calories, macros, séances et plus du jour dans [Home Assistant](https://www.home-assistant.io/), et enregistrez l'eau, les médicaments, le brossage et le poids depuis vos automatisations. Il faut un serveur rj-sparky-fitness en marche et une clé API. Voir le [guide de configuration](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/home-assistant.md).

## Fonctionnalités principales

- Suivi de la nutrition, de l'exercice, de l'hydratation, du sommeil, du jeûne, de l'humeur et des mensurations
- Définition d'objectifs et bilans quotidiens
- [Applications Apple Watch et Wear OS](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/mobile-app/watch-apps.md) : objectifs, eau, poids, jeûne, médicaments, entraînements et complications de cadran
- Graphiques interactifs et rapports sur le long terme
- Plusieurs profils utilisateurs et accès familial
- Thèmes clair et sombre
- OIDC, TOTP, Passkey, MFA, etc.

## Comment se positionne rj-sparky-fitness

**rj-sparky-fitness est source-available, pas open source** — la [licence](../../LICENSE) est non commerciale et toute utilisation commerciale nécessite une autorisation.

La plupart des applications ne font qu'une seule chose. Une bonne application de nutrition coûte entre 40 $ et 100 $ par an ; couvrir tout ce que couvre rj-sparky-fitness implique trois ou quatre abonnements, par personne, sans pour autant obtenir un rapport unique qui les regroupe. rj-sparky-fitness fait tout cela dans une seule application, gratuitement, pour tout le foyer.

<sub>Prix catalogue aux États-Unis, 14 août 2026. [Détail complet des coûts →](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)</sub>

|                                                                                | **rj-sparky-fitness** | wger | MyFitnessPal | Cronometer | Hevy | Zero | Flo | Garmin Connect | Google Health |
| ------------------------------------------------------------------------------ | :-------------------: | :--: | :----------: | :--------: | :--: | :--: | :-: | :------------: | :-----------: |
| Auto-hébergé, vos données restent les vôtres                                   |          ⭐           |  ✅  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |
| Sans abonnement, sans publicité                                                |          ✅           |  ✅  |      ❌      |     🟡     |  🟡  |  ❌  | ❌  |       ✅       |      🟡       |
| Nutrition, musculation, sommeil, jeûne, cycle et médicaments au même endroit\* |          ⭐           |  🟡  |      🟡      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| Historique complet et rapports sur une période personnalisée                   |      ✅ gratuit       |  🟡  |      💰      |     💰     |  💰  |  💰  | 💰  |       ✅       |      💰       |
| Synchronisation avec objets connectés et plateformes de santé                  | ✅ plus de 8 services |  ❌  |      ✅      |     ⭐     |  ✅  |  🟡  | 🟡  |       🟡       |      ✅       |
| Partage familial avec permissions détaillées                                   |   ⭐ 7 permissions    |  ❌  |      ❌      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| Import CSV et export de données gratuit                                        |          ✅           |  🟡  |      💰      |     ✅     |  ✅  |  🟡  | 🟡  |       🟡       |      ❌       |
| Serveur MCP + votre propre LLM                                                 |          ⭐           |  🟡  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |

⭐ point fort &nbsp;•&nbsp; ✅ pris en charge &nbsp;•&nbsp; 🟡 partiel &nbsp;•&nbsp; 💰 offre payante uniquement &nbsp;•&nbsp; ❌ non pris en charge

<sub>\* Les phases de sommeil, la VFC et la glycémie sont importées depuis votre montre, votre téléphone ou votre glucomètre. rj-sparky-fitness les stocke, les analyse et les représente sous forme de graphiques, mais ne les mesure pas lui-même.</sub>

> **Ce tableau est rédigé par le projet comparé : lisez-le en gardant cela à l'esprit.** Vérifié le 14 août 2026 à partir de la documentation officielle, des dépôts et des fiches des boutiques d'applications ; certaines informations sont déjà obsolètes. Si une cellule est erronée ou injuste envers un autre projet, [ouvrez une issue](https://github.com/Planeshiffhter/rj-sparky-fitness/issues) — les corrections qui font paraître rj-sparky-fitness _moins bien_ sont tout aussi bienvenues.

**[Voir la comparaison complète →](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)** — 17 applications réparties entre les catégories auto-hébergé, nutrition, spécialisé et écosystème d'appareils, ainsi que les points sur lesquels chacune nous surpasse.

## Intégrations santé, appareils et données

rj-sparky-fitness s'intègre à des plateformes externes, des objets connectés et des bases de données de référence en santé, nutrition et fitness :

### Objets connectés et plateformes de santé

- **Apple Health** (iOS)
- **Google Health Connect** (Android)
- **Google Health API**
- **Garmin Connect**
- **Fitbit**
- **Polar Flow**
- **Oura**
- **Withings**
- **COROS**
- **Amazfit / Zepp** (expérimental, via ZeppBridge)

### Entraînements et suivi d'activité

- **Strava** (partiellement testé)
- **Hevy**
- **Liftosaur**
- **Intervals.icu**

### Bases de données alimentaires et nutritionnelles

Treize fournisseurs sont disponibles dans l'application : les bases ci-dessous (sauf Nutritionix), ainsi que Mealie et Tandoor dans Gestionnaires de recettes.

- **Open Food Facts**
- **USDA FoodData Central**
- **CookTool** (ingrédients de référence de l'USDA)
- **NutrientGraph** (base de données en graphe multilingue avec les jeux de données de l'USDA et du CIQUAL français)
- **food-info.org** (panneau de composition des aliments)
- **FatSecret**
- **Nutritionix** (ancien ; toujours consultable là où un fournisseur Nutritionix actif est déjà configuré, non compté parmi les 13)
- **Swiss Food Database**
- **Canadian Nutrient File (Health Canada)**
- **Swedish Food Agency (Livsmedelsverket)**
- **Norish**
- **Yazio** (utilise une API non officielle)

### Gestionnaires de recettes

- **Mealie**
- **Tandoor**

### Bibliothèques d'exercices

- **Free Exercise DB** (GitHub)
- **Wger**

### Compléments et micronutriments

- **NIH Dietary Supplement Label Database**

### Itinéraires et météo

- **Valhalla** (analyse d'altitude et d'itinéraire)
- **Open-Meteo** (météo historique et prévisions)

Les intégrations synchronisent automatiquement vers votre serveur rj-sparky-fitness les données d'activité, comme les pas, les entraînements et le sommeil, ainsi que les indicateurs de santé comme le poids et les mensurations.

## Fonctionnalités d'IA optionnelles (bêta)

SparkyAI offre une interface conversationnelle pour enregistrer des données et suivre vos progrès.

- Enregistrez vos repas, exercices, mesures corporelles et pas via le chat
- Envoyez des photos de vos plats pour enregistrer automatiquement vos repas
- Conserve l'historique des conversations pour les échanges suivants

### Fournisseurs d'IA pris en charge (BYOK et local)

- **Locaux et auto-hébergés** : Ollama, compatibles OpenAI (LocalAI, vLLM, LM Studio)
- **Fournisseurs cloud** : OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, Mistral, xAI (Grok), Perplexity

Remarque : les fonctionnalités d'IA sont entièrement facultatives.

## Installation

Choisissez l'une des deux façons d'exécuter rj-sparky-fitness :

### 1. Auto-hébergé

Lancez un serveur rj-sparky-fitness en quelques minutes avec Docker Compose :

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

_Remarque : pour toutes les options de configuration, les reverse proxies et les autres méthodes d'installation, consultez le [site de documentation](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs)._

### 2. Cloud (pour les utilisateurs non techniques)

Si vous n'êtes pas un utilisateur technique et préférez ne pas exécuter rj-sparky-fitness sur votre propre serveur, vous pouvez déployer une instance hébergée dans le cloud auprès de l'un des fournisseurs suivants.

<a href="https://www.pikapods.com/pods?run=sparkyfitness">
  <img src="https://www.pikapods.com/static/run-button.svg" height="70" width="150" alt="Lancer sur PikaPods">
</a>
<br>
<a href="https://zenith.hosting/host/sparkyfitness?ref=gh">
  <img src="https://cdn.zenith.hosting/buttons/deploy-with-zenith.svg" height="70" width="150" alt="Déployer avec Zenith">
</a>

> **Remarque :** il s'agit de services tiers indépendants. Nous vous encourageons à explorer les fonctionnalités proposées par chaque fournisseur afin de choisir celui qui correspond le mieux à vos besoins.

## 🎥 Tutoriel vidéo

[![Regarder la vidéo](https://img.youtube.com/vi/B13IiL2DeQc/maxresdefault.jpg)](https://www.youtube.com/watch?v=B13IiL2DeQc)

Tutoriel rapide de 2 minutes montrant comment installer rj-sparky-fitness (outil de suivi de forme auto-hébergé).

## Documentation

Pour les guides d'installation complets, les options de configuration et la documentation de développement, consultez notre [site de documentation](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs).

### Liens rapides

- **[Guide d'installation](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/docker-compose.md)** - Déploiement et configurations
- **[Générateur interactif de .env](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/env-generator.md)** - Outil de configuration du `.env` côté client
- **[Aperçu des fonctionnalités](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/index.md)** - Documentation complète des fonctionnalités
- **[Flux de développement](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/developer/getting-started.md)** - Guide du développeur et processus de contribution
- **[Infos sur l'application iOS](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Apple-Health-Integration)** et **[Infos sur l'application Android](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Android-Mobile-App)**

### Besoin d'aide ?

- Publiez dans les issues ou discussions GitHub.
- Pour une réponse plus rapide et obtenir l'aide d'autres membres de la communauté, **[rejoignez notre Discord](https://github.com/Planeshiffhter/rj-sparky-fitness/discussions)**

## Historique des étoiles

## Traductions

**[Traductions sur Weblate](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/SparkyFitnessFrontend/public/locales)**

## Activité du dépôt

## Contributeurs

<a href="https://github.com/Planeshiffhter/rj-sparky-fitness/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=Planeshiffhter/rj-sparky-fitness" width="100%" alt="Contributeurs de rj-sparky-fitness"/>
</a>

## ⚠️ Problèmes connus / Fonctionnalités bêta ⚠️

rj-sparky-fitness est en cours de développement actif.
Des changements incompatibles peuvent survenir d'une version à l'autre.

- La mise à jour automatique des conteneurs n'est pas recommandée
- Consultez toujours les notes de version avant de mettre à jour

Les fonctionnalités suivantes sont actuellement en bêta et n'ont peut-être pas été testées en profondeur. Attendez-vous à d'éventuels bugs ou à des fonctionnalités incomplètes :

- Chatbot IA
- Accès Famille et amis
- Documentation de l'API

_Ceci est une traduction du README en anglais. En cas de divergence, la [version anglaise](../../README.md) fait foi._
