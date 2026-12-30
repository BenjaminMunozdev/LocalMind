# LocalMind

Cliente de IA para Android. Corre modelos de lenguaje **dentro del teléfono**, sin conexión, y también puede usar modelos en la nube a través de cualquier API compatible con OpenAI. La app no trae IA ni clave propia: cada usuario usa su propio modelo o su propia API.

Proyecto personal en desarrollo. No está publicado en Play Store.

Desarrollado con ayuda de Claude Code, el asistente de programación de Anthropic. El diseño, las decisiones y las mediciones en el teléfono son míos.

## Qué hace hoy

**Motor local**
- Carga modelos `.gguf` con [llama.rn](https://github.com/mybigday/llama.rn) (llama.cpp) y `.litertlm` con [LiteRT-LM](https://github.com/google-ai-edge/LiteRT-LM) de Google. Elige el motor por la extensión del archivo.
- LiteRT-LM prueba primero la GPU y, si falla, carga en CPU.
- Ajusta la ventana de contexto según la RAM disponible y avisa antes de cargar si el modelo no cabe.
- Usa la plantilla de chat del propio modelo y muestra aparte el razonamiento de los modelos que "piensan".
- La generación sigue con la pantalla apagada: servicio en primer plano y *wake lock*, y el turno en curso se recupera si el sistema mata el proceso. Si Android cerró la app por falta de memoria, lo detecta al volver a abrirla: no recarga el modelo sola y reabre la conversación en la que estabas.

- Busca y descarga modelos de Hugging Face desde la app. La descarga sigue aunque salgas, y antes de empezar avisa si el archivo puede no caber en la memoria. Los modelos que piden aceptar una licencia usan un token de lectura del usuario, guardado cifrado.

**Motor remoto**
- Cualquier proveedor con API compatible con OpenAI. Trae atajos para OpenRouter, Groq, Gemini y Ollama (este último por HTTPS, por ejemplo vía Tailscale).
- Respuestas en streaming (SSE sobre XHR), con lista de modelos del proveedor, búsqueda y favoritos.
- Las claves de API se guardan cifradas con el **Android Keystore** mediante un módulo nativo en Kotlin; nunca quedan en texto plano.
- Modelos de respaldo: si el remoto falla antes de empezar a responder, sigue el siguiente de la lista.
- Antes de enviar a la nube una conversación que hasta ese momento solo estaba en el dispositivo, la app lo pregunta.

**Conversación**
- Búsqueda web opcional: el modelo puede pedir una búsqueda (`[BUSCAR:consulta]`), la app la intercepta en el stream y le devuelve los resultados. Las preguntas sobre datos del día se buscan antes de llamar al modelo. Usa la clave del usuario si la configuró (You.com, Brave o Tavily), y si no, el nivel gratuito de You.com o DuckDuckGo.
- Si el mensaje trae un enlace, la app lee la página y se la pasa al modelo.
- Las respuestas se ven con markdown: títulos, listas, tablas, enlaces, bloques de código y LaTeX básico.
- Las tablas se copian o se descargan en `.xlsx` o `.csv`.
- Editar un mensaje o regenerar una respuesta.
- Historial en un panel lateral que se abre deslizando a la derecha, con buscador, favoritos y títulos automáticos. Guarda hasta 100 conversaciones, que se pueden exportar a un archivo e importar.
- Memoria opcional: datos del usuario que el modelo recibe en cada conversación. El modelo puede guardarlos solo, y avisa cuando lo hace. De fábrica solo la usan los modelos del teléfono; con un proveedor remoto hay que permitirlo.
- Compartir texto desde otras apps: queda escrito en el cuadro.
- Copiar respuestas o bloques de código, entrada de varias líneas.
- Ajedrez escondido: `/ajedrez` abre una partida contra el modelo, que solo puede elegir jugadas legales.

**Documentos**
- Adjunta `.docx`, `.xlsx` y `.pdf` con texto (no los escaneados). Si uno no cabe en la ventana de contexto, la app ofrece resumirlo por partes.
- Guarda una respuesta como Word, PDF o Excel. También se puede pedir en el mensaje («hazme un word con…»), en español o en inglés.

**Idiomas**
- Interfaz en 19 idiomas: español, inglés, alemán, francés, italiano, ruso, turco, japonés, coreano, chino tradicional, hindi, bengalí, tamil, urdu, indonesio, malayo, tailandés, vietnamita y tagalo. Usa el del teléfono, o el que se elija en Ajustes.
- Las traducciones se hicieron con IA y todavía no las ha revisado un hablante nativo. Las correcciones van en `src/locales/`.
- El modelo recibe sus instrucciones en español si la app está en español, y en inglés en los demás idiomas.

**Apariencia**
- Seis temas: café, tsubaki, sumi, sakura, nami y matcha.
- Imagen de fondo para la conversación, con un velo ajustable, y hasta ocho decoraciones (`.png` o `.webp` con transparencia) que se acomodan y escalan en el chat.

## Rendimiento

Medido en un POCO F6 (8 GB de RAM), build release:

| Modelo | Motor | Velocidad |
|---|---|---|
| Qwen3.5-4B Q4_K_M | llama.cpp, CPU | 8,2 tok/s |
| Gemma 4 E2B | LiteRT-LM, CPU | 20,5 tok/s |
| Gemma 4 E2B | LiteRT-LM, GPU | 25,0 tok/s |
| Gemma 4 E4B | LiteRT-LM, GPU | 11,8 tok/s |

### Frente a otras apps

Mismo teléfono y mismos modelos, con la configuración de fábrica de cada app y las demás apps cerradas (13 de diciembre de 2026):

| Modelo | App | Resultado |
|---|---|---|
| Nemotron 3.5 Bolt E4B (Q3_K_XL, 3,9 GB) | PocketPal | Android la cierra por falta de memoria a los ~20 s de empezar a cargar (2 de 2 intentos) |
| | LocalMind | Carga en 5,1 s y escribe a 6,6 tok/s |
| Gemma 4 E4B (`.litertlm`) | Galería de Google AI Edge | Lo carga en la GPU (13,8 s), pero ocupa 3,8 GB de memoria gráfica y el teléfono se queda sin memoria: se traba y Android termina cerrando la app |
| | LocalMind | Carga en CPU en 1,1 s y escribe a 9,0 tok/s, con 3,5 GB libres |

Las tres apps avisan antes de cargar que el modelo puede no caber. La diferencia es que LocalMind elige la configuración de carga según la memoria libre del teléfono.

## Stack

React Native 0.86 · TypeScript · llama.rn · LiteRT-LM · MMKV · Kotlin (módulos nativos: LiteRT-LM, Keystore, servicio en primer plano, documentos, descargas) · Jest

## Ejecutar

Requisitos: Node 22+, Android SDK y un teléfono Android 8.0+ de 64 bits (para el motor local se recomiendan 8 GB de RAM o más).

```sh
npm install
npm start          # Metro
npm run android    # compila e instala en el dispositivo conectado
npm test           # pruebas
```

Para el motor local, abre la pantalla **Modelos** y descarga uno de Hugging Face, o importa un `.gguf` o `.litertlm` que ya tengas. Para el remoto, agrega un proveedor en **Ajustes** con su URL y tu clave.

## Créditos

- Piezas del ajedrez: [Font Awesome Free](https://fontawesome.com) de Fonticons, Inc. Los íconos tienen licencia [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) y la fuente, [SIL OFL 1.1](https://openfontlicense.org). El texto completo está en [`assets/fonts/OFL-FontAwesome.txt`](assets/fonts/OFL-FontAwesome.txt).
- Tipografías: [Inter](https://rsms.me/inter/) y [JetBrains Mono](https://www.jetbrains.com/lp/mono/), las dos con licencia SIL OFL 1.1 ([`OFL-Inter.txt`](assets/fonts/OFL-Inter.txt), [`OFL-JetBrainsMono.txt`](assets/fonts/OFL-JetBrainsMono.txt)).

## Autor

Benjamín Muñoz · [Portafolio](https://portafolio-orcin-eta-59.vercel.app/) · [GitHub](https://github.com/BenjaminMunozdev)
