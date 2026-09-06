import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { MessageCircle, RefreshCw, Sparkles, X } from 'lucide-react';
import { Button, FeedbackNotice, GlobalFloatingAction, LoadingState, Popover, PromptDialog, Tooltip } from '@ds';
import { getApiErrorMessage } from '../../api/errorGuidance';
import {
  analyzeBusinessData,
  getAiAnalysisStatus,
  type AiAnalysisResult,
  type AiAnalysisSurface,
  type AiConversationEntry
} from '../../api/services/aiAnalysis';
import { useAiInsightsContext } from './Context';
import './styles.css';

export interface AiInsightsPanelProps {
  surface: AiAnalysisSurface;
  filters: Record<string, string | undefined>;
  title?: string;
  pageTitle?: string;
  pagePath?: string;
  contextLabel?: string;
}

function formatGeneratedAt(value: string) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).format(new Date(value));
}

function toneLabel(tone: AiAnalysisResult['highlights'][number]['tone']) {
  if (tone === 'warning') return '需要关注';
  if (tone === 'opportunity') return '机会';
  return '洞察';
}

export function AiInsightsAssistant() {
  const context = useAiInsightsContext();
  if (!context) return null;
  return (
    <AiInsightsPanel
      contextLabel={context.contextLabel}
      filters={context.filters}
      pagePath={context.pagePath}
      pageTitle={context.pageTitle}
      surface={context.surface}
      title="AI 销售洞察"
    />
  );
}

