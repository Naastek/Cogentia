import { fireEvent, render, screen } from '@testing-library/react';
import { DatePicker } from './Component';

describe('DatePicker', () => {
  it('emits normalized values for date, month, and range modes', () => {
    const onDateChange = vi.fn();
    const onMonthChange = vi.fn();
    const onRangeChange = vi.fn();

    render(
      <>
        <DatePicker ariaLabel="费用日期" onValueChange={onDateChange} value="2026-07-09" />
        <DatePicker ariaLabel="归属月份" mode="month" onValueChange={onMonthChange} value="2026-07" />
        <DatePicker ariaLabel="发货范围" mode="range" onValueChange={onRangeChange} value={{ from: '2026-07-10', to: '2026-07-10' }} />
      </>
    );

    fireEvent.click(screen.getByRole('button', { name: /费用日期.*2026-07-09/ }));
    expect(screen.queryByRole('gridcell', { name: '2026年7月15日' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '选择具体日期' }));
    fireEvent.click(screen.getByRole('gridcell', { name: '2026年7月15日' }));
    expect(onDateChange).toHaveBeenCalledWith('2026-07-15');

    fireEvent.click(screen.getByRole('button', { name: /归属月份.*2026-07/ }));
    fireEvent.click(screen.getByRole('gridcell', { name: '2026年8月' }));
    expect(onMonthChange).toHaveBeenCalledWith('2026-08');

    fireEvent.click(screen.getByRole('button', { name: /发货范围.*2026-07-10 至 2026-07-10/ }));
    fireEvent.click(screen.getByRole('button', { name: '选择具体日期' }));
    fireEvent.click(screen.getByRole('gridcell', { name: '2026年7月12日' }));
    fireEvent.click(screen.getByRole('gridcell', { name: '2026年7月18日' }));
    expect(onRangeChange).toHaveBeenCalledWith({ from: '2026-07-12', to: '2026-07-18' });
  });

  it('marks min and max dates as disabled and blocks selection', () => {
    const onValueChange = vi.fn();

    render(<DatePicker ariaLabel="截止日期" max="2026-07-20" min="2026-07-10" onValueChange={onValueChange} value="2026-07-15" />);

    fireEvent.click(screen.getByRole('button', { name: /截止日期.*2026-07-15/ }));
    const outsideMonth = screen.getByRole('gridcell', { name: '2026年8月' });
    expect(outsideMonth).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(outsideMonth);
    fireEvent.click(screen.getByRole('button', { name: '选择具体日期' }));
    expect(screen.getByRole('grid', { name: '2026年7月' })).toBeInTheDocument();
    const beforeMin = screen.getByRole('gridcell', { name: '2026年7月9日' });
    const afterMax = screen.getByRole('gridcell', { name: '2026年7月21日' });

    expect(beforeMin).toHaveAttribute('aria-disabled', 'true');
    expect(afterMax).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(beforeMin);
    fireEvent.click(afterMax);
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it('clears values from the footer action', () => {
    const onValueChange = vi.fn();

    render(<DatePicker ariaLabel="生效日期" onValueChange={onValueChange} value="2026-07-09" />);

    fireEvent.click(screen.getByRole('button', { name: /生效日期.*2026-07-09/ }));
    fireEvent.click(screen.getByRole('button', { name: '清除' }));

    expect(onValueChange).toHaveBeenCalledWith('');
  });

  it('closes the dialog with Escape', () => {
    render(<DatePicker ariaLabel="开始日期" onValueChange={() => undefined} value="2026-07-09" />);

    fireEvent.click(screen.getByRole('button', { name: /开始日期.*2026-07-09/ }));
    const dialog = screen.getByRole('dialog', { name: '开始日期' });
    fireEvent.keyDown(dialog, { key: 'Escape' });

    expect(screen.queryByRole('dialog', { name: '开始日期' })).not.toBeInTheDocument();
  });

  it('auto-swaps range values when the end date is earlier than the start date', () => {
    const onValueChange = vi.fn();

    render(<DatePicker ariaLabel="发货范围" mode="range" onValueChange={onValueChange} value={{ from: '2026-07-20', to: '2026-07-20' }} />);

    fireEvent.click(screen.getByRole('button', { name: /发货范围.*2026-07-20 至 2026-07-20/ }));
    fireEvent.click(screen.getByRole('button', { name: '选择具体日期' }));
    fireEvent.click(screen.getByRole('gridcell', { name: '2026年7月20日' }));
    fireEvent.click(screen.getByRole('gridcell', { name: '2026年7月10日' }));

    expect(onValueChange).toHaveBeenCalledWith({ from: '2026-07-10', to: '2026-07-20' });
  });

  it('applies one-sided range drafts from the footer action', () => {
    const onValueChange = vi.fn();

    render(<DatePicker ariaLabel="发货范围" mode="range" onValueChange={onValueChange} value={{ from: '', to: '' }} />);

    fireEvent.click(screen.getByRole('button', { name: /发货范围.*请选择日期范围/ }));
    expect(screen.getByRole('button', { name: '应用' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '选择具体日期' }));
    fireEvent.click(screen.getByRole('gridcell', { name: '2026年7月12日' }));
    fireEvent.click(screen.getByRole('button', { name: '应用' }));

    expect(onValueChange).toHaveBeenCalledWith({ from: '2026-07-12', to: '' });
  });

  it('discards one-sided range drafts when dismissed with Escape', () => {
    const onValueChange = vi.fn();

    render(<DatePicker ariaLabel="发货范围" mode="range" onValueChange={onValueChange} value={{ from: '', to: '' }} />);

    fireEvent.click(screen.getByRole('button', { name: /发货范围.*请选择日期范围/ }));
    const dialog = screen.getByRole('dialog', { name: '发货范围' });
    fireEvent.click(screen.getByRole('button', { name: '选择具体日期' }));
    fireEvent.click(screen.getByRole('gridcell', { name: '2026年7月12日' }));
    fireEvent.keyDown(dialog, { key: 'Escape' });

    expect(onValueChange).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: '发货范围' })).not.toBeInTheDocument();
  });

  it('includes the purpose and current value in the trigger accessible name', () => {
    const { rerender } = render(<DatePicker ariaLabel="数据月份" mode="month" onValueChange={() => undefined} value="2026-07" />);

    expect(screen.getByRole('button', { name: '数据月份，当前 2026-07' })).toBeInTheDocument();

    rerender(<DatePicker ariaLabel="数据月份" mode="month" onValueChange={() => undefined} placeholder="选择月份" value="" />);

    expect(screen.getByRole('button', { name: '数据月份，选择月份' })).toBeInTheDocument();
  });

  it('uses a month-first hierarchy and lets the user choose a year from the title', () => {
    const onValueChange = vi.fn();

    render(<DatePicker ariaLabel="发货开始" onValueChange={onValueChange} value="2026-07-09" />);

    fireEvent.click(screen.getByRole('button', { name: /发货开始.*2026-07-09/ }));
    expect(screen.getByRole('grid', { name: '2026年月份' })).toBeInTheDocument();
    expect(screen.queryByRole('grid', { name: '2026年7月' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '选择年份，当前 2026年' }));
    expect(screen.getByRole('grid', { name: '2021年至2032年' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('gridcell', { name: '2025年' }));
    fireEvent.click(screen.getByRole('gridcell', { name: '2025年8月' }));
    fireEvent.click(screen.getByRole('button', { name: '选择具体日期' }));
    fireEvent.click(screen.getByRole('gridcell', { name: '2025年8月15日' }));

    expect(onValueChange).toHaveBeenCalledWith('2025-08-15');
  });

  it('supports roving keyboard focus in the year grid', () => {
    render(<DatePicker ariaLabel="发货开始" onValueChange={() => undefined} value="2026-07-09" />);

    fireEvent.click(screen.getByRole('button', { name: /发货开始.*2026-07-09/ }));
    fireEvent.click(screen.getByRole('button', { name: '选择年份，当前 2026年' }));

    const selectedYear = screen.getByRole('gridcell', { name: '2026年' });
    fireEvent.keyDown(selectedYear, { key: 'ArrowLeft' });
    expect(screen.getByRole('gridcell', { name: '2025年' })).toHaveFocus();

    fireEvent.keyDown(screen.getByRole('gridcell', { name: '2025年' }), { key: 'PageDown' });
    expect(screen.getByRole('gridcell', { name: '2037年' })).toHaveFocus();
  });

  it('keeps the measured expanded panel inside the viewport after scrolling', () => {
    const originalInnerHeight = Object.getOwnPropertyDescriptor(window, 'innerHeight');
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });

    try {
      render(<DatePicker ariaLabel="发货开始" onValueChange={() => undefined} value="2026-07-09" />);
      const trigger = screen.getByRole('button', { name: /发货开始.*2026-07-09/ });
      Object.defineProperty(trigger, 'getBoundingClientRect', {
        configurable: true,
        value: () => ({
          bottom: 482,
          height: 32,
          left: 100,
          right: 252,
          top: 450,
          width: 152,
          x: 100,
          y: 450,
          toJSON: () => ({})
        })
      });

      fireEvent.click(trigger);
      const panel = screen.getByRole('dialog', { name: '发货开始' });
      Object.defineProperty(panel, 'offsetHeight', { configurable: true, value: 500 });
      fireEvent.click(screen.getByRole('button', { name: '选择具体日期' }));
      expect(panel).toHaveStyle({ top: '4px' });

      fireEvent.scroll(window);
      expect(panel).toHaveStyle({ top: '4px' });
      fireEvent.resize(window);
      expect(panel).toHaveStyle({ top: '4px' });
    } finally {
      if (originalInnerHeight) {
        Object.defineProperty(window, 'innerHeight', originalInnerHeight);
      }
    }
  });
});
