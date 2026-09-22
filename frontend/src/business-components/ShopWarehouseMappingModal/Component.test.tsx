import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { ShopWarehouseMappingModal } from './Component';

const api = vi.hoisted(() => ({ listPlatformShops: vi.fn(), listShopMappingWarehouses: vi.fn(), listWarehouseShopFieldValues: vi.fn(), saveWarehouseShopFieldMappings: vi.fn(), isWarehouseShopMappingOutcomeUnknown: vi.fn(() => false), error: vi.fn() }));
vi.mock('../../api/services/platformShops', () => api);
vi.mock('@ds', async (original) => ({ ...await original<typeof import('@ds')>(), acknowledgement: { error: api.error } }));
const field = (source: string, shopId: string | null = null) => ({ sourceShopValue: source, normalizedSourceShopValue: source, sourceVariants: [source], occurrenceCount: 1, firstSeenAt: null, lastSeenAt: null, mappingId: shopId ? source : null, shopId, shopCode: shopId, platform: null, shop: shopId === 'A' ? '甲店' : null });

beforeEach(() => {
  vi.resetAllMocks();
  api.listPlatformShops.mockResolvedValue({ data: [
    { id: 'A', shop: '甲店', shopCode: 'A', platform: '平台', status: '启用' },
    { id: 'B', shop: '乙店', shopCode: 'B', platform: '平台', status: '启用' }
  ] });
  api.listShopMappingWarehouses.mockResolvedValue({ data: [{ id: 'W1', name: '润佳', status: '启用' }, { id: 'W2', name: '景发', status: '启用' }] });
  api.listWarehouseShopFieldValues.mockImplementation(async (id) => ({ data: id === 'W1' ? [field('R1', 'A'), field('R2', 'A'), field('R3')] : [field('J1')] }));
  api.saveWarehouseShopFieldMappings.mockImplementation(async (_id, assignments) => ({ data: assignments.map((item: { sourceShopValue: string; shopId: string }) => field(item.sourceShopValue, item.shopId)) }));
});

