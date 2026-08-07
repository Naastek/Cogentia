import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppShell, DataTable, DatePicker, DateText, DetailDrawer, ErrorState, LoadingState, PageHeader, StatusBadge, Tabs } from '@ds';
import type { Column } from '@ds';
import { appNavCenters, type RouteDefinition } from '../../app/routes';
import {
  listAuditLogs,
  listLoginRecordActions,
  listLoginRecords,
  type AuditLogDto,
  type AuditPageRef,
  type AuditPageSummaryDto,
  type LoginRecordDto
} from '../../api/services/audit';
import './SystemAuditLogsPage.css';

type ViewMode = 'login-records' | 'audit-actions';

const pageSize = 50;
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

function pageLabel(page: AuditPageRef | undefined) {
  if (!page?.pageKey) {
    return page?.fallbackLabel ?? '其他';
  }
  const [centerId, pageId] = page.pageKey.split('.');
  const center = appNavCenters.find((item) => item.id === centerId);
  const navPage = center?.pages?.find((item) => item.id === pageId);
  return navPage?.label ?? page.fallbackLabel;
}

function payloadText(payload: Record<string, unknown>) {
  const text = JSON.stringify(payload, null, 2);
  return text.length > 1200 ? `${text.slice(0, 1200)}...` : text;
}

function localDateToIso(value: string, boundary: 'from' | 'to', timeValue: string) {
  if (!value) {
    return '';
  }
  const [hour = '00', minute = '00'] = (timeValue || (boundary === 'from' ? '00:00' : '23:59')).split(':');
  const date = new Date(`${value}T${hour}:${minute}:00`);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  date.setSeconds(0, 0);
  if (boundary === 'to') {
    date.setSeconds(59, 999);
  }
  return date.toISOString();
}

function timeError(value: string) {
  return value && !timePattern.test(value) ? '请输入 HH:mm 格式时间。' : '';
}

function statusLabel(record: LoginRecordDto) {
  if (record.sessionType === 'exit-switch') {
    return '恢复';
  }
  if (record.sessionType === 'switch-user') {
    return '代看';
  }
  if (record.sessionType === 'normal') {
    return '正常';
  }
  if (record.isFailed) {
    return '失败';
  }
  if (record.isImpersonated) {
    return '代看';
  }
  return '正常';
}

function statusSemantic(record: LoginRecordDto) {
  if (record.sessionType === 'exit-switch') {
    return 'pending';
  }
  if (record.sessionType === 'switch-user') {
    return 'warning';
  }
  if (record.sessionType === 'normal') {
    return '启用';
  }
  if (record.isFailed) {
    return 'danger';
  }
  if (record.isImpersonated) {
    return 'warning';
  }
  return '启用';
}

