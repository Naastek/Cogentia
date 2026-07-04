import { setRuntimePermissions, type PermissionKey } from './usePermission';

export interface RuntimeUser {
  id: string;
  roleId: string;
  name: string;
  label: string;
  code?: string;
  permissions: PermissionKey[];
  canSwitchAccount?: boolean;
  impersonation?: {
    active: boolean;
    readOnly: boolean;
    actorId?: string;
    actorName?: string;
  };
  source: 'real';
}

let runtimeUser: RuntimeUser | undefined;

const readOnlyBlockedPermissionSuffixes = ['.create', '.edit', '.manage', '.lock', '.import', '.void', '.preview'];

function readonlySimulationPermissions(permissions: PermissionKey[]) {
  return permissions.filter((permission) => !readOnlyBlockedPermissionSuffixes.some((suffix) => permission.endsWith(suffix)));
}

export function setRuntimeUser(user: RuntimeUser | undefined) {
  runtimeUser = user;
  const permissions = user?.impersonation?.readOnly ? readonlySimulationPermissions(user.permissions) : user?.permissions ?? [];
  setRuntimePermissions(permissions);
}

export function getRuntimeUser() {
  return runtimeUser;
}
