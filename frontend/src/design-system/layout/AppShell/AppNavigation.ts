import { createContext, useContext } from 'react';

export interface AppNavigationAdapter {
  resolveHref: (path: string) => string;
  navigate?: (path: string) => void;
  breadcrumbs?: () => Array<{ label: string; href?: string }>;
}

const identityNavigationAdapter: AppNavigationAdapter = {
  resolveHref: (path) => path
};

export const AppNavigationContext = createContext<AppNavigationAdapter>(identityNavigationAdapter);

export function useAppNavigationAdapter() {
  return useContext(AppNavigationContext);
}
