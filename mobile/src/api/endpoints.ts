import { api } from './client';
import type {
  Activity, AiConversation, AiMessage, AiReport, Animal, AnimalDetail, AuthResponse, Dashboard, Dose,
  DoseWithMed, Expert, GrowthResponse, HealthRecord, Medication, MedStats, Notification, Paged, Photo,
  Reminder, DeletionSummary, RoutinePlan, RoutineSuggestion, ReportType, ReproductionRecord, ReproductionSummary, User, WeightRecord, ExpertKey, AiProviderInfo, AiProviderKey,
  TeamOverview, TeamRole, Invitation, TeamMember, SharedFarm, AdminUser, AdminStats,
  HerdWeather, GeoPlace, WeatherPlan, AnimalAssistant, AnimalBrief,
  InventoryItem, StockMovementRow, Expense, FarmSummary, AnimalCosts, MedStock,
  FarmPerson, Language, VoiceReply, Flock, FlockDetail, FlockEvent, RecurringExpense, Newborn,
  KnowledgeDocument, KnowledgeChunk, KnowledgeHit, Species,
} from './types';

type Body = Record<string, unknown>;
export type UploadFile = { uri: string; type: string; name: string };

/** POST a single file as multipart/form-data. */
function upload<T>(url: string, field: string, file: UploadFile, fields: Record<string, string | number | boolean | null | undefined> = {}, timeout = 120000) {
  const form = new FormData();
  form.append(field, file as unknown as Blob);
  for (const [k, v] of Object.entries(fields)) if (v !== undefined && v !== null && v !== '') form.append(k, String(v));
  return api
    .post<T>(url, form, { headers: { 'Content-Type': 'multipart/form-data' }, transformRequest: (d) => d, timeout })
    .then((r) => r.data);
}

export const authApi = {
  login: (email: string, password: string) => api.post<AuthResponse>('/auth/login', { email, password }).then((r) => r.data),
  register: (body: Body) => api.post<AuthResponse>('/auth/register', body).then((r) => r.data),
  logout: (refreshToken: string) => api.post('/auth/logout', { refreshToken }),
  me: () => api.get<{ user: User }>('/auth/me').then((r) => r.data.user),
  updateMe: (body: Body) => api.patch<{ user: User }>('/auth/me', body).then((r) => r.data.user),
  changePassword: (currentPassword: string, newPassword: string) =>
    api.post<{ accessToken: string; refreshToken: string }>('/auth/change-password', { currentPassword, newPassword }).then((r) => r.data),
  // Email verification
  verifyEmail: (code: string) => api.post<{ user: User }>('/auth/verify-email', { code }).then((r) => r.data.user),
  resendVerification: () => api.post<{ sent: boolean; alreadyVerified?: boolean }>('/auth/resend-verification').then((r) => r.data),
  testEmail: () => api.post('/auth/me/test-email'),
  // Account deletion
  deletionSummary: () => api.get<DeletionSummary>('/auth/me/deletion').then((r) => r.data),
  deleteAccount: (password: string) => api.delete('/auth/me', { data: { password, confirm: 'DELETE' } }),
  // Push notifications (FCM device tokens)
  registerDevice: (token: string, platform: 'IOS' | 'ANDROID') => api.post('/auth/device-tokens', { token, platform }),
  unregisterDevice: (token: string) => api.delete('/auth/device-tokens', { data: { token } }),
  testPush: () => api.post<{ devices: number; delivered: number; removed: number }>('/auth/me/test-push').then((r) => r.data),
  // Forgot password (no auth)
  forgotPassword: (email: string) =>
    api.post<{ message: string; expiresInMinutes: number; retryAfter: number }>('/auth/forgot-password', { email }).then((r) => r.data),
  verifyResetCode: (email: string, code: string) =>
    api.post<{ resetToken: string }>('/auth/verify-reset-code', { email, code }).then((r) => r.data.resetToken),
  resetPassword: (resetToken: string, password: string) =>
    api.post<AuthResponse>('/auth/reset-password', { resetToken, password }).then((r) => r.data),
};

