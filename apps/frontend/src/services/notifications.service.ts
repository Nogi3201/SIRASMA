import { apiClient } from './api.js';

export const notificationsService = {
  mine: () => apiClient<{ items: any[]; unreadCount: number }>('/notifications/mine'),
  markRead: (id: string) => apiClient(`/notifications/${id}/read`, { method: 'PATCH' }),
  markAllRead: () => apiClient('/notifications/read-all', { method: 'PATCH' }),
  listAll: () => apiClient<any[]>('/notifications'),
};
