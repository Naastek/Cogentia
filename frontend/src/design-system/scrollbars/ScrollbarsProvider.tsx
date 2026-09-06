import { useEffect, type ReactNode } from 'react';
import { installScrollbars } from './installScrollbars';

/** One document-wide owner also discovers Design System portals and nested scrollports. */
export function ScrollbarsProvider({ children }: { children: ReactNode }) {
  useEffect(() => installScrollbars(document), []);
  return children;
}
