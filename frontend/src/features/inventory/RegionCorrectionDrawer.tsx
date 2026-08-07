import { useCallback, useEffect, useState } from 'react';
import { PencilLine } from 'lucide-react';
import { Button, DataTable, DetailDrawer, EmptyState, FeedbackNotice, FormField, Input, LoadingState, Select, StatusBadge } from '@ds';
import type { Column } from '@ds';
import { beginAppOperation } from '../../app/feedbackAdapter';
import { getApiErrorMessage } from '../../api/errorGuidance';
import {
  listOutboundRegionCorrections,
  listSalesRegionOptions,
  saveOutboundRegionCorrection,
  type OutboundDashboardFilters,
  type OutboundRegionCorrection,
  type OutboundRegionLevel,
  type SalesRegionOption
} from '../../api/services/outbound';

function statusLabel(status: OutboundRegionCorrection['status']) {
  if (status === 'ambiguous') return '存在多个候选';
  if (status === 'unmatched') return '无法识别';
  if (status === 'missing') return '缺少地域';
  if (status === 'partial') return '仅部分识别';
  return '已识别';
}

function currentRegionText(row: OutboundRegionCorrection) {
  const names = [row.region?.provinceName, row.region?.cityName, row.region?.districtName].filter(Boolean);
  return names.length > 0 ? names.join(' / ') : '尚未识别';
}

