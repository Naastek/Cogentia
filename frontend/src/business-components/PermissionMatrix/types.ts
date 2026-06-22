export interface PermissionMatrixProps {
  roles: Array<{ id: string; name: string }>;
  permissionLayers: Array<{ id: string; label: string }>;
  matrix: Record<string, Record<string, boolean>>;
  readonly?: boolean;
  onChange?: (matrix: Record<string, Record<string, boolean>>) => void;
  onSave?: () => void;
}
