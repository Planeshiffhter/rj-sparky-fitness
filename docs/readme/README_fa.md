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
  <b>فارسی</b> ·
  <a href="README_tr.md">Türkçe</a> ·
  <a href="README_vi.md">Tiếng Việt</a> ·
  <a href="README_id.md">Bahasa Indonesia</a>
</p>

# rj-sparky-fitness

جایگزینی خودمیزبان و حریم‌خصوصی‌محور برای MyFitnessPal، Flo، Hevy، Shotsy و موارد دیگر. تغذیه، ورزش، اندازه‌های بدن و داده‌های سلامت را ثبت کنید و کنترل کامل داده‌هایتان را در دست داشته باشید.
<img width="5120" height="2880" alt="تصویر" src="https://github.com/user-attachments/assets/d8b09f48-cb4d-41a6-b678-ac93e551f257" />

rj-sparky-fitness یک پلتفرم خودمیزبان برای پیگیری تناسب اندام است که از این بخش‌ها تشکیل شده:

- یک سرور بک‌اند (API + ذخیره‌سازی داده)
- یک فرانت‌اند تحت وب
- اپلیکیشن‌های موبایل بومی برای iOS و Android
- اپلیکیشن‌های همراه برای Apple Watch و Wear OS

داده‌های سلامت را روی زیرساختی که خودتان کنترل می‌کنید ذخیره و مدیریت می‌کند، بدون وابستگی به سرویس‌های شخص ثالث.

## Home Assistant

