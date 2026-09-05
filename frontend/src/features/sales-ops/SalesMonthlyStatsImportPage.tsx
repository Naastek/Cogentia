import { FileUp } from 'lucide-react';
import { type ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import { AppShell, Button, DatePicker, FeedbackNotice, FormField, LoadingState, PageHeader, SectionHeader, Select, notification } from '@ds';
import { notifyApiError } from '../../app/feedbackAdapter';
import {
  confirmSalesMonthlyStatsPreview,
  listSalesMonthlyStatsSalespeople,
  previewSalesMonthlyStatsWorkbook,
  type SalesMonthlyStatsPreview,
  type SalesMonthlyStatsSalesperson
} from '../../api/services/salesMonthlyStats';
import { appNavCenters } from '../../app/routes';
import { usePermission } from '@lib/permission';
import { SalesMonthlyStatsSheetOrder } from './SalesMonthlyStatsSheets';
import './SalesMonthlyStatsPage.css';

function currentMonth() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function queryValue(name: string) {
  return new URLSearchParams(window.location.search).get(name) ?? '';
}

function navigateTo(href: string) {
  window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href } }));
}

function monthlyStatsOverviewHref(month: string) {
  const fallback = new URL('/sales/monthly-stats', window.location.origin);
  const returnPath = window.history.state?.__cogentiaReturnPath;
  const parent = typeof returnPath === 'string' ? new URL(returnPath, window.location.origin) : fallback;
  const target = parent.pathname.endsWith('/sales/monthly-stats') ? parent : fallback;
  target.searchParams.set('month', month);
  return `${target.pathname}${target.search}${target.hash}`;
}

