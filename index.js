/**
 * @format
 */

import { AppRegistry } from 'react-native';
import App from './App';
import { name as appName } from './app.json';
import { installLogFile } from './src/lib/logFile';

// Antes que nada: los registros van también a un .md del teléfono.
installLogFile();

AppRegistry.registerComponent(appName, () => App);
