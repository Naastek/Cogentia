import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Button, ButtonLink } from '../primitives/Button/Component';
import { Checkbox } from '../primitives/Checkbox/Component';
import { Chip } from '../primitives/Chip/Component';
import { FormField } from '../primitives/FormField/Component';
import { Input } from '../primitives/Input/Component';
import { Panel } from '../primitives/Panel/Component';
import { SegmentedControl } from '../primitives/SegmentedControl/Component';
import { MultiSelect, Select } from '../primitives/Select/Component';
import { Switch } from '../primitives/Switch/Component';
import { DatePicker } from '../primitives/DatePicker/Component';
import { Combobox } from '../components/Combobox/Component';
import { FilePicker } from '../components/FilePicker/Component';

describe('design-system primitives', () => {
  it('keeps explicit field identity authoritative when a child has a different id', () => {
    render(<FormField htmlFor="product-code" label="产品编码" error="编码必填"><Input id="old-code" /></FormField>);
    const input = screen.getByRole('textbox', { name: '产品编码' });
    expect(input).toHaveAttribute('id', 'product-code');
    expect(input).toHaveAccessibleErrorMessage('编码必填');
  });

  it('associates composite controls with field labels, existing help and errors', () => {
    render(<>
      <span id="existing-help">现有说明</span>
      <FormField label="产品分类" hint="可选择或输入" error="分类必填"><Combobox aria-describedby="existing-help" options={[]} value="" onChange={() => undefined} /></FormField>
      <FormField label="生效日期" hint="按此日期生效" error="日期必填"><DatePicker value="" /></FormField>
      <FormField label="价格附件" hint="保留至提交" error="文件必填"><FilePicker label="选择附件" description="仅支持表格" /></FormField>
      <FormField label="立即上传" hint="选择后核对" error="文件不符合模板"><FilePicker label="上传附件" selectionDisplay="none" /></FormField>
    </>);
    const controls = [
      [screen.getByRole('combobox', { name: '产品分类' }), '现有说明 可选择或输入 分类必填', '分类必填'],
      [screen.getByRole('button', { name: '生效日期' }), '按此日期生效 日期必填', '日期必填'],
      [screen.getByLabelText('价格附件'), '保留至提交 文件必填 仅支持表格', '文件必填'],
      [screen.getByRole('button', { name: '立即上传' }), '选择后核对 文件不符合模板', '文件不符合模板']
    ] as const;
    for (const [control, description, error] of controls) {
      expect(control).toHaveAccessibleDescription(description);
      expect(control).toHaveAccessibleErrorMessage(error);
      expect(control).toHaveAttribute('aria-invalid', 'true');
    }
    expect(screen.getByRole('button', { name: '选择附件' })).toHaveAccessibleErrorMessage('文件必填');
  });

  it('renders button variants and loading state with className escape hatches', () => {
    render(
      <Button className="qa-button" loading variant="primary">
        保存
      </Button>
    );

    const button = screen.getByRole('button', { name: '保存' });
    expect(button).toHaveClass('ds-button', 'ds-button--primary', 'qa-button');
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('加载中')).toBeInTheDocument();
  });

  it('renders inputs and form field metadata accessibly', () => {
    render(
      <FormField error="SKU 必填" hint="用于库存同步" htmlFor="sku" label="SKU">
        <Input className="qa-input" id="sku" placeholder="输入 SKU" />
      </FormField>
    );

    expect(screen.getByText('SKU')).toHaveAttribute('for', 'sku');
    expect(screen.getByPlaceholderText('输入 SKU')).toHaveClass('ds-input', 'qa-input');
    expect(screen.getByPlaceholderText('输入 SKU')).toHaveAttribute('aria-describedby', 'sku-hint sku-error');
    expect(screen.getByPlaceholderText('输入 SKU')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('用于库存同步')).toHaveAttribute('id', 'sku-hint');
    expect(screen.getByText('SKU 必填')).toHaveAttribute('id', 'sku-error');
  });

  it('uses shared button icon spacing and safe new-tab navigation for links', () => {
    render(<ButtonLink href="https://example.feishu.cn/base/Demo" target="_blank" leadingIcon={<svg data-testid="link-icon" />}>前往飞书</ButtonLink>);
    const link = screen.getByRole('link', { name: '前往飞书' });
    expect(link).toHaveClass('ds-button');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByTestId('link-icon').parentElement).toHaveClass('ds-button__icon');
  });

  it('keeps stacked field labels associated with the shared select', () => {
    render(<FormField label="考核月份" hint="选择已有文档"><Select options={[{ value: '2026-10', label: '2026-10' }]} value="2026-10" /></FormField>);
    const select = screen.getByRole('combobox', { name: '考核月份' });
    expect(select).toHaveAccessibleDescription('选择已有文档');
    expect(select.closest('.ds-field')).toHaveClass('ds-field--stacked');
  });

  it('requires an explicit inline layout while keeping label and error associations', () => {
    render(<FormField layout="inline" label="编号" error="编号必填"><Input /></FormField>);
    const input = screen.getByRole('textbox', { name: '编号' });
    expect(input.closest('.ds-field')).not.toHaveClass('ds-field--stacked');
    expect(input).toHaveAccessibleDescription('编号必填');
  });

  it('passes error associations to both select triggers', () => {
    render(<><FormField label="单选" error="请选择一项"><Select /></FormField><FormField label="多选" error="请选择多项"><MultiSelect value={[]} onValueChange={() => undefined} /></FormField></>);
    for (const name of ['单选', '多选']) {
      const control = screen.getByRole('combobox', { name });
      expect(control).toHaveAttribute('aria-invalid', 'true');
      expect(control).toHaveAttribute('aria-errormessage', control.getAttribute('aria-describedby'));
      expect(control).toHaveAccessibleDescription(name === '单选' ? '请选择一项' : '请选择多项');
    }
  });

  it('renders select options through the shared custom listbox', () => {
    const onValueChange = vi.fn();

    render(
      <Select
        ariaLabel="渠道"
        onValueChange={onValueChange}
        options={[
          { label: '直营', value: 'direct' },
          { label: '分销', value: 'distribution' }
        ]}
        placeholder="选择渠道"
        value=""
      />
    );

    const select = screen.getByRole('combobox');
    expect(select).toHaveClass('ds-select');
    expect(select.tagName).not.toBe('SELECT');
    expect(select).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(select);

    expect(screen.getByRole('listbox', { name: '渠道' })).toBeInTheDocument();
    const distributionOption = screen.getByRole('option', { name: '分销' });
    fireEvent.mouseEnter(distributionOption);
    expect(distributionOption).toHaveAttribute('data-active', 'true');
    expect(distributionOption).toHaveAttribute('aria-selected', 'false');
    fireEvent.click(distributionOption);

    expect(onValueChange).toHaveBeenCalledWith('distribution');
  });

  it('anchors an upward select menu using its rendered height instead of its maximum height', async () => {
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(700);
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(900);
    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const isList = this.classList.contains('ds-select__list');
      const top = isList ? 0 : 560;
      const height = isList ? 120 : 40;
      const left = isList ? 0 : 24;
      const width = isList ? 240 : 240;
      return {
        bottom: top + height,
        height,
        left,
        right: left + width,
        top,
        width,
        x: left,
        y: top,
        toJSON: () => undefined
      };
    });

    try {
      render(
        <Select
          ariaLabel="维护负责人"
          onValueChange={() => undefined}
          options={[
            { label: 'U-ECM-01 / 陈君权', value: 'U-ECM-01' },
            { label: 'U-SCM-01 / 刘晓阳', value: 'U-SCM-01' },
            { label: 'U-SCM-02 / 李子钊', value: 'U-SCM-02' }
          ]}
          value="U-ECM-01"
        />
      );

      fireEvent.click(screen.getByRole('combobox', { name: '维护负责人' }));
      const menu = screen.getByRole('listbox', { name: '维护负责人' }).parentElement as HTMLElement;

      await waitFor(() => expect(menu.style.top).toBe('436px'));
      expect(menu.style.maxHeight).toBe('248px');
    } finally {
      rectSpy.mockRestore();
      vi.restoreAllMocks();
    }
  });

  it('allows a select menu to be wider than its trigger without leaving the viewport', async () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(900);
    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const isList = this.classList.contains('ds-select__list');
      const top = isList ? 0 : 80;
      const height = isList ? 100 : 40;
      const left = isList ? 0 : 600;
      const width = isList ? 0 : 240;
      return {
        bottom: top + height,
        height,
        left,
        right: left + width,
        top,
        width,
        x: left,
        y: top,
        toJSON: () => undefined
      };
    });

    try {
      render(<Select ariaLabel="货品" menuClassName="wide-goods-menu" menuMinWidth={560} options={[{ label: '长货品编号 · 完整货品名称', value: 'goods' }]} value="" />);
      fireEvent.click(screen.getByRole('combobox', { name: '货品' }));
      const menu = screen.getByRole('listbox', { name: '货品' }).parentElement as HTMLElement;
      await waitFor(() => expect(menu.style.width).toBe('560px'));
      expect(menu.style.left).toBe('336px');
      expect(menu).toHaveClass('wide-goods-menu');
    } finally {
      rectSpy.mockRestore();
      vi.restoreAllMocks();
    }
  });

  it('repositions an open select when its trigger moves during a layout change', async () => {
    let triggerTop = 100;
    let resizeCallback: ResizeObserverCallback | undefined;
    const originalResizeObserver = globalThis.ResizeObserver;
    class ControlledResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        resizeCallback = callback;
      }
      disconnect() {}
      observe() {}
      unobserve() {}
    }
    globalThis.ResizeObserver = ControlledResizeObserver as unknown as typeof ResizeObserver;
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(700);
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(900);
    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const isList = this.classList.contains('ds-select__list');
      const top = isList ? 0 : triggerTop;
      const height = isList ? 80 : 40;
      const left = isList ? 0 : 24;
      return {
        bottom: top + height,
        height,
        left,
        right: left + 240,
        top,
        width: 240,
        x: left,
        y: top,
        toJSON: () => undefined
      };
    });

    try {
      render(
        <Select
          ariaLabel="销售状态"
          onValueChange={() => undefined}
          options={[{ label: '启用', value: '启用' }, { label: '停用', value: '停用' }]}
          value="启用"
        />
      );
      fireEvent.click(screen.getByRole('combobox', { name: '销售状态' }));
      const menu = screen.getByRole('listbox', { name: '销售状态' }).parentElement as HTMLElement;
      await waitFor(() => expect(menu.style.top).toBe('144px'));

      triggerTop = 220;
      act(() => resizeCallback?.([], {} as ResizeObserver));

      await waitFor(() => expect(menu.style.top).toBe('264px'));
    } finally {
      rectSpy.mockRestore();
      vi.restoreAllMocks();
      globalThis.ResizeObserver = originalResizeObserver;
    }
  });

  it('disables shared select interaction while loading', () => {
    render(
      <Select
        ariaLabel="加载渠道"
        loading
        options={[{ label: '直营', value: 'direct' }]}
        placeholder="选择渠道"
        value=""
      />
    );

    const select = screen.getByRole('combobox', { name: '加载渠道' });
    expect(select).toBeDisabled();
    expect(select).toHaveAttribute('aria-busy', 'true');
    expect(select).toHaveTextContent('加载中');
  });

  it('treats defaultOpen as initial state and closes shared select popovers with keyboard focus movement', () => {
    render(
      <>
        <Select
          ariaLabel="默认打开渠道"
          defaultOpen
          onValueChange={() => undefined}
          options={[
            { label: '直营', value: 'direct' },
            { label: '分销', value: 'distribution' }
          ]}
          value="direct"
        />
        <button type="button">下一个控件</button>
      </>
    );

    const select = screen.getByRole('combobox', { name: '默认打开渠道' });
    expect(select).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('option', { name: '分销' })).toHaveAttribute('tabindex', '-1');

    fireEvent.keyDown(select, { key: 'Tab' });
    expect(select).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('listbox', { name: '默认打开渠道' })).not.toBeInTheDocument();

    fireEvent.click(select);
    expect(screen.getByRole('listbox', { name: '默认打开渠道' })).toBeInTheDocument();
    fireEvent.focus(screen.getByRole('button', { name: '下一个控件' }));
    expect(screen.queryByRole('listbox', { name: '默认打开渠道' })).not.toBeInTheDocument();
  });

  it('renders an accessible menu footer and lets keyboard users enter and leave it', async () => {
    render(
      <Select
        ariaLabel="对账项目"
        defaultOpen
        menuFooter={<button type="button">新增对账项目</button>}
        onValueChange={() => undefined}
        options={[{ label: '破损', value: 'damaged' }]}
        value=""
      />
    );

    const select = screen.getByRole('combobox', { name: '对账项目' });
    const footerAction = screen.getByRole('button', { name: '新增对账项目' });
    expect(footerAction.closest('.ds-select__footer')).toBeInTheDocument();

    fireEvent.keyDown(select, { key: 'Tab' });
    expect(footerAction).toHaveFocus();
    expect(footerAction).toBeInTheDocument();
    expect(select).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(footerAction, { key: 'Tab', shiftKey: true });
    await waitFor(() => expect(select).toHaveFocus());

    fireEvent.keyDown(select, { key: 'Tab' });
    fireEvent.keyDown(footerAction, { key: 'Escape' });
    await waitFor(() => expect(select).toHaveFocus());
    expect(screen.queryByRole('listbox', { name: '对账项目' })).not.toBeInTheDocument();
  });

  it('only returns to the select trigger when shift-tabbing from the first footer control', async () => {
    render(
      <Select
        ariaLabel="新建项目"
        defaultOpen
        menuFooter={(
          <>
            <input aria-label="项目名称" />
            <button type="button">保存项目</button>
          </>
        )}
        onValueChange={() => undefined}
        options={[{ label: '破损', value: 'damaged' }]}
        value=""
      />
    );

    const select = screen.getByRole('combobox', { name: '新建项目' });
    const firstControl = screen.getByRole('textbox', { name: '项目名称' });
    const secondControl = screen.getByRole('button', { name: '保存项目' });

    fireEvent.keyDown(select, { key: 'Tab' });
    expect(firstControl).toHaveFocus();
    fireEvent.focus(secondControl);
    fireEvent.keyDown(secondControl, { key: 'Tab', shiftKey: true });
    expect(firstControl).toHaveFocus();
    expect(select).not.toHaveFocus();

    fireEvent.focus(firstControl);
    fireEvent.keyDown(firstControl, { key: 'Tab', shiftKey: true });
    await waitFor(() => expect(select).toHaveFocus());
  });

  it('keeps disabled shared select hidden inputs out of form submission', () => {
    const { container } = render(
      <form>
        <Select disabled name="disabledChannel" onValueChange={() => undefined} options={[{ label: '直营', value: 'direct' }]} value="direct" />
        <Select loading name="loadingChannel" onValueChange={() => undefined} options={[{ label: '直营', value: 'direct' }]} value="direct" />
        <Select name="enabledChannel" onValueChange={() => undefined} options={[{ label: '分销', value: 'distribution' }]} value="distribution" />
        <MultiSelect disabled name="disabledSegments" onValueChange={() => undefined} options={[{ label: '华东', value: 'east' }]} value={['east']} />
      </form>
    );

    const formData = new FormData(container.querySelector('form') as HTMLFormElement);
    expect(formData.get('disabledChannel')).toBeNull();
    expect(formData.get('loadingChannel')).toBeNull();
    expect(formData.get('enabledChannel')).toBe('distribution');
    expect(formData.getAll('disabledSegments')).toEqual([]);
  });

  it('renders checkbox and switch states with loading safeguards', () => {
    const onToggle = vi.fn();

    const { rerender } = render(<Checkbox checked className="qa-checkbox" label="需要复核" onChange={() => undefined} />);

    const checkbox = screen.getByRole('checkbox', { name: '需要复核' });
    expect(checkbox).toBeChecked();
    expect(checkbox).toHaveClass('qa-checkbox');

    rerender(<Switch checked label="启用自动调价" loading onCheckedChange={onToggle} />);

    const toggle = screen.getByRole('switch', { name: '启用自动调价' });
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(toggle).toBeDisabled();
    expect(toggle).toHaveAttribute('aria-busy', 'true');
    expect(toggle).toHaveClass('ds-switch');
    expect(toggle.querySelector('.ds-switch__track')).toBeInTheDocument();
    expect(toggle.querySelector('.ds-switch__thumb')).toBeInTheDocument();

    fireEvent.click(toggle);
    expect(onToggle).not.toHaveBeenCalled();
  });

  it('renders segmented controls, panels, and interactive chips', () => {
    const onValueChange = vi.fn();
    const onRemove = vi.fn();

    render(
      <Panel actions={<Button variant="ghost">更多</Button>} className="qa-panel" description="按角色切换视图" title="权限面板">
        <SegmentedControl
          ariaLabel="视图模式"
          onValueChange={onValueChange}
          options={[
            { label: '按角色', value: 'role' },
            { label: '按部门', value: 'department' }
          ]}
          value="role"
        />
        <Chip onRemove={onRemove}>华东大区</Chip>
      </Panel>
    );

    expect(screen.getByText('权限面板')).toBeInTheDocument();
    expect(screen.getByText('按角色切换视图')).toBeInTheDocument();
    expect(screen.getByText('更多').closest('button')).toHaveClass('ds-button', 'ds-button--ghost');
    expect(screen.getByText('权限面板').closest('.ds-panel')).toHaveClass('qa-panel');
    const segmentedControl = screen.getByRole('group', { name: '视图模式' });
    expect(segmentedControl).toHaveClass('ds-segmented-control');
    expect(segmentedControl).toHaveAttribute('data-option-count', '2');
    expect(segmentedControl).toHaveAttribute('data-selected-index', '0');
    expect(segmentedControl.querySelector('.ds-segmented-control__indicator')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByRole('button', { name: '按角色' })).toHaveClass('ds-segmented-control__item');
    expect(screen.getByRole('button', { name: '按角色' })).not.toHaveClass('ds-button--primary');
    expect(screen.getByRole('button', { name: '按角色' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: '按部门' }));
    expect(onValueChange).toHaveBeenCalledWith('department');

    fireEvent.click(screen.getByRole('button', { name: '移除华东大区' }));
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('does not show a segmented selection indicator for an unknown value', () => {
    render(
      <SegmentedControl
        ariaLabel="无效模式"
        options={[{ label: '月度', value: 'month' }, { label: '日期', value: 'date' }]}
        value="unknown"
      />
    );

    const segmentedControl = screen.getByRole('group', { name: '无效模式' });
    expect(segmentedControl).not.toHaveAttribute('data-selected-index');
    expect(segmentedControl.querySelector('.ds-segmented-control__indicator')).not.toBeInTheDocument();
    expect(screen.getAllByRole('button').every((button) => button.getAttribute('aria-pressed') === 'false')).toBe(true);
  });
});