export const teamApi = {
  overview: () => api.get<TeamOverview>('/team').then((r) => r.data),
  invite: (email: string, role: TeamRole, message?: string) =>
    api.post<{ invitation: Invitation; code: string }>('/team/invitations', { email, role, message }).then((r) => r.data),
  resend: (id: number) => api.post<{ invitation: Invitation; code: string }>(`/team/invitations/${id}/resend`).then((r) => r.data),
  revoke: (id: number) => api.delete(`/team/invitations/${id}`),
  incoming: () => api.get<{ items: Invitation[]; requiresVerification: boolean }>('/team/invitations/incoming').then((r) => r.data),
  acceptCode: (code: string) => api.post<{ owner: SharedFarm['owner']; role: TeamRole }>('/team/invitations/accept', { code }).then((r) => r.data),
  accept: (id: number) => api.post<{ owner: SharedFarm['owner']; role: TeamRole }>(`/team/invitations/${id}/accept`).then((r) => r.data),
  decline: (id: number) => api.post(`/team/invitations/${id}/decline`),
  setRole: (memberId: number, role: TeamRole) => api.patch<{ member: TeamMember }>(`/team/members/${memberId}`, { role }).then((r) => r.data.member),
  removeMember: (memberId: number) => api.delete(`/team/members/${memberId}`),
  leave: (membershipId: number) => api.delete(`/team/farms/${membershipId}`),
};

export const adminApi = {
  stats: () => api.get<AdminStats>('/admin/stats').then((r) => r.data),
  users: (params: { q?: string; status?: string; page?: number }) =>
    api.get<Paged<AdminUser>>('/admin/users', { params: { limit: 50, ...params } }).then((r) => r.data),
  update: (id: number, body: { role?: string; isActive?: boolean }) =>
    api.patch<{ user: AdminUser }>(`/admin/users/${id}`, body).then((r) => r.data.user),
};

export const animalsApi = {
  list: (params: { q?: string; status?: string; species?: string; page?: number }) =>
    api.get<Paged<Animal>>('/animals', { params: { limit: 50, ...params } }).then((r) => r.data),
  get: (id: number) => api.get<AnimalDetail>(`/animals/${id}`).then((r) => r.data),
  create: (body: Body) => api.post<{ animal: Animal }>('/animals', body).then((r) => r.data.animal),
  update: (id: number, body: Body) => api.patch<{ animal: Animal }>(`/animals/${id}`, body).then((r) => r.data.animal),
  remove: (id: number) => api.delete(`/animals/${id}`),
  timeline: (id: number, page = 1, type?: string) =>
    api.get<Paged<Activity>>(`/animals/${id}/timeline`, { params: { page, limit: 30, type } }).then((r) => r.data),
  addNote: (id: number, body: Body) => api.post(`/animals/${id}/timeline`, body),
  updateNote: (id: number, activityId: number, body: Body) => api.patch(`/animals/${id}/timeline/${activityId}`, body),
  removeNote: (id: number, activityId: number) => api.delete(`/animals/${id}/timeline/${activityId}`),
};

export const weightsApi = {
  list: (id: number) => api.get<{ items: WeightRecord[] }>(`/animals/${id}/weights`).then((r) => r.data.items),
  growth: (id: number) => api.get<GrowthResponse>(`/animals/${id}/weights/growth`).then((r) => r.data),
  add: (id: number, body: Body) => api.post(`/animals/${id}/weights`, body),
  update: (id: number, weightId: number, body: Body) => api.patch(`/animals/${id}/weights/${weightId}`, body),
  remove: (id: number, weightId: number) => api.delete(`/animals/${id}/weights/${weightId}`),
};

export const healthApi = {
  list: (id: number) => api.get<Paged<HealthRecord>>(`/animals/${id}/health`, { params: { limit: 100 } }).then((r) => r.data.items),
  add: (id: number, body: Body) => api.post(`/animals/${id}/health`, body),
  update: (id: number, recordId: number, body: Body) => api.patch(`/animals/${id}/health/${recordId}`, body),
  remove: (id: number, recordId: number) => api.delete(`/animals/${id}/health/${recordId}`),
};

export const reproductionApi = {
  list: (id: number) =>
    api.get<{ items: ReproductionRecord[]; summary: ReproductionSummary }>(`/animals/${id}/reproduction`).then((r) => r.data),
  /** BIRTH can carry `offspring` (newborns registered as animals) and `sireId`. */
  add: (id: number, body: Body & { offspring?: Newborn[]; sireId?: number | null }) =>
    api.post<{ record: ReproductionRecord; offspring?: Animal[] }>(`/animals/${id}/reproduction`, body).then((r) => r.data),
  update: (id: number, recordId: number, body: Body) => api.patch(`/animals/${id}/reproduction/${recordId}`, body),
  remove: (id: number, recordId: number) => api.delete(`/animals/${id}/reproduction/${recordId}`),
};

