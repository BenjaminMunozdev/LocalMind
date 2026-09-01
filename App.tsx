/**
 * LocalMind
 * @format
 */

import {useCallback, useEffect, useState} from 'react';
import {BackHandler, View, StyleSheet} from 'react-native';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {useLlamaModel} from './src/hooks/useLlamaModel';
import Conversation from './src/screens/Conversation';
import Models from './src/screens/Models';
import Settings from './src/screens/Settings';
import {color} from './src/theme';

export type Screen = 'conversation' | 'models' | 'settings';

/**
 * Navegación propia: cuatro destinos como mucho, todos hermanos, sin
 * anidamiento ni enlaces profundos. Un estado y el botón atrás de Android
 * bastan, y así no entra ninguna dependencia nativa nueva.
 *
 * El hook de llama.rn vive aquí, no en las pantallas: instanciarlo dos veces
 * abriría dos contextos nativos sobre el mismo .gguf.
 */
function Shell() {
  const llm = useLlamaModel();
  const [screen, setScreen] = useState<Screen>('conversation');

  const goBack = useCallback(() => setScreen('conversation'), []);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (screen === 'conversation') {
        return false; // Que el sistema cierre la app.
      }
      goBack();
      return true;
    });
    return () => sub.remove();
  }, [screen, goBack]);

  return (
    <View style={s.root}>
      {screen === 'conversation' && (
        <Conversation
          llm={llm}
          onOpenModels={() => setScreen('models')}
          onOpenSettings={() => setScreen('settings')}
        />
      )}
      {screen === 'models' && <Models llm={llm} onClose={goBack} />}
      {screen === 'settings' && <Settings llm={llm} onClose={goBack} />}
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
