/**
 * @format
 */

import { AppRegistry } from 'react-native';
import App from './App';
import { name as appName } from './app.json';
import { registerBackgroundPushHandler } from './src/services/push';
import { registerAlarmBackgroundHandler } from './src/services/localAlerts';

// FCM needs its background handler registered before the app component.
registerBackgroundPushHandler();
// Stop / Snooze on a ringing alarm while the app is closed.
registerAlarmBackgroundHandler();

AppRegistry.registerComponent(appName, () => App);