export function RegionCorrectionDrawer({
  filters,
  level,
  onClose,
  onSaved,
  open,
  parentCode
}: {
  filters: OutboundDashboardFilters;
  level: OutboundRegionLevel;
  onClose: () => void;
  onSaved: () => void;
  open: boolean;
  parentCode?: string;
}) {
  const [rows, setRows] = useState<OutboundRegionCorrection[]>([]);
  const [selected, setSelected] = useState<OutboundRegionCorrection | null>(null);
  const [provinces, setProvinces] = useState<SalesRegionOption[]>([]);
  const [cities, setCities] = useState<SalesRegionOption[]>([]);
  const [districts, setDistricts] = useState<SalesRegionOption[]>([]);
  const [provinceCode, setProvinceCode] = useState('');
  const [cityCode, setCityCode] = useState('');
  const [districtCode, setDistrictCode] = useState('');
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  const loadRows = useCallback(async () => {
    setLoading(true);
    try {
      const [corrections, provinceOptions] = await Promise.all([
        listOutboundRegionCorrections({ ...filters, granularity: 'total', level, parentCode }),
        listSalesRegionOptions('province')
      ]);
      setRows(corrections.data);
      setProvinces(provinceOptions.data);
      setMessage('');
    } catch (error) {
      setMessage(getApiErrorMessage(error, '地域待修正记录加载失败，请稍后重试。'));
    } finally {
      setLoading(false);
    }
  }, [filters, level, parentCode]);

  useEffect(() => {
    if (open) void loadRows();
  }, [open, loadRows]);

  async function loadCities(nextProvinceCode: string, preferredCityCode = '') {
    setProvinceCode(nextProvinceCode);
    setCityCode('');
    setDistrictCode('');
    setDistricts([]);
    if (!nextProvinceCode) {
      setCities([]);
      return;
    }
    const response = await listSalesRegionOptions('city', nextProvinceCode);
    setCities(response.data);
    if (preferredCityCode && response.data.some((option) => option.code === preferredCityCode)) {
      await loadDistricts(preferredCityCode);
    }
  }

  async function loadDistricts(nextCityCode: string, preferredDistrictCode = '') {
    setCityCode(nextCityCode);
    setDistrictCode('');
    if (!nextCityCode) {
      setDistricts([]);
      return;
    }
    const response = await listSalesRegionOptions('district', nextCityCode);
    setDistricts(response.data);
    if (preferredDistrictCode && response.data.some((option) => option.code === preferredDistrictCode)) setDistrictCode(preferredDistrictCode);
  }

  async function selectRow(row: OutboundRegionCorrection) {
    setSelected(row);
    setReason('');
    setMessage('');
    const nextProvinceCode = row.region?.provinceCode ?? '';
    const nextCityCode = row.region?.cityCode ?? '';
    const nextDistrictCode = row.region?.districtCode ?? '';
    if (!nextProvinceCode) {
      setProvinceCode('');
      setCityCode('');
      setDistrictCode('');
      setCities([]);
      setDistricts([]);
      return;
    }
    try {
      await loadCities(nextProvinceCode, nextCityCode);
      if (nextCityCode && nextDistrictCode) setDistrictCode(nextDistrictCode);
    } catch (error) {
      setMessage(getApiErrorMessage(error, '地域选项加载失败，请重新选择。'));
    }
  }

  const canSave = Boolean(selected && provinceCode && cityCode && (districts.length === 0 || districtCode) && reason.trim());

  async function save() {
    if (!selected || !canSave) return;
    const operation = beginAppOperation('正在保存地域修正', { dedupeKey: `region-correction:${selected.lineId}` });
    setSaving(true);
    try {
      await saveOutboundRegionCorrection(selected.lineId, {
        provinceCode,
        cityCode,
        ...(districtCode ? { districtCode } : {}),
        reason: reason.trim()
      });
      operation.update({ message: '地域修正已保存', tone: 'success' });
      setSelected(null);
      await loadRows();
      onSaved();
    } catch (error) {
      const errorMessage = getApiErrorMessage(error, '地域修正保存失败。');
      setMessage(errorMessage);
      operation.update({ message: errorMessage, tone: 'error' });
    } finally {
      setSaving(false);
    }
  }

  const columns: Array<Column<OutboundRegionCorrection>> = [
    { key: 'outboundDate', title: '出库日期', type: 'date', width: 120 },
    { key: 'shopName', title: '店铺', minWidth: 150 },
    { key: 'warehouseName', title: '仓库', minWidth: 140 },
    { key: 'orderNo', title: '订单号', minWidth: 170 },
    { key: 'expressNo', title: '快递号', minWidth: 170 },
    { key: 'sourceSkuCode', title: '货品编号', minWidth: 140 },
    { key: 'region', title: '当前识别', minWidth: 190, render: currentRegionText },
    { key: 'status', title: '问题', width: 140, render: (row) => <StatusBadge label={statusLabel(row.status)} size="sm" status="warning" /> },
    { key: 'editRegion', title: '操作', width: 112, reorderable: false, render: (row) => <Button leadingIcon={<PencilLine aria-hidden size={15} />} onClick={(event) => { event.stopPropagation(); void selectRow(row); }} variant="ghost">修正</Button> }
  ];

  return (
    <DetailDrawer
      footerActions={selected ? [
        { key: 'back', label: '返回列表', disabled: saving, onClick: () => setSelected(null) },
        { key: 'save', label: '保存地域修正', disabled: !canSave, loading: saving, loadingLabel: '正在保存', onClick: () => void save(), variant: 'primary' }
      ] : [{ key: 'close', label: '关闭', onClick: onClose }]}
      layout="workspace"
      loading={loading && rows.length === 0}
      onClose={() => !saving && onClose()}
      open={open}
      status={rows.length > 0 ? 'pending' : 'active'}
      subtitle={`每一行独立统计；订单号、快递号相同不会自动合并${rows.length > 0 ? ` · ${rows.length} 行待处理` : ''}`}
      title="地域修正"
      width="xl"
    >
      <div className="region-correction">
        {message ? <FeedbackNotice tone="error">{message}</FeedbackNotice> : null}
        {selected ? (
          <div className="region-correction__editor">
            <FeedbackNotice title={selected.reason} tone="warning">
              来源：{selected.sourceFilename} · {selected.warehouseName}。当前地域为“{currentRegionText(selected)}”。
            </FeedbackNotice>
            <dl className="region-correction__evidence">
              <div><dt>订单号</dt><dd>{selected.orderNo || '未填写'}</dd></div>
              <div><dt>快递号</dt><dd>{selected.expressNo || '未填写'}</dd></div>
              <div><dt>货品</dt><dd>{selected.sourceProductName || selected.sourceSkuCode}</dd></div>
              <div><dt>数量</dt><dd>{selected.quantity.toLocaleString('zh-CN')}</dd></div>
            </dl>
            <div className="region-correction__fields">
              <FormField label="省份" required>
                <Select ariaLabel="选择修正省份" onValueChange={(value) => void loadCities(value)} options={provinces.map((option) => ({ label: option.name, value: option.code }))} placeholder="请选择省份" value={provinceCode} />
              </FormField>
              <FormField label="城市" required>
                <Select ariaLabel="选择修正城市" disabled={!provinceCode} onValueChange={(value) => void loadDistricts(value)} options={cities.map((option) => ({ label: option.name, value: option.code }))} placeholder="请选择城市" value={cityCode} />
              </FormField>
              <FormField hint={cityCode && districts.length === 0 ? '当前行政区数据没有更下一级，确认到城市即可。' : undefined} label="区县" required={districts.length > 0}>
                <Select ariaLabel="选择修正区县" disabled={!cityCode || districts.length === 0} onValueChange={setDistrictCode} options={districts.map((option) => ({ label: option.name, value: option.code }))} placeholder={districts.length === 0 ? '无需选择' : '请选择区县'} value={districtCode} />
              </FormField>
              <FormField hint="说明你依据哪份出库记录确认，便于后续追溯。" label="修正原因" required>
                <Input maxLength={500} onChange={(event) => setReason(event.target.value)} placeholder="例如：按原始出库表收件地域确认" value={reason} />
              </FormField>
            </div>
          </div>
        ) : loading ? <LoadingState description="正在读取当前筛选范围内需要补全的地域行。" label="地域待修正记录加载中" skeleton={{ rows: 6, variant: 'table' }} /> : rows.length === 0 ? (
          <EmptyState description="当前筛选范围与地域层级没有需要人工修正的行。" title="地域已经完整识别" />
        ) : (
          <DataTable columns={columns} emptyState={{ title: '没有待修正地域' }} preferenceKey={`sales-region.corrections.v2.${level}`} quickSearch rowKey="lineId" rows={rows} toolbar={{ densityToggle: true }} />
        )}
      </div>
    </DetailDrawer>
  );
}
