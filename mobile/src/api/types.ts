export type Role = 'OWNER' | 'VET' | 'ADMIN';
export type Species =
  | 'COW' | 'BUFFALO' | 'GOAT' | 'SHEEP' | 'CAMEL' | 'HORSE' | 'DONKEY'
  | 'DOG' | 'CAT' | 'POULTRY' | 'RABBIT' | 'OTHER';
export type Gender = 'MALE' | 'FEMALE' | 'UNKNOWN';
export type AnimalStatus = 'ACTIVE' | 'SOLD' | 'DECEASED' | 'TRANSFERRED';
export type AcquisitionType = 'PURCHASED' | 'BORN_ON_FARM' | 'GIFTED' | 'OTHER';

export interface User {
  id: number;
  name: string;
  email: string;
  phone?: string | null;
  role: Role;
  farmName?: string | null;
  timezone: string;
  createdAt: string;
}

export interface AuthResponse {
  user: User;
  accessToken: string;
  refreshToken: string;
}

export interface Paged<T> {
  items: T[];
  meta: { page: number; limit: number; total: number; pages: number };
}

export interface Animal {
  id: number;
  name: string;
  tagNumber?: string | null;
  species: Species;
  breed?: string | null;
  gender: Gender;
  dateOfBirth?: string | null;
  color?: string | null;
  status: AnimalStatus;
  acquisitionType: AcquisitionType;
  purchaseDate?: string | null;
  purchasePrice?: number | null;
  purchaseCurrency?: string | null;
  purchaseSource?: string | null;
  purchaseWeightKg?: number | null;
  currentWeightKg?: number | null;
  soldDate?: string | null;
  soldPrice?: number | null;
  damId?: number | null;
  sireId?: number | null;
  profilePhotoUrl?: string | null;
  notes?: string | null;
  ageMonths?: number | null;
  daysOwned?: number | null;
  dam?: { id: number; name: string; tagNumber?: string | null } | null;
  sire?: { id: number; name: string; tagNumber?: string | null } | null;
  _count?: { medications: number; photos: number };
  createdAt: string;
}

export interface WeightRecord {
  id: number;
  weightKg: number;
  recordedAt: string;
  method: 'SCALE' | 'TAPE' | 'ESTIMATE';
  bodyConditionScore?: number | null;
  note?: string | null;
}

export interface GrowthMonth {
  month: string;
  weightKg: number | null;
  minKg?: number;
  maxKg?: number;
  weighIns: number;
  changeKg: number | null;
  changePct: number | null;
  avgDailyGainKg: number | null;
}

export interface GrowthResponse {
  months: GrowthMonth[];
  summary: null | {
    startKg: number;
    startDate: string;
    purchaseWeightKg?: number | null;
    currentKg: number;
    currentDate: string;
    totalGainKg: number;
    avgDailyGainKg: number;
    avgMonthlyGainKg: number | null;
    bestMonth: string | null;
    weighIns: number;
  };
}

export type HealthType = 'CHECKUP' | 'ILLNESS' | 'INJURY' | 'VACCINATION' | 'DEWORMING' | 'SURGERY' | 'LAB_TEST' | 'OTHER';
export interface HealthRecord {
  id: number;
  type: HealthType;
  title: string;
  symptoms?: string | null;
  diagnosis?: string | null;
  treatment?: string | null;
  temperatureC?: number | null;
  heartRateBpm?: number | null;
  respiratoryRate?: number | null;
  severity?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL' | null;
  vetName?: string | null;
  cost?: number | null;
  nextDueDate?: string | null;
  recordedAt: string;
}

export type MedRoute = 'ORAL' | 'INJECTION_IM' | 'INJECTION_IV' | 'INJECTION_SC' | 'TOPICAL' | 'POUR_ON' | 'INTRAMAMMARY' | 'OTHER';
export type DoseStatus = 'PENDING' | 'TAKEN' | 'SKIPPED' | 'MISSED';
export interface Dose {
  id: number;
  medicationId: number;
  scheduledAt: string;
  status: DoseStatus;
  givenAt?: string | null;
  notes?: string | null;
  giver?: { id: number; name: string } | null;
}
export interface Medication {
  id: number;
  animalId: number;
  name: string;
  dosage: string;
  route: MedRoute;
  purpose?: string | null;
  intervalHours: number;
  startAt: string;
  endAt?: string | null;
  totalDoses?: number | null;
  withdrawalDays?: number | null;
  prescribedBy?: string | null;
  instructions?: string | null;
  status: 'ACTIVE' | 'COMPLETED' | 'STOPPED';
  alertsEnabled: boolean;
  nextDose?: Dose | null;
  withdrawalEndsAt?: string | null;
  inWithdrawal?: boolean;
  stats?: MedStats;
}
export interface MedStats {
  total: number;
  taken: number;
  skipped: number;
  missed: number;
  remaining: number;
  adherencePct: number | null;
}

