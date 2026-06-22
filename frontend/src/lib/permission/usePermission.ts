export type PermissionKey = string;

let runtimePermissions = new Set<PermissionKey>();

export function setRuntimePermissions(permissions: PermissionKey[]) {
  runtimePermissions = new Set(permissions);
}

export function getRuntimePermissions() {
  return Array.from(runtimePermissions);
}

export function hasPermission(permission?: PermissionKey) {
  if (!permission) {
    return true;
  }
  return runtimePermissions.has(permission);
}

export function hasAnyPermission(permissions?: PermissionKey[]) {
  if (!permissions || permissions.length === 0) {
    return true;
  }
  return permissions.some((permission) => runtimePermissions.has(permission));
}

export function hasAllPermissions(permissions?: PermissionKey[]) {
  if (!permissions || permissions.length === 0) {
    return true;
  }
  return permissions.every((permission) => runtimePermissions.has(permission));
}

export function usePermission(permission?: PermissionKey) {
  return hasPermission(permission);
}
