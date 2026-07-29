export interface LoadingSkeletonProps {
  variant: 'table' | 'kpi' | 'chart' | 'detail';
  rows?: number;
  /** Disable the standalone live region when composed inside LoadingState. */
  announce?: boolean;
  /**
   * A concise label for assistive technology. The individual skeleton blocks
   * remain decorative, so the list communicates progress as one region.
   */
  label?: string;
}
