import type { ReactNode } from 'react';
import { AppNavigationContext, type AppNavigationAdapter } from './AppNavigation';

export function AppNavigationProvider({
  adapter,
  children
}: {
  adapter: AppNavigationAdapter;
  children: ReactNode;
}) {
  return <AppNavigationContext.Provider value={adapter}>{children}</AppNavigationContext.Provider>;
}
