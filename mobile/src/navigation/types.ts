import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ExpertKey, ReportType } from '../api/types';

export type RootStackParamList = {
  Onboarding: undefined;
  Login: undefined;
  Register: undefined;
  Tabs: undefined;
  AnimalDetail: { animalId: number; tab?: AnimalTab };
  AnimalForm: { animalId?: number };
  AddWeight: { animalId: number };
  AddHealth: { animalId: number };
  AddMedication: { animalId: number };
  MedicationDetail: { animalId: number; medicationId: number };
  AddReproduction: { animalId: number };
  AddNote: { animalId: number };
  Chat: { conversationId?: number; expert: ExpertKey; animalId?: number | null };
  AiReport: { reportId?: number; animalId?: number; type?: ReportType; photoId?: number };
  Reminders: undefined;
};

export type AnimalTab = 'Overview' | 'Timeline' | 'Weight' | 'Health' | 'Medicine' | 'Breeding' | 'Photos';

export type TabParamList = {
  Dashboard: undefined;
  Animals: undefined;
  Assistant: undefined;
  Alerts: undefined;
  Profile: undefined;
};

export type ScreenProps<T extends keyof RootStackParamList> = NativeStackScreenProps<RootStackParamList, T>;
