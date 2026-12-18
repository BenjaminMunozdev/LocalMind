/**
 * systemBars
 *
 * Las barras del sistema siguen al tema: la de estado con StatusBar de React
 * Native, la de navegación con el módulo nativo LocalMindSystemBars, que React
 * Native no trae. Como el resto de `lib`, nada de aquí lanza: sin el módulo
 * (otra plataforma, un binario viejo) la barra se queda como esté.
 */

import {NativeModules} from 'react-native';

interface SystemBarsNative {
  setNavigationBar(background: string, lightIcons: boolean): void;
}

const native: SystemBarsNative | null =
  (NativeModules.LocalMindSystemBars as SystemBarsNative | undefined) ?? null;

/**
 * Pinta la barra de navegación. `lightIcons` es para los temas claros: en
 * Android se llama así a la barra clara, la que lleva iconos oscuros.
 */
export function setNavigationBar(background: string, lightIcons: boolean): void {
  try {
    native?.setNavigationBar(background, lightIcons);
  } catch {
    // Nada que hacer.
  }
}
