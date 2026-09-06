import { FileUp } from 'lucide-react';
import { type ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  FeedbackNotice,
  FormField,
  LoadingState,
  Modal,
  notification,
  Select
} from '@ds';
import { notifyApiError } from '../../app/feedbackAdapter';
import {
  confirmSalesMonthlyStatsPreview,
  listSalesMonthlyStatsSalespeople,
  previewSalesMonthlyStatsWorkbook,
  type SalesMonthlyStatsOverview,
  type SalesMonthlyStatsPreview,
  type SalesMonthlyStatsSalesperson
} from '../../api/services/salesMonthlyStats';
import { SalesMonthlyStatsSheetOrder } from './SalesMonthlyStatsSheets';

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
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);

  // 当弹窗打开时加载销售人员名单，并重置表单状态
  useEffect(() => {
    if (!open) {
      setFile(null);
      setPreview(null);
      setUserId('');
      return;
    }
    let active = true;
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
  }, [open]);

  // 销售人员下拉项，首项必须是未选择/不选
  const userOptions = useMemo(() => [
    { value: '', label: '未选择 / 请选择销售人员' },
    ...users.map((u) => ({ value: u.id, label: `${u.name} · ${u.roleLabel}` }))
  ], [users]);

  // 当选择了销售人员和文件后，自动进行预检查解析
  useEffect(() => {
    if (!file || !userId || !open) {
      setPreview(null);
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
    const nextFile = event.target.files?.[0] ?? null;
    event.target.value = '';
    setFile(nextFile);
    setPreview(null);
  }

  async function handleConfirm() {
    if (!preview || preview.sheets.length === 0) return;
    setSaving(true);
    try {
      const response = await confirmSalesMonthlyStatsPreview(preview.id);
      notification.success(`已成功纳入【${preview.salespersonName}】${month} 销量统计。`);
      onSuccess(response.data);
      onOpenChange(false);
    } catch (error) {
      notifyApiError(error, '确认纳入失败。');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      onOpenChange={onOpenChange}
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
              disabled={loadingUsers || saving}
              onValueChange={(val) => {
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
                disabled={saving}
                onClick={() => fileInputRef.current?.click()}
                variant="secondary"
              >
                <FileUp size={16} /> {file ? '重新选择附件' : '选择销量附件 xlsx'}
              </Button>
              <input
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                aria-label="上传销量附件 xlsx 文件"
                className="sales-monthly-stats__file-input"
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
          <Button disabled={saving} onClick={() => onOpenChange(false)} variant="ghost">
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
    </Modal>
  );
}
