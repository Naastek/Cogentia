import { fireEvent, render, screen } from '@testing-library/react';
import { KpiCard } from '../components/KpiCard/Component';
import { LoadingSkeleton } from '../components/LoadingSkeleton/Component';
import { LoadingState } from '../components/LoadingState/Component';
import { Progress } from '../components/Progress/Component';
import { Button } from '../primitives/Button/Component';
import { FormField } from '../primitives/FormField/Component';
import { Input } from '../primitives/Input/Component';

describe('design-system asynchronous feedback components', () => {
  it('labels skeletons as one busy loading region', () => {
    render(<LoadingSkeleton label="正在加载报价" rows={2} variant="table" />);

    const skeleton = screen.getByRole('status', { name: '正在加载报价' });
    expect(skeleton).toHaveAttribute('aria-busy', 'true');
    expect(skeleton.querySelectorAll('[aria-hidden="true"]')).toHaveLength(2);
  });

  it('renders a visible polite loading status with determinate progress and skeleton support', () => {
    render(
      <LoadingState
        description="正在同步当前批次"
        label="正在导入订单"
        progress={3}
        progressLabel="已完成 3 / 10"
        progressMax={10}
        skeleton={{ rows: 1, variant: 'detail' }}
      />
    );

    const state = screen.getByRole('region', { name: '正在导入订单' });
    expect(state).toHaveAttribute('aria-busy', 'true');
    expect(screen.getAllByRole('status').find((status) => status.textContent?.includes('正在导入订单'))).toHaveTextContent('正在导入订单');
    expect(screen.getByText('正在同步当前批次')).toBeVisible();
    expect(screen.getByRole('progressbar', { name: '正在导入订单' })).toHaveAttribute('aria-valuenow', '3');
    expect(screen.getByRole('progressbar', { name: '正在导入订单' })).toHaveAttribute('aria-valuemax', '10');
    expect(screen.getAllByRole('status')).toHaveLength(1);
  });

  it('renders labelled indeterminate progress without a misleading current value', () => {
    render(<Progress label="正在计算利润" />);

    const progress = screen.getByRole('progressbar', { name: '正在计算利润' });
    expect(progress).not.toHaveAttribute('aria-valuenow');
    expect(progress).toHaveAttribute('aria-valuetext', '加载中');
    expect(progress).toHaveClass('ds-progress--indeterminate');
  });

  it('replaces button content with one loading label and blocks duplicate activation', () => {
    const onClick = vi.fn();
    render(
      <Button leadingIcon={<span>保存图标</span>} loading loadingLabel="正在保存" onClick={onClick} trailingIcon={<span>后缀图标</span>}>
        保存报价
      </Button>
    );

    const button = screen.getByRole('button', { name: '保存报价' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByText('保存报价')).not.toBeInTheDocument();
    expect(screen.queryByText('保存图标')).not.toBeInTheDocument();
    expect(screen.queryByText('后缀图标')).not.toBeInTheDocument();
    expect(button.querySelector('.ds-button__spinner')).toBeInTheDocument();

    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('announces validation errors as danger alerts and wires aria-errormessage', () => {
    render(
      <FormField error="SKU 必填" htmlFor="sku" label="SKU">
        <Input id="sku" />
      </FormField>
    );

    const input = screen.getByRole('textbox', { name: 'SKU' });
    const error = screen.getByRole('alert');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAttribute('aria-errormessage', 'sku-error');
    expect(error).toHaveAttribute('id', 'sku-error');
    expect(error).toHaveClass('ds-value--danger');
  });

  it('creates stable control and error ids when callers omit htmlFor', () => {
    render(
      <FormField error="名称必填" label="名称">
        <Input />
      </FormField>
    );

    const input = screen.getByRole('textbox', { name: '名称' });
    const error = screen.getByRole('alert');
    expect(input.id).toBeTruthy();
    expect(input).toHaveAttribute('aria-errormessage', error.id);
    expect(error.id).toBe(`${input.id}-error`);
  });

  it('renders KPI errors instead of silently falling back to a value', () => {
    render(<KpiCard error={{ message: '指标加载失败' }} title="销售额" value={120} />);

    expect(screen.getByRole('alert')).toHaveTextContent('指标加载失败');
    expect(screen.queryByText('120')).not.toBeInTheDocument();
    expect(screen.getByText('销售额').closest('.ds-kpi-card')).toHaveClass('ds-kpi-card--danger');
  });
});
