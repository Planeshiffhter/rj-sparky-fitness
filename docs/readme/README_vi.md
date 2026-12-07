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
  <a href="README_fa.md">فارسی</a> ·
  <a href="README_tr.md">Türkçe</a> ·
  <b>Tiếng Việt</b> ·
  <a href="README_id.md">Bahasa Indonesia</a>
</p>

# rj-sparky-fitness

Một giải pháp thay thế tự lưu trữ (self-hosted), đặt quyền riêng tư lên hàng đầu cho MyFitnessPal, Flo, Hevy, Shotsy và nhiều ứng dụng khác. Theo dõi dinh dưỡng, tập luyện, chỉ số cơ thể và dữ liệu sức khỏe trong khi vẫn toàn quyền kiểm soát dữ liệu của bạn.
<img width="5120" height="2880" alt="hình ảnh" src="https://github.com/user-attachments/assets/d8b09f48-cb4d-41a6-b678-ac93e551f257" />

rj-sparky-fitness là một nền tảng theo dõi thể chất tự lưu trữ, bao gồm:

- Một máy chủ backend (API + lưu trữ dữ liệu)
- Một giao diện frontend trên nền web
- Ứng dụng di động gốc cho iOS và Android
- Ứng dụng đồng hành cho Apple Watch và Wear OS

Nền tảng lưu trữ và quản lý dữ liệu sức khỏe trên hạ tầng do bạn kiểm soát, không phụ thuộc vào dịch vụ của bên thứ ba.

## Home Assistant

