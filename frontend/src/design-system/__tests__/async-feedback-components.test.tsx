import { fireEvent, render, screen } from '@testing-library/react';
import { KpiCard } from '../components/KpiCard/Component';
import { Disclosure } from '../components/Disclosure/Component';
import { EmptyState } from '../components/EmptyState/Component';
import { ErrorState } from '../components/ErrorState/Component';
import { LoadingSkeleton } from '../components/LoadingSkeleton/Component';
import { LoadingState } from '../components/LoadingState/Component';
import { NoPermissionState } from '../components/NoPermissionState/Component';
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

  it('keeps a restricted KPI compact and masks the value without a nested page-level permission state', () => {
    const { container } = render(<KpiCard noPermission title="销售额" value={987654} />);
    expect(screen.getByLabelText('无权限查看该指标')).toHaveTextContent('••••');
    expect(screen.queryByText('987,654')).not.toBeInTheDocument();
    expect(container.querySelector('.ds-state')).not.toBeInTheDocument();
    expect(screen.getByText('销售额')).toBeVisible();
  });

  it('keeps disclosure content unmounted until users explicitly expand it', () => {
    render(<Disclosure title="查看技术详情">OUTBOUND_IMPORT_FAILED</Disclosure>);

    const trigger = screen.getByRole('button', { name: '查看技术详情' });
    const region = screen.getByRole('region', { hidden: true });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveAttribute('aria-controls', region.id);
    expect(region).toHaveAttribute('aria-labelledby', `${region.id}-trigger`);
    expect(region).toHaveAttribute('hidden');
    expect(screen.queryByText('OUTBOUND_IMPORT_FAILED')).not.toBeInTheDocument();

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(region).not.toHaveAttribute('hidden');
    expect(screen.getByText('OUTBOUND_IMPORT_FAILED')).toBeVisible();
    expect(region).toHaveClass('ds-scrollarea');
  });

  it('uses Button for state actions and keeps error identifiers behind disclosure', () => {
    const onRetry = vi.fn();
    const onAction = vi.fn();
    const onBack = vi.fn();
    render(
      <>
        <ErrorState description="读取失败" errorCode="OUTBOUND_IMPORT_FAILED" onRetry={onRetry} />
        <EmptyState action={{ label: '新建记录', onClick: onAction }} title="暂无记录" />
        <NoPermissionState onBack={onBack} />
      </>
    );

    expect(screen.queryByText('OUTBOUND_IMPORT_FAILED')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '查看错误编号' }));
    expect(screen.getByText('OUTBOUND_IMPORT_FAILED')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    fireEvent.click(screen.getByRole('button', { name: '新建记录' }));
    fireEvent.click(screen.getByRole('button', { name: '返回' }));
    expect(onRetry).toHaveBeenCalledOnce();
    expect(onAction).toHaveBeenCalledOnce();
    expect(onBack).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: '重试' })).toHaveClass('ds-button');
    expect(screen.getByRole('button', { name: '新建记录' })).toHaveClass('ds-button--primary');
  });
});
