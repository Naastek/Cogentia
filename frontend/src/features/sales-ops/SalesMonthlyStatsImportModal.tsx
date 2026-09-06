import { FileUp } from 'lucide-react';
import { type ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  ConfirmDialog,
  FeedbackNotice,
  FormField,
  LoadingState,
  Modal,
  notification,
  Select,
  SectionHeader
} from '@ds';
import { notifyApiError } from '../../app/feedbackAdapter';
import {
  confirmSalesMonthlyStatsPreview,
  getSalesMonthlyStatsPendingPreview,
  listSalesMonthlyStatsPendingPreviews,
  listSalesMonthlyStatsSalespeople,
  previewSalesMonthlyStatsWorkbook,
  type SalesMonthlyStatsOverview,
  type SalesMonthlyStatsPendingPreview,
  type SalesMonthlyStatsPreview,
  type SalesMonthlyStatsSalesperson
} from '../../api/services/salesMonthlyStats';
import { type PendingNavigation, useNavigationGuard } from '../../lib/navigation/useNavigationGuard';
import { useUnsavedChangesWarning } from '../../lib/navigation/useUnsavedChangesWarning';
import { SalesMonthlyStatsSheetOrder } from './SalesMonthlyStatsSheets';

const pendingPreviewPageSize = 20;

export interface SalesMonthlyStatsImportModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  month: string;
  onSuccess: (overview: SalesMonthlyStatsOverview) => void;
}

