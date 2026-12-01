import { apiClient, refreshAccessToken, setAccessToken } from './api.js';
import type {
  AuthResponse,
  ForgotPasswordPayload,
  LoginPayload,
  RegisterStudentPayload,
  ResetPasswordPayload,
  User,
} from '../types/auth.js';

export const authService = {
  async register(payload: RegisterStudentPayload) {
    return apiClient<{ success: boolean; message: string; data: any }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
      requiresAuth: false,
    });
  },

  async login(payload: LoginPayload): Promise<AuthResponse> {
    const res = await apiClient<AuthResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
      requiresAuth: false,
    });

    if (res.data?.accessToken) {
      setAccessToken(res.data.accessToken);
    }

    return res;
  },

  async getProfile(): Promise<{ success: boolean; data: User }> {
    return apiClient<{ success: boolean; data: User }>('/auth/me', {
      method: 'GET',
    });
  },

  async refreshToken(): Promise<{ success: boolean; data: { accessToken: string } }> {
    const accessToken = await refreshAccessToken();
    return { success: true, data: { accessToken } };
  },

  async logout(): Promise<void> {
    try {
      await apiClient('/auth/logout', {
        method: 'POST',
        requiresAuth: false,
      });
    } finally {
      setAccessToken(null);
    }
  },

  async forgotPassword(payload: ForgotPasswordPayload) {
    return apiClient<{ success: boolean; message: string }>('/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify(payload),
      requiresAuth: false,
    });
  },

  async resetPassword(payload: ResetPasswordPayload) {
    return apiClient<{ success: boolean; message: string }>('/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify(payload),
      requiresAuth: false,
    });
  },

  async changePassword(currentPassword: string, newPassword: string, confirmNewPassword: string) {
    return apiClient<{ success: boolean; message: string }>('/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword, confirmNewPassword }),
    });
  },

  async getSessions() {
    return apiClient<{ success: boolean; data: any[] }>('/auth/sessions');
  },

  async revokeSession(sessionId: string) {
    return apiClient<{ success: boolean; message?: string }>(`/auth/sessions/${sessionId}`, {
      method: 'DELETE',
    });
  },
};

