import React from 'react';
import { Text } from 'react-native';
import { NavigationContainer, DefaultTheme } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthContext';
import { alertsApi } from '../api/endpoints';
import { Loading } from '../components/UI';
import { colors } from '../theme';
import type { RootStackParamList, TabParamList } from './types';
import { LoginScreen, RegisterScreen } from '../screens/AuthScreens';
import DashboardScreen from '../screens/DashboardScreen';
import AnimalsScreen from '../screens/AnimalsScreen';
import AnimalDetailScreen from '../screens/AnimalDetailScreen';
import {
  AddHealthScreen, AddMedicationScreen, AddNoteScreen, AddReproductionScreen, AddWeightScreen, AnimalFormScreen,
  MedicationDetailScreen,
} from '../screens/FormScreens';
import { AiReportScreen, AssistantScreen, ChatScreen } from '../screens/AiScreens';
import { AlertsScreen, ProfileScreen, RemindersScreen } from '../screens/AlertsScreens';

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tab = createBottomTabNavigator<TabParamList>();

const icon = (emoji: string) => ({ focused }: { focused: boolean }) => (
  <Text style={{ fontSize: 22, opacity: focused ? 1 : 0.55 }}>{emoji}</Text>
);

function Tabs() {
  const unread = useQuery({
    queryKey: ['notifications', 'badge'],
    queryFn: () => alertsApi.notifications(1),
    refetchInterval: 60_000,
    select: (d) => d.unread,
  });
  return (
    <Tab.Navigator
      screenOptions={{
        tabBarActiveTintColor: colors.primary,
        headerTitleStyle: { fontWeight: '700' },
        headerStyle: { backgroundColor: colors.card },
      }}
    >
      <Tab.Screen name="Dashboard" component={DashboardScreen} options={{ title: 'Home', tabBarIcon: icon('🏡') }} />
      <Tab.Screen name="Animals" component={AnimalsScreen} options={{ tabBarIcon: icon('🐄') }} />
      <Tab.Screen name="Assistant" component={AssistantScreen} options={{ title: 'AI Vet', tabBarIcon: icon('🤖') }} />
      <Tab.Screen
        name="Alerts"
        component={AlertsScreen}
        options={{ tabBarIcon: icon('🔔'), tabBarBadge: unread.data ? unread.data : undefined }}
      />
      <Tab.Screen name="Profile" component={ProfileScreen} options={{ tabBarIcon: icon('👤') }} />
    </Tab.Navigator>
  );
}

const navTheme = { ...DefaultTheme, colors: { ...DefaultTheme.colors, background: colors.bg, primary: colors.primary } };

export default function RootNavigator() {
  const { user, booting } = useAuth();
  if (booting) return <Loading />;
  return (
    <NavigationContainer theme={navTheme}>
      <Stack.Navigator screenOptions={{ headerTintColor: colors.primary, headerBackButtonDisplayMode: 'minimal' }}>
        {!user ? (
          <>
            <Stack.Screen name="Login" component={LoginScreen} options={{ headerShown: false }} />
            <Stack.Screen name="Register" component={RegisterScreen} options={{ title: 'Create account' }} />
          </>
        ) : (
          <>
            <Stack.Screen name="Tabs" component={Tabs} options={{ headerShown: false }} />
            <Stack.Screen name="AnimalDetail" component={AnimalDetailScreen} />
            <Stack.Screen name="AnimalForm" component={AnimalFormScreen} />
            <Stack.Screen name="AddWeight" component={AddWeightScreen} options={{ title: 'Record weight', presentation: 'modal' }} />
            <Stack.Screen name="AddHealth" component={AddHealthScreen} options={{ title: 'Health record' }} />
            <Stack.Screen name="AddMedication" component={AddMedicationScreen} options={{ title: 'New medicine course' }} />
            <Stack.Screen name="MedicationDetail" component={MedicationDetailScreen} />
            <Stack.Screen name="AddReproduction" component={AddReproductionScreen} options={{ title: 'Breeding event' }} />
            <Stack.Screen name="AddNote" component={AddNoteScreen} options={{ title: 'Timeline entry', presentation: 'modal' }} />
            <Stack.Screen name="Chat" component={ChatScreen} />
            <Stack.Screen name="AiReport" component={AiReportScreen} />
            <Stack.Screen name="Reminders" component={RemindersScreen} />
          </>
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
}
