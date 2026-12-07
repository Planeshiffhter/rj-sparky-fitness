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
  <b>Português (Brasil)</b> ·
  <a href="README_nl.md">Nederlands</a> ·
  <a href="README_pl.md">Polski</a> ·
  <a href="README_ar.md">العربية</a> ·
  <a href="README_fa.md">فارسی</a> ·
  <a href="README_tr.md">Türkçe</a> ·
  <a href="README_vi.md">Tiếng Việt</a> ·
  <a href="README_id.md">Bahasa Indonesia</a>
</p>

# rj-sparky-fitness

Uma alternativa auto-hospedada e focada em privacidade ao MyFitnessPal, Flo, Hevy, Shotsy e outros. Acompanhe nutrição, exercícios, medidas corporais e dados de saúde mantendo o controle total dos seus dados.
<img width="5120" height="2880" alt="imagem" src="https://github.com/user-attachments/assets/d8b09f48-cb4d-41a6-b678-ac93e551f257" />

rj-sparky-fitness é uma plataforma auto-hospedada de acompanhamento fitness composta por:

- Um servidor backend (API + armazenamento de dados)
- Um frontend web
- Apps móveis nativos para iOS e Android
- Apps complementares para Apple Watch e Wear OS

Ele armazena e gerencia dados de saúde em uma infraestrutura que você controla, sem depender de serviços de terceiros.

## Home Assistant

