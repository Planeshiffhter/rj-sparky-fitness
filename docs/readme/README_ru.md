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
  <b>Русский</b> ·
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

Самостоятельно размещаемая альтернатива MyFitnessPal, Flo, Hevy, Shotsy и другим приложениям, в основе которой — конфиденциальность. Отслеживайте питание, тренировки, параметры тела и данные о здоровье, полностью сохраняя контроль над своими данными.
<img width="5120" height="2880" alt="изображение" src="https://github.com/user-attachments/assets/d8b09f48-cb4d-41a6-b678-ac93e551f257" />

rj-sparky-fitness — это самостоятельно размещаемая платформа для фитнес-трекинга, которая состоит из:

- Серверной части (API + хранилище данных)
- Веб-интерфейса
- Нативных мобильных приложений для iOS и Android
- Приложений-компаньонов для Apple Watch и Wear OS

Она хранит данные о здоровье и управляет ими на инфраструктуре, которую контролируете вы, не полагаясь на сторонние сервисы.

## Home Assistant

Показывайте сегодняшние калории, БЖУ, тренировки и многое другое в [Home Assistant](https://www.home-assistant.io/) и записывайте воду, лекарства, чистку зубов и вес из своих автоматизаций. Нужны работающий сервер rj-sparky-fitness и ключ API. См. [руководство по настройке](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/home-assistant.md).

## Основные возможности

- Учёт питания, тренировок, потребления воды, сна, голодания, настроения и замеров тела
- Постановка целей и ежедневные отметки
- [Приложения для Apple Watch и Wear OS](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/mobile-app/watch-apps.md): цели, вода, вес, голодание, лекарства, тренировки и усложнения циферблата
- Интерактивные графики и долгосрочные отчёты
- Несколько профилей пользователей и семейный доступ
- Светлая и тёмная темы
- OIDC, TOTP, Passkey, MFA и т. д.

## Сравнение rj-sparky-fitness с другими приложениями

**rj-sparky-fitness — проект с доступным исходным кодом, но не open source**: [лицензия](../../LICENSE) некоммерческая, для коммерческого использования требуется разрешение.

Большинство приложений умеют что-то одно. Одно хорошее приложение для учёта питания стоит 40–100 $ в год; чтобы покрыть всё, что умеет rj-sparky-fitness, понадобится три-четыре подписки на каждого человека — и всё равно не будет единого отчёта по всем данным. rj-sparky-fitness делает всё это в одном приложении, бесплатно, для всей семьи.

<sub>Цены в США, 14 августа 2026 г. [Полная разбивка стоимости →](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)</sub>

|                                                                               | **rj-sparky-fitness** | wger | MyFitnessPal | Cronometer | Hevy | Zero | Flo | Garmin Connect | Google Health |
| ----------------------------------------------------------------------------- | :-------------------: | :--: | :----------: | :--------: | :--: | :--: | :-: | :------------: | :-----------: |
| Самостоятельное размещение, ваши данные остаются вашими                       |          ⭐           |  ✅  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |
| Без подписки и рекламы                                                        |          ✅           |  ✅  |      ❌      |     🟡     |  🟡  |  ❌  | ❌  |       ✅       |      🟡       |
| Питание, силовые тренировки, сон, голодание, цикл и лекарства в одном месте\* |          ⭐           |  🟡  |      🟡      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| Полная история и отчёты за произвольный период                                |     ✅ бесплатно      |  🟡  |      💰      |     💰     |  💰  |  💰  | 💰  |       ✅       |      💰       |
| Синхронизация с носимыми устройствами и платформами здоровья                  |    ✅ 8+ сервисов     |  ❌  |      ✅      |     ⭐     |  ✅  |  🟡  | 🟡  |       🟡       |      ✅       |
| Семейный доступ с детальными разрешениями                                     |    ⭐ 7 разрешений    |  ❌  |      ❌      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| Импорт CSV и бесплатный экспорт данных                                        |          ✅           |  🟡  |      💰      |     ✅     |  ✅  |  🟡  | 🟡  |       🟡       |      ❌       |
| MCP-сервер + собственная LLM                                                  |          ⭐           |  🟡  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |

⭐ выделяется &nbsp;•&nbsp; ✅ поддерживается &nbsp;•&nbsp; 🟡 частично &nbsp;•&nbsp; 💰 только в платном тарифе &nbsp;•&nbsp; ❌ не поддерживается

<sub>\* Фазы сна, ВСР и уровень глюкозы в крови импортируются с ваших часов, телефона или глюкометра. rj-sparky-fitness хранит, анализирует и визуализирует эти данные, но не измеряет их сам.</sub>

> **Эту таблицу составил сам сравниваемый проект, так что читайте её с этой поправкой.** Проверено 14 августа 2026 г. по официальной документации, репозиториям и страницам в магазинах приложений; часть данных уже устарела. Если какая-то ячейка неверна или несправедлива по отношению к другому проекту, [создайте issue](https://github.com/Planeshiffhter/rj-sparky-fitness/issues) — исправления, после которых rj-sparky-fitness выглядит _хуже_, приветствуются ничуть не меньше.

**[Смотреть полное сравнение →](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)** — 17 приложений в категориях «самостоятельное размещение», «питание», «специализированные» и «экосистемы устройств», а также то, в чём каждое из них нас превосходит.

## Интеграции со службами здоровья, устройствами и источниками данных

rj-sparky-fitness интегрируется с внешними платформами, носимыми устройствами и справочными базами данных в области здоровья, питания и фитнеса:

### Носимые устройства и платформы здоровья

- **Apple Health** (iOS)
- **Google Health Connect** (Android)
- **Google Health API**
- **Garmin Connect**
- **Fitbit**
- **Polar Flow**
- **Oura**
- **Withings**
- **COROS**
- **Amazfit / Zepp** (экспериментально, через ZeppBridge)

### Тренировки и отслеживание активности

- **Strava** (частично протестировано)
- **Hevy**
- **Liftosaur**
- **Intervals.icu**

### Базы данных продуктов и питания

В приложении доступны тринадцать провайдеров: базы данных ниже (кроме Nutritionix), а также Mealie и Tandoor из раздела менеджеров рецептов.

- **Open Food Facts**
- **USDA FoodData Central**
- **CookTool** (эталонные ингредиенты USDA)
- **NutrientGraph** (многоязычная графовая база данных с наборами данных USDA и французской CIQUAL)
- **food-info.org** (панель состава продуктов)
- **FatSecret**
- **Nutritionix** (устаревший; поиск по нему работает там, где уже настроен активный провайдер Nutritionix; в число 13 не входит)
- **Swiss Food Database**
- **Canadian Nutrient File (Health Canada)**
- **Swedish Food Agency (Livsmedelsverket)**
- **Norish**
- **Yazio** (использует неофициальный API)

### Менеджеры рецептов

- **Mealie**
- **Tandoor**

### Библиотеки упражнений

- **Free Exercise DB** (GitHub)
- **Wger**

### Добавки и микронутриенты

- **NIH Dietary Supplement Label Database**

### Маршруты и погода

- **Valhalla** (анализ высот и маршрутов)
- **Open-Meteo** (архив погоды и прогнозы)

Интеграции автоматически синхронизируют с вашим сервером rj-sparky-fitness данные об активности, такие как шаги, тренировки и сон, а также показатели здоровья, например вес и замеры тела.

## Дополнительные функции ИИ (бета)

SparkyAI предоставляет диалоговый интерфейс для записи данных и просмотра прогресса.

- Записывайте питание, тренировки, параметры тела и шаги через чат
- Загружайте фотографии еды для автоматической записи приёмов пищи
- История переписки сохраняется для последующих вопросов

### Поддерживаемые ИИ-провайдеры (BYOK и локально)

- **Локальные и самостоятельно размещаемые**: Ollama, совместимые с OpenAI (LocalAI, vLLM, LM Studio)
- **Облачные провайдеры**: OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, Mistral, xAI (Grok), Perplexity

Примечание: функции ИИ полностью необязательны.

## Установка

Выберите один из двух способов запуска rj-sparky-fitness:

### 1. Самостоятельное размещение

Запустите сервер rj-sparky-fitness за несколько минут с помощью Docker Compose:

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

_Примечание: полный список параметров конфигурации, настройку обратных прокси и альтернативные способы установки смотрите на [сайте документации](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs)._

### 2. Облако (для нетехнических пользователей)

Если вы не разбираетесь в технических деталях и не хотите запускать rj-sparky-fitness на собственном сервере, вы можете развернуть размещённый экземпляр в облаке у одного из следующих провайдеров.

<a href="https://www.pikapods.com/pods?run=sparkyfitness">
  <img src="https://www.pikapods.com/static/run-button.svg" height="70" width="150" alt="Запустить на PikaPods">
</a>
<br>
<a href="https://zenith.hosting/host/sparkyfitness?ref=gh">
  <img src="https://cdn.zenith.hosting/buttons/deploy-with-zenith.svg" height="70" width="150" alt="Развернуть с Zenith">
</a>

> **Примечание:** это независимые сторонние сервисы. Рекомендуем ознакомиться с возможностями каждого провайдера, чтобы выбрать тот, который лучше всего подходит именно вам.

## 🎥 Видеоурок

[![Смотреть видео](https://img.youtube.com/vi/B13IiL2DeQc/maxresdefault.jpg)](https://www.youtube.com/watch?v=B13IiL2DeQc)

Короткий двухминутный урок о том, как установить rj-sparky-fitness (самостоятельно размещаемый фитнес-трекер).

## Документация

Полные руководства по установке, параметры конфигурации и документацию для разработчиков вы найдёте на нашем [сайте документации](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs).

### Быстрые ссылки

- **[Руководство по установке](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/docker-compose.md)** - Развёртывание и настройка
- **[Интерактивный генератор .env](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/env-generator.md)** - Конструктор конфигурации `.env`, работающий в браузере
- **[Обзор возможностей](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/index.md)** - Полная документация по функциям
- **[Процесс разработки](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/developer/getting-started.md)** - Руководство разработчика и порядок внесения вклада
- **[Информация о приложении для iOS](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Apple-Health-Integration)** и **[информация о приложении для Android](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Android-Mobile-App)**

### Нужна помощь?

- Пишите в issues или обсуждениях на Github.
- Чтобы получить ответ быстрее и помощь от других участников сообщества, **[присоединяйтесь к нашему Discord](https://github.com/Planeshiffhter/rj-sparky-fitness/discussions)**

## История звёзд

## Переводы

**[Переводы в Weblate](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/SparkyFitnessFrontend/public/locales)**

## Активность репозитория

## Участники

<a href="https://github.com/Planeshiffhter/rj-sparky-fitness/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=Planeshiffhter/rj-sparky-fitness" width="100%" alt="Участники проекта rj-sparky-fitness"/>
</a>

## ⚠️ Известные проблемы / Бета-функции ⚠️

rj-sparky-fitness находится в стадии активной разработки.
Между релизами возможны изменения, нарушающие обратную совместимость.

- Автоматическое обновление контейнеров не рекомендуется
- Всегда читайте примечания к релизу перед обновлением

Следующие функции сейчас находятся в бета-версии и могли быть недостаточно протестированы. Возможны ошибки или неполная функциональность:

- ИИ-чатбот
- Доступ для семьи и друзей
- Документация API

_Это перевод README на английском языке. В случае расхождений ориентиром служит [английская версия](../../README.md)._
