/**
 * LocalMind
 * @format
 */

import {SafeAreaProvider} from 'react-native-safe-area-context';
import Chat from './src/components/Chat';

function App() {
  return (
    <SafeAreaProvider>
      <Chat />
    </SafeAreaProvider>
  );
}

export default App;
