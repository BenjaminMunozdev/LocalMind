/**
 * modelSwitch
 *
 * Qué pasa con la conversación abierta al cambiar de modelo.
 *
 * Por defecto se conserva sin preguntar: cambiar rápido de modelo es el caso
 * de uso, y un diálogo en cada cambio lo mataría. La única excepción es pasar
 * a un modelo remoto con una conversación que todavía no ha salido del
 * dispositivo: ahí el siguiente mensaje la enviaría entera a un tercero, y
 * eso no se decide por el usuario.
 */

import {Alert} from 'react-native';
import type {UseLlamaModel} from '../hooks/useLlamaModel';
import {tr} from './i18n';

export type SwitchTarget = {kind: 'local'} | {kind: 'remote'; provider: string};

/** True si cambiar a `target` necesita preguntar antes. */
export function needsConfirmation(
  llm: Pick<UseLlamaModel, 'hasConversation' | 'conversationLeftDevice'>,
  target: SwitchTarget,
): boolean {
  return (
    target.kind === 'remote' &&
    llm.hasConversation() &&
    !llm.conversationLeftDevice
  );
}

/**
 * Cambia de modelo, preguntando antes solo si hace falta. `go` hace el
 * cambio; si el usuario elige empezar de cero, la conversación abierta se
 * archiva —queda en el historial— antes de llamarlo.
 */
export function switchModel(
  llm: Pick<
    UseLlamaModel,
    'hasConversation' | 'conversationLeftDevice' | 'newConversation'
  >,
  target: SwitchTarget,
  go: () => void,
): void {
  if (!needsConfirmation(llm, target) || target.kind !== 'remote') {
    go();
    return;
  }
  Alert.alert(
    tr('cambio.la_conversacion_saldria_del_dispositivo'),
    tr('cambio.hasta_ahora_esta_conversacion_no', {proveedor: target.provider}),
    [
      {text: tr('comun.cancelar'), style: 'cancel'},
      {
        text: tr('cambio.empezar_una_nueva'),
        onPress: () => {
          llm.newConversation();
          go();
        },
      },
      {text: tr('cambio.enviarla_a', {proveedor: target.provider}), onPress: go},
    ],
  );
}