async function select(label: string, option: string) {
  const cell = label.replace(/编码$/, '');
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^(编辑|添加关联)：${cell}$`) }));
  const source = option.slice(0, option.indexOf('（'));
  fireEvent.click(await screen.findByRole('button', { name: `${option.includes('未匹配') ? '添加' : '转入'} ${source}` }));
  const editor = screen.getByRole('dialog', { name: `编辑匹配：${cell}` });
  fireEvent.click(within(editor).getByRole('button', { name: '完成' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: `编辑匹配：${cell}` })).not.toBeInTheDocument());
}

async function confirmSave() {
  const confirm = await screen.findByRole('dialog', { name: '确认保存店铺匹配' });
  fireEvent.click(within(confirm).getByRole('button', { name: '确认保存' }));
}

it('shows shops on the left and both warehouse columns, preserving multiple existing codes', async () => {
  render(<ShopWarehouseMappingModal open canManage onClose={vi.fn()} />);
  expect(await screen.findByText('R1')).toBeInTheDocument();
  expect(screen.getByText('R2')).toBeInTheDocument();
  expect(screen.getByText('润佳 · 店铺名称／编码')).toBeInTheDocument();
  expect(screen.getByText('景发 · 店铺名称／编码')).toBeInTheDocument();
  await select('乙店 · 景发编码', 'J1（未匹配）');
  fireEvent.click(screen.getByRole('button', { name: '保存匹配（1）' }));
  const confirm = await screen.findByRole('dialog', { name: '确认保存店铺匹配' });
  expect(within(confirm).getByText(/景发 \/ J1：未匹配 → 乙店/)).toBeInTheDocument();
  expect(within(confirm).getByText(/包括已锁定月份/)).toBeInTheDocument();
  expect(api.saveWarehouseShopFieldMappings).not.toHaveBeenCalled();
  fireEvent.click(within(confirm).getByRole('button', { name: '确认保存' }));
  await waitFor(() => expect(api.saveWarehouseShopFieldMappings).toHaveBeenCalledWith('W2', [{ sourceShopValue: 'J1', shopId: 'B', expectedShopId: null }]));
  expect(api.saveWarehouseShopFieldMappings).toHaveBeenCalledTimes(1);
});

it('confirms reassignment before writing and shows the old and new shop', async () => {
  render(<ShopWarehouseMappingModal open canManage onClose={vi.fn()} />);
  await select('乙店 · 润佳编码', 'R1（甲店）');
  fireEvent.click(screen.getByRole('button', { name: '保存匹配（1）' }));
  const confirm = await screen.findByRole('dialog', { name: '确认保存店铺匹配' });
  expect(within(confirm).getByText(/润佳 \/ R1：甲店 → 乙店/)).toBeInTheDocument();
  expect(within(confirm).getByText(/包括已锁定月份/)).toBeInTheDocument();
  expect(api.saveWarehouseShopFieldMappings).not.toHaveBeenCalled();
  fireEvent.click(within(confirm).getByRole('button', { name: '确认保存' }));
  await waitFor(() => expect(api.saveWarehouseShopFieldMappings).toHaveBeenCalledWith('W1', [{ sourceShopValue: 'R1', shopId: 'B', expectedShopId: 'A' }]));
});

it('retains failed warehouse drafts and does not resubmit successful warehouses on retry', async () => {
  api.saveWarehouseShopFieldMappings.mockResolvedValueOnce({ data: [field('R1', 'A'), field('R2', 'A'), field('R3', 'B')] }).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ data: [field('J1', 'B')] });
  render(<ShopWarehouseMappingModal open canManage onClose={vi.fn()} />);
  await select('乙店 · 润佳编码', 'R3（未匹配）');
  await select('乙店 · 景发编码', 'J1（未匹配）');
  fireEvent.click(screen.getByRole('button', { name: '保存匹配（2）' }));
  await confirmSave();
  await waitFor(() => expect(api.error).toHaveBeenCalledWith(expect.stringContaining('润佳已保存；其余修改尚未保存'), expect.anything()));
  fireEvent.click(screen.getByRole('button', { name: '保存匹配（1）' }));
  await confirmSave();
  await waitFor(() => expect(api.saveWarehouseShopFieldMappings).toHaveBeenCalledTimes(3));
  expect(api.saveWarehouseShopFieldMappings.mock.calls.map((call) => call[0])).toEqual(['W1', 'W2', 'W2']);
});

it('offers retry after a load failure', async () => {
  api.listShopMappingWarehouses.mockRejectedValueOnce(new Error('offline'));
  render(<ShopWarehouseMappingModal open canManage onClose={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: /重试/ }));
  expect(await screen.findByText('R1')).toBeInTheDocument();
  expect(screen.getByText('R2')).toBeInTheDocument();
});

it('requires confirmation to discard drafts', async () => {
  const close = vi.fn();
  render(<ShopWarehouseMappingModal open canManage onClose={close} />);
  await select('乙店 · 景发编码', 'J1（未匹配）');
  fireEvent.click(screen.getAllByRole('button', { name: '关闭' }).at(-1)!);
  expect(close).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByRole('button', { name: '放弃并关闭' }));
  expect(close).toHaveBeenCalledOnce();
});

it('shows existing mappings without edit controls in read-only mode', async () => {
  render(<ShopWarehouseMappingModal open canManage={false} onClose={vi.fn()} />);
  expect(await screen.findByText('R1')).toBeInTheDocument();
  expect(screen.getByText('R2')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /^(编辑|添加关联)：/ })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /保存匹配/ })).not.toBeInTheDocument();
});

it('limits conflict-mode choices to this warehouse and these source values while displaying other mappings', async () => {
  const saved = vi.fn();
  render(<ShopWarehouseMappingModal open canManage onClose={vi.fn()} context={{ warehouseId: 'W1', sourceValues: ['R3'] }} onSaved={saved} />);
  expect(await screen.findByText('R1')).toBeInTheDocument();
  expect(screen.getByText('R2')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '添加关联：乙店 · 景发' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '添加关联：乙店 · 润佳' }));
  expect(screen.queryByRole('button', { name: '转入 R1' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '添加 R3' }));
  fireEvent.click(screen.getByRole('button', { name: '完成' }));
  fireEvent.click(screen.getByRole('button', { name: '保存匹配（1）' }));
  await confirmSave();
  await waitFor(() => expect(saved).toHaveBeenCalledOnce());
  expect(api.saveWarehouseShopFieldMappings).toHaveBeenCalledWith('W1', [{ sourceShopValue: 'R3', shopId: 'B', expectedShopId: null }]);
});

it('does not call the previous import callback when a save resolves after the modal unmounts', async () => {
  let finish!: (value: unknown) => void;
  api.saveWarehouseShopFieldMappings.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  const saved = vi.fn();
  const { unmount } = render(<ShopWarehouseMappingModal open canManage onClose={vi.fn()} onSaved={saved} />);
  await select('乙店 · 景发编码', 'J1（未匹配）');
  fireEvent.click(screen.getByRole('button', { name: '保存匹配（1）' }));
  await confirmSave();
  await waitFor(() => expect(api.saveWarehouseShopFieldMappings).toHaveBeenCalledOnce());
  unmount();
  finish({ data: [field('J1', 'B')] });
  await Promise.resolve();
  expect(saved).not.toHaveBeenCalled();
});


it('adds multiple sources without replacing existing values and reassigns only the chosen source', async () => {
  render(<ShopWarehouseMappingModal open canManage onClose={vi.fn()} />);
  await select('甲店 · 润佳编码', 'R3（未匹配）');
  let assigned = screen.getByRole('list', { name: '甲店 · 润佳已有匹配' });
  expect(within(assigned).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['R1', 'R2', 'R3']);
  await select('乙店 · 润佳编码', 'R1（甲店）');
  assigned = screen.getByRole('list', { name: '甲店 · 润佳已有匹配' });
  expect(within(assigned).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['R2', 'R3']);
  expect(within(screen.getByRole('list', { name: '乙店 · 润佳已有匹配' })).getByText('R1')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '保存匹配（2）' }));
  await confirmSave();
  await waitFor(() => expect(api.saveWarehouseShopFieldMappings).toHaveBeenCalledWith('W1', [
    { sourceShopValue: 'R1', shopId: 'B', expectedShopId: 'A' },
    { sourceShopValue: 'R3', shopId: 'A', expectedShopId: null }
  ]));
});

it('searches source values and restores all original associations when drafts are undone', async () => {
  render(<ShopWarehouseMappingModal open canManage onClose={vi.fn()} />);
  expect(await screen.findByText('R1')).toBeInTheDocument();
  expect(screen.queryByRole('textbox', { name: '搜索来源名称或编码' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '添加关联：乙店 · 润佳' }));
  const search = screen.getByRole('textbox', { name: '搜索来源名称或编码' });
  fireEvent.change(search, { target: { value: 'no-such-source' } });
  expect(screen.getByText('没有找到对应来源值，请调整搜索内容。')).toBeInTheDocument();
  fireEvent.change(search, { target: { value: 'R1' } });
  expect(screen.queryByRole('button', { name: '转入 R2' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '转入 R1' }));
  expect(search).toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: '完成' }));
  expect(screen.getByRole('button', { name: '编辑：乙店 · 润佳' })).toHaveFocus();
  fireEvent.click(screen.getByRole('button', { name: '撤销未保存修改' }));
  expect(within(screen.getByRole('list', { name: '甲店 · 润佳已有匹配' })).getAllByRole('listitem')).toHaveLength(2);
  expect(screen.getByRole('button', { name: '保存匹配' })).toBeDisabled();
  expect(api.saveWarehouseShopFieldMappings).not.toHaveBeenCalled();
});

it.each(['keyboard', 'pointer'])('closes only the editor on Escape and restores focus after %s opening', async (method) => {
  const close = vi.fn();
  render(<ShopWarehouseMappingModal open canManage onClose={close} />);
  const edit = await screen.findByRole('button', { name: '编辑：甲店 · 润佳' });
  edit.focus();
  if (method === 'keyboard') fireEvent.keyDown(edit, { key: 'Enter' });
  else fireEvent.click(edit);
  const search = await screen.findByRole('textbox', { name: '搜索来源名称或编码' });
  if (method === 'pointer') search.focus();
  await waitFor(() => expect(search).toHaveFocus());
  fireEvent.keyDown(search, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '编辑匹配：甲店 · 润佳' })).not.toBeInTheDocument());
  expect(close).not.toHaveBeenCalled();
  expect(edit).toHaveFocus();
});