کالری، درشت‌مغذی‌ها، تمرین‌ها و موارد دیگر امروز را در [Home Assistant](https://www.home-assistant.io/) نمایش دهید و از اتوماسیون‌های خود آب، دارو، مسواک و وزن را ثبت کنید. به یک سرور rj-sparky-fitness در حال اجرا و یک کلید API نیاز دارد. [راهنمای راه‌اندازی](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/home-assistant.md) را ببینید.

## قابلیت‌های اصلی

- پیگیری تغذیه، ورزش، آب‌رسانی، خواب، روزه‌داری، حال‌وهوا و اندازه‌های بدن
- تعیین هدف و ثبت وضعیت روزانه
- [اپلیکیشن‌های Apple Watch و Wear OS](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/mobile-app/watch-apps.md): اهداف، آب، وزن، روزه‌داری، داروها، تمرین‌ها و کامپلیکیشن‌های صفحهٔ ساعت
- نمودارهای تعاملی و گزارش‌های بلندمدت
- چند پروفایل کاربری و دسترسی خانوادگی
- پوسته‌های روشن و تیره
- OIDC، TOTP، Passkey، MFA و غیره.

## مقایسهٔ rj-sparky-fitness با دیگران

**rj-sparky-fitness منبع‌در‌دسترس (source-available) است، نه متن‌باز** — [مجوز](../../LICENSE) آن غیرتجاری است و استفادهٔ تجاری نیازمند اجازه است.

بیشتر اپلیکیشن‌ها فقط یک کار انجام می‌دهند. یک اپلیکیشن تغذیهٔ خوب سالانه ۴۰ تا ۱۰۰ دلار هزینه دارد؛ پوشش همهٔ آنچه rj-sparky-fitness پوشش می‌دهد یعنی سه یا چهار اشتراک برای هر نفر، و باز هم هیچ گزارش واحدی که همه را کنار هم بیاورد. rj-sparky-fitness همهٔ این‌ها را در یک اپلیکیشن، رایگان، برای کل خانواده انجام می‌دهد.

<sub>قیمت‌های فهرست‌شده در آمریکا، ۱۴ اوت ۲۰۲۶. [جزئیات کامل هزینه‌ها ←](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)</sub>

|                                                                      | **rj-sparky-fitness** | wger | MyFitnessPal | Cronometer | Hevy | Zero | Flo | Garmin Connect | Google Health |
| -------------------------------------------------------------------- | :-------------------: | :--: | :----------: | :--------: | :--: | :--: | :-: | :------------: | :-----------: |
| خودمیزبان، داده‌هایتان مال خودتان می‌ماند                            |          ⭐           |  ✅  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |
| بدون اشتراک، بدون تبلیغات                                            |          ✅           |  ✅  |      ❌      |     🟡     |  🟡  |  ❌  | ❌  |       ✅       |      🟡       |
| تغذیه، تمرین قدرتی، خواب، روزه‌داری، چرخهٔ قاعدگی و داروها در یک جا\* |          ⭐           |  🟡  |      🟡      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| تاریخچهٔ کامل و گزارش با بازهٔ زمانی دلخواه                            |       ✅ رایگان       |  🟡  |      💰      |     💰     |  💰  |  💰  | 💰  |       ✅       |      💰       |
| همگام‌سازی با پوشیدنی‌ها و پلتفرم‌های سلامت                          |   ✅ بیش از ۸ سرویس   |  ❌  |      ✅      |     ⭐     |  ✅  |  🟡  | 🟡  |       🟡       |      ✅       |
| اشتراک‌گذاری خانوادگی با مجوزهای دقیق                                |       ⭐ ۷ مجوز       |  ❌  |      ❌      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| ورود CSV و خروجی رایگان داده                                         |          ✅           |  🟡  |      💰      |     ✅     |  ✅  |  🟡  | 🟡  |       🟡       |      ❌       |
| سرور MCP + استفاده از LLM دلخواه خودتان                              |          ⭐           |  🟡  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |

⭐ برجسته &nbsp;•&nbsp; ✅ پشتیبانی می‌شود &nbsp;•&nbsp; 🟡 جزئی &nbsp;•&nbsp; 💰 فقط در طرح پولی &nbsp;•&nbsp; ❌ پشتیبانی نمی‌شود

<sub>\* مراحل خواب، HRV و قند خون از ساعت، گوشی یا دستگاه اندازه‌گیری شما وارد می‌شوند. rj-sparky-fitness آن‌ها را ذخیره، تحلیل و در نمودار نمایش می‌دهد، اما خودش آن‌ها را اندازه‌گیری نمی‌کند.</sub>

> **این جدول را همان پروژه‌ای نوشته که در آن مقایسه می‌شود، پس با همین دید آن را بخوانید.** در ۱۴ اوت ۲۰۲۶ با مستندات رسمی، مخازن و صفحات فروشگاه‌ها بررسی شده است؛ بخشی از آن همین حالا هم قدیمی شده است. اگر خانه‌ای نادرست است یا نسبت به پروژهٔ دیگری منصفانه نیست، [یک issue باز کنید](https://github.com/Planeshiffhter/rj-sparky-fitness/issues) — اصلاحاتی که rj-sparky-fitness را _بدتر_ نشان می‌دهند هم به همان اندازه خوش‌آمدند.

**[مقایسهٔ کامل را ببینید ←](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)** — ۱۷ اپلیکیشن در دسته‌های خودمیزبان، تغذیه، تخصصی و اکوسیستم دستگاه‌ها، به‌همراه جاهایی که هر کدام از ما بهترند.

## یکپارچه‌سازی با سلامت، دستگاه‌ها و منابع داده

rj-sparky-fitness با پلتفرم‌های خارجی، دستگاه‌های پوشیدنی و پایگاه‌های دادهٔ مرجع در حوزهٔ سلامت، تغذیه و تناسب اندام یکپارچه می‌شود:

### دستگاه‌های پوشیدنی و پلتفرم‌های سلامت

- **Apple Health** (iOS)
- **Google Health Connect** (Android)
- **Google Health API**
- **Garmin Connect**
- **Fitbit**
- **Polar Flow**
- **Oura**
- **Withings**
- **COROS**
- **Amazfit / Zepp** (آزمایشی، از طریق ZeppBridge)

### تمرین‌ها و ردیابی فعالیت

- **Strava** (تا حدی آزموده‌شده)
- **Hevy**
- **Liftosaur**
- **Intervals.icu**

### پایگاه‌های دادهٔ غذا و تغذیه

سیزده ارائه‌دهنده در برنامه در دسترس هستند: پایگاه‌های داده زیر (به‌جز Nutritionix) و همچنین Mealie و Tandoor در بخش مدیران دستور پخت.

- **Open Food Facts**
- **USDA FoodData Central**
- **CookTool** (مواد اولیهٔ مرجع USDA)
- **NutrientGraph** (پایگاه دادهٔ گرافی چندزبانه با مجموعه‌داده‌های USDA و CIQUAL فرانسه)
- **food-info.org** (پنل ترکیبات غذایی)
- **FatSecret**
- **Nutritionix** (قدیمی؛ در جایی که ارائه‌دهندهٔ فعال Nutritionix از قبل پیکربندی شده باشد هنوز جست‌وجو می‌کند و جزو ۱۳ مورد نیست)
- **Swiss Food Database**
- **Canadian Nutrient File (Health Canada)**
- **Swedish Food Agency (Livsmedelsverket)**
- **Norish**
- **Yazio** (از API غیررسمی استفاده می‌کند)

### مدیران دستور پخت

- **Mealie**
- **Tandoor**

### کتابخانه‌های تمرین

- **Free Exercise DB** (GitHub)
- **Wger**

### مکمل‌ها و ریزمغذی‌ها

- **NIH Dietary Supplement Label Database**

### مسیریابی و آب‌وهوا

- **Valhalla** (تحلیل ارتفاع و مسیر)
- **Open-Meteo** (آب‌وهوای گذشته و پیش‌بینی)

یکپارچه‌سازی‌ها به‌طور خودکار داده‌های فعالیت مانند گام‌ها، تمرین‌ها و خواب را، همراه با شاخص‌های سلامت مانند وزن و اندازه‌های بدن، با سرور rj-sparky-fitness شما همگام‌سازی می‌کنند.

## قابلیت‌های اختیاری هوش مصنوعی (بتا)

SparkyAI یک رابط گفت‌وگومحور برای ثبت داده‌ها و مرور پیشرفت فراهم می‌کند.

- ثبت غذا، ورزش، شاخص‌های بدن و گام‌ها از طریق چت
- بارگذاری عکس غذا برای ثبت خودکار وعده‌ها
- نگه‌داشتن تاریخچهٔ گفت‌وگو برای پرسش‌های بعدی

### ارائه‌دهندگان هوش مصنوعی پشتیبانی‌شده (BYOK و محلی)

- **محلی و خودمیزبان**: Ollama, سازگار با OpenAI (LocalAI, vLLM, LM Studio)
- **ارائه‌دهندگان ابری**: OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, Mistral, xAI (Grok), Perplexity

توجه: قابلیت‌های هوش مصنوعی کاملاً اختیاری هستند.

## نصب

یکی از دو روش اجرای rj-sparky-fitness را انتخاب کنید:

### ۱. خودمیزبان

با Docker Compose در چند دقیقه یک سرور rj-sparky-fitness راه‌اندازی کنید:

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

_توجه: برای گزینه‌های کامل پیکربندی، reverse proxyها و روش‌های جایگزین نصب، به [سایت مستندات](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs) سر بزنید._

### ۲. ابری (برای کاربران غیرفنی)

اگر کاربر فنی نیستید و ترجیح می‌دهید rj-sparky-fitness را روی سرور خودتان اجرا نکنید، می‌توانید با یکی از ارائه‌دهندگان زیر یک نمونهٔ میزبانی‌شده در فضای ابری راه‌اندازی کنید.

<a href="https://www.pikapods.com/pods?run=sparkyfitness">
  <img src="https://www.pikapods.com/static/run-button.svg" height="70" width="150" alt="اجرا روی PikaPods">
</a>
<br>
<a href="https://zenith.hosting/host/sparkyfitness?ref=gh">
  <img src="https://cdn.zenith.hosting/buttons/deploy-with-zenith.svg" height="70" width="150" alt="راه‌اندازی با Zenith">
</a>

> **توجه:** این‌ها سرویس‌های مستقل شخص ثالث هستند. پیشنهاد می‌کنیم قابلیت‌های هر ارائه‌دهنده را بررسی کنید تا مناسب‌ترین گزینه را برای نیازهایتان پیدا کنید.

## 🎥 آموزش ویدیویی

[![ویدیو را تماشا کنید](https://img.youtube.com/vi/B13IiL2DeQc/maxresdefault.jpg)](https://www.youtube.com/watch?v=B13IiL2DeQc)

آموزش کوتاه ۲ دقیقه‌ای که نحوهٔ نصب rj-sparky-fitness (ردیاب تناسب اندام خودمیزبان) را نشان می‌دهد.

## مستندات

برای راهنماهای کامل نصب، گزینه‌های پیکربندی و مستندات توسعه، لطفاً به [سایت مستندات](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs) ما سر بزنید.

### پیوندهای سریع

- **[راهنمای نصب](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/docker-compose.md)** - استقرار و پیکربندی‌ها
- **[مولد تعاملی .env](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/env-generator.md)** - سازندهٔ پیکربندی `.env` در سمت کاربر
- **[مروری بر قابلیت‌ها](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/index.md)** - مستندات کامل قابلیت‌ها
- **[روند توسعه](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/developer/getting-started.md)** - راهنمای توسعه‌دهندگان و فرایند مشارکت
- **[اطلاعات اپلیکیشن iOS](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Apple-Health-Integration)** و **[اطلاعات اپلیکیشن Android](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Android-Mobile-App)**

### کمک لازم دارید؟

- در issues یا discussions گیت‌هاب مطلب بگذارید.
- برای پاسخ سریع‌تر و دریافت کمک از دیگر اعضای جامعه **[به Discord ما بپیوندید](https://github.com/Planeshiffhter/rj-sparky-fitness/discussions)**

## تاریخچهٔ ستاره‌ها

## ترجمه‌ها

**[ترجمه‌ها در Weblate](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/SparkyFitnessFrontend/public/locales)**

## فعالیت مخزن

## مشارکت‌کنندگان

<a href="https://github.com/Planeshiffhter/rj-sparky-fitness/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=Planeshiffhter/rj-sparky-fitness" width="100%" alt="مشارکت‌کنندگان rj-sparky-fitness"/>
</a>

## ⚠️ مشکلات شناخته‌شده / قابلیت‌های بتا ⚠️

rj-sparky-fitness در حال توسعهٔ فعال است.
ممکن است بین نسخه‌ها تغییرات ناسازگار رخ دهد.

- به‌روزرسانی خودکار کانتینرها توصیه نمی‌شود
- همیشه پیش از ارتقا، یادداشت‌های انتشار را بخوانید

قابلیت‌های زیر در حال حاضر در مرحلهٔ بتا هستند و ممکن است به‌طور کامل آزموده نشده باشند. احتمال وجود باگ یا عملکرد ناقص را در نظر داشته باشید:

- چت‌بات هوش مصنوعی
- دسترسی خانواده و دوستان
- مستندات API

_این یک ترجمه از README انگلیسی است. در صورت هرگونه تفاوت، [نسخهٔ انگلیسی](../../README.md) مرجع است._
