<p align="center">
  <a href="../../README.md">English</a> ·
  <a href="README_zh-CN.md">简体中文</a> ·
  <a href="README_zh-TW.md">繁體中文</a> ·
  <b>日本語</b> ·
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

MyFitnessPal、Flo、Hevy、Shotsy などに代わる、セルフホスト型でプライバシー重視の選択肢です。栄養、運動、身体測定値、健康データを記録しながら、データを完全に自分の管理下に置けます。
<img width="5120" height="2880" alt="画像" src="https://github.com/user-attachments/assets/d8b09f48-cb4d-41a6-b678-ac93e551f257" />

rj-sparky-fitness は、次の要素で構成されるセルフホスト型のフィットネス記録プラットフォームです。

- バックエンドサーバー（API + データストレージ）
- Web ベースのフロントエンド
- iOS および Android 向けのネイティブモバイルアプリ
- Apple Watch・Wear OS 向けコンパニオンアプリ

サードパーティのサービスに頼ることなく、あなたが管理するインフラ上で健康データを保存・管理します。

## Home Assistant

今日のカロリー、マクロ栄養素、ワークアウトなどを [Home Assistant](https://www.home-assistant.io/) に表示し、オートメーションから水分、服薬、歯みがき、体重を記録できます。稼働中の rj-sparky-fitness サーバーと API キーが必要です。[セットアップガイド](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/home-assistant.md)をご覧ください。

## 主な機能

- 栄養、運動、水分補給、睡眠、断食、気分、身体測定の記録
- 目標設定と毎日のチェックイン
- [Apple Watch・Wear OS アプリ](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/mobile-app/watch-apps.md): 目標、水分、体重、断食、服薬、ワークアウト、文字盤のコンプリケーション
- インタラクティブなグラフと長期レポート
- 複数のユーザープロフィールと家族アクセス
- ライトテーマとダークテーマ
- OIDC、TOTP、Passkey、MFA など

## rj-sparky-fitness と他アプリの比較

**rj-sparky-fitness はソース公開（source-available）であり、オープンソースではありません** —— [ライセンス](../../LICENSE)は非商用で、商用利用には許可が必要です。

ほとんどのアプリは一つのことしかできません。優れた栄養管理アプリ一つで年間 40～100 ドルかかります。rj-sparky-fitness がカバーする範囲をすべて揃えるには、1 人あたり 3～4 つのサブスクリプションが必要で、それでもそれらを横断する単一のレポートは得られません。rj-sparky-fitness なら一つのアプリで、無料で、家族全員が使えます。

<sub>米国の定価、2026 年 8 月 14 日時点。[費用の詳細な内訳 →](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)</sub>

|                                                      | **rj-sparky-fitness** | wger | MyFitnessPal | Cronometer | Hevy | Zero | Flo | Garmin Connect | Google Health |
| ---------------------------------------------------- | :-------------------: | :--: | :----------: | :--------: | :--: | :--: | :-: | :------------: | :-----------: |
| セルフホストで、データは自分のもの                   |          ⭐           |  ✅  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |
| サブスクなし、広告なし                               |          ✅           |  ✅  |      ❌      |     🟡     |  🟡  |  ❌  | ❌  |       ✅       |      🟡       |
| 栄養、筋トレ、睡眠、断食、月経周期、服薬を一か所で\* |          ⭐           |  🟡  |      🟡      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| 全履歴と任意の期間のレポート                         |        ✅ 無料        |  🟡  |      💰      |     💰     |  💰  |  💰  | 💰  |       ✅       |      💰       |
| ウェアラブル・健康プラットフォームとの同期           |  ✅ 8 以上のサービス  |  ❌  |      ✅      |     ⭐     |  ✅  |  🟡  | 🟡  |       🟡       |      ✅       |
| きめ細かな権限付きの家族共有                         |    ⭐ 7 種類の権限    |  ❌  |      ❌      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| CSV インポートと無料のデータエクスポート             |          ✅           |  🟡  |      💰      |     ✅     |  ✅  |  🟡  | 🟡  |       🟡       |      ❌       |
| MCP サーバー + 好きな LLM を利用可能                 |          ⭐           |  🟡  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |

⭐ 特に優れている &nbsp;•&nbsp; ✅ 対応 &nbsp;•&nbsp; 🟡 一部対応 &nbsp;•&nbsp; 💰 有料プランのみ &nbsp;•&nbsp; ❌ 非対応

<sub>\* 睡眠ステージ、HRV、血糖値は、お使いのウォッチ、スマートフォン、測定器からインポートされます。rj-sparky-fitness 自体が測定するのではなく、それらを保存・分析・グラフ化します。</sub>

> **この表は比較される側のプロジェクト自身が作成したものです。その前提でお読みください。** 2026 年 8 月 14 日に公式ドキュメント、リポジトリ、ストア掲載情報と照合しましたが、一部はすでに古くなっている可能性があります。誤りや他のプロジェクトにとって不公平なセルがあれば、[issue を作成](https://github.com/Planeshiffhter/rj-sparky-fitness/issues)してください —— rj-sparky-fitness の評価が*下がる*ような訂正も同じく歓迎します。

**[完全な比較を見る →](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)** —— セルフホスト、栄養、専門特化、デバイスエコシステムの各カテゴリにわたる 17 のアプリと、それぞれが私たちより優れている点を紹介しています。

## 健康・デバイス・データ連携

rj-sparky-fitness は、健康・栄養・フィットネスの分野で、外部プラットフォーム、ウェアラブル、参照データベースと連携します。

### ウェアラブル・健康プラットフォーム

- **Apple Health** (iOS)
- **Google Health Connect** (Android)
- **Google Health API**
- **Garmin Connect**
- **Fitbit**
- **Polar Flow**
- **Oura**
- **Withings**
- **COROS**
- **Amazfit / Zepp**（実験的、ZeppBridge 経由）

### ワークアウト・アクティビティ記録

- **Strava**（一部のみテスト済み）
- **Hevy**
- **Liftosaur**
- **Intervals.icu**

### 食品・栄養データベース

アプリで利用できるプロバイダーは13件です。以下のデータベース（Nutritionix を除く）と、レシピマネージャーの Mealie と Tandoor が対象です。

- **Open Food Facts**
- **USDA FoodData Central**
- **CookTool**（USDA の基準食材）
- **NutrientGraph**（USDA とフランスの CIQUAL のデータセットを収録した多言語グラフデータベース）
- **food-info.org**（食品成分パネル）
- **FatSecret**
- **Nutritionix** （旧式。有効な Nutritionix プロバイダーが設定済みの場合は引き続き検索できますが、13には含まれません）
- **Swiss Food Database**
- **Canadian Nutrient File (Health Canada)**
- **Swedish Food Agency (Livsmedelsverket)**
- **Norish**
- **Yazio**（非公式 API を使用）

### レシピ管理

- **Mealie**
- **Tandoor**

### エクササイズライブラリ

- **Free Exercise DB** (GitHub)
- **Wger**

### サプリメント・微量栄養素

- **NIH Dietary Supplement Label Database**

### ルート・天気

- **Valhalla**（標高・ルート分析）
- **Open-Meteo**（過去の天気・予報）

連携機能により、歩数、ワークアウト、睡眠などのアクティビティデータや、体重や身体測定値などの健康指標が、あなたの rj-sparky-fitness サーバーへ自動的に同期されます。

## オプションの AI 機能（ベータ版）

SparkyAI は、データの記録や進捗の確認ができる対話型インターフェースを提供します。

- チャットで食事、運動、身体データ、歩数を記録
- 食事の画像をアップロードして自動で食事を記録
- 会話履歴を保持し、続けて質問が可能

### 対応 AI プロバイダー（BYOK・ローカル）

- **ローカル・セルフホスト**: Ollama, OpenAI 互換 (LocalAI, vLLM, LM Studio)
- **クラウドプロバイダー**: OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, Mistral, xAI (Grok), Perplexity

注意: AI 機能は完全に任意です。

## インストール

rj-sparky-fitness を動かす方法は次の 2 つから選べます。

### 1. セルフホスト

Docker Compose を使えば、数分で rj-sparky-fitness サーバーを起動できます。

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

_注意: 設定オプションの全容、リバースプロキシ、その他のインストール方法については、[ドキュメントサイト](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs)をご覧ください。_

### 2. クラウド（技術に詳しくない方向け）

技術に詳しくなく、自分のサーバーで rj-sparky-fitness を動かしたくない場合は、次のいずれかのプロバイダーを使ってクラウド上にホスト型インスタンスをデプロイできます。

<a href="https://www.pikapods.com/pods?run=sparkyfitness">
  <img src="https://www.pikapods.com/static/run-button.svg" height="70" width="150" alt="PikaPods で実行">
</a>
<br>
<a href="https://zenith.hosting/host/sparkyfitness?ref=gh">
  <img src="https://cdn.zenith.hosting/buttons/deploy-with-zenith.svg" height="70" width="150" alt="Zenith でデプロイ">
</a>

> **注意:** これらは独立したサードパーティのサービスです。各プロバイダーが提供する機能を確認し、ご自身のニーズに最も合うものを選んでください。

## 🎥 動画チュートリアル

[![動画を見る](https://img.youtube.com/vi/B13IiL2DeQc/maxresdefault.jpg)](https://www.youtube.com/watch?v=B13IiL2DeQc)

rj-sparky-fitness（セルフホスト型フィットネストラッカー）のインストール方法を紹介する 2 分間のクイックチュートリアルです。

## ドキュメント

完全なインストールガイド、設定オプション、開発者向けドキュメントについては、[ドキュメントサイト](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs)をご覧ください。

### クイックリンク

- **[インストールガイド](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/docker-compose.md)** - デプロイと設定
- **[インタラクティブ .env ジェネレーター](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/env-generator.md)** - クライアントサイドで動く `.env` 設定ビルダー
- **[機能の概要](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/index.md)** - すべての機能のドキュメント
- **[開発ワークフロー](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/developer/getting-started.md)** - 開発者ガイドとコントリビューションの手順
- **[iOS アプリ情報](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Apple-Health-Integration)** と **[Android アプリ情報](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Android-Mobile-App)**

### お困りですか？

- Github の issues/discussion に投稿してください。
- より早い回答や他のコミュニティメンバーからのサポートが必要なら、**[Discord に参加](https://github.com/Planeshiffhter/rj-sparky-fitness/discussions)**してください

## スター履歴

## 翻訳

**[Weblate での翻訳](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/SparkyFitnessFrontend/public/locales)**

## リポジトリのアクティビティ

## コントリビューター

<a href="https://github.com/Planeshiffhter/rj-sparky-fitness/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=Planeshiffhter/rj-sparky-fitness" width="100%" alt="rj-sparky-fitness のコントリビューター"/>
</a>

## ⚠️ 既知の問題 / ベータ機能 ⚠️

rj-sparky-fitness は活発に開発中です。
リリース間で互換性のない変更が発生する可能性があります。

- コンテナの自動更新は推奨されません
- アップグレード前には必ずリリースノートを確認してください

以下の機能は現在ベータ版で、十分にテストされていない可能性があります。バグや未完成の機能があることをご承知おきください。

- AI チャットボット
- 家族・友人アクセス
- API ドキュメント

_これは英語版 README の翻訳です。内容に相違がある場合は、[英語版](../../README.md)が正となります。_
