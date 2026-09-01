export interface ApiMeta {
  page?: number;
  pageSize?: number;
  total?: number;
  totalPages?: number;
  returned?: number;
  hasMore?: boolean;
  nextPage?: number | null;
  snapshot?: string | null;
  requestId?: string;
  permissionPageMap?: Record<string, string[]>;
  /** Field-level response capabilities supplied by the API; sensitive values remain server-masked. */
  fieldAccess?: Record<string, boolean>;
  deletedAliases?: number;
  referenceCounts?: Record<string, number>;
}

export interface ApiResponse<T> {
  data: T;
  meta?: ApiMeta;
}

export interface CurrentUserDto {
  id: string;
  loginAccount?: string;
  email?: string;
  name: string;
  roleId: string;
  roleLabel: string;
  status?: string;
  permissions: string[];
  visiblePages?: string[] | null;
  passwordSet?: boolean;
  passwordResetRequired?: boolean;
  canSwitchAccount?: boolean;
  impersonation?: {
    active: boolean;
    readOnly: boolean;
    actorId?: string;
    actorName?: string;
  };
}

export interface AuthSessionDto {
  token: string;
  user: CurrentUserDto;
}

export interface RoleDto {
  id: string;
  label: string;
  code?: string;
  name: string;
  permissions: string[];
  visiblePages?: string[] | null;
}

export interface PermissionDto {
  id: string;
  label: string;
  description: string;
  pages: string[];
  dependencies?: string[];
}
