/**
 * @format
 */

import { AppRegistry } from 'react-native';
import App from './App';
import { name as appName } from './app.json';
import { installLogFile } from './src/lib/logFile';
import { startLaunchSession } from './src/lib/chats';

// Antes que nada: los registros van también a un .md del teléfono.
installLogFile();

// Abrir la app es empezar una conversación nueva (ver startLaunchSession).
startLaunchSession();

AppRegistry.registerComponent(appName, () => App);
