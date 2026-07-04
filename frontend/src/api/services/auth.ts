import {
  apiGet,
  apiPost,
  clearApiAuthToken,
  getStoredAuthToken,
  setApiAuthToken
} from '../client';
import type { ApiResponse, AuthSessionDto, CurrentUserDto } from '../types';

export { clearApiAuthToken, getStoredAuthToken, setApiAuthToken };

export async function login(loginAccount: string, password: string): Promise<ApiResponse<AuthSessionDto>> {
  const response = await apiPost<AuthSessionDto>('/auth/login', { loginAccount, password });
  setApiAuthToken(response.data.token);
  return response;
}

export function getAuthenticatedUser(): Promise<ApiResponse<CurrentUserDto>> {
  return apiGet('/auth/me');
}

export async function logout(): Promise<ApiResponse<{ message: string }>> {
  try {
    return await apiPost('/auth/logout', {});
  } finally {
    clearApiAuthToken();
  }
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<ApiResponse<AuthSessionDto>> {
  const response = await apiPost<AuthSessionDto>('/auth/password', { currentPassword, newPassword });
  setApiAuthToken(response.data.token);
  return response;
}

export async function switchAuthenticatedUser(userId: string): Promise<ApiResponse<AuthSessionDto>> {
  const response = await apiPost<AuthSessionDto>('/auth/switch-user', { userId });
  setApiAuthToken(response.data.token);
  return response;
}

export async function exitAuthenticatedUserSwitch(): Promise<ApiResponse<AuthSessionDto>> {
  const response = await apiPost<AuthSessionDto>('/auth/exit-switch', {});
  setApiAuthToken(response.data.token);
  return response;
}