Mostre as calorias, macros, treinos e mais de hoje no [Home Assistant](https://www.home-assistant.io/) e registre água, medicamentos, escovação e peso a partir das suas automações. É preciso ter um servidor rj-sparky-fitness em execução e uma chave de API. Veja o [guia de configuração](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/home-assistant.md).

## Principais recursos

- Acompanhamento de nutrição, exercícios, hidratação, sono, jejum, humor e medidas corporais
- Definição de metas e check-ins diários
- [Apps para Apple Watch e Wear OS](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/mobile-app/watch-apps.md): metas, água, peso, jejum, medicamentos, treinos e complicações do mostrador
- Gráficos interativos e relatórios de longo prazo
- Vários perfis de usuário e acesso familiar
- Temas claro e escuro
- OIDC, TOTP, Passkey, MFA etc.

## Como o rj-sparky-fitness se compara

**O rj-sparky-fitness é source-available, não open source**: a [licença](../../LICENSE) é não comercial e exige permissão para uso comercial.

A maioria dos apps faz uma coisa só. Um bom app de nutrição custa de US$ 40 a US$ 100 por ano; cobrir tudo o que o rj-sparky-fitness cobre significa três ou quatro assinaturas, por pessoa, e mesmo assim sem um relatório único que reúna tudo. O rj-sparky-fitness faz isso em um só app, de graça, para toda a casa.

<sub>Preços de tabela nos EUA, 14 de agosto de 2026. [Detalhamento completo dos custos →](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)</sub>

|                                                                     | **rj-sparky-fitness** | wger | MyFitnessPal | Cronometer | Hevy | Zero | Flo | Garmin Connect | Google Health |
| ------------------------------------------------------------------- | :-------------------: | :--: | :----------: | :--------: | :--: | :--: | :-: | :------------: | :-----------: |
| Auto-hospedado, seus dados continuam seus                           |          ⭐           |  ✅  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |
| Sem assinatura, sem anúncios                                        |          ✅           |  ✅  |      ❌      |     🟡     |  🟡  |  ❌  | ❌  |       ✅       |      🟡       |
| Nutrição, força, sono, jejum, ciclo e medicamentos em um só lugar\* |          ⭐           |  🟡  |      🟡      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| Histórico completo e relatórios com período personalizado           |       ✅ grátis       |  🟡  |      💰      |     💰     |  💰  |  💰  | 💰  |       ✅       |      💰       |
| Sincronização com wearables e plataformas de saúde                  | ✅ mais de 8 serviços |  ❌  |      ✅      |     ⭐     |  ✅  |  🟡  | 🟡  |       🟡       |      ✅       |
| Compartilhamento familiar com permissões granulares                 |    ⭐ 7 permissões    |  ❌  |      ❌      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| Importação de CSV e exportação de dados gratuita                    |          ✅           |  🟡  |      💰      |     ✅     |  ✅  |  🟡  | 🟡  |       🟡       |      ❌       |
| Servidor MCP + use seu próprio LLM                                  |          ⭐           |  🟡  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |

⭐ destaque &nbsp;•&nbsp; ✅ suportado &nbsp;•&nbsp; 🟡 parcial &nbsp;•&nbsp; 💰 só no plano pago &nbsp;•&nbsp; ❌ não suportado

<sub>\* Fases do sono, VFC e glicemia são importadas do seu relógio, celular ou glicosímetro. O rj-sparky-fitness armazena, analisa e exibe esses dados em gráficos, mas não os mede por conta própria.</sub>

> **Esta tabela foi escrita pelo próprio projeto que está sendo comparado, então leia com isso em mente.** Verificada em 14 de agosto de 2026 com base em documentação oficial, repositórios e páginas das lojas; parte dela já está desatualizada. Se alguma célula estiver errada ou for injusta com outro projeto, [abra uma issue](https://github.com/Planeshiffhter/rj-sparky-fitness/issues) — correções que deixem o rj-sparky-fitness com uma imagem _pior_ são igualmente bem-vindas.

**[Veja a comparação completa →](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)** — 17 apps nas categorias auto-hospedados, nutrição, especializados e ecossistemas de dispositivos, além de onde cada um deles se sai melhor que nós.

## Integrações de saúde, dispositivos e dados

O rj-sparky-fitness se integra a plataformas externas, wearables e bancos de dados de referência de saúde, nutrição e fitness:

### Wearables e plataformas de saúde

- **Apple Health** (iOS)
- **Google Health Connect** (Android)
- **Google Health API**
- **Garmin Connect**
- **Fitbit**
- **Polar Flow**
- **Oura**
- **Withings**
- **COROS**
- **Amazfit / Zepp** (experimental, via ZeppBridge)

### Treinos e monitoramento de atividades

- **Strava** (parcialmente testado)
- **Hevy**
- **Liftosaur**
- **Intervals.icu**

### Bancos de dados de alimentos e nutrição

Treze provedores estão disponíveis no app: os bancos de dados abaixo (exceto o Nutritionix), mais Mealie e Tandoor em Gerenciadores de receitas.

- **Open Food Facts**
- **USDA FoodData Central**
- **CookTool** (ingredientes de referência do USDA)
- **NutrientGraph** (banco de dados em grafo multilíngue com os conjuntos de dados do USDA e do CIQUAL francês)
- **food-info.org** (painel de composição de alimentos)
- **FatSecret**
- **Nutritionix** (legado; ainda pesquisável onde já há um provedor Nutritionix ativo configurado, não contado entre os 13)
- **Swiss Food Database**
- **Canadian Nutrient File (Health Canada)**
- **Swedish Food Agency (Livsmedelsverket)**
- **Norish**
- **Yazio** (usa uma API não oficial)

### Gerenciadores de receitas

- **Mealie**
- **Tandoor**

### Bibliotecas de exercícios

- **Free Exercise DB** (GitHub)
- **Wger**

### Suplementos e micronutrientes

- **NIH Dietary Supplement Label Database**

### Rotas e clima

- **Valhalla** (análise de altitude e rotas)
- **Open-Meteo** (clima histórico e previsão)

As integrações sincronizam automaticamente com o seu servidor rj-sparky-fitness dados de atividade como passos, treinos e sono, além de métricas de saúde como peso e medidas corporais.

## Recursos opcionais de IA (beta)

O SparkyAI oferece uma interface de conversa para registrar dados e acompanhar seu progresso.

- Registre alimentação, exercícios, dados corporais e passos pelo chat
- Envie fotos de comida para registrar refeições automaticamente
- Mantém o histórico da conversa para perguntas de acompanhamento

### Provedores de IA compatíveis (BYOK e local)

- **Locais e auto-hospedados**: Ollama, compatíveis com OpenAI (LocalAI, vLLM, LM Studio)
- **Provedores em nuvem**: OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, Mistral, xAI (Grok), Perplexity

Observação: os recursos de IA são totalmente opcionais.

## Instalação

Escolha uma das duas formas de executar o rj-sparky-fitness:

### 1. Auto-hospedado

Coloque um servidor rj-sparky-fitness no ar em minutos usando Docker Compose:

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

_Observação: para todas as opções de configuração, proxies reversos e métodos alternativos de instalação, visite o [site de documentação](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs)._

### 2. Nuvem (para usuários não técnicos)

Se você não é um usuário técnico e prefere não executar o rj-sparky-fitness no seu próprio servidor, pode implantar uma instância hospedada na nuvem com um dos provedores a seguir.

<a href="https://www.pikapods.com/pods?run=sparkyfitness">
  <img src="https://www.pikapods.com/static/run-button.svg" height="70" width="150" alt="Executar no PikaPods">
</a>
<br>
<a href="https://zenith.hosting/host/sparkyfitness?ref=gh">
  <img src="https://cdn.zenith.hosting/buttons/deploy-with-zenith.svg" height="70" width="150" alt="Implantar com Zenith">
</a>

> **Observação:** estes são serviços independentes de terceiros. Recomendamos que você explore os recursos oferecidos por cada provedor para descobrir qual atende melhor às suas necessidades.

## 🎥 Tutorial em vídeo

[![Assista ao vídeo](https://img.youtube.com/vi/B13IiL2DeQc/maxresdefault.jpg)](https://www.youtube.com/watch?v=B13IiL2DeQc)

Tutorial rápido de 2 minutos mostrando como instalar o rj-sparky-fitness (rastreador fitness auto-hospedado).

## Documentação

Para guias de instalação completos, opções de configuração e documentação para desenvolvedores, visite nosso [site de documentação](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs).

### Links rápidos

- **[Guia de instalação](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/docker-compose.md)** - Implantação e configurações
- **[Gerador interativo de .env](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/env-generator.md)** - Gerador de configuração `.env` no navegador
- **[Visão geral dos recursos](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/index.md)** - Documentação completa dos recursos
- **[Fluxo de desenvolvimento](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/developer/getting-started.md)** - Guia do desenvolvedor e processo de contribuição
- **[Informações do app para iOS](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Apple-Health-Integration)** e **[informações do app para Android](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Android-Mobile-App)**

### Precisa de ajuda?

- Publique nas issues ou discussões do Github.
- Para ter respostas mais rápidas e ajuda de outros membros da comunidade, **[entre no nosso Discord](https://github.com/Planeshiffhter/rj-sparky-fitness/discussions)**

## Histórico de estrelas

## Traduções

**[Traduções no Weblate](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/SparkyFitnessFrontend/public/locales)**

## Atividade do repositório

## Contribuidores

<a href="https://github.com/Planeshiffhter/rj-sparky-fitness/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=Planeshiffhter/rj-sparky-fitness" width="100%" alt="Colaboradores do rj-sparky-fitness"/>
</a>

## ⚠️ Problemas conhecidos / Recursos em beta ⚠️

O rj-sparky-fitness está em desenvolvimento ativo.
Podem ocorrer mudanças incompatíveis entre versões.

- Não é recomendado atualizar os contêineres automaticamente
- Sempre leia as notas de versão antes de atualizar

Os recursos a seguir estão atualmente em beta e podem não ter sido testados a fundo. Esteja preparado para possíveis bugs ou funcionalidades incompletas:

- Chatbot de IA
- Acesso para família e amigos
- Documentação da API

_Esta é uma tradução do README em inglês. Em caso de divergência, a [versão em inglês](../../README.md) é a referência._
