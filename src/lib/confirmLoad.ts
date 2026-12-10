/**
 * confirmLoad
 *
 * Antes de cargar un modelo local se mira si cabe en la memoria libre. Si
 * cabe, carga. Si no, pregunta: una carga así puede dejar el teléfono casi
 * sin responder o cerrar la app, y la decisión es del usuario. Si cabría
 * cerrando otras apps, se le pide que las cierre: LocalMind no puede hacerlo
 * (desde Android 14 ninguna app puede).
 *
 * Antes, un .litertlm grande se avisa aunque quepa: en GPU deja al teléfono
 * sin reserva (ver strainsGpu), y se ofrece la CPU. La elección queda
 * guardada para ese archivo (LoadOptions.cpu).
 *
 * La usan el selector de modelos y el aviso de cierre por memoria.
 */

import {Alert} from 'react-native';
import type {UseLlamaModel} from '../hooks/useLlamaModel';
import {isGpuOnlyModel, isLiteRtModel} from './engines/litert';
import {closeAppsText, gpuStrainText, memoryWarningText} from './memoryWarning';

export interface LoadTarget {
  name: string;
  path: string;
  sizeBytes: number;
}

export function confirmLoad(
  llm: Pick<UseLlamaModel, 'checkModelFit' | 'checkGpuStrain'>,
  model: LoadTarget,
  load: (options?: {cpu?: boolean}) => void,
): void {
  llm
    .checkGpuStrain(model.sizeBytes, model.path)
    .catch(() => null)
    .then(strain => {
      if (!strain) {
        confirmFit(llm, model, load);
        return;
      }
      Alert.alert(
        model.name,
        gpuStrainText(strain.needBytes, strain.gpuOnly),
        strain.gpuOnly
          ? [
              {text: 'cancelar', style: 'cancel'},
              {text: 'cargar igual', onPress: () => load({cpu: false})},
            ]
          : [
              {text: 'cancelar', style: 'cancel'},
              {text: 'GPU igual', onPress: () => load({cpu: false})},
              {text: 'cargar en CPU', onPress: () => load({cpu: true})},
            ],
      );
    });
}

function confirmFit(
  llm: Pick<UseLlamaModel, 'checkModelFit'>,
  model: LoadTarget,
  load: (options?: {cpu?: boolean}) => void,
): void {
  llm
    .checkModelFit(model.sizeBytes, model.path)
    .catch(() => null)
    .then(shortfall => {
      if (!shortfall) {
        load();
        return;
      }
      if (!shortfall.fitsAfterClosing) {
        Alert.alert(model.name, memoryWarningText(shortfall), [
          {text: 'cancelar', style: 'cancel'},
          {text: 'cargar igual', onPress: () => load()},
        ]);
        return;
      }
      // Cabría cerrando apps: eso lo hace el usuario, y el texto lo dice.
      // Un «-gpu» no corre en CPU: ofrecerla sería ofrecer un error.
      const litert = isLiteRtModel(model.path) && !isGpuOnlyModel(model.path);
      Alert.alert(model.name, closeAppsText(shortfall, litert), [
        {text: 'cancelar', style: 'cancel'},
        ...(litert
          ? [{text: 'cargar en CPU', onPress: () => load({cpu: true})}]
          : []),
        {text: 'cargar igual', onPress: () => load()},
      ]);
    });
}
