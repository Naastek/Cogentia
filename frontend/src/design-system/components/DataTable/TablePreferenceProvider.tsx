import type { ReactNode } from 'react';
import { TablePreferenceContext, type TablePreferenceAdapter } from './TablePreferenceAdapter';

export function TablePreferenceProvider({
  adapter,
  children
}: {
  adapter: TablePreferenceAdapter;
  children: ReactNode;
}) {
  return <TablePreferenceContext.Provider value={adapter}>{children}</TablePreferenceContext.Provider>;
}