export const medsApi = {
  list: (id: number) => api.get<{ items: Medication[] }>(`/animals/${id}/medications`).then((r) => r.data.items),
  get: (id: number, medId: number) =>
    api.get<{ medication: Medication; doses: Dose[]; stats: MedStats; stock: MedStock | null }>(`/animals/${id}/medications/${medId}`).then((r) => r.data),
  add: (id: number, body: Body) => api.post(`/animals/${id}/medications`, body),
  update: (id: number, medId: number, body: Body) => api.patch(`/animals/${id}/medications/${medId}`, body),
  remove: (id: number, medId: number) => api.delete(`/animals/${id}/medications/${medId}`),
  markDose: (id: number, medId: number, doseId: number, status: 'TAKEN' | 'SKIPPED' | 'PENDING', notes?: string) =>
    api.patch(`/animals/${id}/medications/${medId}/doses/${doseId}`, { status, notes }),
};

export const photosApi = {
  list: (id: number) => api.get<Paged<Photo>>(`/animals/${id}/photos`).then((r) => r.data.items),
  /** Photo or video (videos are never used as the profile picture). */
  upload: (id: number, file: UploadFile, opts: { caption?: string; setAsProfile?: boolean; durationSec?: number } = {}) =>
    upload<{ photo: Photo }>(`/animals/${id}/photos`, 'photo', file, {
      caption: opts.caption,
      setAsProfile: opts.setAsProfile ?? false,
      durationSec: opts.durationSec != null ? Math.round(opts.durationSec) : undefined,
    }, 300000),
  setProfile: (id: number, photoId: number) => api.post(`/animals/${id}/photos/${photoId}/profile`),
  remove: (id: number, photoId: number) => api.delete(`/animals/${id}/photos/${photoId}`),
};

export const alertsApi = {
  dashboard: () => api.get<Dashboard>('/dashboard').then((r) => r.data),
  upcomingDoses: (hours = 72) => api.get<{ items: DoseWithMed[] }>('/doses/upcoming', { params: { hours } }).then((r) => r.data.items),
  notifications: (page = 1) =>
    api.get<Paged<Notification> & { unread: number }>('/notifications', { params: { page, limit: 30 } }).then((r) => r.data),
  readNotification: (id: number) => api.post(`/notifications/${id}/read`),
  readAll: () => api.post('/notifications/read-all'),
  reminders: (animalId?: number) => api.get<{ items: Reminder[] }>('/reminders', { params: { animalId } }).then((r) => r.data.items),
  addReminder: (body: Body) => api.post('/reminders', body),
  updateReminder: (id: number, body: Body) => api.patch(`/reminders/${id}`, body),
  deleteReminder: (id: number) => api.delete(`/reminders/${id}`),
  routine: (params: { tz: string; ownerId?: number; ai?: boolean }) =>
    api.get<RoutinePlan>('/reminders/suggestions', { params: { ...params, ai: params.ai === false ? 'false' : undefined } }).then((r) => r.data),
  acceptRoutine: (timezone: string, items: Pick<RoutineSuggestion, 'key' | 'title' | 'message' | 'time' | 'repeatDays'>[]) =>
    api.post<{ items: Reminder[] }>('/reminders/suggestions/accept', { timezone, items }).then((r) => r.data.items),
};

