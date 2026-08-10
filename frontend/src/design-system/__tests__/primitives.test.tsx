import { fireEvent, render, screen } from '@testing-library/react';
import { Button } from '../primitives/Button/Component';
import { Checkbox } from '../primitives/Checkbox/Component';
import { Chip } from '../primitives/Chip/Component';
import { FormField } from '../primitives/FormField/Component';
import { Input } from '../primitives/Input/Component';
import { Panel } from '../primitives/Panel/Component';
import { SegmentedControl } from '../primitives/SegmentedControl/Component';
import { MultiSelect, Select } from '../primitives/Select/Component';
import { Switch } from '../primitives/Switch/Component';

describe('design-system primitives', () => {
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
    expect(screen.getByRole('group', { name: '视图模式' })).toHaveClass('ds-segmented-control');
    expect(screen.getByRole('button', { name: '按角色' })).toHaveClass('ds-segmented-control__item');
    expect(screen.getByRole('button', { name: '按角色' })).not.toHaveClass('ds-button--primary');
    expect(screen.getByRole('button', { name: '按角色' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: '按部门' }));
    expect(onValueChange).toHaveBeenCalledWith('department');

    fireEvent.click(screen.getByRole('button', { name: '移除华东大区' }));
    expect(onRemove).toHaveBeenCalledTimes(1);
  });
});
