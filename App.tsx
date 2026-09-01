/**
 * LocalMind
 * @format
 */

import {SafeAreaProvider} from 'react-native-safe-area-context';
import Conversation from './src/screens/Conversation';

function App() {
  return (
    <SafeAreaProvider>
      <Conversation />
    </SafeAreaProvider>
  );
}

export default App;
