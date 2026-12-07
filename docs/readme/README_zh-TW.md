<p align="center">
  <a href="../../README.md">English</a> ·
  <a href="README_zh-CN.md">简体中文</a> ·
  <b>繁體中文</b> ·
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
  <a href="README_fa.md">فارسی</a> ·
  <a href="README_tr.md">Türkçe</a> ·
  <a href="README_vi.md">Tiếng Việt</a> ·
  <a href="README_id.md">Bahasa Indonesia</a>
</p>

# rj-sparky-fitness

一款可自行架設、以隱私為優先的替代方案，可取代 MyFitnessPal、Flo、Hevy、Shotsy 等應用程式。追蹤營養、運動、身體數據與健康資料，同時完全掌控你自己的資料。
<img width="5120" height="2880" alt="圖片" src="https://github.com/user-attachments/assets/d8b09f48-cb4d-41a6-b678-ac93e551f257" />

rj-sparky-fitness 是一個自行架設的健身追蹤平台，由以下部分組成：

- 後端伺服器（API + 資料儲存）
- 網頁版前端
- 適用於 iOS 與 Android 的原生行動應用程式
- 適用於 Apple Watch 與 Wear OS 的配套 App

它在你掌控的基礎設施上儲存並管理健康資料，無需仰賴第三方服務。

## Home Assistant

