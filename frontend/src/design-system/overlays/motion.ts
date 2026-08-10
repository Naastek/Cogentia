export const MOTION_DURATION_MS = {
  control: 90,
  fast: 120,
  floatingEnter: 140,
  floatingExit: 100,
  overlayEnter: 180,
  overlayExit: 140,
  drawerEnter: 200,
  drawerExit: 160,
  route: 160,
  feedback: 160
} as const;

export type MotionPreset = 'floating' | 'overlay' | 'drawer' | 'feedback';

export const MOTION_PRESETS: Record<MotionPreset, { enter: number; exit: number }> = {
  floating: { enter: MOTION_DURATION_MS.floatingEnter, exit: MOTION_DURATION_MS.floatingExit },
  overlay: { enter: MOTION_DURATION_MS.overlayEnter, exit: MOTION_DURATION_MS.overlayExit },
  drawer: { enter: MOTION_DURATION_MS.drawerEnter, exit: MOTION_DURATION_MS.drawerExit },
  feedback: { enter: MOTION_DURATION_MS.feedback, exit: MOTION_DURATION_MS.fast }
};
