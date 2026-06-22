import type { StatusSemantic } from '../../tokens';

export interface VersionNode {
  id: string;
  versionNo: string;
  status: string | StatusSemantic;
  effectiveFrom: string;
  effectiveTo: string | null;
  changeReason?: string;
  createdBy?: string;
  approvedBy?: string;
  createdAt?: string;
  snapshot?: Record<string, unknown>;
}

export interface VersionTimelineProps {
  versions: VersionNode[];
  currentId: string;
  loading?: boolean;
  error?: { message: string } | null;
  noPermission?: boolean;
  comparable?: boolean;
  onSelect?: (node: VersionNode) => void;
  onCompare?: (a: VersionNode, b: VersionNode) => void;
}
