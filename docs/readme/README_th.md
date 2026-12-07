<p align="center">
  <a href="../../README.md">English</a> ·
  <a href="README_zh-CN.md">简体中文</a> ·
  <a href="README_zh-TW.md">繁體中文</a> ·
  <a href="README_ja.md">日本語</a> ·
  <a href="README_ko.md">한국어</a> ·
  <a href="README_hi.md">हिन्दी</a> ·
  <b>ไทย</b> ·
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
  <a href="README_id.md">Bahasa Indonesia</a>
</p>

# rj-sparky-fitness

ทางเลือกแบบโฮสต์เองที่ให้ความสำคัญกับความเป็นส่วนตัวเป็นอันดับแรก แทน MyFitnessPal, Flo, Hevy, Shotsy และอื่น ๆ ติดตามโภชนาการ การออกกำลังกาย ค่าสัดส่วนร่างกาย และข้อมูลสุขภาพ โดยที่คุณยังควบคุมข้อมูลของตัวเองได้อย่างเต็มที่
<img width="5120" height="2880" alt="รูปภาพ" src="https://github.com/user-attachments/assets/d8b09f48-cb4d-41a6-b678-ac93e551f257" />

rj-sparky-fitness คือแพลตฟอร์มติดตามฟิตเนสแบบโฮสต์เอง ซึ่งประกอบด้วย:

- เซิร์ฟเวอร์แบ็กเอนด์ (API + ที่เก็บข้อมูล)
- ฟรอนต์เอนด์บนเว็บ
- แอปมือถือแบบเนทีฟสำหรับ iOS และ Android
- แอปคู่หูสำหรับ Apple Watch และ Wear OS

ระบบจัดเก็บและจัดการข้อมูลสุขภาพบนโครงสร้างพื้นฐานที่คุณควบคุมเอง โดยไม่ต้องพึ่งพาบริการของบุคคลที่สาม

## Home Assistant

