import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SummaryFact, SummaryMetric, SummaryPanel, SummaryRow } from './index';

describe('SummaryPanel', () => {
  it('keeps the primary fact, supporting detail and provenance in reading order', () => {
    render(<SummaryPanel title="货品资料" primaryLabel="全部货品" primaryValue={0} metrics={<SummaryMetric label="待校正">0</SummaryMetric>} metadata={<SummaryFact label="统计口径">不含归档</SummaryFact>}><SummaryRow label="资料状态" trailing={0}>尚未确认</SummaryRow></SummaryPanel>);
    const panel = screen.getByRole('region', { name: '货品资料' });
    const primary = within(panel).getByText('全部货品');
    const details = within(panel).getByText('资料状态');
    const metadata = within(panel).getByText('统计口径');
    expect(primary.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(details.compareDocumentPosition(metadata) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(panel).getAllByText('0')).toHaveLength(3);
    expect(within(panel).getByText('尚未确认')).toBeInTheDocument();
  });

  it('shows explanatory copy on label hover, focus or tap while keeping issues visible', async () => {
    render(<SummaryPanel title="产品资料" tooltip="当前筛选范围" primaryLabel="产品" primaryValue={2}>
      <SummaryRow label="资料状态" tooltip="请补充品牌" description="1 项待补齐">待处理</SummaryRow>
      <SummaryFact label="数据完整性" tooltip="包裹金额无法按货品拆分">总额完整</SummaryFact>
    </SummaryPanel>);
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
    expect(screen.getByText('1 项待补齐')).toBeVisible();
    const label = screen.getByRole('button', { name: '数据完整性' });
    fireEvent.mouseEnter(label);
    expect(screen.getByRole('tooltip')).toHaveTextContent('包裹金额无法按货品拆分');
    expect(label).toHaveAttribute('aria-describedby', screen.getByRole('tooltip').id);
    fireEvent.mouseLeave(label);
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
    fireEvent.focus(label);
    expect(screen.getByRole('tooltip')).toBeVisible();
    fireEvent.keyDown(label, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
    fireEvent.click(label);
    expect(screen.getByRole('tooltip')).toBeVisible();
    fireEvent.blur(label);
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
    fireEvent.focus(screen.getByRole('button', { name: '产品资料' }));
    expect(screen.getByRole('tooltip')).toHaveTextContent('当前筛选范围');
  });

  it('gives coexisting panels unique accessible names without adding controls', () => {
    render(<><SummaryPanel title="产品资料" primaryLabel="产品名称" primaryValue="合成产品" primaryKind="identity"><SummaryRow label="品牌">本地验收</SummaryRow></SummaryPanel><SummaryPanel title="库存摘要" primaryLabel="货值" primaryValue="无权限"><SummaryFact label="范围">合成仓库</SummaryFact></SummaryPanel></>);
    expect(screen.getByRole('region', { name: '产品资料' })).toHaveTextContent('合成产品');
    expect(screen.getByRole('region', { name: '库存摘要' })).toHaveTextContent('无权限');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('offers compact density without removing the summary reading order', () => {
    render(<SummaryPanel density="compact" title="产品资料" primaryLabel="当前范围产品" primaryValue={2} metrics={<SummaryMetric label="品牌数">1</SummaryMetric>}><SummaryRow label="资料维护状态">基础资料待补齐</SummaryRow></SummaryPanel>);

    const panel = screen.getByRole('region', { name: '产品资料' });
    expect(panel).toHaveClass('ds-summary-panel--compact');
    expect(within(panel).getByText('当前范围产品').compareDocumentPosition(within(panel).getByText('资料维护状态')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(panel).getByText('基础资料待补齐')).toBeInTheDocument();
  });
});
