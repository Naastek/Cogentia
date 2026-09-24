import { apiDelete, apiGet, apiPatch, apiPost } from '../client';
import type { ApiResponse, CurrentUserDto, PermissionDto, RoleDto } from '../types';

export interface AccountUserDto {
  id: string;
  managerUserId?: string | null;
  name: string;
  loginAccount?: string;
  email?: string;
  passwordSet?: boolean;
  passwordResetRequired?: boolean;
  role: string;
  roleId?: string;
  roleStatus?: string;
  permissions?: string[];
  visiblePages?: string[] | null;
  status: string;
}

export interface AccountRoleDto {
  id: string;
  role: string;
  label?: string;
  code?: string;
  name?: string;
  permissions?: string[];
  effectivePermissions?: string[];
  visiblePages?: string[] | null;
  sensitiveProfit: boolean;
  status: string;
}

export interface OwnerOption {
  id: string;
  name: string;
  role: string;
  label: string;
  status: string;
}

export type AccessLevel = 'none' | 'read' | 'manage';

export interface AccessCapabilityDto {
  id: string;
  group: string;
  label: string;
  description: string;
  levels: AccessLevel[];
}

export type AccessProfileDto = Record<string, AccessLevel>;

export interface RoleAccessProfileDto {
  role: AccountRoleDto;
  profile: AccessProfileDto;
}

export interface RoleTemplateDto {
  id: string;
  label: string;
  code: string;
  description: string;
  permissions: string[];
}

export function listRoleTemplates(): Promise<ApiResponse<RoleTemplateDto[]>> {
  return apiGet('/role-templates');
}

const defaultRoleCodes: Record<string, string> = {
  product_manager: 'PM',
  产品经理: 'PM',
  ecommerce_manager: 'ECM',
  电商经理: 'ECM',
  sales: 'SALES',
  销售: 'SALES',
  sales_assistant: 'SA',
  销售助理: 'SA',
  marketing_manager: 'MKT',
  市场经理: 'MKT',
  supply_chain: 'SCM',
  供应链经理: 'SCM',
  system_admin: 'ADMIN',
  系统管理员: 'ADMIN',
  零售总监: 'ADMIN',
  supervisor: 'SUP',
  Supervisor: 'SUP',
  主管: 'SUP',
  finance: 'FIN',
  财务: 'FIN'
};

export function normalizeRoleCode(code: unknown, fallback = 'ROLE') {
  const normalized =
    typeof code === 'string'
      ? code
          .trim()
          .toUpperCase()
          .replace(/[^A-Z0-9]+/g, '')
      : '';
  return normalized || fallback;
}

export function defaultRoleCode(role: string, roleId = '') {
  return normalizeRoleCode(defaultRoleCodes[role] ?? defaultRoleCodes[roleId] ?? roleId, 'ROLE');
}

export function toOwnerOption(user: AccountUserDto): OwnerOption {
  return {
    id: user.id,
    name: user.name,
    role: user.role,
    label: `${user.id} / ${user.name}`,
    status: user.status
  };
}

export function filterOwnerOptionsByRole(users: AccountUserDto[], role: string) {
  return users
    .filter((user) => user.status === '启用' && (!role || user.role === role))
    .map(toOwnerOption)
    .sort((left, right) => left.id.localeCompare(right.id, 'en', { numeric: true }));
}

export function getCurrentUser(): Promise<ApiResponse<CurrentUserDto>> {
  return apiGet('/users/me');
}

export function listRoles(): Promise<ApiResponse<RoleDto[]>> {
  return apiGet('/roles');
}

export function listPermissions(): Promise<ApiResponse<PermissionDto[] | string[]>> {
  return apiGet('/permissions');
}

export function listAccessCapabilities(): Promise<ApiResponse<AccessCapabilityDto[]>> {
  return apiGet('/access-capabilities');
}

export function getRoleAccessProfile(roleId: string): Promise<ApiResponse<RoleAccessProfileDto>> {
  return apiGet(`/roles/${encodeURIComponent(roleId)}/access-profile`);
}

export function updateRoleAccessProfile(roleId: string, profile: AccessProfileDto): Promise<ApiResponse<RoleAccessProfileDto>> {
  return apiPatch(`/roles/${encodeURIComponent(roleId)}/access-profile`, { profile });
}

export function listAccountUsers(): Promise<ApiResponse<AccountUserDto[]>> {
  return apiGet('/users');
}

export function createAccountUser(input: Record<string, unknown>): Promise<ApiResponse<AccountUserDto>> {
  return apiPost('/users', input);
}

export function updateAccountUser(userId: string, input: Record<string, unknown>): Promise<ApiResponse<AccountUserDto>> {
  return apiPatch(`/users/${encodeURIComponent(userId)}`, input);
}

export function deleteAccountUser(userId: string): Promise<ApiResponse<AccountUserDto | null>> {
  return apiDelete(`/users/${encodeURIComponent(userId)}`);
}

export function listAccountRoles(): Promise<ApiResponse<AccountRoleDto[]>> {
  return apiGet('/roles');
}

export function createAccountRole(input: Record<string, unknown>): Promise<ApiResponse<AccountRoleDto>> {
  return apiPost('/roles', input);
}

export function updateAccountRole(roleId: string, input: Record<string, unknown>): Promise<ApiResponse<AccountRoleDto>> {
  return apiPatch(`/roles/${encodeURIComponent(roleId)}`, input);
}

export function deleteAccountRole(roleId: string): Promise<ApiResponse<AccountRoleDto | null>> {
  return apiDelete(`/roles/${encodeURIComponent(roleId)}`);
}