แสดงแคลอรี สารอาหารหลัก การออกกำลังกาย และอื่น ๆ ของวันนี้ใน [Home Assistant](https://www.home-assistant.io/) และบันทึกน้ำ ยา การแปรงฟัน และน้ำหนักจากระบบอัตโนมัติของคุณ ต้องมีเซิร์ฟเวอร์ rj-sparky-fitness ที่ทำงานอยู่และ API key ดู[คู่มือการตั้งค่า](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/home-assistant.md)

## ฟีเจอร์หลัก

- ติดตามโภชนาการ การออกกำลังกาย การดื่มน้ำ การนอนหลับ การอดอาหาร อารมณ์ และสัดส่วนร่างกาย
- ตั้งเป้าหมายและเช็กอินรายวัน
- [แอป Apple Watch และ Wear OS](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/mobile-app/watch-apps.md): เป้าหมาย น้ำ น้ำหนัก การอดอาหาร ยา การออกกำลังกาย และคอมพลิเคชันบนหน้าปัดนาฬิกา
- กราฟแบบอินเทอร์แอกทีฟและรายงานระยะยาว
- รองรับหลายโปรไฟล์ผู้ใช้และการเข้าถึงสำหรับครอบครัว
- ธีมสว่างและธีมมืด
- OIDC, TOTP, Passkey, MFA และอื่น ๆ

## rj-sparky-fitness เทียบกับแอปอื่น

**rj-sparky-fitness เป็นแบบ source-available ไม่ใช่โอเพนซอร์ส** — [สัญญาอนุญาต](../../LICENSE) เป็นแบบไม่ใช่เชิงพาณิชย์ และการใช้งานเชิงพาณิชย์ต้องได้รับอนุญาตก่อน

แอปส่วนใหญ่ทำได้เพียงอย่างเดียว แอปโภชนาการดี ๆ สักตัวมีค่าใช้จ่ายราว $40–$100 ต่อปี หากต้องการครอบคลุมทุกอย่างที่ rj-sparky-fitness ทำได้ คุณต้องสมัครสมาชิกสามถึงสี่แอปต่อคน และก็ยังไม่มีรายงานรวมเพียงฉบับเดียวจากทุกแอปอยู่ดี rj-sparky-fitness ทำทั้งหมดนี้ได้ในแอปเดียว ฟรี สำหรับทุกคนในบ้าน

<sub>ราคาขายปลีกในสหรัฐฯ ณ วันที่ 14 ส.ค. 2026 [รายละเอียดค่าใช้จ่ายทั้งหมด →](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)</sub>

|                                                                       | **rj-sparky-fitness** | wger | MyFitnessPal | Cronometer | Hevy | Zero | Flo | Garmin Connect | Google Health |
| --------------------------------------------------------------------- | :-------------------: | :--: | :----------: | :--------: | :--: | :--: | :-: | :------------: | :-----------: |
| โฮสต์เอง ข้อมูลของคุณยังเป็นของคุณ                                           |          ⭐           |  ✅  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |
| ไม่มีค่าสมาชิก ไม่มีโฆษณา                                                   |          ✅           |  ✅  |      ❌      |     🟡     |  🟡  |  ❌  | ❌  |       ✅       |      🟡       |
| โภชนาการ การฝึกความแข็งแรง การนอน การอดอาหาร รอบเดือน และยา ครบในที่เดียว\* |          ⭐           |  🟡  |      🟡      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| ประวัติทั้งหมดและรายงานตามช่วงวันที่กำหนดเอง                                  |         ✅ ฟรี         |  🟡  |      💰      |     💰     |  💰  |  💰  | 💰  |       ✅       |      💰       |
| ซิงก์กับอุปกรณ์สวมใส่และแพลตฟอร์มสุขภาพ                                       |      ✅ 8+ บริการ      |  ❌  |      ✅      |     ⭐     |  ✅  |  🟡  | 🟡  |       🟡       |      ✅       |
| แชร์กับครอบครัวพร้อมสิทธิ์แบบละเอียด                                          |       ⭐ 7 สิทธิ์        |  ❌  |      ❌      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| นำเข้า CSV และส่งออกข้อมูลฟรี                                              |          ✅           |  🟡  |      💰      |     ✅     |  ✅  |  🟡  | 🟡  |       🟡       |      ❌       |
| เซิร์ฟเวอร์ MCP + ใช้ LLM ของคุณเองได้                                      |          ⭐           |  🟡  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |

⭐ โดดเด่น &nbsp;•&nbsp; ✅ รองรับ &nbsp;•&nbsp; 🟡 รองรับบางส่วน &nbsp;•&nbsp; 💰 เฉพาะแพ็กเกจแบบชำระเงิน &nbsp;•&nbsp; ❌ ไม่รองรับ

<sub>\* ระยะการนอนหลับ, HRV และระดับน้ำตาลในเลือดจะนำเข้าจากนาฬิกา โทรศัพท์ หรือเครื่องวัดของคุณ rj-sparky-fitness ทำหน้าที่จัดเก็บ วิเคราะห์ และแสดงเป็นกราฟ แต่ไม่ได้วัดค่าเหล่านี้เอง</sub>

> **ตารางนี้เขียนโดยโปรเจกต์ที่ถูกนำมาเปรียบเทียบเอง จึงควรอ่านโดยคำนึงถึงข้อนี้** ตรวจสอบเมื่อวันที่ 14 ส.ค. 2026 จากเอกสารทางการ รีโพสิทอรี และหน้าร้านค้าแอป ข้อมูลบางส่วนอาจล้าสมัยไปแล้ว หากช่องใดไม่ถูกต้องหรือไม่เป็นธรรมต่อโปรเจกต์อื่น [เปิด issue](https://github.com/Planeshiffhter/rj-sparky-fitness/issues) ได้เลย — การแก้ไขที่ทำให้ rj-sparky-fitness ดู _แย่ลง_ ก็ยินดีต้อนรับเช่นกัน

**[ดูการเปรียบเทียบฉบับเต็ม →](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)** — 17 แอปในหมวดโฮสต์เอง โภชนาการ แอปเฉพาะทาง และระบบนิเวศของอุปกรณ์ พร้อมจุดที่แต่ละแอปเหนือกว่าเรา

## การเชื่อมต่อกับระบบสุขภาพ อุปกรณ์ และแหล่งข้อมูล

rj-sparky-fitness เชื่อมต่อกับแพลตฟอร์มภายนอก อุปกรณ์สวมใส่ และฐานข้อมูลอ้างอิงด้านสุขภาพ โภชนาการ และฟิตเนส:

### อุปกรณ์สวมใส่และแพลตฟอร์มสุขภาพ

- **Apple Health** (iOS)
- **Google Health Connect** (Android)
- **Google Health API**
- **Garmin Connect**
- **Fitbit**
- **Polar Flow**
- **Oura**
- **Withings**
- **COROS**
- **Amazfit / Zepp** (ทดลอง ผ่าน ZeppBridge)

### การออกกำลังกายและการติดตามกิจกรรม

- **Strava** (ทดสอบแล้วบางส่วน)
- **Hevy**
- **Liftosaur**
- **Intervals.icu**

### ฐานข้อมูลอาหารและโภชนาการ

แอปมีผู้ให้บริการ 13 ราย ได้แก่ฐานข้อมูลด้านล่าง (ยกเว้น Nutritionix) รวมถึง Mealie และ Tandoor ในส่วนตัวจัดการสูตรอาหาร

- **Open Food Facts**
- **USDA FoodData Central**
- **CookTool** (วัตถุดิบอ้างอิงจาก USDA)
- **NutrientGraph** (ฐานข้อมูลกราฟหลายภาษาที่มีชุดข้อมูล USDA และ CIQUAL ของฝรั่งเศส)
- **food-info.org** (แผงองค์ประกอบอาหาร)
- **FatSecret**
- **Nutritionix** (รุ่นเก่า ยังค้นหาได้ในที่ที่ตั้งค่าผู้ให้บริการ Nutritionix ที่ใช้งานอยู่ไว้แล้ว และไม่นับรวมใน 13 ราย)
- **Swiss Food Database**
- **Canadian Nutrient File (Health Canada)**
- **Swedish Food Agency (Livsmedelsverket)**
- **Norish**
- **Yazio** (ใช้ API ที่ไม่เป็นทางการ)

### โปรแกรมจัดการสูตรอาหาร

- **Mealie**
- **Tandoor**

### คลังท่าออกกำลังกาย

- **Free Exercise DB** (GitHub)
- **Wger**

### อาหารเสริมและสารอาหารรอง

- **NIH Dietary Supplement Label Database**

### เส้นทางและสภาพอากาศ

- **Valhalla** (วิเคราะห์ระดับความสูงและเส้นทาง)
- **Open-Meteo** (สภาพอากาศย้อนหลังและพยากรณ์)

การเชื่อมต่อเหล่านี้จะซิงก์ข้อมูลกิจกรรม เช่น จำนวนก้าว การออกกำลังกาย และการนอนหลับ รวมถึงค่าสุขภาพอย่างน้ำหนักและสัดส่วนร่างกาย ไปยังเซิร์ฟเวอร์ rj-sparky-fitness ของคุณโดยอัตโนมัติ

## ฟีเจอร์ AI เสริม (เบต้า)

SparkyAI มีอินเทอร์เฟซแบบสนทนาสำหรับบันทึกข้อมูลและติดตามความคืบหน้า

- บันทึกอาหาร การออกกำลังกาย ค่าร่างกาย และจำนวนก้าวผ่านแชต
- อัปโหลดรูปอาหารเพื่อบันทึกมื้ออาหารโดยอัตโนมัติ
- เก็บประวัติการสนทนาไว้สำหรับการถามต่อเนื่อง

### ผู้ให้บริการ AI ที่รองรับ (BYOK และแบบโลคัล)

- **โลคัลและโฮสต์เอง**: Ollama, บริการที่เข้ากันได้กับ OpenAI (LocalAI, vLLM, LM Studio)
- **ผู้ให้บริการคลาวด์**: OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, Mistral, xAI (Grok), Perplexity

หมายเหตุ: ฟีเจอร์ AI เป็นตัวเลือกเสริมทั้งหมด

## การติดตั้ง

เลือกหนึ่งในสองวิธีในการใช้งาน rj-sparky-fitness:

### 1. โฮสต์เอง

เริ่มใช้งานเซิร์ฟเวอร์ rj-sparky-fitness ได้ในไม่กี่นาทีด้วย Docker Compose:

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

_หมายเหตุ: สำหรับตัวเลือกการตั้งค่าทั้งหมด reverse proxy และวิธีติดตั้งแบบอื่น โปรดดูที่ [เว็บไซต์เอกสาร](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs)_

### 2. คลาวด์ (สำหรับผู้ใช้ที่ไม่ถนัดด้านเทคนิค)

หากคุณไม่ถนัดด้านเทคนิคและไม่ต้องการรัน rj-sparky-fitness บนเซิร์ฟเวอร์ของตัวเอง คุณสามารถติดตั้งอินสแตนซ์แบบโฮสต์บนคลาวด์ผ่านผู้ให้บริการรายใดรายหนึ่งต่อไปนี้

<a href="https://www.pikapods.com/pods?run=sparkyfitness">
  <img src="https://www.pikapods.com/static/run-button.svg" height="70" width="150" alt="รันบน PikaPods">
</a>
<br>
<a href="https://zenith.hosting/host/sparkyfitness?ref=gh">
  <img src="https://cdn.zenith.hosting/buttons/deploy-with-zenith.svg" height="70" width="150" alt="ติดตั้งด้วย Zenith">
</a>

> **หมายเหตุ:** บริการเหล่านี้เป็นบริการอิสระของบุคคลที่สาม เราแนะนำให้คุณสำรวจฟีเจอร์ของผู้ให้บริการแต่ละรายเพื่อเลือกรายที่ตรงกับความต้องการของคุณมากที่สุด

## 🎥 วิดีโอสอนการใช้งาน

[![ดูวิดีโอ](https://img.youtube.com/vi/B13IiL2DeQc/maxresdefault.jpg)](https://www.youtube.com/watch?v=B13IiL2DeQc)

วิดีโอสอนสั้น ๆ 2 นาที แสดงวิธีติดตั้ง rj-sparky-fitness (ตัวติดตามฟิตเนสแบบโฮสต์เอง)

## เอกสารประกอบ

สำหรับคู่มือการติดตั้งฉบับเต็ม ตัวเลือกการตั้งค่า และเอกสารสำหรับนักพัฒนา โปรดไปที่ [เว็บไซต์เอกสาร](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs) ของเรา

### ลิงก์ด่วน

- **[คู่มือการติดตั้ง](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/docker-compose.md)** - การติดตั้งใช้งานและการตั้งค่า
- **[ตัวสร้าง .env แบบอินเทอร์แอกทีฟ](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/env-generator.md)** - เครื่องมือสร้างการตั้งค่า `.env` ฝั่งไคลเอนต์
- **[ภาพรวมฟีเจอร์](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/index.md)** - เอกสารฟีเจอร์ฉบับสมบูรณ์
- **[ขั้นตอนการพัฒนา](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/developer/getting-started.md)** - คู่มือนักพัฒนาและขั้นตอนการมีส่วนร่วม
- **[ข้อมูลแอป iOS](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Apple-Health-Integration)** และ **[ข้อมูลแอป Android](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Android-Mobile-App)**

### ต้องการความช่วยเหลือ?

- โพสต์ใน GitHub issues/discussion
- หากต้องการคำตอบที่เร็วขึ้นและรับความช่วยเหลือจากสมาชิกคนอื่นในชุมชน **[เข้าร่วม Discord ของเรา](https://github.com/Planeshiffhter/rj-sparky-fitness/discussions)**

## ประวัติดาว

## การแปลภาษา

**[การแปลบน Weblate](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/SparkyFitnessFrontend/public/locales)**

## กิจกรรมของรีโพสิทอรี

## ผู้ร่วมพัฒนา

<a href="https://github.com/Planeshiffhter/rj-sparky-fitness/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=Planeshiffhter/rj-sparky-fitness" width="100%" alt="ผู้ร่วมพัฒนา rj-sparky-fitness"/>
</a>

## ⚠️ ปัญหาที่ทราบแล้ว / ฟีเจอร์เบต้า ⚠️

rj-sparky-fitness อยู่ระหว่างการพัฒนาอย่างต่อเนื่อง
อาจมีการเปลี่ยนแปลงที่ไม่เข้ากันกับเวอร์ชันก่อนหน้าระหว่างการออกรุ่นแต่ละครั้ง

- ไม่แนะนำให้อัปเดตคอนเทนเนอร์โดยอัตโนมัติ
- อ่านบันทึกประจำรุ่นทุกครั้งก่อนอัปเกรด

ฟีเจอร์ต่อไปนี้ยังอยู่ในช่วงเบต้าและอาจยังไม่ได้รับการทดสอบอย่างละเอียด อาจพบข้อบกพร่องหรือฟังก์ชันที่ยังไม่สมบูรณ์:

- แชตบอท AI
- การเข้าถึงสำหรับครอบครัวและเพื่อน
- เอกสาร API

_นี่คือฉบับแปลของ README ภาษาอังกฤษ หากมีเนื้อหาใดแตกต่างกัน ให้ยึด[ฉบับภาษาอังกฤษ](../../README.md)เป็นหลัก_
