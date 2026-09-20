import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PlatformShopDeleteDialog } from './PlatformShopDeleteDialog';
import { deletePlatformShop, getPlatformShopDeletionCheck, type PlatformShopRecord } from '../../api/services/platformShops';

vi.mock('../../api/services/platformShops', () => ({ deletePlatformShop: vi.fn(), getPlatformShopDeletionCheck: vi.fn() }));
const shop = { id: 'LOCAL-SHOP', shop: '本地验收店铺', status: '已归档' };
const eligible = { data: { ...shop, canHardDelete: true, hasReferences: false } as PlatformShopRecord & { canHardDelete: boolean; hasReferences: boolean } };

describe('on-demand shop deletion check', () => {
  beforeEach(() => { vi.resetAllMocks(); });

  it('waits for the server, then requires explicit confirmation and submits only once', async () => {
    let resolveCheck!: (value: typeof eligible) => void;
    vi.mocked(getPlatformShopDeletionCheck).mockReturnValue(new Promise((resolve) => { resolveCheck = resolve; }));
    let resolveDelete!: (value: { data: PlatformShopRecord }) => void;
    vi.mocked(deletePlatformShop).mockReturnValue(new Promise((resolve) => { resolveDelete = resolve; }));
    const onDeleted = vi.fn();
    render(<PlatformShopDeleteDialog shop={shop} onClose={vi.fn()} onDeleted={onDeleted} />);
    const confirm = screen.getByRole('button', { name: '永久删除店铺' });
    expect(confirm).toBeDisabled();
    expect(screen.getByRole('button', { name: '取消' })).toBeEnabled();
    fireEvent.click(confirm);
    expect(deletePlatformShop).not.toHaveBeenCalled();
    await act(async () => resolveCheck(eligible));
    expect(confirm).toBeEnabled();
    expect(deletePlatformShop).not.toHaveBeenCalled();
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(deletePlatformShop).toHaveBeenCalledExactlyOnceWith(shop.id, { hard: true });
    expect(screen.getByRole('button', { name: '取消' })).toBeDisabled();
    await act(async () => resolveDelete({ data: { ...eligible.data, deleteMode: 'hard_deleted' } }));
    expect(onDeleted).toHaveBeenCalledOnce();
  });

  it('fails closed on check failure and lets the user retry', async () => {
    vi.mocked(getPlatformShopDeletionCheck).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(eligible);
    const onClose = vi.fn();
    render(<PlatformShopDeleteDialog shop={shop} onClose={onClose} onDeleted={vi.fn()} />);
    expect(await screen.findByText('暂时无法检查店铺引用，请重试。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '永久删除店铺' })).toBeDisabled();
    screen.getByRole('button', { name: '重新检查' }).focus();
    fireEvent.click(screen.getByRole('button', { name: '重新检查' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '永久删除店铺' })).toBeEnabled());
    expect(getPlatformShopDeletionCheck).toHaveBeenCalledTimes(2);
    expect(deletePlatformShop).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '取消' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('does not trust old eligibility after deletion fails and rechecks before retrying', async () => {
    vi.mocked(getPlatformShopDeletionCheck).mockResolvedValueOnce(eligible).mockResolvedValueOnce({ data: { ...eligible.data, hasReferences: true, canHardDelete: false } });
    vi.mocked(deletePlatformShop).mockRejectedValue(new Error('concurrent reference'));
    const onDeleted = vi.fn();
    render(<PlatformShopDeleteDialog shop={shop} onClose={vi.fn()} onDeleted={onDeleted} />);
    await waitFor(() => expect(screen.getByRole('button', { name: '永久删除店铺' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: '永久删除店铺' }));
    fireEvent.click(await screen.findByRole('button', { name: '重新检查' }));
    expect(await screen.findByText(/该店铺仍有业务引用/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '永久删除店铺' })).toBeDisabled();
    expect(onDeleted).not.toHaveBeenCalled();
    expect(deletePlatformShop).toHaveBeenCalledOnce();
  });

  it('ignores a late result after cancelling the dialog', async () => {
    let resolve!: (value: typeof eligible) => void;
    vi.mocked(getPlatformShopDeletionCheck).mockReturnValue(new Promise((done) => { resolve = done; }));
    const onClose = vi.fn();
    const onDeleted = vi.fn();
    const view = render(<PlatformShopDeleteDialog shop={shop} onClose={onClose} onDeleted={onDeleted} />);
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(onClose).toHaveBeenCalledOnce();
    view.unmount();
    await act(async () => resolve(eligible));
    expect(deletePlatformShop).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('archives active shops without requesting hard-deletion eligibility', async () => {
    vi.mocked(deletePlatformShop).mockResolvedValue({ data: { ...eligible.data, deleteMode: 'archived' } });
    render(<PlatformShopDeleteDialog shop={{ ...shop, status: '启用' }} onClose={vi.fn()} onDeleted={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '归档店铺' }));
    await waitFor(() => expect(deletePlatformShop).toHaveBeenCalledExactlyOnceWith(shop.id, { hard: false }));
    expect(getPlatformShopDeletionCheck).not.toHaveBeenCalled();
  });
});
