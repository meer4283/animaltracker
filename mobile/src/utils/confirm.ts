import { Alert } from 'react-native';

export function confirmDelete(what: string, onYes: () => void) {
  Alert.alert(`Delete ${what}?`, 'This cannot be undone.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: onYes },
  ]);
}
