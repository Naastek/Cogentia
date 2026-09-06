import { render, screen, within } from '@testing-library/react';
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

  it('gives coexisting panels unique accessible names without adding controls', () => {
    render(<><SummaryPanel title="产品资料" primaryLabel="产品名称" primaryValue="合成产品" primaryKind="identity"><SummaryRow label="品牌">本地验收</SummaryRow></SummaryPanel><SummaryPanel title="库存摘要" primaryLabel="货值" primaryValue="无权限"><SummaryFact label="范围">合成仓库</SummaryFact></SummaryPanel></>);
    expect(screen.getByRole('region', { name: '产品资料' })).toHaveTextContent('合成产品');
    expect(screen.getByRole('region', { name: '库存摘要' })).toHaveTextContent('无权限');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
