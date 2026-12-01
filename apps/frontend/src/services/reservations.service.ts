import { apiClient } from './api.js';

export type Reservation = {
  id: string;
  status: string;
  occupancy_type?: string | null;
  duration_nights?: number | null;
  check_in_date?: string | null;
  check_out_date?: string | null;
  created_at: string;
  submitted_at?: string | null;
  student_profiles?: { full_name: string; nim: string; gender?: string | null };
  academic_periods?: { name: string };
  room_assignments?: { rooms: { id?: string; room_number: string; buildings: { name: string } } }[];
  reservation_status_histories?: { new_status: string; reason?: string | null; created_at: string; users?: { role: string } | null }[];
};

export type CreateReservationPayload = {
  roomId: string;
  occupancyType?: string;
  checkInDate?: string;
  checkOutDate?: string;
};

export const reservationsService = {
  mine: () => apiClient<Reservation[]>('/reservations/mine'),
  all: () => apiClient<Reservation[]>('/reservations'),
  create: (payload: string | CreateReservationPayload) => {
    const body = typeof payload === 'string' ? { roomId: payload } : payload;
    return apiClient<Reservation>('/reservations', { method: 'POST', body: JSON.stringify(body) });
  },
  cancel: (id: string, reason?: string) =>
    apiClient<Reservation>(`/reservations/${id}/cancel`, { method: 'PATCH', body: JSON.stringify({ reason }) }),
  changeStatus: (id: string, status: string, reason?: string) =>
    apiClient<Reservation>(`/reservations/${id}/status`, { method: 'PATCH', body: JSON.stringify({ status, reason }) }),
};
