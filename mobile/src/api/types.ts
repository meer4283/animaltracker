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
  emailVerified: boolean;
  emailAlerts: boolean;
  emailAlertTypes: NotificationType[] | null;
  weatherAlerts: boolean;
  currency: string;
  farmLocation: string | null;
  farmLatitude: number | null;
  farmLongitude: number | null;
  /** Language the AI assistant answers / speaks in (ISO-639-1). */
  language: LanguageCode;
  /** Ringtone for reminders, routines and medicine alarms. */
  alarmSound: AlarmSound;
  /** ALARM rings until stopped (Android); NOTIFICATION plays once. */
  alarmMode: AlarmMode;
  createdAt: string;
}

export type AlarmSound = 'farm_bell' | 'chime' | 'alarm_beep' | 'morning' | 'default';
export type AlarmMode = 'ALARM' | 'NOTIFICATION';

export type LanguageCode = 'en' | 'ur' | 'hi' | 'pa' | 'sd' | 'ps' | 'ar' | 'fa' | 'bn' | 'sw' | 'es' | 'fr';
export interface Language {
  code: LanguageCode;
  name: string;
  native: string;
  rtl: boolean;
}

export interface AuthResponse {
  user: User;
  accessToken: string;
  refreshToken: string;
  pendingInvitations?: number;
}

// ---------- Team / sharing ----------
export type TeamRole = 'VIEWER' | 'EDITOR' | 'MANAGER';
export type AccessRole = TeamRole | 'OWNER';
export type Permission = 'view' | 'edit' | 'manage' | 'team';
export interface Access {
  role: AccessRole;
  permissions: Permission[];
}
export interface UserCard {
  id: number;
  name: string;
  email: string;
  farmName?: string | null;
}
export interface TeamMember {
  id: number;
  role: TeamRole;
  since: string;
  user: UserCard;
  permissions: Permission[];
}
export interface SharedFarm {
  id: number;
  role: TeamRole;
  since: string;
  owner: UserCard;
  permissions: Permission[];
}
export interface Invitation {
  id: number;
  email: string;
  role: TeamRole;
  status: 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'REVOKED' | 'EXPIRED';
  message?: string | null;
  expiresAt: string;
  createdAt: string;
  owner: UserCard | null;
  invitedBy: UserCard | null;
}
export interface TeamOverview {
  members: TeamMember[];
  invitations: Invitation[];
  farms: SharedFarm[];
  roles: { role: TeamRole; permissions: Permission[] }[];
}

