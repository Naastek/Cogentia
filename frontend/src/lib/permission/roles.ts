import { setRuntimePermissions, type PermissionKey } from './usePermission';

export interface RuntimeUser {
  id: string;
  roleId: string;
  name: string;
  label: string;
  code?: string;
  permissions: PermissionKey[];
  canSwitchAccount?: boolean;
  source: 'real';
}

let runtimeUser: RuntimeUser | undefined;

export function setRuntimeUser(user: RuntimeUser | undefined) {
  runtimeUser = user;
  setRuntimePermissions(user?.permissions ?? []);
}

export function getRuntimeUser() {
  return runtimeUser;
}