export function AiInsightsPanel({
  surface,
  filters,
  title = 'AI 销售洞察',
  pageTitle = surface === 'sales' ? '销售数据' : '工作台',
  pagePath = surface === 'sales' ? '/sales/volume' : '/workbench',
  contextLabel = '已采用当前页面与本月数据范围'
}: AiInsightsPanelProps) {
  const filterKey = useMemo(() => JSON.stringify(filters), [filters]);
  const normalizedFilters = useMemo(() => JSON.parse(filterKey) as Record<string, string | undefined>, [filterKey]);
  const pageContext = useMemo(() => ({ title: pageTitle, path: pagePath, contextLabel }), [contextLabel, pagePath, pageTitle]);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [analysis, setAnalysis] = useState<AiAnalysisResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [hintOpen, setHintOpen] = useState(false);
  const hintId = useId();
  const [questionOpen, setQuestionOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [questionError, setQuestionError] = useState<string | undefined>();
  const [asking, setAsking] = useState(false);
  const [history, setHistory] = useState<AiConversationEntry[]>([]);
  const overviewRequestId = useRef(0);
  const analyzedContextKey = useRef('');
  const contextKey = `${surface}:${pagePath}:${filterKey}`;

  useEffect(() => {
    let active = true;
    getAiAnalysisStatus()
      .then((response) => { if (active) setEnabled(response.data.enabled); })
      .catch((statusError) => {
        if (!active) return;
        setEnabled(false);
        setError(getApiErrorMessage(statusError, '无法读取 AI 服务状态。'));
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!panelOpen || !enabled || analyzedContextKey.current === contextKey) return undefined;
    const requestId = ++overviewRequestId.current;
    setLoading(false);
    setAnalysis(null);
    setHistory([]);
    const timeout = window.setTimeout(() => {
      if (overviewRequestId.current !== requestId) return;
      setLoading(true);
      setError(null);
      analyzeBusinessData({ surface, filters: normalizedFilters, pageContext })
        .then((response) => {
          if (overviewRequestId.current !== requestId) return;
          analyzedContextKey.current = contextKey;
          setAnalysis(response.data);
        })
        .catch((analysisError) => {
          if (overviewRequestId.current === requestId) setError(getApiErrorMessage(analysisError, 'AI 分析失败，请稍后重试。'));
        })
        .finally(() => { if (overviewRequestId.current === requestId) setLoading(false); });
    }, 250);
    return () => window.clearTimeout(timeout);
  }, [contextKey, enabled, normalizedFilters, pageContext, panelOpen, surface]);

  function refresh() {
    if (!enabled || loading) return;
    const requestId = ++overviewRequestId.current;
    setLoading(true);
    setError(null);
    setHistory([]);
    analyzeBusinessData({ surface, filters: normalizedFilters, pageContext })
      .then((response) => {
        if (overviewRequestId.current !== requestId) return;
        analyzedContextKey.current = contextKey;
        setAnalysis(response.data);
      })
      .catch((analysisError) => {
        if (overviewRequestId.current === requestId) setError(getApiErrorMessage(analysisError, 'AI 分析失败，请稍后重试。'));
      })
      .finally(() => { if (overviewRequestId.current === requestId) setLoading(false); });
  }

  function openQuestion(value = '') {
    setQuestion(value);
    setQuestionError(undefined);
    setQuestionOpen(true);
  }

  function ask() {
    const normalized = question.trim();
    if (!normalized || asking) return;
    setAsking(true);
    setQuestionError(undefined);
    analyzeBusinessData({ surface, filters: normalizedFilters, pageContext, question: normalized, history })
      .then((response) => {
        const answer = response.data.answer ?? response.data.summary;
        setHistory((current) => [
          ...current,
          { role: 'user' as const, content: normalized },
          { role: 'assistant' as const, content: answer }
        ].slice(-8));
        setAnalysis(response.data);
        setQuestionOpen(false);
        setQuestion('');
        setPanelOpen(true);
      })
      .catch((askError) => setQuestionError(getApiErrorMessage(askError, 'AI 暂时无法回答，请稍后重试。')))
      .finally(() => setAsking(false));
  }

  return (
    <>
      <GlobalFloatingAction className="ai-insights-fab">
        <Tooltip id={hintId} open={hintOpen && !panelOpen} onOpenChange={setHintOpen} placement="top-end" trigger={<span className="ai-insights-fab__anchor">
          <Popover
            ariaLabel={title}
            className="ai-insights-popover"
            onOpenChange={setPanelOpen}
            open={panelOpen}
            placement="top-end"
            trigger={(
              <button aria-describedby={hintOpen && !panelOpen ? hintId : undefined} aria-label={`打开${title}`} className="ai-insights-fab__trigger" type="button">
                <Sparkles aria-hidden size={20} />
                <span>AI 洞察</span>
              </button>
            )}
          >
        <section aria-labelledby={`${surface}-ai-insights-title`} className="ai-insights">
          <header className="ai-insights__header">
            <div className="ai-insights__heading">
              <span aria-hidden="true" className="ai-insights__icon"><Sparkles size={18} /></span>
              <div>
                <div className="ai-insights__eyebrow">AI 生成 · 仅供经营判断参考</div>
                <h2 id={`${surface}-ai-insights-title`}>{title}</h2>
              </div>
            </div>
            <button aria-label="关闭 AI 销售洞察" className="ai-insights__close" onClick={() => setPanelOpen(false)} type="button"><X aria-hidden size={18} /></button>
          </header>

          <div className="ai-insights__context" role="status">
            <strong>{pageTitle}</strong>
            <span>{contextLabel}</span>
          </div>

          <div className="ai-insights__scroll ds-scrollarea">
            {enabled === null ? <LoadingState label="正在检查 AI 服务" /> : null}
            {enabled === false && !error ? <FeedbackNotice tone="info" title="AI 分析尚未启用">请联系管理员完成 AI 助手配置；配置完成后即可在此查看实时业务洞察。</FeedbackNotice> : null}
            {error ? <FeedbackNotice action={enabled ? { label: '重试', onClick: refresh } : undefined} tone="error" title="AI 分析暂不可用">{error}</FeedbackNotice> : null}
            {loading && !analysis ? <LoadingState label="AI 正在分析当前页面数据" skeleton={{ rows: 3, variant: 'detail' }} /> : null}
            {analysis ? (
              <div className="ai-insights__content">
                <p className="ai-insights__summary">{analysis.summary}</p>
                <div className="ai-insights__grid">
                  {analysis.highlights.map((item, index) => (
                    <article className="ai-insights__highlight" data-tone={item.tone} key={`${item.title}-${index}`}>
                      <div className="ai-insights__highlight-label">{toneLabel(item.tone)}</div>
                      <h3>{item.title}</h3>
                      <p>{item.finding}</p>
                      {item.evidence.length > 0 ? <ul aria-label={`${item.title} 依据`}>{item.evidence.map((evidence) => <li key={evidence}>{evidence}</li>)}</ul> : null}
                    </article>
                  ))}
                </div>
                {history.length === 0 ? (
                  <div className="ai-insights__suggestions">
                    <h3>继续了解</h3>
                    {(analysis.suggestedQuestions ?? []).map((suggestion) => <Button key={suggestion} onClick={() => openQuestion(suggestion)} variant="secondary">{suggestion}</Button>)}
                  </div>
                ) : (
                  <ol aria-live="polite" className="ai-insights__messages">
                    {history.map((entry, index) => <li data-role={entry.role} key={`${entry.role}-${index}`}><strong>{entry.role === 'user' ? '你' : 'AI'}</strong><p>{entry.content}</p></li>)}
                  </ol>
                )}
                <footer className="ai-insights__meta">
                  <span>{analysis.period.dateFrom} 至 {analysis.period.dateTo}</span>
                  <span>{analysis.dataBasis.join(' · ')}</span>
                  <span>生成于 {formatGeneratedAt(analysis.generatedAt)}</span>
                </footer>
              </div>
            ) : null}
          </div>

          <footer className="ai-insights__actions">
            <Button disabled={!analysis} leadingIcon={<MessageCircle aria-hidden size={16} />} onClick={() => openQuestion()} variant="primary">继续提问</Button>
            <Button aria-label="重新生成 AI 数据洞察" disabled={!enabled} leadingIcon={<RefreshCw aria-hidden size={16} />} loading={loading} loadingLabel="分析中" onClick={refresh} variant="ghost">重新分析</Button>
          </footer>
          </section>
          </Popover>
        </span>}>根据当前页面和筛选条件查看 AI 分析</Tooltip>
      </GlobalFloatingAction>

      <PromptDialog
        cancelDisabled={asking}
        error={questionError}
        inputType="textarea"
        label="问题"
        loading={asking}
        onCancel={() => setQuestionOpen(false)}
        onConfirm={ask}
        onValueChange={setQuestion}
        open={questionOpen}
        placeholder={`例如：${pageTitle}当前最值得关注的变化是什么？`}
        required
        title={`向 AI 询问${pageTitle}`}
        value={question}
        validate={(value) => value.trim().length > 500 ? '问题不能超过 500 个字符。' : undefined}
      />
    </>
  );
}
