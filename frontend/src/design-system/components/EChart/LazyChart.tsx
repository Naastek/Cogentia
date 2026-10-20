import { lazy, Suspense } from 'react';
import { LoadingState } from '../LoadingState';
import type { EChartProps } from './types';

const Chart = lazy(() => import('./Component').then((module) => ({ default: module.EChart })));

export function EChart(props: EChartProps) {
  return <Suspense fallback={<LoadingState label="正在加载图表" />}><Chart {...props} /></Suspense>;
}
