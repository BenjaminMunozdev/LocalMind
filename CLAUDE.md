# LocalMind

Cliente de IA para Android con estética de terminal. Corre modelos dentro del teléfono (`.gguf` con llama.rn, `.litertlm` con LiteRT-LM) o en la nube con cualquier API compatible con OpenAI. El README explica qué hace la app.

Estas son las pautas del proyecto para quien colabore, persona o asistente de código.

**Idioma:** el proyecto está en español: mensajes de commit, comentarios y textos de la interfaz (en minúsculas, como los de un terminal). Los textos que ve el usuario se escriben en español en `src/locales/es.json`, se piden con `tr('clave')` (`src/lib/i18n.ts`) y se traducen en los demás archivos de `src/locales/`. Un texto no se guarda en una constante de módulo: quedaría fijo en el idioma del arranque.

## Comandos

```bash
npx tsc --noEmit        # tipos
npm run lint            # eslint
npx jest                # pruebas (mockean llama.rn y los módulos nativos)
cd android && ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a   # release
```

Las tres primeras se corren a mano antes de cada push; cada commit las deja en verde.

**`npm install` en Windows:** el postinstall de llama.rn falla. Instala con `RNLLAMA_SKIP_POSTINSTALL=1` y pon las bibliotecas nativas a mano (`android/src/main/jniLibs` y el marcador `.llama-rn.sha256` dentro de `node_modules/llama.rn`).

**llama.rn va parchado y se compila desde fuente:** `patches/llama.rn.patch` hace que un MoE que no cabe en la RAM lea sus expertos del almacenamiento a medida que los usa. `scripts/patch-llama-rn.js` lo aplica al instalar y al compilar, y si ya no entra (por ejemplo, al subir la versión de llama.rn) la compilación falla: hay que rehacer el parche y volver a medir. La primera compilación tarda bastante más; `-PrnllamaVariants=rnllama,rnllama_v8_2_dotprod_i8mm` la acorta en desarrollo, pero esa APK solo rinde en teléfonos con esas instrucciones.

## Arquitectura

- **`App.tsx`** navega con un estado `screen`, sin librería de navegación. Las pantallas están en `src/screens/`.
- **`src/hooks/useLlamaModel.ts`** es el adaptador entre las pantallas y la IA: les da un solo objeto (`UseLlamaModel`, en `useLlamaModel.types.ts`) y conecta los módulos de `src/lib/` con el estado de React. Le queda cargar y soltar el modelo con su estado visible, los avisos previos a cargar y guardar el turno en curso. Lo demás vive en módulos sin React:
  - `turn/`: el coordinador del turno. Recibe el mensaje, decide si buscar, arma la petición, llama al motor, reparte los tokens, maneja la detención y deja la respuesta en el historial.
  - `prompt/`: el system prompt (el de fábrica, cómo se guarda, `{fecha}`) y el armado de la petición.
  - `chats/`: guardar, abrir y borrar conversaciones, y recortar el historial a la ventana.
  - `search/`: la búsqueda web, el `[BUSCAR:…]` y los avisos al modelo.
  - `models/`: dónde viven los modelos en disco, cuáles hay instalados y el mmproj de cada `.gguf`.
  - `lifecycle/`: qué hacer al abrir la app, al salir y volver de segundo plano, el servicio en primer plano y por qué murió el proceso anterior.
- **`src/lib/engines/`**: cada motor implementa `ChatEngine` (`src/lib/chat/types.ts`):
  - `gguf.ts`: llama.rn.
  - `litert.ts`: LiteRT-LM, con la elección de CPU o GPU de cada archivo.
  - `remote.ts`: OpenAI-compatible.
  - `loadPlan.ts`: decide la ventana de contexto según la RAM.
  - `prepared.ts`: las instrucciones y las últimas conversaciones ya leídas por un `.gguf`, guardadas en la caché para no releerlas en cada carga.

  El motor se elige por la extensión del archivo.
- **Módulos nativos en Kotlin** (`android/app/src/main/java/com/localmind/`):
  - Keystore para las claves (`SecretStore`).
  - Servicio en primer plano (`KeepAlive`).
  - Lecturas de memoria y temperatura (`Memory`).
  - Tamaño de los tensores de un `.gguf`, leído de la cabecera (`Gguf`).
  - LiteRT-LM (`LiteRt`).

  Cada módulo nuevo necesita su mock en `jest.setup.js`.
- **Almacenamiento** con MMKV (`src/lib/storage/`; las conversaciones, en `src/lib/chats/`). Las claves de API nunca se guardan en MMKV: van por `secrets.ts`, al Keystore.

## Reglas del código

- **Nada de colores ni medidas sueltas** en `src/screens` y `src/components`: todo sale de `src/theme.ts`. Lo vigila `__tests__/noLiterals.test.ts`. Los grupos de `color` están fijados por `theme.test.ts`: un grupo nuevo se exporta aparte, como `chessBoard`.
- **Los registros de diagnóstico** llevan una etiqueta entre corchetes (`[memoria]`, `[busqueda]`, `[ajedrez]`). Los de Kotlin usan un tag `LocalMind*`.
- **Las dependencias van con versión exacta.**

## Cómo se trabaja

- **Un commit por cambio.** Lo que toca el comportamiento o el rendimiento se **mide en un release en un teléfono real** antes de darlo por bueno: debug no sirve para medir.
- **Los cambios de comportamiento visibles se proponen antes de implementarse,** para acordarlos con el mantenedor.
- **El repo es público:** no se suben APK (`apk/`), modelos, `docs/`, claves ni datos personales.
- **Nada llega a `main` sin revisión del mantenedor.**
- **Los parches temporales de diagnóstico o de medición no entran en un commit.**
- **El código de terceros que se estudia** (otros repos, tarballs) se lee; no se ejecuta fuera de las dependencias declaradas.
