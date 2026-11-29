import { api } from './client';
import type {
  Activity, AiConversation, AiMessage, AiReport, Animal, AnimalDetail, AuthResponse, Dashboard, Dose,
  DoseWithMed, Expert, GrowthResponse, HealthRecord, Medication, MedStats, Notification, Paged, Photo,
  Reminder, ReportType, ReproductionRecord, ReproductionSummary, User, WeightRecord, ExpertKey, AiProviderInfo, AiProviderKey,
} from './types';

type Body = Record<string, unknown>;

export const authApi = {
  login: (email: string, password: string) => api.post<AuthResponse>('/auth/login', { email, password }).then((r) => r.data),
  register: (body: Body) => api.post<AuthResponse>('/auth/register', body).then((r) => r.data),
  logout: (refreshToken: string) => api.post('/auth/logout', { refreshToken }),
  me: () => api.get<{ user: User }>('/auth/me').then((r) => r.data.user),
  updateMe: (body: Body) => api.patch<{ user: User }>('/auth/me', body).then((r) => r.data.user),
  changePassword: (currentPassword: string, newPassword: string) =>
    api.post<{ accessToken: string; refreshToken: string }>('/auth/change-password', { currentPassword, newPassword }).then((r) => r.data),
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
};

export const weightsApi = {
  list: (id: number) => api.get<{ items: WeightRecord[] }>(`/animals/${id}/weights`).then((r) => r.data.items),
  growth: (id: number) => api.get<GrowthResponse>(`/animals/${id}/weights/growth`).then((r) => r.data),
  add: (id: number, body: Body) => api.post(`/animals/${id}/weights`, body),
  remove: (id: number, weightId: number) => api.delete(`/animals/${id}/weights/${weightId}`),
};

export const healthApi = {
  list: (id: number) => api.get<Paged<HealthRecord>>(`/animals/${id}/health`, { params: { limit: 100 } }).then((r) => r.data.items),
  add: (id: number, body: Body) => api.post(`/animals/${id}/health`, body),
  remove: (id: number, recordId: number) => api.delete(`/animals/${id}/health/${recordId}`),
};

export const reproductionApi = {
  list: (id: number) =>
    api.get<{ items: ReproductionRecord[]; summary: ReproductionSummary }>(`/animals/${id}/reproduction`).then((r) => r.data),
  add: (id: number, body: Body) => api.post(`/animals/${id}/reproduction`, body),
  remove: (id: number, recordId: number) => api.delete(`/animals/${id}/reproduction/${recordId}`),
};

export const medsApi = {
  list: (id: number) => api.get<{ items: Medication[] }>(`/animals/${id}/medications`).then((r) => r.data.items),
  get: (id: number, medId: number) =>
    api.get<{ medication: Medication; doses: Dose[]; stats: MedStats }>(`/animals/${id}/medications/${medId}`).then((r) => r.data),
  add: (id: number, body: Body) => api.post(`/animals/${id}/medications`, body),
  update: (id: number, medId: number, body: Body) => api.patch(`/animals/${id}/medications/${medId}`, body),
  remove: (id: number, medId: number) => api.delete(`/animals/${id}/medications/${medId}`),
  markDose: (id: number, medId: number, doseId: number, status: 'TAKEN' | 'SKIPPED' | 'PENDING', notes?: string) =>
    api.patch(`/animals/${id}/medications/${medId}/doses/${doseId}`, { status, notes }),
};

export const photosApi = {
  list: (id: number) => api.get<Paged<Photo>>(`/animals/${id}/photos`).then((r) => r.data.items),
  upload: (id: number, file: { uri: string; type: string; name: string }, caption?: string, setAsProfile = false) => {
    const form = new FormData();
    form.append('photo', file as unknown as Blob);
    if (caption) form.append('caption', caption);
    form.append('setAsProfile', String(setAsProfile));
    return api.post<{ photo: Photo }>(`/animals/${id}/photos`, form, {
      headers: { 'Content-Type': 'multipart/form-data' },
      transformRequest: (d) => d,
    });
  },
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
};

export const aiApi = {
  experts: () =>
    api.get<{ items: Expert[]; enabled: boolean; providers: AiProviderInfo[] }>('/ai/experts').then((r) => r.data),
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
