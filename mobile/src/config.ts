import { Platform } from 'react-native';

/**
 * API base URL.
 * - iOS simulator: localhost works.
 * - Android emulator: 10.0.2.2 is the host machine.
 * - Physical device: set this to your computer's LAN IP, e.g. http://192.168.1.20:4000
 *   (and set PUBLIC_BASE_URL in backend/.env to the same host so photo URLs resolve).
 */
const DEV_HOST = Platform.OS === 'android' ? 'http://10.0.2.2:4000' : 'http://localhost:4000';

export const API_URL = __DEV__ ? DEV_HOST : 'https://api.your-domain.com';
