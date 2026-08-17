import type { ReactNode } from 'react';

export interface SectionHeaderProps {
  action?: ReactNode;
  description?: ReactNode;
  headingLevel?: 2 | 3;
  meta?: ReactNode;
  title: ReactNode;
}
