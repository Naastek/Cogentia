import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../api/services/priceCalendar';
import { setRuntimePermissions } from '../../lib/permission';
import { PriceCalendarPage } from './PriceCalendarPage';

vi.mock('../../api/services/priceCalendar', () => ({ getCalendarCatalog: vi.fn(), getCalendarDocument: vi.fn(), previewCalendar: vi.fn(), saveCalendarDocument: vi.fn() }));
vi.mock('./PriceCalendarCharts', () => ({ PriceCalendarCharts: () => null }));

describe('price calendar historical months', () => {
  afterEach(() => { vi.resetAllMocks(); setRuntimePermissions([]); });

  it.each([{ archived: false, canEdit: true }, { archived: true, canEdit: true }, { archived: false, canEdit: false }])('uses permissions and shop archive status, not historical month locks: %j', async ({ archived, canEdit }) => {
    const month = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date()).slice(0, 7);
    const plan: api.CalendarPlan = { listings: [], rules: [] };
    setRuntimePermissions(['quote.field.view', ...(canEdit ? ['quote.edit'] : [])]);
    vi.mocked(api.getCalendarCatalog).mockResolvedValue({ data: {
      products: [{ id: 'p', code: 'p', name: '合成产品', specification: '', brand: '', status: '启用' }],
      shops: [{ id: 's', platform: '天猫', name: '合成店铺', status: '启用' }]
    } });
    vi.mocked(api.getCalendarDocument).mockResolvedValue({ data: { shopId: 's', version: 2, plan, updatedAt: null, lockedMonths: [month], archived } });
    vi.mocked(api.previewCalendar).mockResolvedValue({ data: { days: [] } });
    render(<PriceCalendarPage />);
    const edit = await screen.findByRole('button', { name: '编辑所选店铺上架价' });
    await waitFor(() => expect(api.getCalendarDocument).toHaveBeenCalled());
    if (canEdit && !archived) {
      expect(edit).toBeEnabled();
      fireEvent.click(edit);
      expect(screen.getByRole('dialog', { name: '编辑平台上架价' })).toBeInTheDocument();
      expect(screen.getByRole('textbox', { name: '上架价（元）' })).toBeEnabled();
    } else {
      expect(edit).toBeDisabled();
    }
    expect(screen.queryByText('所选月份已锁定，影响锁定月份的修改不能保存。')).not.toBeInTheDocument();
  });
});