export function SalesMonthlyStatsImportPage() {
  const canManage = usePermission('salesMonthlyStats.manage');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [month, setMonth] = useState(() => {
    const month = queryValue('month');
    return month && /^\d{4}-\d{2}$/.test(month) ? month : currentMonth();
  });
  const [users, setUsers] = useState<SalesMonthlyStatsSalesperson[]>([]);
  const [userId, setUserId] = useState(queryValue('salespersonUserId'));
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<SalesMonthlyStatsPreview | null>(null);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [checkNonce, setCheckNonce] = useState(0);

  useEffect(() => {
    let active = true;
    setLoadingUsers(true);
    listSalesMonthlyStatsSalespeople()
      .then((response) => {
        if (!active) return;
        setUsers(response.data);
        setUserId((current) => current || '');
      })
      .catch((error) => {
        if (active) notifyApiError(error, '销售名单加载失败。');
      })
      .finally(() => {
        if (active) setLoadingUsers(false);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!file || !canManage) {
      setChecking(false);
      return;
    }
    if (!userId) {
      notification.warning('请先选择销售，再核对附件。');
      return;
    }
    let cancelled = false;
    setChecking(true);
    setPreview(null);
    previewSalesMonthlyStatsWorkbook(month, userId, file)
      .then((result) => {
        if (!cancelled) setPreview(result.data);
      })
      .catch((error) => {
        if (cancelled) return;
        setPreview(null);
        notifyApiError(error, '销量附件核对失败。');
      })
      .finally(() => {
        if (!cancelled) setChecking(false);
      });
    return () => { cancelled = true; };
  }, [canManage, checkNonce, file, month, userId]);

  const userOptions = useMemo(() => [
    { value: '', label: '未选择 / 请选择销售人员' },
    ...users.map((user) => ({ value: user.id, label: `${user.name} · ${user.roleLabel}` }))
  ], [users]);

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const nextFile = event.target.files?.[0] ?? null;
    event.target.value = '';
    setFile(nextFile);
    setPreview(null);
  }

  async function confirmPreview() {
    if (!preview || preview.sheets.length === 0) return;
    setSaving(true);
    try {
      await confirmSalesMonthlyStatsPreview(preview.id);
      navigateTo(monthlyStatsOverviewHref(month));
    } catch (error) {
      notifyApiError(error, '确认纳入失败。');
    } finally {
      setSaving(false);
    }
  }

  return (
    <AppShell activeCenter="sales" activePage="sales-monthly-stats" navModel={appNavCenters}>
      <div className="sales-monthly-stats">
        <PageHeader
          title="导入销量附件"
          description="选择附件后会自动核对应计入提成的各 Sheet 金额。确认纳入后会替换该人当月工作表金额，并保留已有费用。"
          secondaryActions={[{ key: 'back', label: '返回总览', onClick: () => navigateTo(monthlyStatsOverviewHref(month)) }]}
        />
        <section className="sales-monthly-stats__panel">
          {!canManage ? <FeedbackNotice tone="warning">当前账号没有导入权限。</FeedbackNotice> : null}
          {loadingUsers ? <LoadingState label="正在加载销售名单" skeleton={{ rows: 4, variant: 'detail' }} /> : (
            <div className="sales-monthly-stats__import-grid">
              <FormField label="结算月份"><DatePicker ariaLabel="结算月份" mode="month" onValueChange={(value) => { setMonth(value); setPreview(null); }} value={month} /></FormField>
              <FormField label="销售"><Select ariaLabel="销售" onValueChange={(value) => { setUserId(value); setPreview(null); }} options={userOptions} value={userId} /></FormField>
              <FormField className="sales-monthly-stats__file-field" hint="支持 .xlsx。选好文件后会立即开始核对，不必再点核对。" label="销量附件">
                <div className="sales-monthly-stats__file">
                  <input
                    accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    aria-label="销量附件文件"
                    className="sales-monthly-stats__file-input"
                    disabled={!canManage}
                    hidden
                    onChange={handleFileChange}
                    ref={fileInputRef}
                    type="file"
                  />
                  <div className="sales-monthly-stats__file-row">
                    <Button disabled={!canManage} leadingIcon={<FileUp aria-hidden size={16} />} onClick={() => fileInputRef.current?.click()}>
                      {file ? '更换销量附件' : '选择销量附件'}
                    </Button>
                    {file ? (
                      <Button disabled={!canManage || checking} loading={checking} loadingLabel="正在核对" onClick={() => setCheckNonce((value) => value + 1)} variant="ghost">
                        重新核对
                      </Button>
                    ) : null}
                    <span className="sales-monthly-stats__file-name">{file ? file.name : '尚未选择附件'}</span>
                  </div>
                </div>
              </FormField>
            </div>
          )}
        </section>
        {checking ? (
          <section className="sales-monthly-stats__panel">
            <LoadingState description="正在读取每个工作表 J 列最后一行金额。" label="正在核对销量附件" skeleton={{ rows: 6, variant: 'table' }} />
          </section>
        ) : null}
        {preview && !checking ? (
          <section className="sales-monthly-stats__panel">
            <SectionHeader
              action={(
                <Button
                  disabled={preview.sheets.length === 0}
                  disabledReason="没有可纳入的工作表金额。"
                  loading={saving}
                  loadingLabel="正在纳入"
                  onClick={() => void confirmPreview()}
                  variant="primary"
                >
                  确认纳入
                </Button>
              )}
              description={preview.existingPerson ? `将替换现有附件 ${preview.existingPerson.sourceFilename}，费用会保留。` : '确认后会新增该人当月统计。'}
              meta={`${preview.sourceFilename} · 共 ${preview.sheets.length} 个工作表`}
              title={`${preview.salespersonName} 核对清单`}
            />
            <SalesMonthlyStatsSheetOrder
              emptyDescription="请确认每个销量 Sheet 的 J 列末行是合计金额。"
              grossAmount={preview.grossAmount}
              preferenceKey="sales-monthly-stats.preview-sheets"
              sheets={preview.sheets}
              totalQuantity={preview.totalQuantity}
            />
            {preview.skippedSheets.length ? <FeedbackNotice tone="warning">已跳过：{preview.skippedSheets.map((sheet) => `${sheet.sheetName}（${sheet.reason}）`).join('、')}</FeedbackNotice> : null}
          </section>
        ) : null}
      </div>
    </AppShell>
  );
}
