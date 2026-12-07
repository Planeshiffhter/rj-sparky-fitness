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
  <b>العربية</b> ·
  <a href="README_fa.md">فارسی</a> ·
  <a href="README_tr.md">Türkçe</a> ·
  <a href="README_vi.md">Tiếng Việt</a> ·
  <a href="README_id.md">Bahasa Indonesia</a>
</p>

# rj-sparky-fitness

بديل مُستضاف ذاتيًا يضع الخصوصية أولًا لتطبيقات MyFitnessPal وFlo وHevy وShotsy وغيرها. تتبّع التغذية والتمارين وقياسات الجسم والبيانات الصحية مع الاحتفاظ بالتحكم الكامل في بياناتك.
<img width="5120" height="2880" alt="صورة" src="https://github.com/user-attachments/assets/d8b09f48-cb4d-41a6-b678-ac93e551f257" />

rj-sparky-fitness منصة مُستضافة ذاتيًا لتتبّع اللياقة البدنية، تتكوّن من:

- خادم خلفي (واجهة برمجة تطبيقات API + تخزين البيانات)
- واجهة أمامية تعمل عبر الويب
- تطبيقات جوّال أصلية لنظامَي iOS وAndroid
- تطبيقات مرافقة لـ Apple Watch وWear OS

تخزّن البيانات الصحية وتديرها على بنية تحتية تتحكّم بها أنت، دون الاعتماد على خدمات أطراف ثالثة.

## Home Assistant

