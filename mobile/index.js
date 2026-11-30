/**
 * @format
 */

import { AppRegistry } from 'react-native';
import App from './App';
import { name as appName } from './app.json';
import { registerBackgroundPushHandler } from './src/services/push';

// FCM needs its background handler registered before the app component.
registerBackgroundPushHandler();

AppRegistry.registerComponent(appName, () => App);
