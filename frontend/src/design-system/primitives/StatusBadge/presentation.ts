import { createContext } from 'react';

export type StatusPresentation = 'inline' | 'soft';

/** Tables supply their own grouping; standalone status values use a quiet surface. */
export const StatusPresentationContext = createContext<StatusPresentation>('soft');
