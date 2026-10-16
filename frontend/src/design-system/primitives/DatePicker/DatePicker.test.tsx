import { fireEvent, render, screen } from '@testing-library/react';
import { DatePicker } from './Component';
import { precisionRangeOptions } from './precisionRanges';

describe('DatePicker', () => {
  it('selects time through the public picker and respects read-only state', () => {
    const onValueChange=vi.fn();
    const view=render(<DatePicker mode="time" ariaLabel="截止时间" value="09:30" onValueChange={onValueChange}/>);
    fireEvent.click(screen.getByRole('combobox',{name:'截止时间小时'}));
    fireEvent.click(screen.getByRole('option',{name:'10'}));
    expect(onValueChange).toHaveBeenCalledWith('10:30');
    view.rerender(<DatePicker mode="time" ariaLabel="截止时间" value="10:30" readOnly onValueChange={onValueChange}/>);
    expect(screen.getByRole('combobox',{name:'截止时间小时'})).toBeDisabled();
    expect(screen.getByRole('combobox',{name:'截止时间分钟'})).toBeDisabled();
  });
  it('submits a read-only time and links errors, but omits disabled values', () => {
    const view=render(<form aria-label="时间表单"><DatePicker mode="time" id="cutoff" name="cutoff" value="09:30" readOnly invalid aria-describedby="hint" aria-errormessage="error" /></form>);
    const form=screen.getByRole('form') as HTMLFormElement;
    expect(new FormData(form).get('cutoff')).toBe('09:30');
    expect(screen.getByRole('combobox',{name:'时间小时'})).toHaveAttribute('id','cutoff');
    for (const field of screen.getAllByRole('combobox')) {
      expect(field).toHaveAttribute('aria-invalid','true');
      expect(field).toHaveAttribute('aria-describedby','hint');
      expect(field).toHaveAttribute('aria-errormessage','error');
    }
    view.rerender(<form aria-label="时间表单"><DatePicker mode="time" name="cutoff" value="09:30" disabled /></form>);
    expect(new FormData(form).has('cutoff')).toBe(false);
    expect(screen.getAllByRole('combobox').every(field=>(field as HTMLButtonElement).disabled)).toBe(true);
  });
  it('resolves complete months to 28, 29, 30, or 31 days as the calendar requires', () => {
    const regularYear = precisionRangeOptions(2025, 'month');
    const leapYear = precisionRangeOptions(2024, 'month');

    expect(regularYear[0].range).toEqual({ from: '2025-01-01', to: '2025-01-31' });
    expect(regularYear[1].range).toEqual({ from: '2025-02-01', to: '2025-02-28' });
    expect(leapYear[1].range).toEqual({ from: '2024-02-01', to: '2024-02-29' });
    expect(regularYear[3].range).toEqual({ from: '2025-04-01', to: '2025-04-30' });
  });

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
    fireEvent.click(screen.getByRole('gridcell', { name: '2026年7月' }));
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
    fireEvent.click(screen.getByRole('gridcell', { name: '2026年7月' }));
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

  it('moves vertically between rows in the six-column month grid', () => {
    render(<DatePicker ariaLabel="发货开始" onValueChange={() => undefined} value="2026-08-09" />);

    fireEvent.click(screen.getByRole('button', { name: /发货开始.*2026-08-09/ }));

    const august = screen.getByRole('gridcell', { name: '2026年8月' });
    fireEvent.keyDown(august, { key: 'ArrowUp' });
    expect(screen.getByRole('gridcell', { name: '2026年2月' })).toHaveFocus();

    fireEvent.keyDown(screen.getByRole('gridcell', { name: '2026年2月' }), { key: 'ArrowDown' });
    expect(august).toHaveFocus();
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

  it('defaults range analytics to cycle selection and emits the matching weekly range', () => {
    const onValueChange = vi.fn();
    const onPrecisionChange = vi.fn();

    render(
      <DatePicker
        ariaLabel="统计日期"
        mode="range"
        onPrecisionChange={onPrecisionChange}
        onValueChange={onValueChange}
        precision="week"
        precisionOptions={['week', 'biweek', 'month', 'quarter', 'halfyear', 'year']}
        precisionSelection
        value={{ from: '2026-05-01', to: '2026-05-31' }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /统计日期.*2026-05-01 至 2026-05-31/ }));
    expect(screen.getByRole('tab', { name: '周期选择' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('button', { name: 'Week 21，2026-05-18 至 2026-05-24' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Week 21，2026-05-18 至 2026-05-24' }));

    expect(onPrecisionChange).toHaveBeenCalledWith('week');
    expect(onValueChange).toHaveBeenCalledWith({ from: '2026-05-18', to: '2026-05-24' });
  });

  it('links range tabs to their panels and supports arrow-key tab navigation', () => {
    render(
      <DatePicker
        ariaLabel="统计日期"
        mode="range"
        onValueChange={() => undefined}
        precision="month"
        precisionOptions={['month', 'quarter', 'halfyear', 'year']}
        precisionSelection
        value={{ from: '', to: '' }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /统计日期/ }));
    const periodTab = screen.getByRole('tab', { name: '周期选择' });
    const exactTab = screen.getByRole('tab', { name: '精确范围' });
    expect(periodTab).toHaveAttribute('aria-controls');
    expect(periodTab).toHaveAttribute('tabindex', '0');
    expect(exactTab).toHaveAttribute('tabindex', '-1');

    fireEvent.keyDown(screen.getByRole('tablist', { name: '日期范围选择方式' }), { key: 'ArrowRight' });
    expect(exactTab).toHaveAttribute('aria-selected', 'true');
    expect(exactTab).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('tabpanel', { name: '精确范围' })).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole('tablist', { name: '日期范围选择方式' }), { key: 'ArrowLeft' });
    const precisionTabs = screen.getByRole('tablist', { name: '周期类型' });
    fireEvent.keyDown(precisionTabs, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: '季度' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel', { name: '季度' })).toBeInTheDocument();
  });

  it('offers biweekly, monthly, quarterly, half-yearly, and yearly exact ranges', () => {
    const onValueChange = vi.fn();

    render(
      <DatePicker
        ariaLabel="统计日期"
        mode="range"
        onValueChange={onValueChange}
        precision="week"
        precisionOptions={['week', 'biweek', 'month', 'quarter', 'halfyear', 'year']}
        precisionSelection
        value={{ from: '2026-05-18', to: '2026-05-24' }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /统计日期/ }));
    fireEvent.click(screen.getByRole('tab', { name: '双周' }));
    expect(screen.getByRole('button', { name: 'Week 21 - Week 22，2026-05-18 至 2026-05-31' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '月度' }));
    expect(screen.getByRole('button', { name: '2026年6月，2026-06-01 至 2026-06-30' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '季度' }));
    expect(screen.getByRole('button', { name: '2026年 Q1，2026-01-01 至 2026-03-31' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '半年度' }));
    expect(screen.getByRole('button', { name: '2026年上半年，2026-01-01 至 2026-06-30' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '2026年下半年，2026-07-01 至 2026-12-31' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '年度' }));
    fireEvent.click(screen.getByRole('button', { name: '2026年，2026-01-01 至 2026-12-31' }));
    expect(onValueChange).toHaveBeenCalledWith({ from: '2026-01-01', to: '2026-12-31' });
  });

  it('shows the selected cycle label in the closed range control', () => {
    const { rerender } = render(
      <DatePicker
        ariaLabel="统计日期"
        mode="range"
        onValueChange={() => undefined}
        precision="week"
        precisionSelection
        value={{ from: '2026-05-18', to: '2026-05-24' }}
      />
    );

    expect(screen.getByRole('button', { name: '统计日期，当前 Week 21' })).toBeInTheDocument();

    rerender(<DatePicker ariaLabel="统计日期" mode="range" onValueChange={() => undefined} precision="week" precisionSelection value={{ from: '2020-12-28', to: '2021-01-03' }} />);
    expect(screen.getByRole('button', { name: '统计日期，当前 Week 53' })).toBeInTheDocument();

    rerender(<DatePicker ariaLabel="统计日期" mode="range" onValueChange={() => undefined} precision="biweek" precisionSelection value={{ from: '2026-05-18', to: '2026-05-31' }} />);
    expect(screen.getByRole('button', { name: '统计日期，当前 Week 21 - Week 22' })).toBeInTheDocument();

    rerender(<DatePicker ariaLabel="统计日期" mode="range" onValueChange={() => undefined} precision="month" precisionSelection value={{ from: '2026-06-01', to: '2026-06-30' }} />);
    expect(screen.getByRole('button', { name: '统计日期，当前 2026年6月' })).toBeInTheDocument();

    rerender(<DatePicker ariaLabel="统计日期" mode="range" onValueChange={() => undefined} precision="quarter" precisionSelection value={{ from: '2026-01-01', to: '2026-03-31' }} />);
    expect(screen.getByRole('button', { name: '统计日期，当前 2026年 Q1' })).toBeInTheDocument();

    rerender(<DatePicker ariaLabel="统计日期" mode="range" onValueChange={() => undefined} precision="halfyear" precisionSelection value={{ from: '2026-07-01', to: '2026-12-31' }} />);
    expect(screen.getByRole('button', { name: '统计日期，当前 2026年下半年' })).toBeInTheDocument();

    rerender(<DatePicker ariaLabel="统计日期" mode="range" onValueChange={() => undefined} precision="year" precisionSelection value={{ from: '2026-01-01', to: '2026-12-31' }} />);
    expect(screen.getByRole('button', { name: '统计日期，当前 2026年' })).toBeInTheDocument();

    rerender(<DatePicker ariaLabel="统计日期" mode="range" onValueChange={() => undefined} precision="week" precisionSelection value={{ from: '2026-05-19', to: '2026-05-23' }} />);
    expect(screen.getByRole('button', { name: '统计日期，当前 2026-05-19 至 2026-05-23' })).toBeInTheDocument();
  });

  it('keeps the open cycle tab aligned with controlled precision changes', () => {
    const { rerender } = render(
      <DatePicker
        ariaLabel="统计日期"
        mode="range"
        onValueChange={() => undefined}
        precision="week"
        precisionSelection
        value={{ from: '2026-05-18', to: '2026-05-24' }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /统计日期/ }));
    expect(screen.getByRole('tab', { name: '周度' })).toHaveAttribute('aria-selected', 'true');

    rerender(<DatePicker ariaLabel="统计日期" mode="range" onValueChange={() => undefined} precision="year" precisionSelection value={{ from: '2026-01-01', to: '2026-12-31' }} />);
    expect(screen.getByRole('tab', { name: '年度' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('button', { name: '2026年，2026-01-01 至 2026-12-31' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('disables an exact range when any date inside it is unavailable', () => {
    render(
      <DatePicker
        ariaLabel="统计日期"
        disabledDate={(value) => value === '2026-05-20'}
        mode="range"
        onValueChange={() => undefined}
        precision="week"
        precisionSelection
        value={{ from: '2026-05-01', to: '2026-05-31' }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /统计日期/ }));

    expect(screen.getByRole('button', { name: 'Week 21，2026-05-18 至 2026-05-24' })).toBeDisabled();
  });

  it('reopens an ISO Week 1 selection in its ISO year', () => {
    render(
      <DatePicker
        ariaLabel="统计日期"
        mode="range"
        onValueChange={() => undefined}
        precision="week"
        precisionSelection
        value={{ from: '2025-12-29', to: '2026-01-04' }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /统计日期/ }));

    expect(screen.getByText('2026年')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Week 1，2025-12-29 至 2026-01-04' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Week 1，2025-12-29 至 2026-01-04' })).not.toHaveAttribute('aria-current');
  });

  it('anchors period navigation to today without staging the current period as selected', () => {
    const onPrecisionChange = vi.fn();
    const onValueChange = vi.fn();
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2021, 0, 1, 12));

    try {
      render(
        <DatePicker
          ariaLabel="统计日期"
          disabledDate={(value) => value === '2021-01-01'}
          mode="range"
          onPrecisionChange={onPrecisionChange}
          onValueChange={onValueChange}
          periodNavigationAnchor="today"
          precision="week"
          precisionOptions={['week', 'month', 'quarter']}
          precisionSelection
          value={{ from: '2020-06-01', to: '2020-06-30' }}
        />
      );

      fireEvent.click(screen.getByRole('button', { name: /统计日期/ }));

      expect(screen.getByText('2020年', { exact: true })).toBeInTheDocument();
      const currentWeek = screen.getByRole('button', { name: 'Week 53，2020-12-28 至 2021-01-03' });
      expect(currentWeek).toHaveAttribute('aria-current', 'date');
      expect(currentWeek).toHaveAttribute('aria-pressed', 'false');
      expect(currentWeek).toBeDisabled();
      expect(onPrecisionChange).not.toHaveBeenCalled();
      expect(onValueChange).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('tab', { name: '月度' }));
      expect(screen.getByText('2021年', { exact: true })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '2021年1月，2021-01-01 至 2021-01-31' })).toHaveAttribute('aria-current', 'date');
      expect(screen.getByRole('button', { name: '2021年1月，2021-01-01 至 2021-01-31' })).toHaveAttribute('aria-pressed', 'false');

      fireEvent.keyDown(screen.getByRole('tablist', { name: '周期类型' }), { key: 'ArrowRight' });
      expect(screen.getByRole('tab', { name: '季度' })).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByRole('button', { name: '2021年 Q1，2021-01-01 至 2021-03-31' })).toHaveAttribute('aria-current', 'date');
      expect(onPrecisionChange).not.toHaveBeenCalled();
      expect(onValueChange).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('scrolls to today instead of a same-year historical selection when period navigation is anchored', () => {
    const originalScrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView });
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 8, 7, 12));

    try {
      render(
        <DatePicker
          ariaLabel="统计日期"
          mode="range"
          onValueChange={() => undefined}
          periodNavigationAnchor="today"
          precision="week"
          precisionSelection
          value={{ from: '2026-05-18', to: '2026-05-24' }}
        />
      );

      fireEvent.click(screen.getByRole('button', { name: /统计日期/ }));

      const currentWeek = screen.getByRole('button', { name: 'Week 37，2026-09-07 至 2026-09-13' });
      expect(currentWeek).toHaveAttribute('aria-current', 'date');
      expect(scrollIntoView).toHaveBeenLastCalledWith({ block: 'center' });
      expect(scrollIntoView.mock.instances[scrollIntoView.mock.instances.length - 1]).toBe(currentWeek);
    } finally {
      if (originalScrollIntoView) {
        Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScrollIntoView);
      } else {
        delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
      }
      vi.useRealTimers();
    }
  });

  it('opens exact range dates directly and applies only after both endpoints are selected', () => {
    const onValueChange = vi.fn();
    const onExactRangeApply = vi.fn();

    render(
      <DatePicker
        ariaLabel="统计日期"
        mode="range"
        onExactRangeApply={onExactRangeApply}
        onValueChange={onValueChange}
        precision="week"
        precisionSelection
        value={{ from: '2026-05-01', to: '2026-05-31' }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /统计日期/ }));
    fireEvent.click(screen.getByRole('tab', { name: '精确范围' }));

    expect(screen.getByRole('grid', { name: '2026年5月' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '选择具体日期' })).not.toBeInTheDocument();
    const apply = screen.getByRole('button', { name: '应用' });
    expect(apply).toBeDisabled();

    fireEvent.click(screen.getByRole('gridcell', { name: '2026年5月12日' }));
    expect(apply).toBeDisabled();
    expect(onValueChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('gridcell', { name: '2026年5月20日' }));
    expect(apply).toBeEnabled();
    expect(onValueChange).not.toHaveBeenCalled();

    fireEvent.click(apply);
    expect(onValueChange).toHaveBeenCalledWith({ from: '2026-05-12', to: '2026-05-20' });
    expect(onExactRangeApply).toHaveBeenCalledOnce();
  });

  it('reopens directly in the exact calendar when exact is the preferred view', () => {
    render(
      <DatePicker
        ariaLabel="统计日期"
        defaultView="exact"
        mode="range"
        onValueChange={() => undefined}
        precision="month"
        precisionOptions={['month', 'quarter', 'halfyear', 'year']}
        precisionSelection
        value={{ from: '2026-05-12', to: '2026-05-20' }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /统计日期/ }));

    expect(screen.getByRole('tab', { name: '精确范围' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('grid', { name: '2026年5月' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '选择具体日期' })).not.toBeInTheDocument();
  });

  it('expands exact dates by default for a range without period selection', () => {
    render(
      <DatePicker
        ariaLabel="精确导入日期"
        defaultView="exact"
        mode="range"
        onValueChange={() => undefined}
        value={{ from: '2026-08-01', to: '2026-08-31' }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /精确导入日期/ }));

    expect(screen.getByRole('button', { name: '收起具体日期' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('grid', { name: '2026年8月' })).toBeInTheDocument();
  });

  it('does not stage an exact range containing a disabled interior date', () => {
    const onValueChange = vi.fn();

    render(
      <DatePicker
        ariaLabel="统计日期"
        disabledDate={(value) => value === '2026-05-15'}
        mode="range"
        onValueChange={onValueChange}
        precision="week"
        precisionSelection
        value={{ from: '2026-05-01', to: '2026-05-31' }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /统计日期/ }));
    fireEvent.click(screen.getByRole('tab', { name: '精确范围' }));
    fireEvent.click(screen.getByRole('gridcell', { name: '2026年5月12日' }));
    fireEvent.click(screen.getByRole('gridcell', { name: '2026年5月20日' }));

    expect(screen.getByRole('button', { name: '应用' })).toBeDisabled();
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it('stages Monday week completion until exact range is applied', () => {
    const onValueChange = vi.fn();
    const onPrecisionChange = vi.fn();

    render(
      <DatePicker
        ariaLabel="统计日期"
        autoCompleteWeek
        mode="range"
        onPrecisionChange={onPrecisionChange}
        onValueChange={onValueChange}
        precision="week"
        precisionSelection
        value={{ from: '2026-05-01', to: '2026-05-31' }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /统计日期/ }));
    fireEvent.click(screen.getByRole('tab', { name: '精确范围' }));
    fireEvent.click(screen.getByRole('gridcell', { name: '2026年5月18日' }));

    expect(onValueChange).not.toHaveBeenCalled();
    expect(onPrecisionChange).not.toHaveBeenCalled();
    expect(screen.getByRole('gridcell', { name: '2026年5月18日' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('gridcell', { name: '2026年5月24日' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('button', { name: '应用' }));
    expect(onValueChange).toHaveBeenCalledWith({ from: '2026-05-18', to: '2026-05-24' });
    expect(onPrecisionChange).toHaveBeenCalledWith('week');
  });
});
