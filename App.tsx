/**
 * LocalMind
 * @format
 */

import {useCallback, useEffect, useState} from 'react';
import {BackHandler, View, StyleSheet} from 'react-native';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {useLlamaModel} from './src/hooks/useLlamaModel';
import Conversation from './src/screens/Conversation';
import History from './src/screens/History';
import Models from './src/screens/Models';
import Provider from './src/screens/Provider';
import Settings from './src/screens/Settings';
import {color} from './src/theme';

export type Screen =
  | 'conversation'
  | 'models'
  | 'history'
  | 'settings'
  | 'provider';

/**
 * Navegación propia: pocos destinos, todos hermanos, sin anidamiento ni
 * enlaces profundos. Un estado y el botón atrás de Android
 * bastan, y así no entra ninguna dependencia nativa nueva.
 *
 * El hook de llama.rn vive aquí, no en las pantallas: instanciarlo dos veces
 * abriría dos contextos nativos sobre el mismo .gguf.
 */
function Shell() {
  const llm = useLlamaModel();
  const [screen, setScreen] = useState<Screen>('conversation');
  /** Proveedor que se edita; null es uno nuevo. */
  const [providerId, setProviderId] = useState<string | null>(null);

  const goBack = useCallback(() => setScreen('conversation'), []);
  // Ajustes solo se alcanza desde el historial, así que atrás vuelve allí.
  const leaveSettings = useCallback(() => setScreen('history'), []);
  // Y un proveedor solo desde Ajustes.
  const leaveProvider = useCallback(() => setScreen('settings'), []);
  const openProvider = useCallback((id: string | null) => {
    setProviderId(id);
    setScreen('provider');
  }, []);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (screen === 'conversation') {
        return false; // Que el sistema cierre la app.
      }
      if (screen === 'settings') {
        leaveSettings();
        return true;
      }
      if (screen === 'provider') {
        leaveProvider();
        return true;
      }
      goBack();
      return true;
    });
    return () => sub.remove();
  }, [screen, goBack, leaveSettings, leaveProvider]);

  return (
    <View style={s.root}>
      {screen === 'conversation' && (
        <Conversation
          llm={llm}
          onOpenModels={() => setScreen('models')}
          onOpenHistory={() => setScreen('history')}
        />
      )}
      {screen === 'models' && <Models llm={llm} onClose={goBack} />}
      {screen === 'history' && (
        <History
          llm={llm}
          onClose={goBack}
          onOpenSettings={() => setScreen('settings')}
        />
      )}
      {screen === 'settings' && (
        <Settings
          llm={llm}
          onClose={leaveSettings}
          onOpenProvider={openProvider}
        />
      )}
      {screen === 'provider' && (
        // La key fuerza un formulario limpio al pasar de un proveedor a otro.
        <Provider
          key={providerId ?? 'nuevo'}
          providerId={providerId}
          onClose={leaveProvider}
        />
      )}
    </View>
  );
}

function App() {
  return (
    <SafeAreaProvider>
      <Shell />
    </SafeAreaProvider>
  );
}

const s = StyleSheet.create({
  root: {flex: 1, backgroundColor: color.bg.base},
});

export default App;