export function SalesMonthlyStatsImportModal({
  open,
  onOpenChange,
  month,
  onSuccess
}: SalesMonthlyStatsImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [users, setUsers] = useState<SalesMonthlyStatsSalesperson[]>([]);
  // 需求 1(b): 默认销售人员设为“未选择/不选”，避免误操作导错
  const [userId, setUserId] = useState<string>('');
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<SalesMonthlyStatsPreview | null>(null);
  const [pendingPreviews, setPendingPreviews] = useState<SalesMonthlyStatsPendingPreview[]>([]);
  const [pendingPreviewPage, setPendingPreviewPage] = useState(1);
  const [pendingPreviewMeta, setPendingPreviewMeta] = useState({
    page: 1,
    pageSize: pendingPreviewPageSize,
    total: 0,
    totalPages: 0,
    hasMore: false,
    nextPage: null as number | null
  });
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [loadingPendingPreviews, setLoadingPendingPreviews] = useState(false);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [resumingPreviewId, setResumingPreviewId] = useState<string | null>(null);
  const [closeConfirmationOpen, setCloseConfirmationOpen] = useState(false);
  const [pendingNavigation, setPendingNavigation] = useState<PendingNavigation | null>(null);
  const savingRef = useRef(false);
  const openRef = useRef(open);
  const hasPendingWorkRef = useRef(false);
  const lifecycleScopeRef = useRef(`${open}:${month}`);
  const lifecycleGenerationRef = useRef(0);

  const busy = checking || saving || Boolean(resumingPreviewId);
  const hasPendingWork = Boolean(preview) || busy;
  const lifecycleScope = `${open}:${month}`;
  if (lifecycleScopeRef.current !== lifecycleScope) {
    lifecycleScopeRef.current = lifecycleScope;
    lifecycleGenerationRef.current += 1;
  }
  openRef.current = open;
  hasPendingWorkRef.current = hasPendingWork;
  useUnsavedChangesWarning(hasPendingWork, '销量附件仍在核对或尚未纳入统计。离开后可从待确认预览继续核对。');
  useNavigationGuard(hasPendingWork, useCallback((navigation: PendingNavigation) => {
    if (!openRef.current || !hasPendingWorkRef.current) {
      navigation.proceed();
      return;
    }
    setPendingNavigation(navigation);
  }, []));

  // Open/month changes define a fresh local form. The server preview remains recoverable.
  useEffect(() => {
    if (!open) {
      savingRef.current = false;
      setFile(null);
      setPreview(null);
      setUserId('');
      setPendingPreviews([]);
      setPendingPreviewPage(1);
      setResumingPreviewId(null);
      setSaving(false);
      setChecking(false);
      setCloseConfirmationOpen(false);
      setPendingNavigation(null);
      return;
    }
    let active = true;
    setFile(null);
    setPreview(null);
    setUserId('');
    setPendingPreviewPage(1);
    setLoadingUsers(true);
    listSalesMonthlyStatsSalespeople()
      .then((response) => {
        if (!active) return;
        setUsers(response.data);
      })
      .catch((error) => {
        if (active) notifyApiError(error, '销售人员名单加载失败。');
      })
      .finally(() => {
        if (active) setLoadingUsers(false);
      });
    return () => {
      active = false;
    };
  }, [month, open]);

  useEffect(() => {
    if (!open) return undefined;
    let active = true;
    setLoadingPendingPreviews(true);
    listSalesMonthlyStatsPendingPreviews(month, pendingPreviewPage, pendingPreviewPageSize)
      .then((response) => {
        if (!active) return;
        setPendingPreviews(response.data);
        setPendingPreviewMeta({
          page: response.meta?.page ?? pendingPreviewPage,
          pageSize: response.meta?.pageSize ?? pendingPreviewPageSize,
          total: response.meta?.total ?? response.data.length,
          totalPages: response.meta?.totalPages ?? 1,
          hasMore: response.meta?.hasMore ?? false,
          nextPage: response.meta?.nextPage ?? null
        });
      })
      .catch((error) => {
        if (active) {
          setPendingPreviews([]);
          notifyApiError(error, '待确认销量附件加载失败。');
        }
      })
      .finally(() => {
        if (active) setLoadingPendingPreviews(false);
      });
    return () => {
      active = false;
    };
  }, [month, open, pendingPreviewPage]);

  // 销售人员下拉项，首项必须是未选择/不选
  const userOptions = useMemo(() => [
    { value: '', label: '未选择 / 请选择销售人员' },
    ...users.map((u) => ({ value: u.id, label: `${u.name} · ${u.roleLabel}` }))
  ], [users]);

  // 当选择了销售人员和文件后，自动进行预检查解析
  useEffect(() => {
    if (!file || !userId || !open) {
      setChecking(false);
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
    return () => {
      cancelled = true;
    };
  }, [file, month, open, userId]);

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    if (resumingPreviewId || saving) return;
    const nextFile = event.target.files?.[0] ?? null;
    event.target.value = '';
    lifecycleGenerationRef.current += 1;
    setFile(nextFile);
    setPreview(null);
  }

  async function handleResume(previewId: string) {
    if (resumingPreviewId || checking || saving) return;
    const requestGeneration = lifecycleGenerationRef.current;
    setResumingPreviewId(previewId);
    try {
      const response = await getSalesMonthlyStatsPendingPreview(previewId);
      if (lifecycleGenerationRef.current !== requestGeneration || !openRef.current) return;
      setFile(null);
      setUserId(response.data.salespersonUserId);
      setPreview(response.data);
    } catch (error) {
      if (lifecycleGenerationRef.current === requestGeneration && openRef.current) notifyApiError(error, '该待确认预览已不可恢复，请刷新列表后重试。');
    } finally {
      if (lifecycleGenerationRef.current === requestGeneration && openRef.current) setResumingPreviewId(null);
    }
  }

  async function handleConfirm() {
    if (!preview || preview.sheets.length === 0 || savingRef.current) return;
    const requestGeneration = lifecycleGenerationRef.current;
    savingRef.current = true;
    setSaving(true);
    try {
      const response = await confirmSalesMonthlyStatsPreview(preview.id);
      if (lifecycleGenerationRef.current !== requestGeneration || !openRef.current) return;
      setPreview(null);
      setFile(null);
      notification.success(`已成功纳入【${preview.salespersonName}】${month} 销量统计。`);
      onSuccess(response.data);
      onOpenChange(false);
    } catch (error) {
      if (lifecycleGenerationRef.current === requestGeneration && openRef.current) notifyApiError(error, '确认纳入失败。');
    } finally {
      savingRef.current = false;
      if (lifecycleGenerationRef.current === requestGeneration && openRef.current) setSaving(false);
    }
  }

  const requestClose = useCallback(() => {
    if (busy) {
      notification.warning(resumingPreviewId
        ? '正在读取待确认附件，请等待读取完成后再关闭。'
        : checking ? '附件仍在核对中，请等待核对完成后再关闭。' : '正在纳入统计，请等待操作完成。');
      return;
    }
    if (preview) {
      setCloseConfirmationOpen(true);
      return;
    }
    onOpenChange(false);
  }, [busy, checking, onOpenChange, preview, resumingPreviewId]);

  useEffect(() => {
    if (!pendingNavigation || busy) return;
    if (preview) return;
    pendingNavigation.proceed();
    setPendingNavigation(null);
  }, [busy, pendingNavigation, preview]);

  function preserveAndClose() {
    const navigation = pendingNavigation;
    setPendingNavigation(null);
    setCloseConfirmationOpen(false);
    onOpenChange(false);
    navigation?.proceed();
  }

  const shouldConfirmClose = (closeConfirmationOpen || Boolean(pendingNavigation && preview)) && !busy;
  const busyNavigationDialogOpen = Boolean(pendingNavigation) && busy;

  return (
    <Modal
      onOpenChange={(nextOpen) => {
        if (nextOpen) onOpenChange(true);
        else requestClose();
      }}
      open={open}
      size="lg"
      title={`导入销量附件 (${month})`}
    >
      <div className="sales-monthly-stats__modal-content">
        <div className="sales-monthly-stats__modal-header">
          <div className="sales-monthly-stats__modal-title-row">
            <h2>导入销量附件</h2>
            <span className="ds-chip">{month}</span>
          </div>
          <p className="sales-monthly-stats__modal-desc">
            选择附件后会自动核对应计入提成的各 Sheet 金额与数量。确认纳入后将替换该人当月工作表金额，并保留已有加减费用。
          </p>
        </div>

        <div className="sales-monthly-stats__modal-form">
          <FormField label="1. 销售人员 (必选)">
            <Select
              disabled={loadingUsers || saving || Boolean(resumingPreviewId)}
              onValueChange={(val) => {
                if (resumingPreviewId || saving) return;
                lifecycleGenerationRef.current += 1;
                setUserId(val);
                setPreview(null);
              }}
              options={userOptions}
              value={userId}
            />
          </FormField>

          <div className="sales-monthly-stats__file-section">
            <span className="ds-form-field__label">2. 销量附件 (.xlsx)</span>
            <div className="sales-monthly-stats__file-card">
              <Button
                disabled={saving || Boolean(resumingPreviewId)}
                onClick={() => fileInputRef.current?.click()}
                variant="secondary"
              >
                <FileUp size={16} /> {file ? '重新选择附件' : '选择销量附件 xlsx'}
              </Button>
              <input
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                aria-label="上传销量附件 xlsx 文件"
                className="sales-monthly-stats__file-input"
                disabled={saving || Boolean(resumingPreviewId)}
                onChange={handleFileChange}
                ref={fileInputRef}
                type="file"
              />
              {file ? (
                <div className="sales-monthly-stats__file-info">
                  <span className="sales-monthly-stats__file-name">{file.name}</span>
                  <span className="sales-monthly-stats__file-size">({(file.size / 1024).toFixed(1)} KB)</span>
                </div>
              ) : (
                <span className="sales-monthly-stats__file-hint">
                  支持常规包含多 Sheet 的月度销量表格（.xlsx）
                </span>
              )}
            </div>
          </div>
        </div>

        <section aria-label="待确认销量附件">
          <div className="sales-monthly-stats__modal-title-row">
            <SectionHeader headingLevel={3} title="待确认销量附件" description="关闭或刷新页面后，可从这里继续核对已上传的附件。" />
            {pendingPreviewMeta.total > 0 ? <span className="ds-chip">共 {pendingPreviewMeta.total} 份</span> : null}
          </div>
          {loadingPendingPreviews ? <LoadingState label="正在加载待确认附件" skeleton={{ rows: 2, variant: 'detail' }} /> : null}
          {!loadingPendingPreviews && pendingPreviews.length === 0 ? <FeedbackNotice tone="info">本页没有待确认的销量附件。</FeedbackNotice> : null}
          {!loadingPendingPreviews && pendingPreviews.length > 0 ? (
            <div className="ds-scrollarea">
              {pendingPreviews.map((item) => (
                <div key={item.id}>
                  <strong>{item.salespersonName}</strong>
                  <span> · {item.sourceFilename} · {item.createdAt}</span>
                  <Button
                    disabled={Boolean(resumingPreviewId) || checking || saving || Boolean(file) || Boolean(preview)}
                    loading={resumingPreviewId === item.id}
                    loadingLabel="正在读取"
                    onClick={() => void handleResume(item.id)}
                    variant="secondary"
                  >
                    继续核对
                  </Button>
                </div>
              ))}
            </div>
          ) : null}
          {pendingPreviewMeta.totalPages > 1 ? (
            <div>
              <Button disabled={pendingPreviewPage <= 1 || loadingPendingPreviews} onClick={() => setPendingPreviewPage((page) => Math.max(1, page - 1))} variant="ghost">上一页</Button>
              <span>第 {pendingPreviewMeta.page} / {pendingPreviewMeta.totalPages} 页</span>
              <Button disabled={!pendingPreviewMeta.hasMore || loadingPendingPreviews} onClick={() => setPendingPreviewPage((page) => pendingPreviewMeta.nextPage ?? page + 1)} variant="ghost">下一页</Button>
            </div>
          ) : null}
        </section>

        {!userId && file ? (
          <FeedbackNotice tone="warning">
            已选择文件，请在上方的下拉菜单中选择对应销售人员以开始核对。
          </FeedbackNotice>
        ) : null}

        {checking ? (
          <LoadingState label="正在核对附件内各 Sheet 的 H 列数量与 J 列末行金额..." skeleton={{ rows: 5, variant: 'table' }} />
        ) : null}

        {preview ? (
          <div className="sales-monthly-stats__preview-section ds-scrollarea">
            {preview.existingPerson ? (
              <FeedbackNotice tone="warning">
                该销售在 {preview.settlementMonth} 已有月度统计记录（总销售额 ¥{preview.existingPerson.grossAmount}）。确认纳入后将用本次附件替换工作表数据，已有加减费用将保留。
              </FeedbackNotice>
            ) : null}

            {preview.skippedSheets.length > 0 ? (
              <FeedbackNotice tone="info">
                跳过了 {preview.skippedSheets.length} 个工作表：
                {preview.skippedSheets.map((s) => `${s.sheetName} (${s.reason})`).join('；')}
              </FeedbackNotice>
            ) : null}

            <SalesMonthlyStatsSheetOrder
              emptyDescription="没有可识别的有效工作表"
              grossAmount={preview.grossAmount}
              preferenceKey="sales-monthly-stats.import-modal"
              sheets={preview.sheets}
              totalQuantity={preview.totalQuantity}
            />
          </div>
        ) : null}

        <div className="sales-monthly-stats__modal-footer">
          <Button disabled={saving} onClick={requestClose} variant="ghost">
            取消
          </Button>
          <Button
            disabled={!preview || preview.sheets.length === 0 || saving}
            loading={saving}
            loadingLabel="正在纳入..."
            onClick={() => void handleConfirm()}
            variant="primary"
          >
            确认纳入该销售统计
          </Button>
        </div>
      </div>
      <ConfirmDialog
        cancelText="继续核对"
        cancelDisabled={Boolean(pendingNavigation && !pendingNavigation.canCancel)}
        confirmText="保留并关闭"
        description={pendingNavigation
          ? '当前核对结果尚未纳入统计。保留后可在待确认销量附件中继续核对，再离开当前页面。'
          : '当前核对结果尚未纳入统计。保留后可在待确认销量附件中继续核对。'}
        onCancel={() => {
          setCloseConfirmationOpen(false);
          pendingNavigation?.cancel();
          setPendingNavigation(null);
        }}
        onConfirm={preserveAndClose}
        open={shouldConfirmClose}
        title="尚未纳入统计"
      />
      <ConfirmDialog
        cancelDisabled={!pendingNavigation?.canCancel}
        cancelText="继续等待"
        confirmText="正在处理"
        description={resumingPreviewId
          ? '正在读取待确认附件，读取完成后会继续处理当前离开请求。'
          : checking ? '正在核对附件，核对完成后会继续处理当前离开请求。' : '正在纳入统计，完成后会继续处理当前离开请求。'}
        loading
        onCancel={() => undefined}
        onConfirm={() => undefined}
        open={busyNavigationDialogOpen}
        title={resumingPreviewId ? '正在读取待确认附件' : checking ? '正在核对附件' : '正在纳入统计'}
      />
    </Modal>
  );
}
