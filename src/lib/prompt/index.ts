/**
 * El system prompt: el de fábrica, cómo se guarda y se lee el del usuario,
 * sus huecos ({fecha}) y la petición que se arma con él.
 */

export {
  DEFAULT_SYSTEM_PROMPT,
  ENGLISH_SYSTEM_PROMPT,
  MAX_PROMPT_CHARS,
  promptInUse,
  promptToStore,
  readStoredPrompt,
} from './defaults';
export {fechaLarga, fillPromptVars} from './vars';
export {buildRequest, replaceSystemPrompt, seedHistory, systemMessage, withFiles} from './build';
export {
  memoryForTurn,
  rememberNotice,
  REMEMBER_INSTRUCTION,
  type MemoryForTurn,
} from './memory';