export const farmApi = {
  items: (params: { ownerId?: number; category?: string; scope?: string; q?: string; status?: string } = {}) =>
    api.get<{ items: InventoryItem[]; currency: string; totals: { count: number; value: number; low: number; expiring: number } }>('/farm/items', { params }).then((r) => r.data),
  item: (id: number) =>
    api.get<{ item: InventoryItem; movements: StockMovementRow[]; currency: string; permissions: { edit: boolean; manage: boolean } }>(`/farm/items/${id}`).then((r) => r.data),
  createItem: (body: Body) => api.post<{ item: InventoryItem }>('/farm/items', body).then((r) => r.data.item),
  updateItem: (id: number, body: Body) => api.patch<{ item: InventoryItem }>(`/farm/items/${id}`, body).then((r) => r.data.item),
  removeItem: (id: number) => api.delete(`/farm/items/${id}`),
  setItemPhoto: (id: number, file: UploadFile) => upload<{ item: InventoryItem }>(`/farm/items/${id}/photo`, 'photo', file).then((d) => d.item),
  removeItemPhoto: (id: number) => api.delete(`/farm/items/${id}/photo`),
  purchase: (id: number, body: Body) => api.post<{ item: InventoryItem }>(`/farm/items/${id}/purchase`, body).then((r) => r.data),
  use: (id: number, body: Body) =>
    api.post<{ item: InventoryItem; used: number; cost: number; animals: number }>(`/farm/items/${id}/use`, body).then((r) => r.data),
  adjust: (id: number, body: Body) => api.post<{ item: InventoryItem }>(`/farm/items/${id}/adjust`, body).then((r) => r.data),
  undo: (movementId: number) => api.delete<{ item: InventoryItem; undone: number }>(`/farm/movements/${movementId}`).then((r) => r.data),
  expenses: (params: { ownerId?: number; category?: string; scope?: string; animalId?: number; flockId?: number; paidById?: number; from?: string; to?: string; page?: number } = {}) =>
    api.get<Paged<Expense> & { total: number; currency: string }>('/farm/expenses', { params: { limit: 50, ...params } }).then((r) => r.data),
  addExpense: (body: Body) => api.post<{ expense: Expense }>('/farm/expenses', body).then((r) => r.data.expense),
  updateExpense: (id: number, body: Body) => api.patch<{ expense: Expense }>(`/farm/expenses/${id}`, body).then((r) => r.data.expense),
  removeExpense: (id: number) => api.delete(`/farm/expenses/${id}`),
  /** Owner + team members, for the "Paid by" picker. */
  people: (ownerId?: number) => api.get<{ items: FarmPerson[] }>('/farm/people', { params: { ownerId } }).then((r) => r.data.items),
  setReceipt: (id: number, file: UploadFile) => upload<{ expense: Expense }>(`/farm/expenses/${id}/receipt`, 'receipt', file).then((d) => d.expense),
  removeReceipt: (id: number) => api.delete(`/farm/expenses/${id}/receipt`),
  /** month = YYYY-MM. Short-lived link the phone can open without auth headers. */
  exportLink: (month: string, ownerId?: number) =>
    api.post<{ url: string; expiresInMinutes: number }>('/farm/expenses/export-link', { month, ownerId }).then((r) => r.data),
  exportEmail: (month: string, ownerId?: number) =>
    api.post<{ sentTo: string; queued?: boolean }>('/farm/expenses/export-email', { month, ownerId }).then((r) => r.data),
  summary: (period: string, ownerId?: number) => api.get<FarmSummary>('/farm/summary', { params: { period, ownerId } }).then((r) => r.data),
  animalCosts: (animalId: number) => api.get<AnimalCosts>(`/farm/animals/${animalId}/costs`).then((r) => r.data),
};

export const flocksApi = {
  list: (params: { ownerId?: number; status?: 'ACTIVE' | 'CLOSED' } = {}) =>
    api.get<{ items: Flock[]; currency: string }>('/flocks', { params }).then((r) => r.data),
  get: (id: number) => api.get<FlockDetail>(`/flocks/${id}`).then((r) => r.data),
  create: (body: Body) => api.post<{ flock: Flock }>('/flocks', body).then((r) => r.data.flock),
  update: (id: number, body: Body) => api.patch<{ flock: Flock }>(`/flocks/${id}`, body).then((r) => r.data.flock),
  remove: (id: number) => api.delete(`/flocks/${id}`),
  setPhoto: (id: number, file: UploadFile) => upload<{ flock: Flock }>(`/flocks/${id}/photo`, 'photo', file).then((d) => d.flock),
  addEvent: (id: number, body: Body) => api.post<{ event: FlockEvent; flock: Flock }>(`/flocks/${id}/events`, body).then((r) => r.data),
  removeEvent: (id: number, eventId: number) => api.delete<{ flock: Flock }>(`/flocks/${id}/events/${eventId}`).then((r) => r.data.flock),
};

export const recurringApi = {
  list: (ownerId?: number) =>
    api.get<{ items: RecurringExpense[]; currency: string; monthlyTotal: number; dueCount: number }>('/farm/recurring', { params: { ownerId } }).then((r) => r.data),
  create: (body: Body) => api.post<{ recurring: RecurringExpense }>('/farm/recurring', body).then((r) => r.data.recurring),
  update: (id: number, body: Body) => api.patch<{ recurring: RecurringExpense }>(`/farm/recurring/${id}`, body).then((r) => r.data.recurring),
  remove: (id: number) => api.delete(`/farm/recurring/${id}`),
  pay: (id: number, body: { amount?: number; paidAt?: string; paidById?: number | null; note?: string } = {}) =>
    api.post<{ expense: Expense; recurring: RecurringExpense }>(`/farm/recurring/${id}/pay`, body).then((r) => r.data),
};

