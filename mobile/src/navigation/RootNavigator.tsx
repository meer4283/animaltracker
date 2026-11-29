import React from 'react';
import { NavigationContainer, DefaultTheme } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthContext';
import { alertsApi } from '../api/endpoints';
import { Loading } from '../components/UI';
import { ProviderProvider } from '../components/ProviderSwitch';
import { colors } from '../theme';
import type { RootStackParamList, TabParamList } from './types';
import TabBar from './TabBar';
import { LoginScreen, OnboardingScreen, RegisterScreen } from '../screens/AuthScreens';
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

function Tabs() {
  const unread = useQuery({
    queryKey: ['notifications', 'badge'],
    queryFn: () => alertsApi.notifications(1),
    refetchInterval: 60_000,
    select: (d) => d.unread,
  });
  return (
    <Tab.Navigator tabBar={(props) => <TabBar {...props} />} screenOptions={{ headerShown: false, animation: 'shift' }}>
      <Tab.Screen name="Dashboard" component={DashboardScreen} />
      <Tab.Screen name="Animals" component={AnimalsScreen} />
      <Tab.Screen name="Assistant" component={AssistantScreen} />
      <Tab.Screen name="Alerts" component={AlertsScreen} options={{ tabBarBadge: unread.data ? unread.data : undefined }} />
      <Tab.Screen name="Profile" component={ProfileScreen} />
    </Tab.Navigator>
  );
}

const navTheme = { ...DefaultTheme, colors: { ...DefaultTheme.colors, background: colors.bg, primary: colors.ink } };

export default function RootNavigator() {
  const { user, booting } = useAuth();
  if (booting) return <Loading />;
  return (
    <NavigationContainer theme={navTheme}>
      {!user ? (
        <Stack.Navigator screenOptions={{ headerShown: false, statusBarStyle: 'dark', animation: 'slide_from_right' }}>
          <Stack.Screen name="Onboarding" component={OnboardingScreen} options={{ animation: 'fade' }} />
          <Stack.Screen name="Login" component={LoginScreen} />
          <Stack.Screen name="Register" component={RegisterScreen} />
        </Stack.Navigator>
      ) : (
        <ProviderProvider>
          <Stack.Navigator screenOptions={{ headerShown: false, statusBarStyle: 'dark', animation: 'slide_from_right' }}>
            <Stack.Screen name="Tabs" component={Tabs} options={{ animation: 'fade' }} />
            <Stack.Screen name="AnimalDetail" component={AnimalDetailScreen} />
            <Stack.Screen name="AnimalForm" component={AnimalFormScreen} />
            <Stack.Screen name="AddWeight" component={AddWeightScreen} options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
            <Stack.Screen name="AddHealth" component={AddHealthScreen} />
            <Stack.Screen name="AddMedication" component={AddMedicationScreen} />
            <Stack.Screen name="MedicationDetail" component={MedicationDetailScreen} />
            <Stack.Screen name="AddReproduction" component={AddReproductionScreen} />
            <Stack.Screen name="AddNote" component={AddNoteScreen} options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
            <Stack.Screen name="Chat" component={ChatScreen} />
            <Stack.Screen name="AiReport" component={AiReportScreen} />
            <Stack.Screen name="Reminders" component={RemindersScreen} />
          </Stack.Navigator>
        </ProviderProvider>
      )}
    </NavigationContainer>
  );
}