// ---------- Admin ----------
export interface AdminUser {
  id: number;
  name: string;
  email: string;
  phone?: string | null;
  role: Role;
  farmName?: string | null;
  isActive: boolean;
  emailVerified: boolean;
  lastLoginAt?: string | null;
  createdAt: string;
  counts?: { animals: number; members: number; memberships: number };
}
export interface AdminStats {
  users: number;
  active: number;
  verified: number;
  newThisWeek: number;
  animals: number;
  teamMemberships: number;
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
  ownerId?: number;
  owner?: { id: number; name: string; farmName?: string | null } | null;
  shared?: boolean;
  access?: Access;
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
  inventoryItemId?: number | null;
  doseAmount?: number | null;
  /** Course cost (added to expenses unless taken from stock). */
  cost?: number | null;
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

export type MediaType = 'PHOTO' | 'VIDEO';
export interface Photo {
  id: number;
  url: string;
  mediaType: MediaType;
  durationSec?: number | null;
  sizeBytes?: number | null;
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

export type NotificationType = 'DOSE_DUE' | 'DOSE_MISSED' | 'REMINDER' | 'HEALTH_ALERT' | 'AI_REPORT_READY' | 'WEIGHT_ALERT' | 'SYSTEM' | 'WEATHER_ALERT' | 'STOCK_ALERT';

export interface Notification {
  id: number;
  type: NotificationType;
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
  repeatDays?: number | null;
  /** USER = added by hand, SYSTEM = from a record, ROUTINE = accepted daily-routine suggestion. */
  source?: 'USER' | 'SYSTEM' | 'ROUTINE';
  routineKey?: string | null;
  animal?: { id: number; name: string } | null;
}

export type RoutineCategory = 'FEED' | 'WATER' | 'MILK' | 'EGGS' | 'CHECK' | 'HEALTH' | 'SECURE';
export interface RoutineSuggestion {
  key: string;
  title: string;
  message: string;
  /** Local farm time HH:MM. */
  time: string;
  repeatDays: number;
  category: RoutineCategory;
  priority: 'HIGH' | 'NORMAL';
  why: string;
  reminderId: number | null;
  currentTime: string | null;
  outdated: boolean;
}
export interface RoutinePlan {
  timezone: string;
  location: string | null;
  summary: string;
  ai: { used: boolean; provider?: string; error?: string };
  sources: KnowledgeSource[];
  items: RoutineSuggestion[];
  extra: { reminderId: number; key: string; title: string; time: string }[];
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

export type ExpertKey = 'GENERAL_VET' | 'MEDICAL' | 'GYNECOLOGIST' | 'NUTRITIONIST' | 'GROWTH_ANALYST' | 'CARETAKER';
export interface Expert {
  key: ExpertKey;
  name: string;
  description: string;
  /** Only offered from an animal's own screen. */
  perAnimal?: boolean;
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
  /** mp3 of the answer read aloud (voice assistant). */
  audioUrl?: string | null;
  /** Knowledge-base passages the answer drew on. */
  sources?: KnowledgeSource[] | null;
  provider?: AiProviderKey | null;
  model?: string | null;
  createdAt: string;
}

export interface VoiceReply {
  conversationId: number;
  expert: ExpertKey;
  animal: { id: number; name: string } | null;
  transcript: string;
  reply: string;
  audioUrl: string | null;
  language: LanguageCode;
  messages: AiMessage[];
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

// ---------- Weather ----------
export type StressLevel = 'NONE' | 'MILD' | 'MODERATE' | 'SEVERE' | 'EMERGENCY';
export interface WeatherDay {
  date: string;
  code: number;
  condition: string;
  icon: string;
  tempMax: number;
  tempMin: number;
  feelsMax: number;
  feelsMin: number;
  precipMm: number | null;
  precipProb: number | null;
  windMax: number | null;
  gustMax: number | null;
  uvMax: number | null;
  thiMax: number | null;
  nightThiMin: number | null;
  sunrise: string | null;
  sunset: string | null;
  heat: StressLevel;
  cold: StressLevel;
  level: StressLevel;
  rain: boolean;
  wind: boolean;
  heatSpecies: { species: Species; level: StressLevel }[];
  coldSpecies: { species: Species; level: StressLevel }[];
}
export interface WeatherAdvice {
  kind: 'HEAT' | 'COLD' | 'RAIN' | 'WIND' | 'GOOD';
  level: StressLevel;
  title: string;
  detail: string;
  species: Species[];
  tips: string[];
}
export interface WeatherWatch {
  animalId: number;
  name: string;
  species: Species;
  kind: 'HEAT' | 'COLD';
  level: StressLevel;
  reasons: string[];
}
export interface HerdChoice {
  ownerId: number;
  role: string;
  name: string;
  location: string | null;
  hasLocation: boolean;
}
export interface HerdWeather {
  location: { name: string; latitude: number; longitude: number; timezone: string | null } | null;
  herdOwner: { id: number; name: string; farmName?: string | null };
  herds: HerdChoice[];
  canEditLocation: boolean;
  current?: { temp: number; feelsLike: number; humidity: number; wind: number; precip: number; isDay: boolean; code: number; condition: string; icon: string; thi: number | null };
  days?: WeatherDay[];
  peak?: { heat: StressLevel; cold: StressLevel; level: StressLevel };
  advice?: WeatherAdvice[];
  watch?: WeatherWatch[];
  species?: { species: Species; count: number }[];
  headline?: string;
  animalCount?: number;
}
export interface GeoPlace {
  name: string;
  region: string | null;
  country: string | null;
  latitude: number;
  longitude: number;
  label: string;
}
export interface WeatherPlan {
  headline: string;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
  todaySchedule: { time: string; action: string }[];
  days: { date: string; focus: string; actions: string[] }[];
  animals: { name: string; why: string; action: string }[];
  feedAndWater: string[];
  shelter: string[];
  callVetIf: string[];
}

// ---------- Per-animal assistant ----------
export type BriefLevel = 'INFO' | 'WATCH' | 'ACTION';
export interface BriefPriority {
  kind?: string;
  icon?: string;
  title: string;
  detail: string;
  level: BriefLevel;
}
export interface AnimalBrief {
  status: 'GOOD' | 'WATCH' | 'ACTION';
  headline: string;
  summary?: string;
  priorities: BriefPriority[];
  todayActions: string[];
  weatherNote: string;
  watchFor?: string[];
  suggestedQuestions: string[];
  provider?: string;
  model?: string;
  generatedAt?: string;
}
export interface AnimalAssistant {
  animal: { id: number; name: string; species: Species };
  brief: AnimalBrief;
  aiBrief: AnimalBrief | null;
  aiEnabled: boolean;
  conversation: { id: number; updatedAt: string; messageCount: number; lastMessage: { content: string; role: string } | null } | null;
}

// ---------- Farm costs & stock ----------
export type ItemCategory = 'FEED' | 'MEDICINE' | 'DEWORMER' | 'VACCINE' | 'SUPPLEMENT' | 'FUEL' | 'EQUIPMENT' | 'BEDDING' | 'CLEANING' | 'HOUSEHOLD' | 'OTHER';
/** Bought for the farm (animals) or for the house. */
export type CostScope = 'FARM' | 'HOUSE';
export type ExpenseCategory =
  | 'FEED' | 'MEDICINE' | 'VET' | 'FUEL' | 'LABOR' | 'EQUIPMENT' | 'SUPPLIES' | 'UTILITIES' | 'TRANSPORT' | 'MAINTENANCE' | 'ANIMAL_PURCHASE' | 'HOUSEHOLD' | 'OTHER';
export interface InventoryItem {
  id: number;
  ownerId: number;
  name: string;
  category: ItemCategory;
  scope: CostScope;
  unit: string;
  packLabel: string | null;
  packSize: number | null;
  quantity: number;
  packs: number | null;
  avgUnitCost: number;
  stockValue: number;
  lowStockThreshold: number | null;
  isLow: boolean;
  isOut: boolean;
  expiryDate: string | null;
  expiresInDays: number | null;
  isExpiring: boolean;
  supplier: string | null;
  notes: string | null;
  photoUrl: string | null;
  archived: boolean;
  used30d?: number;
  daysLeft?: number | null;
}
export interface StockMovementRow {
  id: number;
  type: 'OPENING' | 'PURCHASE' | 'USAGE' | 'ADJUSTMENT' | 'WASTE';
  quantity: number;
  totalCost: number;
  unitCost: number;
  occurredAt: string;
  note: string | null;
  refType: string | null;
  by: string | null;
  batchId?: string;
  animals: { id: number; name: string; species: Species; profilePhotoUrl?: string | null; quantity: number }[];
}
export interface Expense {
  id: number;
  category: ExpenseCategory;
  scope: CostScope;
  amount: number;
  currency: string;
  spentAt: string;
  description: string;
  vendor?: string | null;
  animalId?: number | null;
  flockId?: number | null;
  itemId?: number | null;
  /** Record this cost came from (edit it there): health_record, medication, flock_event, recurring_expense. */
  sourceType?: 'health_record' | 'medication' | 'flock' | 'flock_event' | 'recurring_expense' | null;
  sourceId?: number | null;
  animal?: { id: number; name: string } | null;
  flock?: { id: number; name: string } | null;
  item?: { id: number; name: string } | null;
  creator?: { name: string } | null;
  /** Team member who paid (defaults to whoever recorded it). */
  paidById?: number | null;
  paidBy?: { id: number; name: string } | null;
  /** Photo or PDF of the slip. */
  receiptUrl?: string | null;
  receiptMime?: string | null;
}

export interface FarmPerson {
  id: number;
  name: string;
  role: 'OWNER' | 'MANAGER' | 'EDITOR' | 'VIEWER';
}
export interface FarmSummary {
  currency: string;
  period: { name: 'month' | 'quarter' | 'year'; from: string; to: string };
  totals: { spent: number; previous: number; changePct: number | null; usageCost: number; stockValue: number; farm: number; house: number };
  byCategory: { category: ExpenseCategory; amount: number }[];
  monthly: { month: string; total: number; byCategory: Partial<Record<ExpenseCategory, number>> }[];
  topItemsUsed: { itemId: number; name: string; unit: string; quantity: number; cost: number }[];
  animalCosts: { id: number; name: string; species: Species; profilePhotoUrl?: string | null; items: number; expenses: number; total: number }[];
  stock: { items: number; low: { id: number; name: string; quantity: number; unit: string; isOut: boolean }[]; expiring: { id: number; name: string; expiresInDays: number }[] };
  recentExpenses: Expense[];
  byPayer: { userId: number | null; name: string; amount: number; count: number }[];
}
export interface AnimalCosts {
  currency: string;
  totals: { purchase: number; expenses: number; items: number; care: number; total: number; carePerDay: number | null };
  itemsUsed: { itemId: number; name: string; unit: string; category: ItemCategory; quantity: number; cost: number; times: number }[];
  expenses: Expense[];
  usage: { id: number; item: { id: number; name: string; unit: string }; quantity: number; cost: number; occurredAt: string; note: string | null }[];
}
export interface MedStock {
  id: number;
  name: string;
  unit: string;
  quantity: number;
  doseAmount: number;
  neededForCourse: number;
  enough: boolean;
}

// ------------------------------------------------------------------ births
export interface Newborn {
  name: string;
  tagNumber?: string | null;
  gender: Gender;
  weightKg?: number | null;
  color?: string | null;
}

// ------------------------------------------------------------------ flocks
export type FlockPurpose = 'LAYERS' | 'BROILERS' | 'BREEDERS' | 'MIXED' | 'OTHER';
export type FlockEventType = 'ADDED' | 'DIED' | 'SOLD' | 'CULLED' | 'EGGS' | 'FEED' | 'NOTE';
export interface FlockStats {
  birdsIn: number;
  died: number;
  culled: number;
  sold: number;
  mortalityPct: number | null;
  deaths7d: number;
  eggsTotal: number;
  brokenTotal: number;
  eggsToday: number;
  eggs7d: number;
  layRate7dPct: number | null;
  feedCost30d: number;
  salesTotal: number;
  purchaseTotal: number;
}
export interface Flock {
  id: number;
  ownerId: number;
  name: string;
  species: Species;
  birdType: string | null;
  purpose: FlockPurpose;
  housing: string | null;
  startDate: string;
  startCount: number;
  currentCount: number;
  ageWeeksAtStart: number | null;
  status: 'ACTIVE' | 'CLOSED';
  photoUrl: string | null;
  notes: string | null;
  createdAt: string;
  stats?: FlockStats;
}
export interface FlockEvent {
  id: number;
  type: FlockEventType;
  occurredAt: string;
  count: number | null;
  broken: number | null;
  cause: string | null;
  amount: number | null;
  quantity: number | null;
  cost: number | null;
  note: string | null;
  item?: { id: number; name: string; unit: string } | null;
  creator?: { name: string } | null;
}
export interface FlockDetail {
  flock: Flock;
  stats: FlockStats;
  events: FlockEvent[];
  eggsDaily: { date: string; eggs: number; broken: number }[];
  deathCauses: { cause: string; count: number }[];
  currency: string;
  permissions: { edit: boolean; manage: boolean };
}

// ------------------------------------------------------------------ recurring payments
export type Frequency = 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'YEARLY';
export interface RecurringExpense {
  id: number;
  ownerId: number;
  title: string;
  category: ExpenseCategory;
  scope: CostScope;
  amount: number;
  payee: string | null;
  paidById: number | null;
  paidBy?: { id: number; name: string } | null;
  frequency: Frequency;
  nextDueDate: string;
  remindDaysBefore: number;
  autoRecord: boolean;
  active: boolean;
  lastPaidAt: string | null;
  notes: string | null;
  daysUntilDue: number;
  isDue: boolean;
  isUpcoming: boolean;
  recentPayments: { id: number; amount: number; spentAt: string; description: string }[];
}

// ------------------------------------------------------------------ knowledge base
export interface KnowledgeSource {
  documentId: number;
  title: string;
  page: number | null;
  heading: string | null;
  chunkId: number;
}
export interface KnowledgeDocument {
  id: number;
  ownerId: number | null;
  farm: string | null;
  title: string;
  description: string | null;
  species: Species | null;
  language: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  status: 'PROCESSING' | 'READY' | 'FAILED';
  error: string | null;
  pages: number | null;
  wordCount: number | null;
  chunkCount: number;
  /** Passages have embeddings (semantic search); otherwise keyword search. */
  embedded: boolean;
  embeddingModel: string | null;
  createdAt: string;
  updatedAt: string;
  shared: boolean;
  canEdit: boolean;
}
export interface KnowledgeChunk {
  id: number;
  position: number;
  pageFrom: number | null;
  pageTo: number | null;
  heading: string | null;
  content: string;
  tokens: number;
  embedded: boolean;
}
export interface KnowledgeHit {
  chunkId: number;
  documentId: number;
  title: string;
  heading: string | null;
  page: number | null;
  content: string;
  score: number;
  method: 'embedding' | 'keyword';
}

export interface DeletionSummary {
  farm: { animals: number; flocks: number; expenses: number; documents: number };
  hasFarmData: boolean;
  /** People on your farm who lose access. */
  teamMembers: string[];
  /** Farms you help on: you leave them, their records stay. */
  memberOf: string[];
  /** Set when the account can't be deleted yet (e.g. the only admin). */
  blocked: string | null;
}