export const knowledgeApi = {
  list: () =>
    api
      .get<{ items: KnowledgeDocument[]; embeddings: { enabled: boolean; model: string }; maxMb: number; canUploadShared: boolean }>('/knowledge')
      .then((r) => r.data),
  get: (id: number) => api.get<{ document: KnowledgeDocument; chunks: (KnowledgeChunk & { preview: string })[] }>(`/knowledge/${id}`).then((r) => r.data),
  /** PDF, Word or text. shared = the library every farm uses (admins). */
  upload: (file: UploadFile, fields: { title?: string; species?: Species | null; description?: string }, where: { ownerId?: number; shared?: boolean } = {}) =>
    upload<{ document: KnowledgeDocument }>(
      `/knowledge?${where.shared ? 'shared=true' : where.ownerId ? `ownerId=${where.ownerId}` : ''}`,
      'file',
      file,
      { title: fields.title, species: fields.species ?? undefined, description: fields.description },
      300000,
    ).then((d) => d.document),
  update: (id: number, body: Body) => api.patch<{ document: KnowledgeDocument }>(`/knowledge/${id}`, body).then((r) => r.data.document),
  reindex: (id: number) => api.post<{ document: KnowledgeDocument }>(`/knowledge/${id}/reindex`).then((r) => r.data.document),
  remove: (id: number) => api.delete(`/knowledge/${id}`),
  search: (question: string, species?: Species | null) =>
    api.post<{ hits: KnowledgeHit[]; embeddings: boolean }>('/knowledge/search', { question, species: species ?? undefined }).then((r) => r.data),
};

export const weatherApi = {
  get: (ownerId?: number) => api.get<HerdWeather>('/weather', { params: { ownerId } }).then((r) => r.data),
  geocode: (q: string) => api.get<{ items: GeoPlace[] }>('/weather/geocode', { params: { q } }).then((r) => r.data.items),
  plan: (ownerId?: number) =>
    api.get<{ plan: WeatherPlan | null; provider: string | null; aiEnabled: boolean }>('/weather/plan', { params: { ownerId } }).then((r) => r.data),
  makePlan: (ownerId?: number, provider?: AiProviderKey | null, refresh = false) =>
    api.post<{ plan: WeatherPlan; provider: string; cached: boolean }>('/weather/plan', { ownerId, provider, refresh }).then((r) => r.data),
};

export const aiApi = {
  assistant: (animalId: number) => api.get<AnimalAssistant>(`/ai/animals/${animalId}/assistant`).then((r) => r.data),
  brief: (animalId: number, provider?: AiProviderKey | null, refresh = false) =>
    api.post<{ aiBrief: AnimalBrief }>(`/ai/animals/${animalId}/brief`, { provider, refresh }).then((r) => r.data.aiBrief),
  experts: () =>
    api.get<{ items: Expert[]; enabled: boolean; providers: AiProviderInfo[]; voice: boolean; languages: Language[] }>('/ai/experts').then((r) => r.data),
  /** Ask by voice: continues conversationId, or starts a chat with expert / animal. */
  voice: (file: UploadFile, opts: { conversationId?: number; expert?: ExpertKey; animalId?: number | null; provider?: AiProviderKey | null; speak?: boolean }) =>
    upload<VoiceReply>('/ai/voice', 'audio', file, {
      conversationId: opts.conversationId,
      expert: opts.expert,
      animalId: opts.animalId ?? undefined,
      provider: opts.provider ?? undefined,
      speak: opts.speak ?? true,
    }, 180000),
  speak: (messageId: number) => api.post<{ audioUrl: string }>(`/ai/messages/${messageId}/speak`).then((r) => r.data.audioUrl),
  conversations: () => api.get<Paged<AiConversation>>('/ai/conversations', { params: { limit: 50 } }).then((r) => r.data.items),
  conversation: (id: number) => api.get<{ conversation: AiConversation }>(`/ai/conversations/${id}`).then((r) => r.data.conversation),
  start: (expert: ExpertKey, message: string, animalId?: number | null, provider?: AiProviderKey | null) =>
    api.post<{ conversation: AiConversation }>('/ai/conversations', { expert, message, animalId, provider }).then((r) => r.data.conversation),
  send: (id: number, message: string, provider?: AiProviderKey | null) =>
    api.post<{ messages: AiMessage[] }>(`/ai/conversations/${id}/messages`, { message, provider }).then((r) => r.data.messages),
  remove: (id: number) => api.delete(`/ai/conversations/${id}`),
  requestReport: (animalId: number, type: ReportType, question?: string, photoId?: number, provider?: AiProviderKey | null) =>
    api.post<{ report: AiReport }>('/ai/reports', { animalId, type, question, photoId, provider }).then((r) => r.data.report),
  reports: (animalId?: number) => api.get<Paged<AiReport>>('/ai/reports', { params: { animalId } }).then((r) => r.data.items),
  report: (id: number) => api.get<{ report: AiReport }>(`/ai/reports/${id}`).then((r) => r.data.report),
};
