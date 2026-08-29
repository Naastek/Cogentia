import type { StatusSemantic } from './tokens';

export const businessStatusMap: Record<string, StatusSemantic> = {
  已生效: 'active',
  已上市: 'active',
  成长期: 'active',
  成熟期: 'active',
  已上架: 'active',
  当前有效: 'active',
  启用: 'active',
  可售: 'active',
  管库存: 'active',
  成本必填: 'active',
  成本与价格已配置: 'active',
  可维护: 'active',
  导入成功: 'success',
  保存成功: 'success',
  校验通过: 'success',
  已保存: 'success',
  已核算: 'success',
  已生成快照: 'success',
  已更新: 'success',
  已确认: 'success',
  已确认映射: 'success',
  已连接: 'success',
  完整覆盖: 'success',
  手工可用: 'success',
  手工数据: 'success',
  matched: 'success',
  manual: 'success',
  待确认: 'pending',
  待确认映射: 'pending',
  待验证: 'pending',
  未配置: 'pending',
  尚未导入: 'pending',
  待发布: 'pending',
  待锁账: 'pending',
  待复核: 'warning',
  审核中: 'pending',
  校正中: 'pending',
  草稿: 'pending',
  打样中: 'pending',
  测试中: 'pending',
  准备上市: 'pending',
  试销期: 'pending',
  试销中: 'pending',
  小范围试销: 'pending',
  待生效: 'pending',
  待校正: 'pending',
  待维护: 'pending',
  未开始: 'pending',
  未维护: 'warning',
  延迟: 'warning',
  待更新: 'warning',
  部分覆盖: 'warning',
  暂无指标: 'warning',
  未匹配: 'warning',
  unmatched: 'warning',
  skipped: 'disabled',
  已维护: 'active',
  库存预警: 'warning',
  成本缺失: 'warning',
  接近底价: 'warning',
  暂停销售: 'warning',
  清货: 'warning',
  衰退期: 'warning',
  不可售: 'warning',
  不管库存: 'warning',
  成本可选: 'warning',
  低于底价: 'danger',
  金额异常: 'danger',
  异常: 'danger',
  导入失败: 'danger',
  数据冲突: 'danger',
  已锁账: 'locked',
  月结锁定: 'locked',
  历史只读: 'locked',
  停用: 'disabled',
  已撤销: 'disabled',
  归档: 'archived',
  已归档: 'archived',
  已失效: 'archived',
  已作废: 'archived',
  已下架: 'archived',
  已退市: 'archived',
  下架: 'archived'
};

const statusDisplayMap: Record<string, string> = {
  active: '启用',
  success: '成功',
  pending: '待处理',
  warning: '警告',
  danger: '风险',
  locked: '已锁定',
  disabled: '已停用',
  archived: '已归档',
  matched: '已匹配',
  manual: '手工录入',
  unmatched: '未匹配',
  skipped: '已跳过'
};

const semanticSet = new Set<StatusSemantic>([
  'active',
  'success',
  'pending',
  'warning',
  'danger',
  'locked',
  'disabled',
  'archived'
]);

export function resolveStatus(input: string): StatusSemantic {
  if (semanticSet.has(input as StatusSemantic)) {
    return input as StatusSemantic;
  }

  const semantic = businessStatusMap[input];
  if (semantic) {
    return semantic;
  }

  if (import.meta.env.DEV) {
    console.warn(`[design-system] Unknown status "${input}", falling back to disabled.`);
  }
  return 'disabled';
}

export function displayStatus(input: string): string {
  if (!input) {
    return '未知状态';
  }
  if (statusDisplayMap[input]) {
    return statusDisplayMap[input];
  }
  return /[A-Za-z]/.test(input) ? '未知状态' : input;
}
