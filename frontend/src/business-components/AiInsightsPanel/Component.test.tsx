import { readFileSync } from 'node:fs';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';
import { analyzeBusinessData, getAiAnalysisStatus } from '../../api/services/aiAnalysis';
import { AiInsightsPanel } from './Component';

vi.mock('../../api/services/aiAnalysis', () => ({
  getAiAnalysisStatus: vi.fn(),
  analyzeBusinessData: vi.fn()
}));

const statusMock = vi.mocked(getAiAnalysisStatus);
const analysisMock = vi.mocked(analyzeBusinessData);
const overview = {
  summary: '本周期销量主要集中在华东，退款金额需要持续关注。',
  highlights: [{ title: '华东贡献领先', finding: '华东销量占比最高。', tone: 'opportunity' as const, evidence: ['华东 120 件'] }],
  suggestedQuestions: ['哪个货品增长最快？'],
  generatedAt: '2026-08-12T02:00:00.000Z',
  period: { dateFrom: '2026-08-01', dateTo: '2026-08-12' },
  model: 'analysis-model',
  dataBasis: ['已确认仓库出库量']
};

describe('AiInsightsPanel', () => {
  beforeEach(() => {
    statusMock.mockReset();
    analysisMock.mockReset();
  });

  it('explains the launcher on hover and focus without requesting analysis', async () => {
    statusMock.mockResolvedValue({ data: { enabled: false, model: null } });
    render(<AiInsightsPanel filters={{}} surface="workbench" />);
    const trigger = screen.getByRole('button', { name: '打开AI 销售洞察' });
    fireEvent.mouseEnter(trigger);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('根据当前页面和筛选条件查看 AI 分析');
    expect(analysisMock).not.toHaveBeenCalled();
    fireEvent.mouseLeave(trigger);
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
    fireEvent.focus(trigger);
    expect(await screen.findByRole('tooltip')).toBeInTheDocument();
    expect(trigger).toHaveAttribute('aria-describedby', screen.getByRole('tooltip').id);
    fireEvent.click(trigger);
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
    expect(screen.getByRole('dialog', { name: 'AI 销售洞察' })).toBeInTheDocument();
  });

  it('loads a clearly labelled AI overview and exposes suggested questions', async () => {
    statusMock.mockResolvedValue({ data: { enabled: true, model: 'analysis-model' } });
    analysisMock.mockResolvedValue({ data: overview });
    render(<AiInsightsPanel filters={{ dateFrom: '2026-08-01', dateTo: '2026-08-12' }} surface="workbench" />);

    expect(analysisMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '打开AI 销售洞察' }));
    expect(await screen.findByText(overview.summary)).toBeInTheDocument();
    expect(screen.getByText('AI 生成 · 仅供经营判断参考')).toBeInTheDocument();
    expect(screen.getByText('华东 120 件')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '哪个货品增长最快？' })).toBeInTheDocument();
    expect(analysisMock).toHaveBeenCalledWith(expect.objectContaining({
      pageContext: {
        contextLabel: '已采用当前页面与本月数据范围',
        path: '/workbench',
        title: '工作台'
      }
    }));
  });

  it('shows a configuration state without attempting analysis when no provider is enabled', async () => {
    statusMock.mockResolvedValue({ data: { enabled: false, model: null } });
    render(<AiInsightsPanel filters={{ dateFrom: '2026-08-01', dateTo: '2026-08-12' }} surface="sales" />);

    fireEvent.click(screen.getByRole('button', { name: '打开AI 销售洞察' }));
    expect(await screen.findByText(/请联系管理员配置并启用 AI 助手/)).toBeInTheDocument();
    expect(analysisMock).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '重新生成 AI 数据洞察' })).toBeDisabled();
  });

  it('submits a question with conversation context and renders the answer', async () => {
    statusMock.mockResolvedValue({ data: { enabled: true, model: 'analysis-model' } });
    analysisMock
      .mockResolvedValueOnce({ data: overview })
      .mockResolvedValueOnce({ data: { ...overview, answer: '早餐组合增长最快，当前周期共 42 件。' } });
    render(<AiInsightsPanel filters={{ dateFrom: '2026-08-01', dateTo: '2026-08-12' }} surface="sales" />);
    fireEvent.click(screen.getByRole('button', { name: '打开AI 销售洞察' }));
    await screen.findByText(overview.summary);

    fireEvent.click(screen.getByRole('button', { name: '哪个货品增长最快？' }));
    const dialog = await screen.findByRole('dialog', { name: '向 AI 询问销售数据' });
    expect(dialog).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '确认' }));

    await waitFor(() => expect(analysisMock).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('早餐组合增长最快，当前周期共 42 件。')).toBeInTheDocument();
  });

  it('debounces rapid filter changes and analyzes only the latest range', async () => {
    statusMock.mockResolvedValue({ data: { enabled: true, model: 'analysis-model' } });
    analysisMock.mockResolvedValue({ data: overview });
    const { rerender } = render(<AiInsightsPanel filters={{ dateFrom: '2026-08-01', dateTo: '2026-08-05' }} surface="sales" />);
    fireEvent.click(screen.getByRole('button', { name: '打开AI 销售洞察' }));
    rerender(<AiInsightsPanel filters={{ dateFrom: '2026-08-01', dateTo: '2026-08-08' }} surface="sales" />);
    rerender(<AiInsightsPanel filters={{ dateFrom: '2026-08-01', dateTo: '2026-08-12' }} surface="sales" />);

    await screen.findByText(overview.summary);
    expect(analysisMock).toHaveBeenCalledOnce();
    expect(analysisMock).toHaveBeenCalledWith(expect.objectContaining({
      filters: { dateFrom: '2026-08-01', dateTo: '2026-08-12' }
    }));
  });

  it('does not let a stale response replace the latest filtered analysis', async () => {
    statusMock.mockResolvedValue({ data: { enabled: true, model: 'analysis-model' } });
    let resolveFirst!: (value: { data: typeof overview }) => void;
    analysisMock
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }))
      .mockResolvedValueOnce({ data: { ...overview, summary: '最新筛选范围分析。' } });
    const { rerender } = render(<AiInsightsPanel filters={{ dateFrom: '2026-08-01', dateTo: '2026-08-05' }} surface="sales" />);
    fireEvent.click(screen.getByRole('button', { name: '打开AI 销售洞察' }));
    await waitFor(() => expect(analysisMock).toHaveBeenCalledOnce());
    rerender(<AiInsightsPanel filters={{ dateFrom: '2026-08-06', dateTo: '2026-08-12' }} surface="sales" />);
    expect(await screen.findByText('最新筛选范围分析。')).toBeInTheDocument();

    resolveFirst({ data: { ...overview, summary: '已经过期的旧范围分析。' } });
    await waitFor(() => expect(screen.queryByText('已经过期的旧范围分析。')).not.toBeInTheDocument());
    expect(screen.getByText('最新筛选范围分析。')).toBeInTheDocument();
  });

  it('shows provider rate-limit guidance and allows a later retry', async () => {
    statusMock.mockResolvedValue({ data: { enabled: true, model: 'analysis-model' } });
    analysisMock.mockRejectedValueOnce(new ApiError(429, 'AI_ANALYSIS_RATE_LIMITED', 'AI 分析请求过于频繁，请稍后重试。'));
    render(<AiInsightsPanel filters={{ dateFrom: '2026-08-01', dateTo: '2026-08-12' }} surface="sales" />);

    fireEvent.click(screen.getByRole('button', { name: '打开AI 销售洞察' }));
    expect(await screen.findByText('AI 分析请求过于频繁，请稍后重试。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument();
  });

  it('runs one new request when the user manually refreshes an opened analysis', async () => {
    statusMock.mockResolvedValue({ data: { enabled: true, model: 'analysis-model' } });
    analysisMock.mockResolvedValue({ data: overview });
    render(<AiInsightsPanel filters={{ dateFrom: '2026-08-01', dateTo: '2026-08-12' }} surface="sales" />);

    fireEvent.click(screen.getByRole('button', { name: '打开AI 销售洞察' }));
    await screen.findByText(overview.summary);
    expect(analysisMock).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: '重新生成 AI 数据洞察' }));
    await waitFor(() => expect(analysisMock).toHaveBeenCalledTimes(2));
  });

  it('uses a visible brand launcher without a decorative gradient', () => {
    const css = readFileSync(`${process.cwd()}/src/business-components/AiInsightsPanel/styles.css`, 'utf8');
    const trigger = css.match(/\.ai-insights-fab__trigger\s*\{([^}]+)\}/)?.[1] ?? '';
    expect(trigger).toContain('background: var(--color-brand-primary)');
    expect(trigger).toContain('min-height: var(--control-touch-height)');
    expect(trigger).toContain('border-radius: var(--radius-md)');
    expect(css).not.toContain('linear-gradient');
  });

  it('portals the launcher out of clipped page content and keeps prompts in the dialog layer', async () => {
    statusMock.mockResolvedValue({ data: { enabled: true, model: 'analysis-model' } });
    analysisMock.mockResolvedValue({ data: overview });
    render(
      <div data-testid="clipped-page" style={{ overflow: 'hidden', transform: 'translateZ(0)' }}>
        <AiInsightsPanel filters={{ dateFrom: '2026-08-01', dateTo: '2026-08-12' }} surface="sales" />
      </div>
    );

    const launcher = screen.getByRole('button', { name: '打开AI 销售洞察' }).closest('.ds-global-floating-action');
    expect(launcher).not.toBeNull();
    await waitFor(() => expect(launcher?.parentElement).toBe(document.body));

    fireEvent.click(screen.getByRole('button', { name: '打开AI 销售洞察' }));
    await screen.findByText(overview.summary);
    fireEvent.click(screen.getByRole('button', { name: '哪个货品增长最快？' }));

    const dialog = await screen.findByRole('dialog', { name: '向 AI 询问销售数据' });
    expect(dialog.closest('.ds-dialog-backdrop')?.parentElement).toBe(document.body);
    expect(launcher).toHaveStyle({ zIndex: 'var(--z-dropdown)' });
    expect(readFileSync(`${process.cwd()}/src/design-system/overlays/GlobalFloatingAction.tsx`, 'utf8'))
      .toContain("<Portal>");
  });
});
