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
  <b>Español</b> ·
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

Una alternativa autoalojada y centrada en la privacidad a MyFitnessPal, Flo, Hevy, Shotsy y más. Registra nutrición, ejercicio, métricas corporales y datos de salud manteniendo el control total de tus datos.
<img width="5120" height="2880" alt="imagen" src="https://github.com/user-attachments/assets/d8b09f48-cb4d-41a6-b678-ac93e551f257" />

rj-sparky-fitness es una plataforma autoalojada de seguimiento fitness compuesta por:

- Un servidor backend (API + almacenamiento de datos)
- Un frontend web
- Apps móviles nativas para iOS y Android
- Apps complementarias para Apple Watch y Wear OS

Almacena y gestiona los datos de salud en una infraestructura que tú controlas, sin depender de servicios de terceros.

## Home Assistant

Muestra las calorías, macros, entrenamientos y más de hoy en [Home Assistant](https://www.home-assistant.io/), y registra agua, medicación, cepillado y peso desde tus automatizaciones. Necesita un servidor rj-sparky-fitness en funcionamiento y una clave de API. Consulta la [guía de configuración](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/home-assistant.md).

## Funciones principales

- Seguimiento de nutrición, ejercicio, hidratación, sueño, ayuno, estado de ánimo y medidas corporales
- Definición de objetivos y registros diarios
- [Apps para Apple Watch y Wear OS](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/mobile-app/watch-apps.md): objetivos, agua, peso, ayuno, medicación, entrenamientos y complicaciones de esfera
- Gráficos interactivos e informes a largo plazo
- Varios perfiles de usuario y acceso familiar
- Temas claro y oscuro
- OIDC, TOTP, Passkey, MFA, etc.

## Cómo se compara rj-sparky-fitness

**rj-sparky-fitness es de código disponible, no de código abierto**: la [licencia](../../LICENSE) es no comercial y exige permiso para el uso comercial.

La mayoría de las apps hacen una sola cosa. Una buena app de nutrición cuesta entre 40 y 100 $ al año; cubrir todo lo que cubre rj-sparky-fitness supone tres o cuatro suscripciones, por persona, y aun así sin un único informe que lo reúna todo. rj-sparky-fitness lo hace en una sola app, gratis, para todo el hogar.

<sub>Precios de lista en EE. UU., 14 de agosto de 2026. [Desglose completo de costes →](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)</sub>

|                                                                        | **rj-sparky-fitness** | wger | MyFitnessPal | Cronometer | Hevy | Zero | Flo | Garmin Connect | Google Health |
| ---------------------------------------------------------------------- | :-------------------: | :--: | :----------: | :--------: | :--: | :--: | :-: | :------------: | :-----------: |
| Autoalojado, tus datos siguen siendo tuyos                             |          ⭐           |  ✅  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |
| Sin suscripción ni anuncios                                            |          ✅           |  ✅  |      ❌      |     🟡     |  🟡  |  ❌  | ❌  |       ✅       |      🟡       |
| Nutrición, fuerza, sueño, ayuno, ciclo y medicación en un solo lugar\* |          ⭐           |  🟡  |      🟡      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| Historial completo e informes por rango de fechas personalizado        |       ✅ gratis       |  🟡  |      💰      |     💰     |  💰  |  💰  | 💰  |       ✅       |      💰       |
| Sincronización con wearables y plataformas de salud                    | ✅ más de 8 servicios |  ❌  |      ✅      |     ⭐     |  ✅  |  🟡  | 🟡  |       🟡       |      ✅       |
| Compartir en familia con permisos granulares                           |     ⭐ 7 permisos     |  ❌  |      ❌      |     🟡     |  ❌  |  ❌  | ❌  |       🟡       |      🟡       |
| Importación CSV y exportación de datos gratuita                        |          ✅           |  🟡  |      💰      |     ✅     |  ✅  |  🟡  | 🟡  |       🟡       |      ❌       |
| Servidor MCP + usa tu propio LLM                                       |          ⭐           |  🟡  |      ❌      |     ❌     |  ❌  |  ❌  | ❌  |       ❌       |      ❌       |

⭐ destacado &nbsp;•&nbsp; ✅ compatible &nbsp;•&nbsp; 🟡 parcial &nbsp;•&nbsp; 💰 solo en plan de pago &nbsp;•&nbsp; ❌ no compatible

<sub>\* Las fases del sueño, la VFC y la glucosa en sangre se importan desde tu reloj, teléfono o glucómetro. rj-sparky-fitness las almacena, analiza y representa en gráficos, pero no las mide por sí mismo.</sub>

> **Esta tabla la ha escrito el propio proyecto que se compara, así que léela con eso en mente.** Revisada el 14 de agosto de 2026 frente a documentación oficial, repositorios y fichas de las tiendas; parte de ella ya está desactualizada. Si alguna celda es incorrecta o injusta con otro proyecto, [abre un issue](https://github.com/Planeshiffhter/rj-sparky-fitness/issues): las correcciones que dejan a rj-sparky-fitness _peor_ parado son igual de bienvenidas.

**[Ver la comparación completa →](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/comparison.md)**: 17 apps de las categorías autoalojadas, de nutrición, especializadas y de ecosistemas de dispositivos, además de en qué nos supera cada una.

## Integraciones de salud, dispositivos y datos

rj-sparky-fitness se integra con plataformas externas, wearables y bases de datos de referencia de salud, nutrición y fitness:

### Wearables y plataformas de salud

- **Apple Health** (iOS)
- **Google Health Connect** (Android)
- **Google Health API**
- **Garmin Connect**
- **Fitbit**
- **Polar Flow**
- **Oura**
- **Withings**
- **COROS**
- **Amazfit / Zepp** (experimental, mediante ZeppBridge)

### Entrenamientos y seguimiento de actividad

- **Strava** (probado parcialmente)
- **Hevy**
- **Liftosaur**
- **Intervals.icu**

### Bases de datos de alimentos y nutrición

En la aplicación hay trece proveedores disponibles: las bases de datos de abajo (excepto Nutritionix), además de Mealie y Tandoor en Gestores de recetas.

- **Open Food Facts**
- **USDA FoodData Central**
- **CookTool** (ingredientes de referencia del USDA)
- **NutrientGraph** (base de datos en grafo multilingüe con los conjuntos de datos del USDA y del CIQUAL francés)
- **food-info.org** (panel de composición de alimentos)
- **FatSecret**
- **Nutritionix** (heredado; sigue permitiendo búsquedas donde ya hay un proveedor Nutritionix activo; no se cuenta entre los 13)
- **Swiss Food Database**
- **Canadian Nutrient File (Health Canada)**
- **Swedish Food Agency (Livsmedelsverket)**
- **Norish**
- **Yazio** (usa una API no oficial)

### Gestores de recetas

- **Mealie**
- **Tandoor**

### Bibliotecas de ejercicios

- **Free Exercise DB** (GitHub)
- **Wger**

### Suplementos y micronutrientes

- **NIH Dietary Supplement Label Database**

### Rutas y meteorología

- **Valhalla** (análisis de altitud y rutas)
- **Open-Meteo** (tiempo histórico y previsión)

Las integraciones sincronizan automáticamente con tu servidor rj-sparky-fitness datos de actividad como pasos, entrenamientos y sueño, junto con métricas de salud como el peso y las medidas corporales.

## Funciones de IA opcionales (beta)

SparkyAI ofrece una interfaz conversacional para registrar datos y revisar tu progreso.

- Registra comida, ejercicio, datos corporales y pasos mediante el chat
- Sube fotos de comida para registrar las comidas automáticamente
- Conserva el historial de la conversación para hacer seguimiento

### Proveedores de IA compatibles (BYOK y local)

- **Locales y autoalojados**: Ollama, compatibles con OpenAI (LocalAI, vLLM, LM Studio)
- **Proveedores en la nube**: OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, Mistral, xAI (Grok), Perplexity

Nota: las funciones de IA son totalmente opcionales.

## Instalación

Elige una de estas dos formas de ejecutar rj-sparky-fitness:

### 1. Autoalojado

Pon en marcha un servidor rj-sparky-fitness en minutos con Docker Compose:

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

_Nota: para ver todas las opciones de configuración, proxies inversos y métodos de instalación alternativos, visita el [sitio de documentación](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs)._

### 2. En la nube (para usuarios no técnicos)

Si no eres un usuario técnico y prefieres no ejecutar rj-sparky-fitness en tu propio servidor, puedes desplegar una instancia alojada en la nube con uno de los siguientes proveedores.

<a href="https://www.pikapods.com/pods?run=sparkyfitness">
  <img src="https://www.pikapods.com/static/run-button.svg" height="70" width="150" alt="Ejecutar en PikaPods">
</a>
<br>
<a href="https://zenith.hosting/host/sparkyfitness?ref=gh">
  <img src="https://cdn.zenith.hosting/buttons/deploy-with-zenith.svg" height="70" width="150" alt="Desplegar con Zenith">
</a>

> **Nota:** son servicios independientes de terceros. Te animamos a explorar las funciones de cada proveedor para decidir cuál se adapta mejor a tus necesidades.

## 🎥 Videotutorial

[![Ver el vídeo](https://img.youtube.com/vi/B13IiL2DeQc/maxresdefault.jpg)](https://www.youtube.com/watch?v=B13IiL2DeQc)

Tutorial rápido de 2 minutos que muestra cómo instalar rj-sparky-fitness (registro de actividad física autoalojado).

## Documentación

Para guías de instalación completas, opciones de configuración y documentación para desarrolladores, visita nuestro [sitio de documentación](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/docs).

### Enlaces rápidos

- **[Guía de instalación](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/docker-compose.md)** - Despliegue y configuración
- **[Generador interactivo de .env](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/install/env-generator.md)** - Generador de configuración `.env` en el navegador
- **[Resumen de funciones](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/features/index.md)** - Documentación completa de funciones
- **[Flujo de desarrollo](https://github.com/Planeshiffhter/rj-sparky-fitness/blob/main/docs/src/developer/getting-started.md)** - Guía para desarrolladores y proceso de contribución
- **[Información de la app para iOS](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Apple-Health-Integration)** e **[información de la app para Android](https://github.com/Planeshiffhter/rj-sparky-fitness/wiki/Android-Mobile-App)**

### ¿Necesitas ayuda?

- Publica en los issues o discusiones de Github.
- Para obtener una respuesta más rápida y ayuda de otros miembros de la comunidad, **[únete a nuestro Discord](https://github.com/Planeshiffhter/rj-sparky-fitness/discussions)**

## Historial de estrellas

## Traducciones

**[Traducciones en Weblate](https://github.com/Planeshiffhter/rj-sparky-fitness/tree/main/SparkyFitnessFrontend/public/locales)**

## Actividad del repositorio

## Colaboradores

<a href="https://github.com/Planeshiffhter/rj-sparky-fitness/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=Planeshiffhter/rj-sparky-fitness" width="100%" alt="Colaboradores de rj-sparky-fitness"/>
</a>

## ⚠️ Problemas conocidos / Funciones en beta ⚠️

rj-sparky-fitness está en desarrollo activo.
Pueden producirse cambios incompatibles entre versiones.

- No se recomienda actualizar los contenedores automáticamente
- Revisa siempre las notas de la versión antes de actualizar

Las siguientes funciones están actualmente en beta y puede que no se hayan probado a fondo. Es posible que encuentres errores o funcionalidades incompletas:

- Chatbot de IA
- Acceso para familia y amigos
- Documentación de la API

_Esta es una traducción del README en inglés. Si hay alguna diferencia, la [versión en inglés](../../README.md) es la de referencia._
