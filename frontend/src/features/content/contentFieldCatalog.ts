export type ContentFieldGroup = 'content' | 'organic' | 'paid' | 'commerce' | 'quality';
export type ContentFieldContractStatus = 'supported' | 'permission_protected' | 'awaiting_sample_definition';
export type ContentFieldAggregation = 'identity' | 'sum' | 'ratio_of_sums' | 'latest' | 'not_additive';

export interface ContentFieldDefinition {
  key: string;
  label: string;
  group: ContentFieldGroup;
  status: ContentFieldContractStatus;
  aggregation: ContentFieldAggregation;
  source: string;
  emptyMeaning: string;
  description: string;
}

export const contentFieldGroupLabels: Record<ContentFieldGroup, string> = {
  content: '内容属性',
  organic: '自然表现',
  paid: '投放表现',
  commerce: '带货归因',
  quality: '数据质量'
};

/**
 * 内容字段的产品契约。这里描述的是系统当前能够诚实表达的字段，而不是平台宣传页上的能力。
 * 等待样表的字段不会进入表格或聚合，直到粒度、单位、分母和来源优先级全部确认。
 */
export const contentFieldCatalog: ContentFieldDefinition[] = [
  { key: 'title', label: '视频', group: 'content', status: 'supported', aggregation: 'identity', source: '已关联视频', emptyMeaning: '未命名视频', description: '视频标题与可追溯标识。' },
  { key: 'accountName', label: '账号 / 达人', group: 'content', status: 'supported', aggregation: 'identity', source: '已关联视频', emptyMeaning: '未关联', description: '发布账号与内容创作者。' },
  { key: 'productName', label: '产品', group: 'content', status: 'supported', aggregation: 'identity', source: '运营维护', emptyMeaning: '待关联', description: '每条已关联视频当前关联一个产品。' },
  { key: 'promotionScenes', label: '推广场景', group: 'content', status: 'supported', aggregation: 'not_additive', source: '运营维护', emptyMeaning: '未设置', description: '多选字段；分组小计不可直接相加。' },
  { key: 'labels', label: '数据标签', group: 'content', status: 'supported', aggregation: 'not_additive', source: '运营维护', emptyMeaning: '未设置', description: '多选字段；分组小计不可直接相加。' },
  { key: 'ownerName', label: '负责人', group: 'content', status: 'supported', aggregation: 'identity', source: '运营维护', emptyMeaning: '未分配', description: '当前内容运营负责人。' },
  { key: 'reviewStatus', label: '复核状态', group: 'content', status: 'supported', aggregation: 'latest', source: '运营维护', emptyMeaning: '待复核', description: '当前复盘与复核状态。' },
  { key: 'promotionStatus', label: '推广状态', group: 'content', status: 'supported', aggregation: 'latest', source: '运营维护', emptyMeaning: '待映射', description: '当前投流或自然流量状态。' },
  { key: 'publishedAt', label: '发布时间', group: 'content', status: 'supported', aggregation: 'identity', source: '内容来源', emptyMeaning: '未发布', description: '内容发布时间，不等同于指标观察日期。' },
  { key: 'views', label: '播放量', group: 'organic', status: 'supported', aggregation: 'sum', source: '内容表现事实', emptyMeaning: '不可用', description: '仅在来源覆盖确认后显示；不可用不等于 0。' },
  { key: 'likes', label: '点赞量', group: 'organic', status: 'supported', aggregation: 'sum', source: '内容表现事实', emptyMeaning: '不可用', description: '来源确认的点赞量。' },
  { key: 'comments', label: '评论量', group: 'organic', status: 'supported', aggregation: 'sum', source: '内容表现事实', emptyMeaning: '不可用', description: '来源确认的评论量。' },
  { key: 'shares', label: '分享量', group: 'organic', status: 'supported', aggregation: 'sum', source: '内容表现事实', emptyMeaning: '不可用', description: '来源确认的分享量。' },
  { key: 'completionRate', label: '完播率', group: 'organic', status: 'awaiting_sample_definition', aggregation: 'ratio_of_sums', source: '待样表确认', emptyMeaning: '尚未定义', description: '必须先确认完播人数、播放人数和观察窗口，不能简单平均平台比例。' },
  { key: 'threeSecondRetentionRate', label: '3 秒留存率', group: 'organic', status: 'awaiting_sample_definition', aggregation: 'ratio_of_sums', source: '待样表确认', emptyMeaning: '尚未定义', description: '等待样表确认分子、分母、单位与自然／投放口径。' },
  { key: 'averageWatchSeconds', label: '平均播放时长', group: 'organic', status: 'awaiting_sample_definition', aggregation: 'ratio_of_sums', source: '待样表确认', emptyMeaning: '尚未定义', description: '等待样表确认时长单位与加权分母。' },
  { key: 'adSpendCents', label: '投流消耗', group: 'paid', status: 'permission_protected', aggregation: 'sum', source: '投放事实', emptyMeaning: '不可用或无权限', description: '敏感字段；仅汇总已确认覆盖的投放数据。' },
  { key: 'paymentCents', label: '归因支付金额', group: 'commerce', status: 'permission_protected', aggregation: 'sum', source: '电商归因事实', emptyMeaning: '不可用或无权限', description: '敏感字段；平台归因支付，不等同于财务收入。' },
  { key: 'paymentRoi', label: '平台支付 ROI', group: 'commerce', status: 'permission_protected', aggregation: 'ratio_of_sums', source: '投放 + 电商归因', emptyMeaning: '不可计算或无权限', description: '归因支付金额 ÷ 投流消耗；消耗为 0 时保持不可计算。' },
  { key: 'sourceKinds', label: '数据来源', group: 'quality', status: 'supported', aggregation: 'not_additive', source: '来源映射', emptyMeaning: '待导入', description: '一条视频可对应多个来源；来源分组小计不可直接相加。' },
  { key: 'identityStatus', label: '身份映射', group: 'quality', status: 'supported', aggregation: 'latest', source: '来源映射', emptyMeaning: '未匹配', description: '外部视频标识与已关联视频的映射状态。' },
  { key: 'updatedAt', label: '最新更新', group: 'quality', status: 'supported', aggregation: 'latest', source: '导入记录', emptyMeaning: '待验证', description: '最近一次可验证的数据更新时间。' }
];

export const activeContentFieldCatalog = contentFieldCatalog.filter((field) => field.status !== 'awaiting_sample_definition');
export const pendingContentFieldCatalog = contentFieldCatalog.filter((field) => field.status === 'awaiting_sample_definition');

export function contentFieldSummary(group: ContentFieldGroup) {
  const fields = contentFieldCatalog.filter((field) => field.group === group);
  return {
    group,
    label: contentFieldGroupLabels[group],
    supported: fields.filter((field) => field.status !== 'awaiting_sample_definition').length,
    pending: fields.filter((field) => field.status === 'awaiting_sample_definition').length
  };
}