export function SystemAuditLogsPage({ route }: { route: RouteDefinition }) {
  const [view, setView] = useState<ViewMode>('login-records');
  const [loginRows, setLoginRows] = useState<LoginRecordDto[]>([]);
  const [loginTotal, setLoginTotal] = useState(0);
  const [loginOffset, setLoginOffset] = useState(0);
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginReloadToken, setLoginReloadToken] = useState(0);
  const [loginUserFilter, setLoginUserFilter] = useState('');
  const [expandedLoginId, setExpandedLoginId] = useState<string | null>(null);
  const [auditRows, setAuditRows] = useState<AuditLogDto[]>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditOffset, setAuditOffset] = useState(0);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditReloadToken, setAuditReloadToken] = useState(0);
  const [filters, setFilters] = useState({ from: '', fromTime: '', to: '', toTime: '', operator: '', action: '' });
  const [actionDrawer, setActionDrawer] = useState<{
    title: string;
    page?: AuditPageSummaryDto;
    rows: AuditLogDto[];
    loading: boolean;
    error?: string;
    retry?: () => void;
  } | null>(null);
  const timeErrors = useMemo(
    () => ({
      fromTime: timeError(filters.fromTime),
      toTime: timeError(filters.toTime)
    }),
    [filters.fromTime, filters.toTime]
  );
  const auditQueryFilters = useMemo(() => {
    if (timeErrors.fromTime || timeErrors.toTime) {
      return null;
    }
    return {
      operator: filters.operator,
      action: filters.action,
      from: localDateToIso(filters.from, 'from', filters.fromTime),
      to: localDateToIso(filters.to, 'to', filters.toTime)
    };
  }, [filters, timeErrors]);

  useEffect(() => {
    if (view !== 'login-records') {
      return;
    }
    let cancelled = false;
    setLoginLoading(true);
    setLoginError(null);
    listLoginRecords({ limit: pageSize, offset: loginOffset, user: loginUserFilter })
      .then((response) => {
        if (!cancelled) {
          setLoginRows(response.data);
          setLoginTotal(response.meta?.total ?? response.data.length);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLoginError('登录记录加载失败。');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoginLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [view, loginOffset, loginReloadToken, loginUserFilter]);

  useEffect(() => {
    if (view !== 'audit-actions') {
      return;
    }
    if (!auditQueryFilters) {
      return;
    }
    let cancelled = false;
    setAuditLoading(true);
    setAuditError(null);
    listAuditLogs({ ...auditQueryFilters, limit: pageSize, offset: auditOffset })
      .then((response) => {
        if (!cancelled) {
          setAuditRows(response.data);
          setAuditTotal(response.meta?.total ?? response.data.length);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAuditError('操作日志加载失败。');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setAuditLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [view, auditOffset, auditQueryFilters, auditReloadToken]);

  function updateAuditFilter(key: keyof typeof filters, value: string) {
    setAuditOffset(0);
    setFilters((current) => ({ ...current, [key]: value }));
  }

  const openActions = useCallback(async (record: LoginRecordDto, page?: AuditPageSummaryDto) => {
    if (!record.sessionJti) {
      setActionDrawer({ title: `${record.account} 的操作明细`, page, rows: [], loading: false });
      return;
    }
    const retry = () => void openActions(record, page);
    setActionDrawer({ title: `${record.account} 的操作明细`, page, rows: [], loading: true, retry });
    try {
      const response = await listLoginRecordActions(record.sessionJti);
      const rows = page
        ? response.data.filter((row) => (page.pageKey ? row.page?.pageKey === page.pageKey : pageLabel(row.page) === page.fallbackLabel))
        : response.data;
      setActionDrawer({ title: `${record.account} 的操作明细`, page, rows, loading: false, retry });
    } catch {
      setActionDrawer({ title: `${record.account} 的操作明细`, page, rows: [], loading: false, error: '操作明细加载失败。', retry });
    }
  }, []);

  const loginColumns = useMemo<Column<LoginRecordDto>[]>(
    () => [
      { key: 'account', title: '用户/账号', render: (row) => <strong>{row.account}</strong> },
      { key: 'at', title: '时间', type: 'date', render: (row) => <DateText format="datetime" value={row.at} /> },
      { key: 'ip', title: 'IP', render: (row) => row.ip || '-' },
      { key: 'action', title: '状态', render: (row) => <StatusBadge label={statusLabel(row)} status={statusSemantic(row)} size="sm" /> },
      {
        key: 'id',
        reorderable: false,
        title: '操作',
        render: (row) => (
          <div className="audit-page__row-actions">
            <button className="ds-button" onClick={() => setExpandedLoginId((current) => (current === row.id ? null : row.id))} type="button">
              {expandedLoginId === row.id ? '收起' : '展开'}
            </button>
            <button className="ds-button" disabled={!row.sessionJti} onClick={() => void openActions(row)} type="button">
              查看明细
            </button>
          </div>
        )
      }
    ],
    [expandedLoginId, openActions]
  );

  const auditColumns = useMemo<Column<AuditLogDto>[]>(
    () => [
      { key: 'at', title: '时间', type: 'date', render: (row) => <DateText format="datetime" value={row.at} /> },
      { key: 'operator', title: '操作人' },
      { key: 'action', title: '动作' },
      { key: 'target', title: '对象' },
      { key: 'id', title: '页面', render: (row) => pageLabel(row.page) }
    ],
    []
  );

  const drawerColumns = useMemo<Column<AuditLogDto>[]>(
    () => [
      { key: 'at', title: '时间', type: 'date', render: (row) => <DateText format="datetime" value={row.at} /> },
      { key: 'action', title: '动作' },
      { key: 'target', title: '对象' },
      { key: 'id', title: '载荷', render: (row) => <pre className="audit-page__payload">{payloadText(row.payload)}</pre> }
    ],
    []
  );

  const expandedRecord = loginRows.find((row) => row.id === expandedLoginId);

  return (
    <AppShell activeCenter={route.centerId} activePage={route.pageId} navModel={appNavCenters}>
      <PageHeader description="查看登录记录、账号切换和写操作审计。" title={route.title} />
      <Tabs
        active={view}
        items={[
          { key: 'login-records', label: '登录记录' },
          { key: 'audit-actions', label: '操作明细' }
        ]}
        onChange={(key) => setView(key as ViewMode)}
      />

      {view === 'login-records' ? (
        <section className="core-page__panel audit-page__section">
          <div className="audit-page__filters">
            <label className="core-page__write-field">
              <span>用户（姓名或账号）</span>
              <input
                className="ds-input"
                onChange={(event) => {
                  setLoginOffset(0);
                  setLoginUserFilter(event.target.value);
                }}
                value={loginUserFilter}
              />
            </label>
          </div>
          {loginError ? <ErrorState description={loginError} onRetry={() => setLoginReloadToken((value) => value + 1)} title="无法加载登录记录" /> : null}
          {loginLoading ? <LoadingState label="正在加载登录记录" description="正在读取登录、账号切换和会话写操作摘要。" skeleton={{ rows: 5, variant: 'table' }} /> : null}
          {!loginLoading && !loginError ? (
            <>
              <DataTable<LoginRecordDto>
                columns={loginColumns}
                emptyState={{ title: '暂无登录记录', description: '账号登录、切换和会话写操作发生后会显示在这里。' }}
                pagination={{ page: Math.floor(loginOffset / pageSize) + 1, pageSize, total: loginTotal }}
                preferenceKey="system-audit.login-records"
                rowKey="id"
                rows={loginRows}
              />
              {expandedRecord ? (
                <div className="audit-page__expanded">
                  <div className="audit-page__expanded-header">
                    <strong>本次登录修改的页面</strong>
                    <button className="ds-button" disabled={!expandedRecord.sessionJti} onClick={() => void openActions(expandedRecord)} type="button">
                      查看明细
                    </button>
                  </div>
                  <div className="audit-page__chips">
                    {expandedRecord.pageSummaries.map((page) => (
                      <button className="ds-chip audit-page__chip-button" key={`${page.pageKey ?? page.fallbackLabel}-${page.count}`} onClick={() => void openActions(expandedRecord, page)} type="button">
                        {pageLabel(page)} x {page.count}
                      </button>
                    ))}
                    {expandedRecord.pageSummaries.length === 0 ? <span className="ds-value ds-value--muted">本次会话没有写操作。</span> : null}
                  </div>
                </div>
              ) : null}
              <PaginationControls offset={loginOffset} setOffset={setLoginOffset} total={loginTotal} />
            </>
          ) : null}
        </section>
      ) : (
        <section className="core-page__panel audit-page__section">
          <div className="audit-page__filters">
            <label className="core-page__write-field">
              <span>开始日期</span>
              <DatePicker ariaLabel="开始日期" max={filters.to || undefined} onValueChange={(value) => updateAuditFilter('from', value)} value={filters.from} />
            </label>
            <label className="core-page__write-field">
              <span>开始时间</span>
              <input
                aria-describedby={timeErrors.fromTime ? 'audit-from-time-error' : undefined}
                aria-invalid={timeErrors.fromTime ? true : undefined}
                className="ds-input"
                maxLength={5}
                onChange={(event) => updateAuditFilter('fromTime', event.target.value)}
                placeholder="00:00"
                value={filters.fromTime}
              />
              {timeErrors.fromTime ? <span className="ds-value ds-value--warning" id="audit-from-time-error">{timeErrors.fromTime}</span> : null}
            </label>
            <label className="core-page__write-field">
              <span>结束日期</span>
              <DatePicker ariaLabel="结束日期" min={filters.from || undefined} onValueChange={(value) => updateAuditFilter('to', value)} value={filters.to} />
            </label>
            <label className="core-page__write-field">
              <span>结束时间</span>
              <input
                aria-describedby={timeErrors.toTime ? 'audit-to-time-error' : undefined}
                aria-invalid={timeErrors.toTime ? true : undefined}
                className="ds-input"
                maxLength={5}
                onChange={(event) => updateAuditFilter('toTime', event.target.value)}
                placeholder="23:59"
                value={filters.toTime}
              />
              {timeErrors.toTime ? <span className="ds-value ds-value--warning" id="audit-to-time-error">{timeErrors.toTime}</span> : null}
            </label>
            <label className="core-page__write-field">
              <span>操作人</span>
              <input className="ds-input" onChange={(event) => updateAuditFilter('operator', event.target.value)} value={filters.operator} />
            </label>
            <label className="core-page__write-field">
              <span>动作前缀</span>
              <input className="ds-input" onChange={(event) => updateAuditFilter('action', event.target.value)} value={filters.action} />
            </label>
          </div>
          {auditError ? <ErrorState description={auditError} onRetry={() => setAuditReloadToken((value) => value + 1)} title="无法加载操作日志" /> : null}
          {auditLoading ? <LoadingState label="正在加载操作日志" description="正在按当前筛选条件读取写操作记录。" skeleton={{ rows: 5, variant: 'table' }} /> : null}
          {!auditLoading && !auditError ? (
            <>
              <DataTable<AuditLogDto>
                columns={auditColumns}
                emptyState={{ title: '暂无操作日志', description: '当前筛选条件下没有写操作记录，可调整时间范围或操作类型。' }}
                pagination={{ page: Math.floor(auditOffset / pageSize) + 1, pageSize, total: auditTotal }}
                preferenceKey="system-audit.actions"
                rowKey="id"
                rows={auditRows}
              />
              <PaginationControls offset={auditOffset} setOffset={setAuditOffset} total={auditTotal} />
            </>
          ) : null}
        </section>
      )}

      <DetailDrawer
        footerActions={[{ key: 'close', label: '关闭', onClick: () => setActionDrawer(null) }]}
        onClose={() => setActionDrawer(null)}
        open={Boolean(actionDrawer)}
        loading={actionDrawer?.loading}
        subtitle={actionDrawer?.page ? pageLabel(actionDrawer.page) : '全部写操作'}
        title={actionDrawer?.title ?? '操作明细'}
        width="lg"
      >
        {actionDrawer?.error ? <ErrorState description={actionDrawer.error} onRetry={actionDrawer.retry} title="无法加载操作明细" /> : null}
        {actionDrawer && !actionDrawer.loading && !actionDrawer.error ? (
          <DataTable<AuditLogDto> columns={drawerColumns} emptyState={{ title: '暂无会话写操作' }} preferenceKey="system-audit.action-drawer" rowKey="id" rows={actionDrawer.rows} />
        ) : null}
      </DetailDrawer>
    </AppShell>
  );
}

function PaginationControls({ offset, setOffset, total }: { offset: number; setOffset: (offset: number) => void; total: number }) {
  return (
    <div className="audit-page__pagination">
      <span className="ds-value ds-value--muted">
        {total === 0 ? '0 / 0' : `${offset + 1}-${Math.min(offset + pageSize, total)} / ${total}`}
      </span>
      <button className="ds-button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - pageSize))} type="button">
        上一页
      </button>
      <button className="ds-button" disabled={offset + pageSize >= total} onClick={() => setOffset(offset + pageSize)} type="button">
        下一页
      </button>
    </div>
  );
}