Hiển thị calo, macro, buổi tập và nhiều thông tin khác của hôm nay trong [Home Assistant](https://www.home-assistant.io/), đồng thời ghi nước uống, thuốc, đánh răng và cân nặng từ các tự động hóa của bạn. Cần có máy chủ rj-sparky-fitness đang chạy và một khóa API. Xem [hướng dẫn thiết lập](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/home-assistant.md).

## Tính năng chính

- Theo dõi dinh dưỡng, tập luyện, lượng nước uống, giấc ngủ, nhịn ăn, tâm trạng và số đo cơ thể
- Đặt mục tiêu và check-in hằng ngày
- [Ứng dụng Apple Watch và Wear OS](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/mobile-app/watch-apps.md): mục tiêu, nước, cân nặng, nhịn ăn, thuốc, bài tập và complication trên mặt đồng hồ
- Biểu đồ tương tác và báo cáo dài hạn
- Nhiều hồ sơ người dùng và quyền truy cập cho gia đình
- Giao diện sáng và tối
- OIDC, TOTP, Passkey, MFA, v.v.

## So sánh rj-sparky-fitness

**rj-sparky-fitness là phần mềm công khai mã nguồn (source-available), không phải mã nguồn mở** — [giấy phép](../../LICENSE) chỉ cho phép sử dụng phi thương mại và cần được cấp phép đối với mục đích thương mại.

Hầu hết các ứng dụng chỉ làm một việc. Một ứng dụng dinh dưỡng tốt có giá 40–100 USD mỗi năm; để có đủ mọi thứ mà rj-sparky-fitness cung cấp, bạn cần ba hoặc bốn gói đăng ký cho mỗi người, và vẫn không có một báo cáo chung nào cho tất cả. rj-sparky-fitness làm được điều đó trong một ứng dụng duy nhất, miễn phí, cho cả gia đình.

<sub>Giá niêm yết tại Mỹ, ngày 14/08/2026. [Chi tiết chi phí đầy đủ →](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)</sub>

|                                                                           | **rj-sparky-fitness** | wger | MyFitnessPal | Cronometer | Hevy | Zero | Flo | Garmin Connect | Google Health |
| ------------------------------------------------------------------------- | :-------------------: | :--: | :----------: | :--------: | :--: | :--: | :-: | :------------: | :-----------: |
| Tự lưu trữ, dữ liệu vẫn thuộc về bạn                                      |          ⭐           |  ✅  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |
| Không đăng ký, không quảng cáo                                            |          ✅           |  ✅  |      ❌      |     🟡     |  🟡  |  ❌  | ❌  |       ✅       |      🟡       |
| Dinh dưỡng, sức mạnh, giấc ngủ, nhịn ăn, chu kỳ và thuốc ở cùng một nơi\* |          ⭐           |  🟡  |      🟡      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| Toàn bộ lịch sử và báo cáo theo khoảng thời gian tùy chọn                 |      ✅ miễn phí      |  🟡  |      💰      |     💰     |  💰  |  💰  | 💰  |       ✅       |      💰       |
| Đồng bộ thiết bị đeo và nền tảng sức khỏe                                 |     ✅ 8+ dịch vụ     |  ❌  |      ✅      |     ⭐     |  ✅  |  🟡  | 🟡  |       🟡       |      ✅       |
| Chia sẻ gia đình với phân quyền chi tiết                                  |      ⭐ 7 quyền       |  ❌  |      ❌      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| Nhập CSV và xuất dữ liệu miễn phí                                         |          ✅           |  🟡  |      💰      |     ✅     |  ✅  |  🟡  | 🟡  |       🟡       |      ❌       |
| Máy chủ MCP + dùng LLM của riêng bạn                                      |          ⭐           |  🟡  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |

⭐ nổi bật &nbsp;•&nbsp; ✅ được hỗ trợ &nbsp;•&nbsp; 🟡 một phần &nbsp;•&nbsp; 💰 chỉ gói trả phí &nbsp;•&nbsp; ❌ không hỗ trợ

<sub>\* Các giai đoạn giấc ngủ, HRV và đường huyết được nhập từ đồng hồ, điện thoại hoặc máy đo của bạn. rj-sparky-fitness lưu trữ, phân tích và vẽ biểu đồ cho chúng chứ không tự đo.</sub>

> **Bảng này do chính dự án được so sánh viết, vì vậy hãy đọc với tinh thần đó.** Đã được kiểm tra vào ngày 14/08/2026 dựa trên tài liệu chính thức, kho mã nguồn và trang cửa hàng ứng dụng; một số thông tin có thể đã lỗi thời. Nếu một ô nào đó sai hoặc không công bằng với dự án khác, hãy [mở một issue](https://github.com/Planeshiffhter/rj-sparky-fitness/issues) — những đính chính khiến rj-sparky-fitness trông _kém hơn_ cũng được hoan nghênh như nhau.

**[Xem bảng so sánh đầy đủ →](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)** — 17 ứng dụng thuộc các nhóm tự lưu trữ, dinh dưỡng, chuyên biệt và hệ sinh thái thiết bị, cùng những điểm mà mỗi ứng dụng vượt trội hơn chúng tôi.

## Tích hợp sức khỏe, thiết bị và dữ liệu

rj-sparky-fitness tích hợp với các nền tảng bên ngoài, thiết bị đeo và cơ sở dữ liệu tham chiếu về sức khỏe, dinh dưỡng và thể hình:

### Thiết bị đeo và nền tảng sức khỏe

- **Apple Health** (iOS)
- **Google Health Connect** (Android)
- **Google Health API**
- **Garmin Connect**
- **Fitbit**
- **Polar Flow**
- **Oura**
- **Withings**
- **COROS**
- **Amazfit / Zepp** (thử nghiệm, qua ZeppBridge)

### Bài tập và theo dõi hoạt động

- **Strava** (đã thử nghiệm một phần)
- **Hevy**
- **Liftosaur**
- **Intervals.icu**

### Cơ sở dữ liệu thực phẩm và dinh dưỡng

Ứng dụng có mười ba nhà cung cấp: các cơ sở dữ liệu bên dưới (trừ Nutritionix), cùng Mealie và Tandoor trong mục Trình quản lý công thức.

- **Open Food Facts**
- **USDA FoodData Central**
- **CookTool** (nguyên liệu tham chiếu của USDA)
- **NutrientGraph** (cơ sở dữ liệu đồ thị đa ngôn ngữ với bộ dữ liệu USDA và CIQUAL của Pháp)
- **food-info.org** (bảng thành phần thực phẩm)
- **FatSecret**
- **Nutritionix** (cũ; vẫn tìm kiếm được nếu đã cấu hình nhà cung cấp Nutritionix đang hoạt động, không tính trong 13)
- **Swiss Food Database**
- **Canadian Nutrient File (Health Canada)**
- **Swedish Food Agency (Livsmedelsverket)**
- **Norish**
- **Yazio** (dùng API không chính thức)

### Trình quản lý công thức nấu ăn

- **Mealie**
- **Tandoor**

### Thư viện bài tập

- **Free Exercise DB** (GitHub)
- **Wger**

### Thực phẩm bổ sung và vi chất dinh dưỡng

- **NIH Dietary Supplement Label Database**

### Lộ trình và thời tiết

- **Valhalla** (phân tích độ cao và lộ trình)
- **Open-Meteo** (thời tiết lịch sử và dự báo)

Các tích hợp tự động đồng bộ dữ liệu hoạt động như số bước, buổi tập và giấc ngủ, cùng với các chỉ số sức khỏe như cân nặng và số đo cơ thể, về máy chủ rj-sparky-fitness của bạn.

## Tính năng AI tùy chọn (Beta)

SparkyAI cung cấp giao diện trò chuyện để ghi lại dữ liệu và xem lại tiến độ.

- Ghi lại thức ăn, bài tập, chỉ số cơ thể và số bước qua trò chuyện
- Tải lên ảnh món ăn để tự động ghi lại bữa ăn
- Lưu lịch sử trò chuyện để hỏi tiếp

### Nhà cung cấp AI được hỗ trợ (BYOK và cục bộ)

- **Cục bộ và tự lưu trữ**: Ollama, tương thích OpenAI (LocalAI, vLLM, LM Studio)
- **Nhà cung cấp đám mây**: OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, Mistral, xAI (Grok), Perplexity

Lưu ý: Các tính năng AI hoàn toàn là tùy chọn.

## Cài đặt

Chọn một trong hai cách để chạy rj-sparky-fitness:

### 1. Tự lưu trữ

Khởi chạy máy chủ rj-sparky-fitness chỉ trong vài phút bằng Docker Compose:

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

_Lưu ý: Để biết đầy đủ các tùy chọn cấu hình, reverse proxy và các phương thức cài đặt khác, hãy truy cập [Trang tài liệu](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs)._

### 2. Đám mây (dành cho người dùng không chuyên kỹ thuật)

Nếu bạn không phải người dùng kỹ thuật và không muốn chạy rj-sparky-fitness trên máy chủ của riêng mình, bạn có thể triển khai một phiên bản được lưu trữ trên đám mây thông qua một trong các nhà cung cấp sau.

<a href="https://www.pikapods.com/pods?run=sparkyfitness">
  <img src="https://www.pikapods.com/static/run-button.svg" height="70" width="150" alt="Chạy trên PikaPods">
</a>
<br>
<a href="https://zenith.hosting/host/sparkyfitness?ref=gh">
  <img src="https://cdn.zenith.hosting/buttons/deploy-with-zenith.svg" height="70" width="150" alt="Triển khai với Zenith">
</a>

> **Lưu ý:** Đây là các dịch vụ độc lập của bên thứ ba. Chúng tôi khuyến khích bạn tìm hiểu các tính năng của từng nhà cung cấp để chọn ra dịch vụ phù hợp nhất với nhu cầu của mình.

## 🎥 Video hướng dẫn

[![Xem video](https://img.youtube.com/vi/B13IiL2DeQc/maxresdefault.jpg)](https://www.youtube.com/watch?v=B13IiL2DeQc)

Video hướng dẫn nhanh 2 phút về cách cài đặt rj-sparky-fitness (ứng dụng theo dõi thể chất tự lưu trữ).

## Tài liệu

Để xem hướng dẫn cài đặt đầy đủ, các tùy chọn cấu hình và tài liệu phát triển, vui lòng truy cập [Trang tài liệu](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs) của chúng tôi.

### Liên kết nhanh

- **[Hướng dẫn cài đặt](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/docker-compose.md)** - Triển khai và cấu hình
- **[Trình tạo .env tương tác](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/env-generator.md)** - Công cụ tạo cấu hình `.env` chạy phía trình duyệt
- **[Tổng quan tính năng](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/index.md)** - Tài liệu đầy đủ về các tính năng
- **[Quy trình phát triển](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/developer/getting-started.md)** - Hướng dẫn cho nhà phát triển và quy trình đóng góp
- **[Thông tin ứng dụng iOS](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Apple-Health-Integration)** và **[Thông tin ứng dụng Android](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Android-Mobile-App)**

### Cần trợ giúp?

- Đăng bài trong mục issues/discussions trên Github.
- Để được phản hồi nhanh hơn và nhận trợ giúp từ các thành viên khác trong cộng đồng, **[Tham gia Discord của chúng tôi](https://github.com/Planeshiffhter/rj-sparky-fitness/discussions)**

## Lịch sử sao

## Bản dịch

**[Bản dịch trên Weblate](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/SparkyFitnessFrontend/public/locales)**

## Hoạt động của kho mã

## Người đóng góp

<a href="https://github.com/Planeshiffhter/rj-sparky-fitness/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=Planeshiffhter/rj-sparky-fitness" width="100%" alt="Những người đóng góp cho rj-sparky-fitness"/>
</a>

## ⚠️ Vấn đề đã biết / Tính năng Beta ⚠️

rj-sparky-fitness đang được phát triển tích cực.
Các thay đổi phá vỡ tương thích có thể xảy ra giữa các bản phát hành.

- Không khuyến khích tự động cập nhật container
- Luôn đọc ghi chú phát hành trước khi nâng cấp

Các tính năng sau hiện đang trong giai đoạn beta và có thể chưa được kiểm thử kỹ lưỡng. Hãy lường trước khả năng có lỗi hoặc chức năng chưa hoàn chỉnh:

- Chatbot AI
- Quyền truy cập cho Gia đình và Bạn bè
- Tài liệu API

_Đây là bản dịch của README tiếng Anh. Nếu có bất kỳ điểm nào khác biệt, [phiên bản tiếng Anh](../../README.md) là bản tham chiếu._