在 [Home Assistant](https://www.home-assistant.io/) 中顯示今日的熱量、巨量營養素、運動等資料，並透過自動化記錄飲水、用藥、刷牙和體重。需要一台執行中的 rj-sparky-fitness 伺服器和一組 API 金鑰。請參閱[設定指南](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/home-assistant.md)。

## 核心功能

- 營養、運動、飲水、睡眠、斷食、心情與身體圍度追蹤
- 目標設定與每日打卡
- [Apple Watch 與 Wear OS App](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/mobile-app/watch-apps.md)：目標、飲水、體重、斷食、用藥、訓練與錶面複雜功能
- 互動式圖表與長期報告
- 多個使用者檔案與家庭存取
- 淺色與深色主題
- OIDC、TOTP、Passkey、MFA 等

## rj-sparky-fitness 與其他應用程式比較

**rj-sparky-fitness 是原始碼公開（source-available），而非開放原始碼** —— 其[授權條款](../../LICENSE)為非商業用途，商業使用需取得許可。

大多數應用程式只做一件事。一款好用的營養應用程式每年要價 40–100 美元；若要涵蓋 rj-sparky-fitness 的所有功能，每個人都需要訂閱三到四個服務，而且仍然無法跨服務產生單一報告。rj-sparky-fitness 在一個應用程式裡全部搞定，免費，而且全家都能用。

<sub>美國牌價，2026 年 8 月 14 日。[完整費用明細 →](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)</sub>

|                                                      | **rj-sparky-fitness** | wger | MyFitnessPal | Cronometer | Hevy | Zero | Flo | Garmin Connect | Google Health |
| ---------------------------------------------------- | :-------------------: | :--: | :----------: | :--------: | :--: | :--: | :-: | :------------: | :-----------: |
| 自行架設，資料始終屬於你                             |          ⭐           |  ✅  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |
| 免訂閱、無廣告                                       |          ✅           |  ✅  |      ❌      |     🟡     |  🟡  |  ❌  | ❌  |       ✅       |      🟡       |
| 營養、重量訓練、睡眠、斷食、生理週期與用藥集中一處\* |          ⭐           |  🟡  |      🟡      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| 完整歷史紀錄與自訂日期範圍報告                       |        ✅ 免費        |  🟡  |      💰      |     💰     |  💰  |  💰  | 💰  |       ✅       |      💰       |
| 穿戴裝置與健康平台同步                               |     ✅ 8+ 項服務      |  ❌  |      ✅      |     ⭐     |  ✅  |  🟡  | 🟡  |       🟡       |      ✅       |
| 具備細部權限的家庭共享                               |      ⭐ 7 種權限      |  ❌  |      ❌      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| CSV 匯入與免費資料匯出                               |          ✅           |  🟡  |      💰      |     ✅     |  ✅  |  🟡  | 🟡  |       🟡       |      ❌       |
| MCP 伺服器 + 自備 LLM                                |          ⭐           |  🟡  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |

⭐ 突出 &nbsp;•&nbsp; ✅ 支援 &nbsp;•&nbsp; 🟡 部分支援 &nbsp;•&nbsp; 💰 僅限付費方案 &nbsp;•&nbsp; ❌ 不支援

<sub>\* 睡眠階段、HRV 與血糖資料是從你的手錶、手機或血糖機匯入。rj-sparky-fitness 負責儲存、分析並繪製圖表，而非自行量測。</sub>

> **這張表格是由被比較的專案自己撰寫的，請以此角度閱讀。** 已於 2026 年 8 月 14 日對照官方文件、程式碼儲存庫與應用程式商店頁面查核；部分內容可能已經過時。如果某個欄位有誤或對其他專案不公平，請[提出 issue](https://github.com/Planeshiffhter/rj-sparky-fitness/issues) —— 讓 rj-sparky-fitness 看起來*更差*的更正同樣歡迎。

**[查看完整比較 →](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)** —— 涵蓋自行架設、營養、專業與裝置生態系等類別的 17 款應用程式，以及它們各自勝過我們的地方。

## 健康、裝置與資料整合

rj-sparky-fitness 可與健康、營養和健身領域的外部平台、穿戴式裝置及參考資料庫整合：

### 穿戴式裝置與健康平台

- **Apple Health** (iOS)
- **Google Health Connect** (Android)
- **Google Health API**
- **Garmin Connect**
- **Fitbit**
- **Polar Flow**
- **Oura**
- **Withings**
- **COROS**
- **Amazfit / Zepp**（實驗性，透過 ZeppBridge）

### 訓練與活動追蹤

- **Strava**（部分測試）
- **Hevy**
- **Liftosaur**
- **Intervals.icu**

### 食品與營養資料庫

應用程式內提供 13 個提供者：下列資料庫（Nutritionix 除外），以及食譜管理器中的 Mealie 和 Tandoor。

- **Open Food Facts**
- **USDA FoodData Central**
- **CookTool**（USDA 參考食材）
- **NutrientGraph**（包含 USDA 與法國 CIQUAL 資料集的多語言圖形資料庫）
- **food-info.org**（食品成分面板）
- **FatSecret**
- **Nutritionix** （舊版；若已設定並啟用 Nutritionix 提供者，仍可搜尋，不計入這 13 個）
- **Swiss Food Database**
- **Canadian Nutrient File (Health Canada)**
- **Swedish Food Agency (Livsmedelsverket)**
- **Norish**
- **Yazio**（使用非官方 API）

### 食譜管理工具

- **Mealie**
- **Tandoor**

### 運動資料庫

- **Free Exercise DB** (GitHub)
- **Wger**

### 補充品與微量營養素

- **NIH Dietary Supplement Label Database**

### 路線與天氣

- **Valhalla**（海拔與路線分析）
- **Open-Meteo**（歷史天氣與預報）

整合功能會自動將步數、訓練與睡眠等活動資料，以及體重與身體圍度等健康指標同步到你的 rj-sparky-fitness 伺服器。

## 選用 AI 功能（Beta）

SparkyAI 提供對話式介面，用來記錄資料與檢視進度。

- 透過聊天記錄飲食、運動、身體數據與步數
- 上傳食物照片即可自動記錄餐點
- 保留對話紀錄，方便後續追問

### 支援的 AI 供應商（BYOK 與本機）

- **本機與自架**：Ollama, OpenAI 相容 (LocalAI, vLLM, LM Studio)
- **雲端供應商**：OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, Mistral, xAI (Grok), Perplexity

注意：AI 功能完全為選用。

## 安裝

從以下兩種方式中選擇一種來執行 rj-sparky-fitness：

### 1. 自行架設

使用 Docker Compose 在幾分鐘內啟動 rj-sparky-fitness 伺服器：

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

_注意：如需完整的組態選項、反向代理與其他安裝方式，請造訪[文件網站](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs)。_

### 2. 雲端（適合非技術使用者）

如果你不是技術使用者，也不想在自己的伺服器上執行 rj-sparky-fitness，可以使用以下任一服務供應商在雲端部署代管執行個體。

<a href="https://www.pikapods.com/pods?run=sparkyfitness">
  <img src="https://www.pikapods.com/static/run-button.svg" height="70" width="150" alt="在 PikaPods 上執行">
</a>
<br>
<a href="https://zenith.hosting/host/sparkyfitness?ref=gh">
  <img src="https://cdn.zenith.hosting/buttons/deploy-with-zenith.svg" height="70" width="150" alt="使用 Zenith 部署">
</a>

> **注意：** 這些都是獨立的第三方服務。建議你先了解各供應商提供的功能，再決定最符合你需求的一家。

## 🎥 影片教學

[![觀看影片](https://img.youtube.com/vi/B13IiL2DeQc/maxresdefault.jpg)](https://www.youtube.com/watch?v=B13IiL2DeQc)

2 分鐘快速教學，示範如何安裝 rj-sparky-fitness（自行架設的健身追蹤器）。

## 文件

如需完整的安裝指南、組態選項與開發文件，請造訪我們的[文件網站](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs)。

### 快速連結

- **[安裝指南](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/docker-compose.md)** - 部署與組態
- **[互動式 .env 產生器](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/env-generator.md)** - 在用戶端建立 `.env` 組態
- **[功能總覽](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/index.md)** - 完整的功能文件
- **[開發流程](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/developer/getting-started.md)** - 開發者指南與貢獻流程
- **[iOS 應用程式資訊](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Apple-Health-Integration)** 與 **[Android 應用程式資訊](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Android-Mobile-App)**

### 需要協助？

- 在 Github issues/discussion 發文。
- 若想更快獲得回覆並得到其他社群成員的協助，**[加入我們的 Discord](https://github.com/Planeshiffhter/rj-sparky-fitness/discussions)**

## Star 歷史

## 翻譯

**[Weblate 翻譯](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/SparkyFitnessFrontend/public/locales)**

## 儲存庫動態

## 貢獻者

<a href="https://github.com/Planeshiffhter/rj-sparky-fitness/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=Planeshiffhter/rj-sparky-fitness" width="100%" alt="rj-sparky-fitness 貢獻者"/>
</a>

## ⚠️ 已知問題 / Beta 功能 ⚠️

rj-sparky-fitness 正在積極開發中。
不同版本之間可能會出現破壞性變更。

- 不建議自動更新容器
- 升級前請務必閱讀版本說明

以下功能目前處於 Beta 階段，可能尚未經過完整測試。可能會有錯誤或功能不完整的情況：

- AI 聊天機器人
- 家人與朋友存取
- API 文件

_這是英文 README 的翻譯版本。如有任何差異，以[英文版本](../../README.md)為準。_
