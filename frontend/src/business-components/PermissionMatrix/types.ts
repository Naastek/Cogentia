export type AccessLevel = 'none' | 'read' | 'manage';

export interface AccessCapability {
  id: string;
  group: string;
  label: string;
  description: string;
  levels: AccessLevel[];
}

export type AccessProfile = Record<string, AccessLevel>;

export interface PermissionMatrixProps {
  capabilities: AccessCapability[];
  profile: AccessProfile;
  readonly?: boolean;
  loading?: boolean;
  onChange?: (capabilityId: string, level: AccessLevel) => void;
}
