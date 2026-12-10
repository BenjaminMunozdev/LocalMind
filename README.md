# LocalMind

Cliente de IA para Android con estética de terminal. Corre modelos de lenguaje **dentro del teléfono**, sin conexión, y también puede usar modelos en la nube a través de cualquier API compatible con OpenAI. La app no trae IA ni clave propia: cada usuario usa su propio modelo o su propia API.

Proyecto personal en desarrollo. No está publicado en Play Store.

Desarrollado con ayuda de Claude Code, el asistente de programación de Anthropic. El diseño, las decisiones y las mediciones en el teléfono son míos.

## Qué hace hoy

**Motor local**
- Carga modelos `.gguf` elegidos desde el almacenamiento del teléfono y los ejecuta con [llama.rn](https://github.com/mybigday/llama.rn) (llama.cpp).
- Ajusta solo la ventana de contexto según la RAM disponible y, si el modelo no cabe, reintenta con una configuración de reserva.
- Usa la plantilla de chat del propio modelo y muestra aparte el razonamiento de los modelos que "piensan".
- La generación sigue con la pantalla apagada: servicio en primer plano y *wake lock*, y el turno en curso se recupera si el sistema mata el proceso.

**Motor remoto**
- Cualquier proveedor con API compatible con OpenAI. Trae atajos para OpenRouter, Groq, Gemini y Ollama (este último por HTTPS, por ejemplo vía Tailscale).
- Respuestas en streaming (SSE sobre XHR), con lista de modelos del proveedor, búsqueda y favoritos.
- Las claves de API se guardan cifradas con el **Android Keystore** mediante un módulo nativo en Kotlin; nunca quedan en texto plano.
- Antes de enviar a la nube una conversación que hasta ese momento solo estaba en el dispositivo, la app lo pregunta.

**Conversación**
- Búsqueda web opcional: el modelo puede pedir una búsqueda (`[BUSCAR:consulta]`), la app la intercepta en el stream, consulta DuckDuckGo y le devuelve los resultados (RAG, como máximo una búsqueda por turno).
- Historial de conversaciones, copiar respuestas o bloques de código, entrada de varias líneas.
- Interfaz propia de tipo terminal con JetBrains Mono, sin librería de navegación.

## Stack

React Native 0.86 · TypeScript · llama.rn · MMKV · Kotlin (módulos nativos: Keystore, servicio en primer plano) · Jest

## Ejecutar

Requisitos: Node 22+, Android SDK y un teléfono Android 8.0+ (para el motor local se recomiendan 8 GB de RAM o más).

```sh
npm install
npm start          # Metro
npm run android    # compila e instala en el dispositivo conectado
npm test           # pruebas
```

Para el motor local, descarga un modelo `.gguf` (por ejemplo desde Hugging Face) y elígelo en la pantalla **Modelos**. Para el remoto, agrega un proveedor en **Ajustes** con su URL y tu clave.

## Autor

Benjamín Muñoz · [Portafolio](https://portafolio-orcin-eta-59.vercel.app/) · [GitHub](https://github.com/BenjaminMunozdev)
