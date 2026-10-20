import { vi } from 'vitest';

it('queues maps before engine load and registers later updates immediately', async () => {
  vi.resetModules();
  const { registerChartMap, connectChartMapRegistry } = await import('./mapRegistry');
  const register = vi.fn();
  const initial = { type: 'FeatureCollection' as const, features: [] };
  const updated = { ...initial };
  registerChartMap('region', initial);
  registerChartMap('region', updated);
  expect(register).not.toHaveBeenCalled();
  connectChartMapRegistry(register);
  expect(register).toHaveBeenCalledExactlyOnceWith('region', updated);
  registerChartMap('next-region', initial);
  expect(register).toHaveBeenLastCalledWith('next-region', initial);
  register.mockClear();
  connectChartMapRegistry(register);
  expect(register).not.toHaveBeenCalled();
});
