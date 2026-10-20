import { act, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { EChart } from './LazyChart';

const loader = vi.hoisted(() => {
  let resolve!: () => void;
  const ready = new Promise<void>((done) => { resolve = done; });
  return { resolve, ready, loaded: vi.fn(), render: vi.fn() };
});
vi.mock('./Component', async () => {
  await loader.ready;
  loader.loaded();
  return { EChart: (props: { ariaLabel: string }) => { loader.render(props); return <div role="img" aria-label={props.ariaLabel} />; } };
});

it('loads the chart only when rendered, shows progress and forwards props', async () => {
  expect(loader.loaded).not.toHaveBeenCalled();
  const props = { ariaLabel: '按需图表', height: 240, option: { series: [] }, onClick: vi.fn() };
  render(<EChart {...props} />);
  expect(screen.getByText('正在加载图表')).toBeInTheDocument();
  expect(loader.loaded).not.toHaveBeenCalled();
  await act(async () => loader.resolve());
  expect(await screen.findByRole('img', { name: props.ariaLabel })).toBeInTheDocument();
  expect(loader.render).toHaveBeenCalledWith(props);
});