اعرض سعرات اليوم والعناصر الغذائية الكبرى والتمارين وغيرها في [Home Assistant](https://www.home-assistant.io/)، وسجّل الماء والدواء وتنظيف الأسنان والوزن من أتمتتك. يتطلب خادم rj-sparky-fitness قيد التشغيل ومفتاح API. راجع [دليل الإعداد](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/home-assistant.md).

## الميزات الأساسية

- تتبّع التغذية والتمارين وشرب الماء والنوم والصيام والمزاج وقياسات الجسم
- تحديد الأهداف وتسجيل المتابعة اليومية
- [تطبيقات Apple Watch وWear OS](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/mobile-app/watch-apps.md): الأهداف والماء والوزن والصيام والأدوية والتمارين وعناصر واجهة الساعة
- رسوم بيانية تفاعلية وتقارير طويلة المدى
- ملفات تعريف متعددة للمستخدمين ووصول للعائلة
- سمات فاتحة وداكنة
- OIDC وTOTP وPasskey وMFA وغيرها.

## كيف يُقارَن rj-sparky-fitness بغيره

**rj-sparky-fitness مُتاح المصدر وليس مفتوح المصدر** — [الترخيص](../../LICENSE) غير تجاري ويتطلّب الحصول على إذن للاستخدام التجاري.

معظم التطبيقات تؤدي وظيفة واحدة فقط. تطبيق تغذية جيد واحد يكلّف ما بين 40 و100 دولار سنويًا؛ وتغطية كل ما يغطيه rj-sparky-fitness تعني ثلاثة أو أربعة اشتراكات لكل شخص، ومع ذلك لا يوجد تقرير واحد يجمعها. أما rj-sparky-fitness فيقدّم ذلك كله في تطبيق واحد، مجانًا، للأسرة بأكملها.

<sub>أسعار القوائم في الولايات المتحدة، 14 أغسطس 2026. [التفصيل الكامل للتكاليف ←](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)</sub>

|                                                                       | **rj-sparky-fitness** | wger | MyFitnessPal | Cronometer | Hevy | Zero | Flo | Garmin Connect | Google Health |
| --------------------------------------------------------------------- | :-------------------: | :--: | :----------: | :--------: | :--: | :--: | :-: | :------------: | :-----------: |
| استضافة ذاتية، بياناتك تبقى ملكك                                      |          ⭐           |  ✅  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |
| بلا اشتراك وبلا إعلانات                                               |          ✅           |  ✅  |      ❌      |     🟡     |  🟡  |  ❌  | ❌  |       ✅       |      🟡       |
| التغذية والقوة والنوم والصيام والدورة الشهرية والأدوية في مكان واحد\* |          ⭐           |  🟡  |      🟡      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| سجل كامل وتقارير بنطاق تواريخ مخصّص                                    |       ✅ مجانًا        |  🟡  |      💰      |     💰     |  💰  |  💰  | 💰  |       ✅       |      💰       |
| مزامنة الأجهزة القابلة للارتداء والمنصات الصحية                       |  ✅ أكثر من 8 خدمات   |  ❌  |      ✅      |     ⭐     |  ✅  |  🟡  | 🟡  |       🟡       |      ✅       |
| مشاركة عائلية بصلاحيات دقيقة                                          |     ⭐ 7 صلاحيات      |  ❌  |      ❌      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| استيراد CSV وتصدير مجاني للبيانات                                     |          ✅           |  🟡  |      💰      |     ✅     |  ✅  |  🟡  | 🟡  |       🟡       |      ❌       |
| خادم MCP + استخدم LLM الخاص بك                                        |          ⭐           |  🟡  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |

⭐ متميّز &nbsp;•&nbsp; ✅ مدعوم &nbsp;•&nbsp; 🟡 جزئي &nbsp;•&nbsp; 💰 في الخطة المدفوعة فقط &nbsp;•&nbsp; ❌ غير مدعوم

<sub>\* تُستورد مراحل النوم وتقلّب معدل ضربات القلب (HRV) وسكر الدم من ساعتك أو هاتفك أو جهاز القياس. يخزّنها rj-sparky-fitness ويحلّلها ويعرضها في رسوم بيانية، لكنه لا يقيسها بنفسه.</sub>

> **هذا الجدول كتبه المشروع نفسه الذي تجري مقارنته، فاقرأه على هذا الأساس.** جرى التحقق منه في 14 أغسطس 2026 مقابل الوثائق الرسمية والمستودعات وصفحات المتاجر؛ وبعض محتواه أصبح قديمًا بالفعل. إذا كانت إحدى الخلايا خاطئة أو مجحفة بحق مشروع آخر، [افتح issue](https://github.com/Planeshiffhter/rj-sparky-fitness/issues) — فالتصحيحات التي تُظهر rj-sparky-fitness بصورة _أسوأ_ مرحّب بها بالقدر نفسه.

**[اطّلع على المقارنة الكاملة ←](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)** — 17 تطبيقًا ضمن فئات الاستضافة الذاتية والتغذية والتطبيقات المتخصّصة ومنظومات الأجهزة، مع بيان المجالات التي يتفوّق فيها كل منها علينا.

## التكامل مع منصات الصحة والأجهزة ومصادر البيانات

يتكامل rj-sparky-fitness مع منصات خارجية وأجهزة قابلة للارتداء وقواعد بيانات مرجعية في مجالات الصحة والتغذية واللياقة البدنية:

### الأجهزة القابلة للارتداء ومنصات الصحة

- **Apple Health** (iOS)
- **Google Health Connect** (Android)
- **Google Health API**
- **Garmin Connect**
- **Fitbit**
- **Polar Flow**
- **Oura**
- **Withings**
- **COROS**
- **Amazfit / Zepp** (تجريبي، عبر ZeppBridge)

### التمارين وتتبع النشاط

- **Strava** (مُختبَر جزئيًا)
- **Hevy**
- **Liftosaur**
- **Intervals.icu**

### قواعد بيانات الأطعمة والتغذية

يتوفر 13 مزوّدًا في التطبيق: قواعد البيانات أدناه (باستثناء Nutritionix)، إضافةً إلى Mealie وTandoor ضمن مديري الوصفات.

- **Open Food Facts**
- **USDA FoodData Central**
- **CookTool** (مكونات مرجعية من USDA)
- **NutrientGraph** (قاعدة بيانات رسومية متعددة اللغات تضم مجموعات بيانات USDA وCIQUAL الفرنسية)
- **food-info.org** (لوحة تركيب الأطعمة)
- **FatSecret**
- **Nutritionix** (قديم؛ ما زال البحث متاحًا حيث يوجد مزوّد Nutritionix نشط مُعدّ مسبقًا، ولا يُحتسب ضمن الثلاثة عشر)
- **Swiss Food Database**
- **Canadian Nutrient File (Health Canada)**
- **Swedish Food Agency (Livsmedelsverket)**
- **Norish**
- **Yazio** (يستخدم API غير رسمية)

### مديرو الوصفات

- **Mealie**
- **Tandoor**

### مكتبات التمارين

- **Free Exercise DB** (GitHub)
- **Wger**

### المكملات والمغذيات الدقيقة

- **NIH Dietary Supplement Label Database**

### المسارات والطقس

- **Valhalla** (تحليل الارتفاع والمسارات)
- **Open-Meteo** (الطقس التاريخي والتوقعات)

تعمل التكاملات تلقائيًا على مزامنة بيانات النشاط مثل الخطوات والتمارين والنوم، إلى جانب المؤشرات الصحية مثل الوزن وقياسات الجسم، مع خادم rj-sparky-fitness الخاص بك.

## ميزات الذكاء الاصطناعي الاختيارية (تجريبية)

يوفّر SparkyAI واجهة محادثة لتسجيل البيانات ومراجعة التقدّم.

- سجّل الطعام والتمارين وقياسات الجسم والخطوات عبر المحادثة
- ارفع صور الطعام لتسجيل الوجبات تلقائيًا
- يحتفظ بسجل المحادثة لمتابعة الأسئلة اللاحقة

### مزوّدو الذكاء الاصطناعي المدعومون (BYOK ومحليًا)

- **محليًا واستضافة ذاتية**: Ollama, متوافقة مع OpenAI (LocalAI, vLLM, LM Studio)
- **مزوّدون سحابيون**: OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, Mistral, xAI (Grok), Perplexity

ملاحظة: ميزات الذكاء الاصطناعي اختيارية تمامًا.

## التثبيت

اختر إحدى الطريقتين لتشغيل rj-sparky-fitness:

### 1. الاستضافة الذاتية

شغّل خادم rj-sparky-fitness خلال دقائق باستخدام Docker Compose:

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

_ملاحظة: للاطلاع على خيارات الإعداد الكاملة والوكلاء العكسيين وطرق التثبيت البديلة، تفضّل بزيارة [موقع الوثائق](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs)._

### 2. السحابة (للمستخدمين غير التقنيين)

إذا لم تكن مستخدمًا تقنيًا وتفضّل عدم تشغيل rj-sparky-fitness على خادمك الخاص، يمكنك نشر نسخة مُستضافة في السحابة عبر أحد المزوّدين التاليين.

<a href="https://www.pikapods.com/pods?run=sparkyfitness">
  <img src="https://www.pikapods.com/static/run-button.svg" height="70" width="150" alt="التشغيل على PikaPods">
</a>
<br>
<a href="https://zenith.hosting/host/sparkyfitness?ref=gh">
  <img src="https://cdn.zenith.hosting/buttons/deploy-with-zenith.svg" height="70" width="150" alt="النشر باستخدام Zenith">
</a>

> **ملاحظة:** هذه خدمات مستقلة تابعة لأطراف ثالثة. نشجّعك على استكشاف الميزات التي يقدّمها كل مزوّد لتحديد الأنسب لاحتياجاتك.

## 🎥 فيديو تعليمي

[![شاهد الفيديو](https://img.youtube.com/vi/B13IiL2DeQc/maxresdefault.jpg)](https://www.youtube.com/watch?v=B13IiL2DeQc)

درس تعليمي سريع مدته دقيقتان يوضّح كيفية تثبيت rj-sparky-fitness (متتبّع لياقة مُستضاف ذاتيًا).

## الوثائق

للاطلاع على أدلة التثبيت الكاملة وخيارات الإعداد ووثائق التطوير، يُرجى زيارة [موقع الوثائق](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs) الخاص بنا.

### روابط سريعة

- **[دليل التثبيت](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/docker-compose.md)** - النشر والإعدادات
- **[مولّد .env التفاعلي](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/env-generator.md)** - أداة لإنشاء إعدادات `.env` تعمل من جهة العميل
- **[نظرة عامة على الميزات](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/index.md)** - وثائق كاملة للميزات
- **[سير عمل التطوير](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/developer/getting-started.md)** - دليل المطوّرين وآلية المساهمة
- **[معلومات تطبيق iOS](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Apple-Health-Integration)** و**[معلومات تطبيق Android](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Android-Mobile-App)**

### تحتاج إلى مساعدة؟

- انشر في قسم issues أو discussions على GitHub.
- للحصول على رد أسرع ومساعدة من أعضاء المجتمع الآخرين **[انضم إلى Discord الخاص بنا](https://github.com/Planeshiffhter/rj-sparky-fitness/discussions)**

## سجل النجوم

## الترجمات

**[الترجمات على Weblate](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/SparkyFitnessFrontend/public/locales)**

## نشاط المستودع

## المساهمون

<a href="https://github.com/Planeshiffhter/rj-sparky-fitness/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=Planeshiffhter/rj-sparky-fitness" width="100%" alt="المساهمون في rj-sparky-fitness"/>
</a>

## ⚠️ مشكلات معروفة / ميزات تجريبية ⚠️

rj-sparky-fitness قيد التطوير النشط.
قد تحدث تغييرات جذرية غير متوافقة بين الإصدارات.

- لا يُنصح بالتحديث التلقائي للحاويات
- راجع دائمًا ملاحظات الإصدار قبل الترقية

الميزات التالية في مرحلة تجريبية حاليًا وربما لم تُختبر بشكل شامل. توقّع وجود أخطاء محتملة أو وظائف غير مكتملة:

- روبوت المحادثة بالذكاء الاصطناعي
- وصول العائلة والأصدقاء
- وثائق API

_هذه ترجمة لملف README الإنجليزي. في حال وجود أي اختلاف، تكون [النسخة الإنجليزية](../../README.md) هي المرجع._
