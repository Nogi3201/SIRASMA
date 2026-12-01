import { apiClient } from './api.js';

export type Assignment = {
  id: string;
  reservation_id?: string;
  status: string;
  start_date?: string;
  end_date?: string;
  assigned_at?: string;
  rooms: { id?: string; room_number: string; buildings: { name: string } };
  reservations: { id?: string; student_profiles: { full_name: string; nim: string } };
  check_ins?: { checked_in_at: string } | null;
  check_out_requests: { id: string; status: string; reason?: string | null; requested_at: string }[];
};

export type RoomTransferRequest = {
  id: string;
  reservation_id: string;
  target_room_id: string;
  reason: string;
  status: string;
  requested_at: string;
  rooms?: { room_number: string; buildings: { name: string } };
  reservations?: { student_profiles?: { full_name: string; nim: string } };
};

export type HousingExtension = {
  id: string;
  reservation_id: string;
  requested_start: string;
  requested_end: string;
  reason: string;
  status: string;
  requested_at: string;
  reservations?: { student_profiles?: { full_name: string; nim: string } };
};

export const occupancyService = {
  mine: () => apiClient<Assignment[]>('/occupancy/mine'),
  all: () => apiClient<Assignment[]>('/occupancy'),
  historyMine: () => apiClient<Assignment[]>('/occupancy/history/mine'),
  historyAll: () => apiClient<Assignment[]>('/occupancy/history'),
  checkIn: (id: string) => apiClient<Assignment>(`/occupancy/${id}/check-in`, { method: 'POST' }),
  requestCheckout: (id: string, reason?: string) =>
    apiClient(`/occupancy/${id}/check-out`, { method: 'POST', body: JSON.stringify({ reason }) }),
  reviewCheckout: (id: string, status: string, notes?: string, roomStatus?: string) =>
    apiClient(`/occupancy/check-out/${id}`, { method: 'PATCH', body: JSON.stringify({ status, notes, roomStatus }) }),
  myTransfers: () => apiClient<RoomTransferRequest[]>('/occupancy/transfers/mine'),
  listTransfers: () => apiClient<RoomTransferRequest[]>('/occupancy/transfers'),
  requestTransfer: (reservationId: string, targetRoomId: string, reason: string) =>
    apiClient<RoomTransferRequest>('/occupancy/transfers', {
      method: 'POST',
      body: JSON.stringify({ reservationId, targetRoomId, reason }),
    }),
  reviewTransfer: (id: string, status: 'APPROVED' | 'REJECTED') =>
    apiClient(`/occupancy/transfers/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  myExtensions: () => apiClient<HousingExtension[]>('/occupancy/extensions/mine'),
  listExtensions: () => apiClient<HousingExtension[]>('/occupancy/extensions'),
  requestExtension: (reservationId: string, requestedEnd: string, reason: string) =>
    apiClient<HousingExtension>('/occupancy/extensions', {
      method: 'POST',
      body: JSON.stringify({ reservationId, requestedEnd, reason }),
    }),
  reviewExtension: (id: string, status: 'APPROVED' | 'REJECTED') =>
    apiClient(`/occupancy/extensions/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) }),
};
