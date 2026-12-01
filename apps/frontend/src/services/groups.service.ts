import { apiClient } from './api.js';

export const groupsService = {
  mine: () => apiClient<{ groups: any[]; invitations: any[] }>('/groups/mine'),
  all: () => apiClient<any[]>('/groups'),
  create: (occupancyType?: string) =>
    apiClient<any>('/groups', { method: 'POST', body: JSON.stringify({ occupancyType }) }),
  invite: (groupId: string, identifier: string) =>
    apiClient<any>(`/groups/${groupId}/invite`, { method: 'POST', body: JSON.stringify({ identifier }) }),
  respondInvitation: (invitationId: string, action: 'ACCEPT' | 'REJECT') =>
    apiClient<any>(`/groups/invitations/${invitationId}`, { method: 'PATCH', body: JSON.stringify({ action }) }),
  joinByCode: (invitationCode: string) =>
    apiClient<any>('/groups/join', { method: 'POST', body: JSON.stringify({ invitationCode }) }),
  submit: (groupId: string) =>
    apiClient<any>(`/groups/${groupId}/submit`, { method: 'POST' }),
  assignRoom: (groupId: string, roomId: string, occupancyType?: string) =>
    apiClient<any>(`/groups/${groupId}/assign-room`, { method: 'POST', body: JSON.stringify({ roomId, occupancyType }) }),
};
