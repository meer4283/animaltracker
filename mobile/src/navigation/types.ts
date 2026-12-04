import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { Activity, Expense, Flock, FlockEventType, ExpertKey, HealthRecord, InventoryItem, Medication, RecurringExpense, ReportType, ReproductionRecord, WeightRecord } from '../api/types';

export type RootStackParamList = {
  Onboarding: undefined;
  Login: undefined;
  Register: undefined;
  ForgotPassword: { email?: string } | undefined;
  ResetCode: { email: string; retryAfter?: number };
  NewPassword: { resetToken: string; email: string };
  VerifyEmail: undefined;
  EmailAlerts: undefined;
  Team: undefined;
  InviteMember: undefined;
  MemberDetail: { memberId: number };
  JoinTeam: { code?: string };
  AdminUsers: undefined;
  Weather: { ownerId?: number } | undefined;
  Alerts: undefined;
  InventoryItem: { itemId: number };
  Knowledge: undefined;
  DeleteAccount: undefined;
  KnowledgeDoc: { documentId: number; chunkId?: number };
  Flock: { flockId: number };
  FlockForm: { flock?: Flock; ownerId?: number } | undefined;
  FlockEvent: { flockId: number; type: FlockEventType };
  RecurringForm: { ownerId?: number; recurring?: RecurringExpense } | undefined;
  ItemForm: { ownerId?: number; item?: InventoryItem } | undefined;
  UseItem: { ownerId?: number; itemId?: number; animalId?: number } | undefined;
  AddStock: { itemId: number };
  AdjustStock: { itemId: number };
  ExpenseForm: { ownerId?: number; expenseId?: number; expense?: Expense; animalId?: number } | undefined;
  FarmLocation: undefined;
  Tabs: undefined;
  AnimalDetail: { animalId: number; tab?: AnimalTab };
  AnimalForm: { animalId?: number };
  AddWeight: { animalId: number; record?: WeightRecord };
  AddHealth: { animalId: number; record?: HealthRecord };
  AddMedication: { animalId: number; medication?: Medication };
  MedicationDetail: { animalId: number; medicationId: number };
  AddReproduction: { animalId: number; record?: ReproductionRecord };
  AddNote: { animalId: number; activity?: Activity };
  Chat: { conversationId?: number; expert: ExpertKey; animalId?: number | null; initialMessage?: string; title?: string; /** Start recording a voice question on open. */ voice?: boolean };
  AiReport: { reportId?: number; animalId?: number; type?: ReportType; photoId?: number };
  Reminders: undefined;
};

export type AnimalTab = 'Overview' | 'Assistant' | 'Timeline' | 'Weight' | 'Health' | 'Medicine' | 'Breeding' | 'Photos';

export type TabParamList = {
  Dashboard: undefined;
  Animals: undefined;
  Assistant: undefined;
  Farm: undefined;
  Profile: undefined;
};

export type ScreenProps<T extends keyof RootStackParamList> = NativeStackScreenProps<RootStackParamList, T>;
