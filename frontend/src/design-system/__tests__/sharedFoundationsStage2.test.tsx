import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FilterBar } from '../components/FilterBar/Component';
import { FilePicker } from '../components/FilePicker/Component';
import { KpiCard } from '../components/KpiCard/Component';
import { KpiGroup } from '../components/KpiGroup/Component';
import { AppNavigationProvider } from '../layout/AppShell/AppNavigationProvider';
import { PageHeader } from '../layout/PageHeader/Component';

describe('Stage 2 shared foundations', () => {
  it('keeps compact primary KPIs and presents secondary context without suppressing warnings', () => {
    const { container } = render(
      <KpiGroup secondary={<span>另有 3 项待处理</span>} variant="compact">
        <KpiCard title="销售额" value={120} />
        <KpiCard status="warning" title="待核对" value={3} />
      </KpiGroup>
    );

    expect(container.querySelector('.ds-kpi-group')).toHaveClass('ds-kpi-group--compact');
    expect(screen.getByText('待核对')).toBeInTheDocument();
    expect(container.querySelector('.ds-kpi-card--warning')).toBeInTheDocument();
    expect(screen.getByText('另有 3 项待处理')).toBeInTheDocument();
  });

  it('renders advanced filters in a native disclosure and applies their values through the same filter contract', () => {
    const onChange = vi.fn();
    render(
      <FilterBar
        advancedFilters={[{ key: 'owner', label: '负责人', placeholder: '输入负责人', type: 'search', width: 'hug' }]}
        filters={[{ key: 'keyword', label: '关键词', placeholder: '搜索订单', type: 'search' }]}
        onChange={onChange}
        summaryKeys={['owner']}
        value={{}}
      />
    );

    const disclosure = screen.getByText('高级筛选').closest('details');
    expect(disclosure).toBeInTheDocument();
    expect(disclosure).not.toHaveAttribute('open');
    fireEvent.click(screen.getByText('高级筛选'));
    fireEvent.change(screen.getByPlaceholderText('输入负责人'), { target: { value: '李华' } });
    expect(onChange).toHaveBeenLastCalledWith({ owner: '李华' });
  });

  it('uses a labelled native file input, announces its selection, and supports reset', () => {
    const onFilesChange = vi.fn();
    const setInputValue = vi.spyOn(HTMLInputElement.prototype, 'value', 'set');
    render(<FilePicker accept=".xlsx" description="仅支持已导出的报表文件" label="选择报表" onFilesChange={onFilesChange} required />);

    const input = screen.getByLabelText('选择报表') as HTMLInputElement;
    const file = new File(['report'], 'sales.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    expect(input).toHaveAttribute('accept', '.xlsx');
    expect(input).toBeRequired();
    fireEvent.change(input, { target: { files: [file] } });

    expect(onFilesChange).toHaveBeenLastCalledWith([file]);
    expect(setInputValue).not.toHaveBeenCalled();
    expect(screen.getByText('sales.xlsx')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '移除文件' }));
    expect(onFilesChange).toHaveBeenLastCalledWith([]);
    expect(screen.getByText('尚未选择文件')).toBeInTheDocument();
  });

  it('can immediately consume a file without rendering a selection summary or blocking a same-file reselect', () => {
    const onFilesChange = vi.fn();
    const { rerender } = render(<FilePicker label="上传凭证" onFilesChange={onFilesChange} selectionDisplay="none" />);

    const input = screen.getByLabelText('上传凭证') as HTMLInputElement;
    const file = new File(['image'], '凭证.png', { type: 'image/png' });
    fireEvent.change(input, { target: { files: [file] } });

    expect(onFilesChange).toHaveBeenCalledWith([file]);
    expect(input.value).toBe('');
    expect(screen.queryByText('凭证.png')).not.toBeInTheDocument();
    expect(input).not.toBeVisible();
    rerender(<FilePicker label="上传凭证" loading loadingLabel="正在上传" onFilesChange={onFilesChange} selectionDisplay="none" />);
    expect(input).toBeDisabled();
    expect(screen.getByRole('button', { name: '上传凭证' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '上传凭证' })).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText('正在上传')).toBeVisible();
  });

  it('renders semantic breadcrumbs using the app-provided base-path resolver', () => {
    render(
      <AppNavigationProvider adapter={{ resolveHref: (path) => `/cogentia${path}` }}>
        <PageHeader breadcrumbs={[{ href: '/products', label: '产品中心' }, { label: '产品详情' }]} title="鹰嘴豆奶" />
      </AppNavigationProvider>
    );

    expect(screen.getByRole('navigation', { name: '面包屑' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '产品中心' })).toHaveAttribute('href', '/cogentia/products');
    expect(screen.getByText('产品详情')).toHaveAttribute('aria-current', 'page');
  });
});
