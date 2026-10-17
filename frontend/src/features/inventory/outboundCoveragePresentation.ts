import type { OutboundCoverageDay } from '../../api/services/outboundCoverage';

export const coverageReasonLabels:Record<string,string>={plan_missing:'应到范围未知',before_cutoff:'未到截止时间',source_pending:'来源处理中或状态异常',confirmation_missing:'存在待核验仓库',source_changed:'来源已变化，须重新核验',unexpected_warehouse:'应到范围外有出库记录'};
export function coverageReceiptLabel(row:OutboundCoverageDay['expected'][number]) {
  if(row.zeroActivityConfirmed)return '已确认零出库';
  if(row.observedState==='source_pending')return '来源尚未稳定';
  return row.lineCount>0?'已收到有效导入':'未收到有效导入，尚未确认零出库';
}
