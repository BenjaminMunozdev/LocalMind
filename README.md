# LocalMind

Cliente de IA para Android. Corre modelos de lenguaje **dentro del teléfono**, sin conexión, con dos motores: llama.cpp para los `.gguf` y LiteRT-LM de Google, con aceleración por GPU, para los `.litertlm`. También puede usar modelos en la nube con cualquier API compatible con OpenAI. La app no trae IA ni clave propia: cada usuario usa su propio modelo o su propia API.

Proyecto personal en desarrollo. No está publicado en Play Store.

Desarrollado con ayuda de Claude Code, el asistente de programación de Anthropic. El diseño, las decisiones y las mediciones en el teléfono son míos.

## Qué hace hoy

**Dos motores locales**
- **`.gguf`** con [llama.rn](https://github.com/mybigday/llama.rn) (llama.cpp), en CPU.
- **`.litertlm`** con [LiteRT-LM](https://github.com/google-ai-edge/LiteRT-LM), el motor de Google AI Edge, mediante un módulo nativo propio en Kotlin. Prueba primero la GPU y, si falla, carga en CPU y lo dice. Se puede elegir CPU o GPU por modelo.
- Los dos formatos se importan igual y la app elige el motor por la extensión del archivo. Los dos cumplen el mismo contrato de chat, así que la conversación no sabe cuál responde.

**Pensada para un teléfono con poca memoria**
- La ventana de contexto y la forma de cargar (repack, tamaño de lote) se ajustan a la memoria libre en el momento de cargar.
- Antes de cargar, avisa si el modelo no cabe, o si solo cabe cerrando otras apps.
- Si Android cerró la app por falta de memoria, lo detecta al volver a abrirla (`ApplicationExitInfo`) y no recarga el modelo sola: explica qué pasó y deja recargarlo a mano.
- La generación sigue con la pantalla apagada (servicio en primer plano y *wake lock*), y la respuesta parcial se guarda cada pocos segundos por si el sistema mata el proceso.

**Modelos en la nube**
- Cualquier proveedor con API compatible con OpenAI, con atajos para OpenRouter, Groq, Gemini y Ollama (este último por HTTPS, por ejemplo vía Tailscale).
- Streaming por SSE, lista de modelos del proveedor, búsqueda y favoritos, todo en el mismo selector que los modelos locales.
- Las claves de API se guardan cifradas con el **Android Keystore**, mediante un módulo nativo en Kotlin. Nunca quedan en texto plano.
- Antes de enviar a la nube una conversación que hasta ese momento no había salido del teléfono, la app lo pregunta.

**Búsqueda web**
- El modelo pide una búsqueda escribiendo `[BUSCAR:consulta]`. La app la intercepta en el stream, busca y le devuelve los resultados.
- Las preguntas que dependen de datos del día (precios, clima, resultados, noticias) se buscan antes de preguntarle al modelo, porque los modelos chicos tienden a contestarlas de memoria con datos viejos.
- Fuentes, en orden: la clave del usuario si la configuró (You.com, Brave Search API o Tavily), el nivel gratuito de You.com y DuckDuckGo. La app se identifica como LocalMind y no esquiva los bloqueos de los buscadores.
- Del primer resultado lee la página y se queda con los párrafos que traen el dato, no solo con el resumen del buscador.

**Conversación**
- Historial de conversaciones, que guarda con qué motor, acelerador y modelo se habló.
- Razonamiento de los modelos que "piensan" plegado aparte, métricas de cada respuesta, copiar respuestas y bloques de código.
- System prompt corto pensado para modelos de 1 a 8B, con la fecha del día.

**Ajedrez escondido**
- `/ajedrez` abre una partida contra el modelo. La app lleva el tablero y las reglas con chess.js, y el modelo solo elige entre las jugadas legales. Con un `.gguf`, una gramática le impide escribir cualquier otra cosa, así que no puede inventar piezas ni hacer trampa.

## Rendimiento medido

En un POCO F6 (Snapdragon 8s Gen 3, 8 GB de RAM), con un build release y el mismo mensaje:

| Modelo | Motor | Acelerador | Velocidad |
|---|---|---|---|
| Qwen3.5-4B Q4_K_M | llama.cpp | CPU | 8,2 tok/s |
| Gemma 4 E2B | LiteRT-LM | CPU | 20,5 tok/s |
| Gemma 4 E2B | LiteRT-LM | GPU | 25,0 tok/s |
| Gemma 4 E2B (variante solo GPU) | LiteRT-LM | GPU | 33,2 tok/s |
| Gemma 4 E4B | LiteRT-LM | GPU | 11,8 tok/s |

## Stack

React Native 0.86 (nueva arquitectura, Hermes) · TypeScript · llama.rn · LiteRT-LM · Kotlin (módulos nativos: LiteRT-LM, Keystore, servicio en primer plano, memoria) · MMKV · chess.js · Jest · GitHub Actions

## Ejecutar

Requisitos: Node 22+, Android SDK y un teléfono Android 8.0+ de 64 bits. Para los modelos locales se recomiendan 8 GB de RAM o más.

```sh
npm install
npm start          # Metro
npm run android    # compila e instala en el dispositivo conectado
npm test           # pruebas
```

Para un modelo local, descarga un `.gguf` o un `.litertlm` (por ejemplo desde Hugging Face, en [litert-community](https://huggingface.co/litert-community) para los segundos) y elígelo en la pantalla **Modelos**. Para uno en la nube, agrega un proveedor en **Ajustes** con su URL y tu clave.

## Cómo se desarrolla

Cada cambio va en su propio commit, y lo que toca el comportamiento o el rendimiento se mide en un build release en un teléfono real antes de darlo por bueno. La CI corre tipos, lint y pruebas en cada push. Las pautas completas están en [CLAUDE.md](CLAUDE.md).

## Créditos

- Fuentes [Inter](https://rsms.me/inter/) y [JetBrains Mono](https://www.jetbrains.com/lp/mono/), bajo SIL OFL 1.1.
- Piezas de ajedrez de [Font Awesome Free](https://fontawesome.com), por Fonticons, Inc., como fuente bajo SIL OFL 1.1.

Las licencias completas están en `assets/fonts/`.

## Autor

Benjamín Muñoz · [Portafolio](https://portafolio-orcin-eta-59.vercel.app/) · [GitHub](https://github.com/BenjaminMunozdev)
