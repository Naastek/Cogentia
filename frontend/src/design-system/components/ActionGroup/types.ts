import type { HTMLAttributes } from 'react';

export type ActionGroupAlign = 'start' | 'end';

export interface ActionGroupProps extends HTMLAttributes<HTMLDivElement> {
  align?: ActionGroupAlign;
}