export type ReproEvent = 'HEAT' | 'INSEMINATION' | 'NATURAL_MATING' | 'PREGNANCY_CHECK' | 'BIRTH' | 'ABORTION' | 'DRY_OFF' | 'OTHER';
export interface ReproductionRecord {
  id: number;
  eventType: ReproEvent;
  eventDate: string;
  sireInfo?: string | null;
  pregnancyResult?: 'POSITIVE' | 'NEGATIVE' | 'UNCERTAIN' | null;
  expectedDueDate?: string | null;
  offspringCount?: number | null;
  complications?: string | null;
  notes?: string | null;
}
export interface ReproductionSummary {
  status: 'OPEN' | 'SERVED' | 'PREGNANT';
  expectedDueDate: string | null;
  daysToDue: number | null;
  totalBirths: number;
  totalOffspring: number;
  lastBirthDate: string | null;
  gestationDays: number | null;
}

export interface Photo {
  id: number;
  url: string;
  caption?: string | null;
  takenAt: string;
  weightKgAtTime?: number | null;
}

export type ActivityType =
  | 'PURCHASE' | 'BIRTH' | 'WEIGHT' | 'HEALTH' | 'MEDICATION' | 'DOSE' | 'REPRODUCTION'
  | 'PHOTO' | 'FEEDING' | 'NOTE' | 'STATUS_CHANGE' | 'AI_REPORT';
export interface Activity {
  id: number;
  animalId: number;
  type: ActivityType;
  title: string;
  description?: string | null;
  refType?: string | null;
  refId?: number | null;
  metadata?: Record<string, unknown> | null;
  occurredAt: string;
  user?: { id: number; name: string } | null;
  animal?: { id: number; name: string; profilePhotoUrl?: string | null };
}

export interface AnimalDetail {
  animal: Animal;
  stats: {
    growth: null | { startKg: number; currentKg: number; totalGainKg: number; days: number; avgDailyGainKg: number };
    activeMedications: number;
    nextDose: (Dose & { medication: { id: number; name: string; dosage: string } }) | null;
    lastHealthRecord: HealthRecord | null;
    lastReproductionEvent: ReproductionRecord | null;
    photos: number;
    healthRecords: number;
    weightRecords: number;
    offspringAsDam: number;
  };
}

export interface DoseWithMed extends Dose {
  medication: { id: number; name: string; dosage: string; route?: MedRoute; animal: { id: number; name: string; profilePhotoUrl?: string | null } };
}

export interface Notification {
  id: number;
  type: 'DOSE_DUE' | 'DOSE_MISSED' | 'REMINDER' | 'HEALTH_ALERT' | 'AI_REPORT_READY' | 'WEIGHT_ALERT' | 'SYSTEM';
  title: string;
  body: string;
  data?: Record<string, any> | null;
  readAt?: string | null;
  createdAt: string;
  animal?: { id: number; name: string } | null;
  animalId?: number | null;
}

export interface Reminder {
  id: number;
  type: string;
  title: string;
  message?: string | null;
  dueAt: string;
  status: 'PENDING' | 'SENT' | 'DONE' | 'DISMISSED';
  animal?: { id: number; name: string } | null;
}

export interface DoseDay {
  date: string;
  taken: number;
  skipped: number;
  missed: number;
  pending: number;
}
export interface Dashboard {
  doseStats: { days: DoseDay[]; today: DoseDay & { total: number } };
  totals: { active: number; byStatus: Record<string, number>; bySpecies: Record<string, number> };
  dueDoses: DoseWithMed[];
  overdueDoses: DoseWithMed[];
  unreadNotifications: number;
  reminders: Reminder[];
  upcomingBirths: (ReproductionRecord & { animal: { id: number; name: string } })[];
  recentActivity: Activity[];
}

export type ExpertKey = 'GENERAL_VET' | 'MEDICAL' | 'GYNECOLOGIST' | 'NUTRITIONIST' | 'GROWTH_ANALYST';
export interface Expert {
  key: ExpertKey;
  name: string;
  description: string;
}
export type AiProviderKey = 'anthropic' | 'openai';
export interface AiProviderInfo {
  key: AiProviderKey;
  name: string;
  model: string;
  enabled: boolean;
  default: boolean;
}
export interface AiMessage {
  id: number;
  role: 'USER' | 'ASSISTANT';
  content: string;
  provider?: AiProviderKey | null;
  model?: string | null;
  createdAt: string;
}
export interface AiConversation {
  id: number;
  expert: ExpertKey;
  provider?: AiProviderKey | null;
  title: string;
  animalId?: number | null;
  animal?: { id: number; name: string; profilePhotoUrl?: string | null } | null;
  messages?: AiMessage[];
  lastMessage?: { content: string; role: string; createdAt: string } | null;
  updatedAt: string;
}

export type ReportType = 'FULL_HEALTH' | 'GROWTH' | 'MEDICATION_REVIEW' | 'REPRODUCTION' | 'PHOTO';
export interface AiReport {
  id: number;
  animalId: number;
  type: ReportType;
  status: 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'FAILED';
  provider?: AiProviderKey | null;
  model?: string | null;
  riskLevel?: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT' | null;
  summary?: string | null;
  question?: string | null;
  error?: string | null;
  createdAt: string;
  completedAt?: string | null;
  animal?: { id: number; name: string };
  result?: {
    riskLevel: string;
    summary: string;
    findings: { title: string; detail: string; severity: 'INFO' | 'WARNING' | 'CRITICAL' }[];
    recommendations: { action: string; priority: 'LOW' | 'MEDIUM' | 'HIGH'; timeframe: string }[];
    watchFor: string[];
    vetVisitRecommended: boolean;
    growthAssessment: string;
    medicationNotes: string;
    reproductionNotes: string;
  } | null;
}
