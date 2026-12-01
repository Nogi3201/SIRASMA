import { apiClient } from './api.js';

export const waitingListService = {
  mine: () => apiClient<any[]>('/waiting-list/mine'),
  all: () => apiClient<any[]>('/waiting-list'),
  join: (buildingId?: string, queueType: 'INDIVIDUAL' | 'GROUP' = 'INDIVIDUAL') =>
    apiClient<any>('/waiting-list/join', { method: 'POST', body: JSON.stringify({ buildingId, queueType }) }),
  offerRoom: (entryId: string, roomId: string) =>
    apiClient<any>(`/waiting-list/entries/${entryId}/offer`, { method: 'POST', body: JSON.stringify({ roomId }) }),
  respondOffer: (offerId: string, action: 'ACCEPT' | 'REJECT') =>
    apiClient<any>(`/waiting-list/offers/${offerId}`, { method: 'PATCH', body: JSON.stringify({ action }) }),
};
