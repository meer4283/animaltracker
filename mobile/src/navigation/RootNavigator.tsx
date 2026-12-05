import React, { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { NavigationContainer, DefaultTheme } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { useAuth } from '../auth/AuthContext';
import { Loading } from '../components/UI';
import { ProviderProvider } from '../components/ProviderSwitch';
import { colors } from '../theme';
import type { RootStackParamList, TabParamList } from './types';
import TabBar from './TabBar';
import { navigationRef } from './navigationRef';
import { FlockDetailScreen, FlockEventScreen, FlockFormScreen } from '../screens/FlockScreens';
import { RecurringFormScreen } from '../screens/RecurringScreens';
import { KnowledgeDocScreen, KnowledgeScreen } from '../screens/KnowledgeScreens';
import { DeleteAccountScreen } from '../screens/DeleteAccountScreen';
import { listenForPushes, registerPush } from '../services/push';
import notifee, { EventType } from '@notifee/react-native';
import { handleAlarmEvent, setAlarmPrefs, syncAlarms } from '../services/localAlerts';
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
import {
  EmailAlertsScreen, ForgotPasswordScreen, NewPasswordScreen, ResetCodeScreen, VerifyEmailScreen,
} from '../screens/AccountScreens';
import { FarmLocationScreen, WeatherScreen } from '../screens/WeatherScreens';
import { AddStockScreen, AdjustStockScreen, ExpenseFormScreen, FarmScreen, InventoryItemScreen, ItemFormScreen, UseItemScreen } from '../screens/FarmScreens';
import { AdminUsersScreen, InviteMemberScreen, JoinTeamScreen, MemberDetailScreen, TeamScreen } from '../screens/TeamScreens';

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tab = createBottomTabNavigator<TabParamList>();

function Tabs() {
  return (
    <Tab.Navigator tabBar={(props) => <TabBar {...props} />} screenOptions={{ headerShown: false, animation: 'shift' }}>
      <Tab.Screen name="Dashboard" component={DashboardScreen} />
      <Tab.Screen name="Animals" component={AnimalsScreen} />
      <Tab.Screen name="Assistant" component={AssistantScreen} />
      <Tab.Screen name="Farm" component={FarmScreen} />
      <Tab.Screen name="Profile" component={ProfileScreen} />
    </Tab.Navigator>
  );
}

/** Registers this phone for pushes and opens the right screen when one is tapped. */
function PushBridge({ ready }: { ready: boolean }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  useEffect(() => {
    if (!user) return;
    registerPush().catch(() => {});
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!ready) return;
    return listenForPushes(
      (t) => {
        if (!navigationRef.isReady()) return;
        if (t.animalId) navigationRef.navigate('AnimalDetail', { animalId: t.animalId });
        else if (t.flockId) navigationRef.navigate('Flock', { flockId: t.flockId });
        else if (t.farm) navigationRef.navigate('Tabs', { screen: 'Farm' } as never);
        else navigationRef.navigate('Alerts');
      },
      () => qc.invalidateQueries({ queryKey: ['notifications'] }),
    );
  }, [ready, qc]);
  return null;
}

/** Keeps phone alarms on the user's ringtone, handles Stop/Snooze and opens the screen an alarm is about. */
function AlarmBridge({ ready }: { ready: boolean }) {
  const { user } = useAuth();
  useEffect(() => {
    if (!user) return;
    setAlarmPrefs({ sound: user.alarmSound, mode: user.alarmMode });
    syncAlarms().catch(() => {});
  }, [user?.id, user?.alarmSound, user?.alarmMode]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!ready) return;
    const open = (data?: Record<string, unknown>) => {
      if (!data || !navigationRef.isReady()) return;
      if (data.doseId && data.animalId) navigationRef.navigate('AnimalDetail', { animalId: Number(data.animalId) });
      else if (data.reminderId) navigationRef.navigate('Reminders');
    };
    notifee.getInitialNotification().then((n) => n && open(n.notification.data)).catch(() => {});
    return notifee.onForegroundEvent((e) => {
      handleAlarmEvent(e).catch(() => {});
      if (e.type === EventType.PRESS) open(e.detail.notification?.data);
    });
  }, [ready]);
  return null;
}

const navTheme = { ...DefaultTheme, colors: { ...DefaultTheme.colors, background: colors.bg, primary: colors.ink } };

export default function RootNavigator() {
  const { user, booting, accounts } = useAuth();
  const [navReady, setNavReady] = useState(false);
  if (booting) return <Loading />;
  return (
    <NavigationContainer theme={navTheme} ref={navigationRef} onReady={() => setNavReady(true)}>
      {!user ? (
        <Stack.Navigator initialRouteName={accounts.length ? 'Login' : 'Onboarding'} screenOptions={{ headerShown: false, statusBarStyle: 'dark', animation: 'slide_from_right' }}>
          <Stack.Screen name="Onboarding" component={OnboardingScreen} options={{ animation: 'fade' }} />
          <Stack.Screen name="Login" component={LoginScreen} />
          <Stack.Screen name="Register" component={RegisterScreen} />
          <Stack.Screen name="ForgotPassword" component={ForgotPasswordScreen} />
          <Stack.Screen name="ResetCode" component={ResetCodeScreen} />
          <Stack.Screen name="NewPassword" component={NewPasswordScreen} options={{ gestureEnabled: false }} />
        </Stack.Navigator>
      ) : (
        // Keyed on the account: switching starts the app fresh for that account.
        <ProviderProvider key={user.id}>
          <PushBridge ready={navReady} />
          <AlarmBridge ready={navReady} />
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
            <Stack.Screen name="VerifyEmail" component={VerifyEmailScreen} options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
            <Stack.Screen name="EmailAlerts" component={EmailAlertsScreen} />
            <Stack.Screen name="Team" component={TeamScreen} />
            <Stack.Screen name="InviteMember" component={InviteMemberScreen} />
            <Stack.Screen name="MemberDetail" component={MemberDetailScreen} />
            <Stack.Screen name="JoinTeam" component={JoinTeamScreen} />
            <Stack.Screen name="AdminUsers" component={AdminUsersScreen} />
            <Stack.Screen name="Weather" component={WeatherScreen} />
            <Stack.Screen name="FarmLocation" component={FarmLocationScreen} />
            <Stack.Screen name="Alerts" component={AlertsScreen} />
            <Stack.Screen name="InventoryItem" component={InventoryItemScreen} />
            <Stack.Screen name="ItemForm" component={ItemFormScreen} />
            <Stack.Screen name="UseItem" component={UseItemScreen} />
            <Stack.Screen name="AddStock" component={AddStockScreen} options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
            <Stack.Screen name="AdjustStock" component={AdjustStockScreen} options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
            <Stack.Screen name="ExpenseForm" component={ExpenseFormScreen} />
            <Stack.Screen name="Knowledge" component={KnowledgeScreen} />
            <Stack.Screen name="KnowledgeDoc" component={KnowledgeDocScreen} />
            <Stack.Screen name="DeleteAccount" component={DeleteAccountScreen} />
            <Stack.Screen name="Flock" component={FlockDetailScreen} />
            <Stack.Screen name="FlockForm" component={FlockFormScreen} />
            <Stack.Screen name="RecurringForm" component={RecurringFormScreen} />
            <Stack.Screen name="FlockEvent" component={FlockEventScreen} options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
          </Stack.Navigator>
        </ProviderProvider>
      )}
    </NavigationContainer>
  );
}
