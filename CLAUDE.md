# LocalMind

Cliente de IA para Android con estética de terminal. Corre modelos dentro del teléfono (`.gguf` con llama.rn, `.litertlm` con LiteRT-LM) o en la nube con cualquier API compatible con OpenAI. El README explica qué hace la app.

Estas son las pautas del proyecto para quien colabore, persona o asistente de código.

**Idioma:** el proyecto está en español: mensajes de commit, comentarios y textos de la interfaz (en minúsculas, como los de un terminal).

## Comandos

```bash
npx tsc --noEmit        # tipos
npm run lint            # eslint
npx jest                # pruebas (mockean llama.rn y los módulos nativos)
cd android && ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a   # release
```

La CI (`.github/workflows/ci.yml`) corre las tres primeras en cada push; cada commit las deja en verde.

**`npm install` en Windows:** el postinstall de llama.rn falla. Instala con `RNLLAMA_SKIP_POSTINSTALL=1` y pon las bibliotecas nativas a mano (`android/src/main/jniLibs` y el marcador `.llama-rn.sha256` dentro de `node_modules/llama.rn`).

## Arquitectura

- **`App.tsx`** navega con un estado `screen`, sin librería de navegación. Las pantallas están en `src/screens/`.
- **`src/hooks/useLlamaModel.ts`** es el centro: cargar y soltar modelos, generar, búsqueda web, servicio en primer plano, vigilancia de memoria y recuperación de turnos. Es muy grande: está pendiente separarlo.
- **`src/lib/engines/`**: cada motor implementa `ChatEngine` (`src/lib/chat/types.ts`):
  - `local.ts`: llama.rn.
  - `litert.ts`: LiteRT-LM.
  - `remote.ts`: OpenAI-compatible.
  - `loadPlan.ts`: decide la ventana de contexto según la RAM.

  El motor se elige por la extensión del archivo.
- **Módulos nativos en Kotlin** (`android/app/src/main/java/com/localmind/`):
  - Keystore para las claves (`SecretStore`).
  - Servicio en primer plano (`KeepAlive`).
  - Lecturas de memoria (`Memory`).
  - LiteRT-LM (`LiteRt`).

  Cada módulo nuevo necesita su mock en `jest.setup.js`.
- **Almacenamiento** con MMKV (`src/lib/storage.ts`). Las claves de API nunca se guardan en MMKV: van por `secrets.ts`, al Keystore.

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
