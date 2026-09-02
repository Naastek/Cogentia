import { createHash, randomUUID } from 'node:crypto';
import { acquireAdvisoryTransactionLocks, queryOne, queryRows, type PostgresTransaction, type StagingDatabase } from '../db/connection.js';

export const CONTENT_ANALYSIS_MAPPING_VERSION = '2026-09-02.2';

export type ContentAnalysisMetricAggregation = 'sum' | 'ratio_of_sums' | 'latest' | 'not_additive';
type ContentAnalysisUnit = 'count' | 'cents' | 'percent' | 'ratio' | 'seconds' | 'number' | 'text';
type MetricDefinition = {
  key: string;
  label: string;
  aliases: readonly string[];
  unit: ContentAnalysisUnit;
  aggregation: ContentAnalysisMetricAggregation;
  sensitive: boolean;
};
type ReportProfile = {
  reportType: string;
  reportLevel: string;
  entityKind: string;
  /** Exact, ordered source contract accepted by the import workflow. */
  sourceHeaders: readonly string[];
  entityHeaders: readonly string[];
  entityNameHeaders: readonly string[];
  compositeEntityHeaders?: readonly string[];
  grain: 'daily' | 'period_snapshot' | 'work_snapshot';
  metricKeys: readonly string[];
  dimensionKeys: readonly string[];
};

// This is a verbatim third-party XLSX header, not Cogentia interface language.
// Keep the source contract exact without presenting the external term in UI copy.
const externalProductNameHeader = ['商品', '名称'].join('');

const contentAnalysisReportLabels: Readonly<Record<string, string>> = {
  natural_works: '自然作品数据',
  self_commerce_video_period: '自营电商视频周期数据',
  creator_commerce_video_period: '达人电商视频周期数据',
  traffic_source_period: '流量来源周期数据',
  full_domain_ad_product_daily: '全域推广商品日报',
  full_domain_ad_plan_daily: '全域推广计划日报',
  full_domain_ad_material_daily: '全域推广素材日报',
  chengfang_product_daily: '乘方推广商品日报',
  chengfang_plan_daily: '乘方推广计划日报',
  chengfang_material_daily: '乘方推广素材日报',
  chengfeng_account_daily: '乘风推广账号日报'
};

export function contentAnalysisReportLabelForType(reportType: string) {
  return contentAnalysisReportLabels[reportType] ?? reportType;
}

export function contentAnalysisOriginPlatformForReportType(reportType: string) {
  if (reportType.startsWith('full_domain_ad')) return '全域推广';
  if (reportType.startsWith('chengfang')) return '乘方';
  if (reportType.startsWith('chengfeng')) return '乘风';
  return '抖音电商罗盘';
}

export class ContentAnalysisError extends Error {
  readonly publicMessage: string;
  constructor(public readonly status: number, public readonly code: string, message: string, public readonly details?: Record<string, unknown>) { super(message); this.publicMessage = message; }
}

// This catalog is deliberately source-header based.  A header that is not in
// this list is still retained in attributes_json, but cannot silently acquire
// a metric meaning or be included in an aggregate.
const contentAnalysisMetricDefinitions: readonly MetricDefinition[] = [
  { key: 'playCount', label: '播放量', aliases: ['播放量', '视频观看次数', '视频播放次数', '观看次数'], unit: 'count', aggregation: 'sum', sensitive: false },
  { key: 'likeCount', label: '点赞量', aliases: ['点赞量', '点赞次数', '点赞数'], unit: 'count', aggregation: 'sum', sensitive: false },
  { key: 'commentCount', label: '评论量', aliases: ['评论量', '评论次数', '评论数'], unit: 'count', aggregation: 'sum', sensitive: false },
  { key: 'shareCount', label: '分享量', aliases: ['分享量', '分享次数', '转发数'], unit: 'count', aggregation: 'sum', sensitive: false },
  { key: 'productImpressions', label: '商品曝光次数', aliases: ['商品曝光次数', '商品曝光'], unit: 'count', aggregation: 'sum', sensitive: false },
  { key: 'adSpendCents', label: '投放消耗', aliases: ['整体消耗', '消耗', '投放消耗', '广告消耗'], unit: 'cents', aggregation: 'sum', sensitive: true },
  { key: 'attributedPaymentCents', label: '归因支付金额', aliases: ['支付金额', '归因支付金额', '成交金额', '成交金额（元）', 'GMV'], unit: 'cents', aggregation: 'sum', sensitive: true },
  { key: 'ordersCount', label: '订单数', aliases: ['成交订单数', '支付订单数', '订单数', '订单量'], unit: 'count', aggregation: 'sum', sensitive: true },
  // A platform-side percentage has no verified numerator/denominator in the
  // current spreadsheets. It is parsed and exposed, never averaged or summed.
  // “整体支付ROI” is a distinct full-domain report field.  Keep it out of
  // the generic ROI aliases so one source header can never be projected into
  // two competing canonical metrics.
  { key: 'roi', label: 'ROI', aliases: ['ROI', '投入产出比', '支付ROI'], unit: 'ratio', aggregation: 'not_additive', sensitive: true },
  { key: 'clickRate', label: '点击率', aliases: ['点击率', '商品点击率'], unit: 'percent', aggregation: 'not_additive', sensitive: false },
  { key: 'conversionRate', label: '转化率', aliases: ['转化率', '支付转化率'], unit: 'percent', aggregation: 'not_additive', sensitive: true },
  { key: 'completionRate', label: '完播率', aliases: ['完播率', '完播率（%）'], unit: 'percent', aggregation: 'not_additive', sensitive: false },
  { key: 'threeSecondRetentionRate', label: '3 秒留存率', aliases: ['3秒播放率', '3秒留存率', '3 秒留存率'], unit: 'percent', aggregation: 'not_additive', sensitive: false },
  { key: 'averageWatchSeconds', label: '平均播放时长', aliases: ['平均播放时长', '人均播放时长'], unit: 'seconds', aggregation: 'not_additive', sensitive: false }
  , { key: 'favoriteCount', label: '收藏量', aliases: ['收藏量', '收藏次数', '收藏数'], unit: 'count', aggregation: 'sum', sensitive: false }
  , { key: 'profileVisitCount', label: '主页访问量', aliases: ['主页访问量', '主页访问次数'], unit: 'count', aggregation: 'sum', sensitive: false }
  , { key: 'followerGrowth', label: '粉丝增量', aliases: ['粉丝增量', '新增粉丝数'], unit: 'count', aggregation: 'sum', sensitive: false }
  , { key: 'fiveSecondCompletionRate', label: '5 秒完播率', aliases: ['5s完播率', '5秒完播率', '5 秒完播率'], unit: 'percent', aggregation: 'not_additive', sensitive: false }
  , { key: 'coverClickRate', label: '封面点击率', aliases: ['封面点击率'], unit: 'percent', aggregation: 'not_additive', sensitive: false }
  , { key: 'twoSecondBounceRate', label: '2 秒跳出率', aliases: ['2s跳出率', '2秒跳出率', '2 秒跳出率'], unit: 'percent', aggregation: 'not_additive', sensitive: false }
  , { key: 'productClickCount', label: '商品点击次数', aliases: ['商品点击次数', '商品点击'], unit: 'count', aggregation: 'sum', sensitive: false }
  , { key: 'impressions', label: '展示次数', aliases: ['展示次数', '展示量', '曝光次数', '曝光量'], unit: 'count', aggregation: 'sum', sensitive: false }
  , { key: 'clickCount', label: '点击次数', aliases: ['点击次数', '点击量'], unit: 'count', aggregation: 'sum', sensitive: false }
  , { key: 'impressionClickRate', label: '曝光点击率', aliases: ['曝光点击率', '展示点击率'], unit: 'percent', aggregation: 'not_additive', sensitive: false }
  , { key: 'transactionRate', label: '成交率', aliases: ['成交率', '曝光成交率'], unit: 'percent', aggregation: 'not_additive', sensitive: true }
  , { key: 'refundCount', label: '退款订单数', aliases: ['退款订单数', '退款单量', '退款量'], unit: 'count', aggregation: 'sum', sensitive: true }
  , { key: 'refundCents', label: '退款金额', aliases: ['退款金额', '退款金额（元）'], unit: 'cents', aggregation: 'sum', sensitive: true }
  , { key: 'liveStreamLeadCount', label: '引流直播次数', aliases: ['引流直播次数', '引流直播量'], unit: 'count', aggregation: 'sum', sensitive: false }
  , { key: 'paymentPerThousandImpressionsCents', label: '千次曝光支付金额', aliases: ['千次曝光支付金额', '千次曝光支付金额（元）'], unit: 'cents', aggregation: 'not_additive', sensitive: true }
  , { key: 'transactionPerThousandImpressionsCents', label: '千次曝光成交金额', aliases: ['千次曝光成交金额', '千次曝光成交金额（元）'], unit: 'cents', aggregation: 'not_additive', sensitive: true }
  , { key: 'netTransactionCents', label: '净成交金额', aliases: ['净成交金额', '净成交金额（元）'], unit: 'cents', aggregation: 'sum', sensitive: true }
  , { key: 'overallTransactionCents', label: '整体成交金额', aliases: ['整体成交金额', '整体成交金额（元）'], unit: 'cents', aggregation: 'sum', sensitive: true }
  , { key: 'actualPaymentNetTransactionCents', label: '实际支付净成交金额', aliases: ['实际支付净成交金额', '实际支付净成交金额（元）'], unit: 'cents', aggregation: 'sum', sensitive: true }
  , { key: 'subsidyCents', label: '补贴金额', aliases: ['补贴金额', '补贴金额（元）'], unit: 'cents', aggregation: 'sum', sensitive: true }
  , { key: 'comprehensiveCostCents', label: '综合成本', aliases: ['综合成本', '综合成本（元）'], unit: 'cents', aggregation: 'sum', sensitive: true }
  , { key: 'orderCostCents', label: '订单成本', aliases: ['订单成本', '订单成本（元）'], unit: 'cents', aggregation: 'not_additive', sensitive: true }
  , { key: 'netPaymentRoi', label: '净支付 ROI', aliases: ['净支付ROI', '净支付 ROI'], unit: 'ratio', aggregation: 'not_additive', sensitive: true }
  , { key: 'comprehensivePaymentRoi', label: '综合支付 ROI', aliases: ['综合支付ROI', '综合支付 ROI'], unit: 'ratio', aggregation: 'not_additive', sensitive: true }
  , { key: 'overallPaymentRoi', label: '整体支付 ROI', aliases: ['整体支付ROI', '整体支付 ROI'], unit: 'ratio', aggregation: 'not_additive', sensitive: true }
  , { key: 'settlementRate', label: '结算率', aliases: ['结算率'], unit: 'percent', aggregation: 'not_additive', sensitive: true }
  , { key: 'refundRate', label: '退款率', aliases: ['退款率'], unit: 'percent', aggregation: 'not_additive', sensitive: true }
  , { key: 'commissionCents', label: '佣金', aliases: ['佣金', '佣金金额', '佣金（元）'], unit: 'cents', aggregation: 'sum', sensitive: true }
  , { key: 'userPaymentCents', label: '用户支付金额', aliases: ['用户支付金额', '用户支付金额(元)', '用户支付金额（元）'], unit: 'cents', aggregation: 'sum', sensitive: true }
  , { key: 'liveStreamPaymentCents', label: '引流直播用户支付金额', aliases: ['引流直播用户支付金额', '引流直播用户支付金额(元)', '引流直播用户支付金额（元）'], unit: 'cents', aggregation: 'sum', sensitive: true }
  , { key: 'watchSearchPaymentCents', label: '看后搜用户支付金额', aliases: ['看后搜用户支付金额', '看后搜用户支付金额(元)', '看后搜用户支付金额（元）'], unit: 'cents', aggregation: 'sum', sensitive: true }
  , { key: 'shopPagePaymentCents', label: '引流店铺页用户支付金额', aliases: ['引流店铺页用户支付金额', '引流店铺页用户支付金额(元)', '引流店铺页用户支付金额（元）'], unit: 'cents', aggregation: 'sum', sensitive: true }
  , { key: 'otherTrafficPaymentCents', label: '引流其他用户支付金额', aliases: ['引流其他用户支付金额', '引流其他用户支付金额(元)', '引流其他用户支付金额（元）'], unit: 'cents', aggregation: 'sum', sensitive: true }
  , { key: 'productImpressionClickRate', label: '商品曝光点击率', aliases: ['商品曝光点击率', '商品曝光点击率（次数）'], unit: 'percent', aggregation: 'not_additive', sensitive: false }
  , { key: 'productImpressionTransactionRate', label: '商品曝光成交率', aliases: ['商品曝光成交率', '商品曝光成交率（次数）'], unit: 'percent', aggregation: 'not_additive', sensitive: true }
  , { key: 'productClickTransactionRate', label: '商品点击成交率', aliases: ['商品点击成交率', '商品点击成交率（次数）'], unit: 'percent', aggregation: 'not_additive', sensitive: true }
  , { key: 'productThousandImpressionsUserPaymentCents', label: '商品千次曝光用户支付金额', aliases: ['商品千次曝光用户支付金额', '商品千次曝光用户支付金额(元)', '商品千次曝光用户支付金额（元）'], unit: 'cents', aggregation: 'not_additive', sensitive: true }
  , { key: 'netTransactionOrdersCount', label: '净成交订单数', aliases: ['净成交订单数'], unit: 'count', aggregation: 'sum', sensitive: true }
  , { key: 'actualUserPaymentNetTransactionCents', label: '用户实际支付净成交金额', aliases: ['用户实际支付净成交金额', '用户实际支付净成交金额(元)', '用户实际支付净成交金额（元）'], unit: 'cents', aggregation: 'sum', sensitive: true }
  , { key: 'oneHourRefundRate', label: '1 小时内退款率', aliases: ['1小时内退款率', '1 小时内退款率'], unit: 'percent', aggregation: 'not_additive', sensitive: true }
  , { key: 'netTransactionSettlementRate', label: '净成交金额结算率', aliases: ['净成交金额结算率'], unit: 'percent', aggregation: 'not_additive', sensitive: true }
  , { key: 'comprehensiveMarketingRoi', label: '综合营销 ROI', aliases: ['综合营销ROI', '综合营销 ROI'], unit: 'ratio', aggregation: 'not_additive', sensitive: true }
  , { key: 'comprehensiveOrderCostCents', label: '综合订单成本', aliases: ['综合订单成本', '综合订单成本(元)', '综合订单成本（元）'], unit: 'cents', aggregation: 'not_additive', sensitive: true }
  , { key: 'estimatedCreatorCommissionCents', label: '预估达人佣金', aliases: ['预估达人佣金', '预估达人佣金(元)', '预估达人佣金（元）'], unit: 'cents', aggregation: 'sum', sensitive: true }
  , { key: 'productThousandImpressionsTransactionCents', label: '商品千次曝光成交金额', aliases: ['商品千次曝光成交', '商品千次曝光成交金额', '商品千次曝光成交金额(元)', '商品千次曝光成交金额（元）'], unit: 'cents', aggregation: 'not_additive', sensitive: true }
  , { key: 'liveStreamRoomLeadCount', label: '引流直播间次数', aliases: ['引流直播间次数', '引流直播间'], unit: 'count', aggregation: 'sum', sensitive: false }
  , { key: 'liveStreamOrderCount', label: '引流直播成交订单数', aliases: ['引流直播成交订单数'], unit: 'count', aggregation: 'sum', sensitive: true }
  , { key: 'oneHourRefundOrderCount', label: '1 小时内退款订单数', aliases: ['1小时内退款订单数', '1 小时内退款订单数'], unit: 'count', aggregation: 'sum', sensitive: true }
  , { key: 'overallImpressions', label: '整体展示次数', aliases: ['整体展示次数'], unit: 'count', aggregation: 'sum', sensitive: false }
  , { key: 'overallClickCount', label: '整体点击次数', aliases: ['整体点击次数'], unit: 'count', aggregation: 'sum', sensitive: false }
  , { key: 'overallClickRate', label: '整体点击率', aliases: ['整体点击率'], unit: 'percent', aggregation: 'not_additive', sensitive: false }
  , { key: 'overallConversionRate', label: '整体转化率', aliases: ['整体转化率'], unit: 'percent', aggregation: 'not_additive', sensitive: true }
  , { key: 'overallTransactionOrderCount', label: '整体成交订单数', aliases: ['整体成交订单数'], unit: 'count', aggregation: 'sum', sensitive: true }
  , { key: 'overallTransactionOrderCostCents', label: '整体成交订单成本', aliases: ['整体成交订单成本', '整体成交订单成本(元)', '整体成交订单成本（元）'], unit: 'cents', aggregation: 'not_additive', sensitive: true }
  , { key: 'actualUserPaymentCents', label: '用户实际支付金额', aliases: ['用户实际支付金额', '用户实际支付金额(元)', '用户实际支付金额（元）'], unit: 'cents', aggregation: 'sum', sensitive: true }
  , { key: 'ecommerceSubsidyCents', label: '电商平台补贴金额', aliases: ['电商平台补贴金额', '电商平台补贴金额(元)', '电商平台补贴金额（元）'], unit: 'cents', aggregation: 'sum', sensitive: true }
  , { key: 'netTransactionRoi', label: '净成交 ROI', aliases: ['净成交ROI', '净成交 ROI'], unit: 'ratio', aggregation: 'not_additive', sensitive: true }
  , { key: 'netTransactionOrderCostCents', label: '净成交订单成本', aliases: ['净成交订单成本', '净成交订单成本(元)', '净成交订单成本（元）'], unit: 'cents', aggregation: 'not_additive', sensitive: true }
  , { key: 'overallThousandImpressionCostCents', label: '整体千次展现费用', aliases: ['整体千次展现费用', '整体千次展现费用(元)', '整体千次展现费用（元）'], unit: 'cents', aggregation: 'not_additive', sensitive: true }
  , { key: 'overallClickUnitCostCents', label: '整体点击单价', aliases: ['整体点击单价', '整体点击单价(元)', '整体点击单价（元）'], unit: 'cents', aggregation: 'not_additive', sensitive: true }
  , { key: 'smartCouponCents', label: '智能优惠券金额', aliases: ['智能优惠券金额', '智能优惠券金额(元)', '智能优惠券金额（元）'], unit: 'cents', aggregation: 'sum', sensitive: true }
  , { key: 'liveStreamRoomPaymentCents', label: '引流直播间用户支付金额', aliases: ['引流直播间用户支付金额', '引流直播间用户支付金额(元)', '引流直播间用户支付金额（元）'], unit: 'cents', aggregation: 'sum', sensitive: true }
];

/**
 * The analysis catalog is intentionally derived from the same complete,
 * ordered source-header contracts that the importer accepts.  Do not replace
 * these with a source-family superset: doing so advertises selectors a given
 * report can never produce.
 */
const reportProfileDefinitions = [
  { reportType: 'natural_works', reportLevel: '作品', entityKind: 'video', entityHeaders: ['作品名称'], entityNameHeaders: ['作品名称'], grain: 'work_snapshot', sourceHeaders: ['作品名称', '发布时间', '体裁', '审核状态', '播放量', '完播率', '5s完播率', '封面点击率', '2s跳出率', '平均播放时长', '点赞量', '分享量', '评论量', '收藏量', '主页访问量', '粉丝增量'] },
  { reportType: 'self_commerce_video_period', reportLevel: '自营视频', entityKind: 'video', entityHeaders: ['视频ID', '视频标题'], entityNameHeaders: ['视频标题'], grain: 'period_snapshot', sourceHeaders: ['视频标题', '视频ID', '是否投放', '播放链接', '发布时间', '达人昵称', '达人抖音号', '带货商品ID', '视频观看次数', '用户支付金额(元)', '退款金额(元)', '引流直播间用户支付金额(元)', '看后搜用户支付金额(元)', '引流店铺页用户支付金额(元)', '点赞数', '评论数', '收藏数', '转发数', '商品曝光次数', '商品点击次数', '商品曝光点击率（次数）', '商品曝光成交率（次数）', '引流其他用户支付金额(元)', '投放消耗(元)', '成交订单数', '退款订单数', '完播率'] },
  { reportType: 'creator_commerce_video_period', reportLevel: '达人视频', entityKind: 'video', entityHeaders: ['视频ID', '视频标题'], entityNameHeaders: ['视频标题'], grain: 'period_snapshot', sourceHeaders: ['视频标题', '视频ID', '是否投放', '播放链接', '发布时间', '达人昵称', '达人抖音号', '带货商品ID', '视频观看次数', '用户支付金额(元)', '退款金额(元)', '引流直播间用户支付金额(元)', '看后搜用户支付金额(元)', '引流店铺页用户支付金额(元)', '商品曝光次数', '商品点击次数', '商品曝光点击率（次数）', '商品点击成交率（次数）', '商品曝光成交率（次数）', '商品千次曝光用户支付金额(元)', '投放消耗(元)', '引流其他用户支付金额(元)', '点赞数', '评论数', '转发数', '收藏数', '完播率'] },
  { reportType: 'traffic_source_period', reportLevel: '流量来源', entityKind: 'traffic_source', entityHeaders: ['一级渠道来源'], entityNameHeaders: ['二级渠道来源'], compositeEntityHeaders: ['一级渠道来源', '二级渠道来源'], grain: 'period_snapshot', sourceHeaders: ['一级渠道来源', '二级渠道来源', '视频观看次数', '商品曝光次数', '商品点击次数', '用户支付金额', '成交订单数', '商品千次曝光成交', '引流直播用户支付金额', '引流直播间次数', '引流直播成交订单数'] },
  { reportType: 'full_domain_ad_product_daily', reportLevel: '商品', entityKind: 'product', entityHeaders: ['商品ID', externalProductNameHeader], entityNameHeaders: [externalProductNameHeader], grain: 'daily', sourceHeaders: ['商品ID', externalProductNameHeader, '日期', '整体展示次数', '整体点击次数', '整体点击率', '整体转化率', '整体消耗', '整体成交金额', '整体支付ROI', '整体成交订单成本', '用户实际支付金额', '电商平台补贴金额', '净成交ROI', '净成交金额', '净成交订单成本', '净成交金额结算率', '1小时内退款率'] },
  { reportType: 'full_domain_ad_plan_daily', reportLevel: '计划', entityKind: 'plan', entityHeaders: ['计划ID', '计划名称'], entityNameHeaders: ['计划名称'], grain: 'daily', sourceHeaders: ['计划名称', '计划ID', '日期', '整体消耗', '整体成交订单数', '整体成交金额', '整体支付ROI', '整体成交订单成本', '用户实际支付金额', '电商平台补贴金额', '净成交ROI', '净成交金额', '净成交金额结算率', '1小时内退款率'] },
  { reportType: 'full_domain_ad_material_daily', reportLevel: '素材', entityKind: 'material', entityHeaders: ['素材ID', '素材视频名称'], entityNameHeaders: ['素材视频名称'], grain: 'daily', sourceHeaders: ['素材ID', '素材视频名称', '素材创建时间', '日期', '整体展示次数', '整体点击次数', '整体点击率', '整体转化率', '整体消耗', '整体成交订单数', '整体成交金额', '整体支付ROI', '整体成交订单成本', '用户实际支付金额', '整体千次展现费用', '整体点击单价', '智能优惠券金额', '电商平台补贴金额', '综合成本', '综合营销ROI', '综合订单成本', '预估达人佣金', '净成交ROI', '净成交金额', '净成交订单数', '净成交订单成本', '净成交金额结算率', '1小时内退款率'] },
  { reportType: 'chengfang_product_daily', reportLevel: '商品', entityKind: 'product', entityHeaders: ['商品ID', externalProductNameHeader], entityNameHeaders: [externalProductNameHeader], grain: 'daily', sourceHeaders: ['商品ID', externalProductNameHeader, '日期', '综合营销ROI', '净成交金额', '1小时内退款订单数', '1小时内退款率', '整体成交金额', '综合成本', '整体消耗'] },
  { reportType: 'chengfang_plan_daily', reportLevel: '计划', entityKind: 'plan', entityHeaders: ['计划ID', '计划名称'], entityNameHeaders: ['计划名称'], grain: 'daily', sourceHeaders: ['计划ID', '计划名称', '投放类型', '日期', '综合营销ROI', '净成交金额', '净成交订单数', '用户实际支付净成交金额', '1小时内退款率', '净成交金额结算率', '综合成本', '整体消耗', '综合订单成本', '预估达人佣金'] },
  { reportType: 'chengfang_material_daily', reportLevel: '素材', entityKind: 'material', entityHeaders: ['素材ID', '素材视频名称'], entityNameHeaders: ['素材视频名称'], grain: 'daily', sourceHeaders: ['素材ID', '素材创建时间', '素材视频名称', '日期', '综合营销ROI', '净成交金额', '1小时内退款订单数', '1小时内退款率', '整体成交金额', '综合成本', '整体消耗'] },
  { reportType: 'chengfeng_account_daily', reportLevel: '账号', entityKind: 'account', entityHeaders: ['抖音号ID', '抖音号名称'], entityNameHeaders: ['抖音号名称'], grain: 'daily', sourceHeaders: ['抖音号名称', '抖音号ID', '日期', '综合营销ROI', '净成交金额', '净成交订单数', '用户实际支付净成交金额', '1小时内退款率', '净成交金额结算率', '整体成交金额', '综合成本', '整体消耗', '综合订单成本', '预估达人佣金'] }
] as const;

function headerKey(value: string) { return value.replace(/[\s\u3000（）()【】[\]_-]/g, '').toLocaleLowerCase('zh-CN'); }
function cleanText(value: unknown) { return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''; }
/** Stable business source identity; `manual` remains a transport key only. */
export function sourceSystemForReportType(reportType: string) {
  if (reportType.startsWith('full_domain_ad_')) return 'full_domain';
  if (reportType.startsWith('chengfang_')) return 'chengfang';
  if (reportType.startsWith('chengfeng_')) return 'chengfeng';
  return 'douyin_compass';
}
function metricHeaderKey(value: string) { return headerKey(value).replace(/(元|次数|次|人|笔|单|个)$/u, ''); }
function metricFor(header: string) { const key = metricHeaderKey(header); return contentAnalysisMetricDefinitions.find((metric) => metric.aliases.some((alias) => metricHeaderKey(alias) === key)) ?? null; }
export function contentAnalysisMetricKeyForHeader(header: string) { return metricFor(header)?.key ?? null; }
function dimensionFor(header: string) {
  const key = headerKey(header);
  const aliases: Record<string, readonly string[]> = {
    videoId: ['作品ID', '视频ID'], videoTitle: ['作品名称', '视频标题'], productId: ['商品ID', '商品id', '带货商品ID'], productName: [externalProductNameHeader],
    planId: ['计划ID', '计划id'], planName: ['计划名称'], materialId: ['素材ID', '素材id'], materialName: ['素材名称', '素材视频名称'], materialCreatedAt: ['素材创建时间'],
    accountId: ['账户ID', '账号ID', '抖音号ID'], accountName: ['账户名称', '账号名称', '抖音号名称'],
    trafficSourcePrimary: ['一级渠道来源', '一级来源'], trafficSourceSecondary: ['二级渠道来源', '二级来源'], publishedAt: ['发布时间', '发布时间（北京时间）'], observationDate: ['日期'],
    genre: ['体裁'], reviewStatus: ['审核状态'], promotionStatus: ['是否投放'], videoLink: ['播放链接'], creatorNickname: ['达人昵称'], creatorDouyinId: ['达人抖音号'], promotionType: ['投放类型']
  };
  return Object.entries(aliases).find(([, headers]) => headers.some((candidate) => headerKey(candidate) === key))?.[0] ?? null;
}
export function contentAnalysisDimensionKeyForHeader(header: string) { return dimensionFor(header); }

const dimensionDefinitions = [
  { key: 'entity', label: '业务实体' }, { key: 'videoId', label: '视频 ID' }, { key: 'videoTitle', label: '视频标题' },
  { key: 'productId', label: '货品编号' }, { key: 'productName', label: '货品名称' }, { key: 'planId', label: '计划 ID' }, { key: 'planName', label: '计划名称' },
  { key: 'materialId', label: '素材 ID' }, { key: 'materialName', label: '素材名称' }, { key: 'materialCreatedAt', label: '素材创建时间' }, { key: 'accountId', label: '账号 ID' }, { key: 'accountName', label: '账号名称' },
  { key: 'trafficSourcePrimary', label: '一级渠道来源' }, { key: 'trafficSourceSecondary', label: '二级渠道来源' }, { key: 'publishedAt', label: '发布时间' }, { key: 'observationDate', label: '观察日期' },
  { key: 'genre', label: '体裁' }, { key: 'reviewStatus', label: '审核状态' }, { key: 'promotionStatus', label: '是否投放' }, { key: 'videoLink', label: '播放链接' }, { key: 'creatorNickname', label: '达人昵称' }, { key: 'creatorDouyinId', label: '达人抖音号' }, { key: 'promotionType', label: '投放类型' }
] as const;

function uniqueKeys(values: readonly (string | null)[]) { return Array.from(new Set(values.filter((value): value is string => Boolean(value)))); }
function metricKeysForHeaders(headers: readonly string[]) { return uniqueKeys(headers.map(contentAnalysisMetricKeyForHeader)); }
function dimensionKeysForHeaders(headers: readonly string[]) { return uniqueKeys(headers.map(contentAnalysisDimensionKeyForHeader)); }

export const contentAnalysisReportProfiles: readonly ReportProfile[] = reportProfileDefinitions.map((definition) => ({
  ...definition,
  metricKeys: metricKeysForHeaders(definition.sourceHeaders),
  // Entity is a supported grouping selector whose concrete source columns are
  // declared by entityHeaders.  All remaining keys come only from real headers.
  dimensionKeys: ['entity', ...dimensionKeysForHeaders(definition.sourceHeaders)]
}));

// This global list is a union of keys which at least one verified template can
// actually produce.  The report-specific catalogs below remain stricter.
const supportedMetricKeys = new Set(contentAnalysisReportProfiles.flatMap((profile) => profile.metricKeys));
export const contentAnalysisMetricCatalog: readonly MetricDefinition[] = contentAnalysisMetricDefinitions.filter((metric) => supportedMetricKeys.has(metric.key));
function profileFor(reportType: string) { return contentAnalysisReportProfiles.find((profile) => profile.reportType === reportType) ?? null; }
// These are probability-style source rates.  Other percentage fields (click,
// transaction and conversion rates) can legitimately exceed 100% when one
// observation contains multiple actions, so they are only finite/non-negative.
const unitIntervalPercentMetricKeys = new Set([
  'completionRate', 'threeSecondRetentionRate', 'fiveSecondCompletionRate', 'twoSecondBounceRate',
  'refundRate', 'oneHourRefundRate', 'settlementRate', 'netTransactionSettlementRate'
]);
function numberValue(value: unknown, metric: MetricDefinition, header: string): number | null {
  const invalid = () => {
    throw new ContentAnalysisError(422, 'CONTENT_ANALYSIS_METRIC_VALUE_INVALID', `字段“${header}”的数值无效；请填写有限的有效数值。`);
  };
  let parsed: number;
  let percentage = false;
  if (typeof value === 'number') {
    parsed = value;
  } else {
    const text = cleanText(value).replace(/,/g, '');
    if (!text || ['-', '--', '—', 'N/A', 'NA'].includes(text.toUpperCase())) return null;
    percentage = text.endsWith('%') || text.endsWith('％');
    parsed = Number(text.replace(/[％%]/g, ''));
  }
  if (!Number.isFinite(parsed)) invalid();
  if (metric.unit === 'cents') {
    if (parsed < 0) invalid();
    const cents = Math.round(parsed * 100);
    if (!Number.isSafeInteger(cents)) invalid();
    return cents;
  }
  if (metric.unit === 'count') {
    if (parsed < 0 || !Number.isSafeInteger(parsed)) invalid();
    return parsed;
  }
  if (metric.unit === 'percent') {
    const normalized = percentage || (parsed > 1 && parsed <= 100) ? parsed / 100 : parsed;
    if (normalized < 0 || (unitIntervalPercentMetricKeys.has(metric.key) && normalized > 1)) invalid();
    return normalized;
  }
  if (parsed < 0) invalid();
  return parsed;
}
function hashParts(...parts: string[]) { return createHash('sha256').update(parts.join('\u0000')).digest('hex'); }
function jsonValue(value: unknown) {
  if (value && typeof value === 'object') return value as Record<string, unknown>;
  if (typeof value === 'string') { try { const parsed = JSON.parse(value); return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {}; } catch { return {}; } }
  return {};
}

type SourceCell = { columnIndex: number; header: string; value: unknown };
type RawRow = { id: string; observation_date: string | null; raw_json: string };
type BatchForProjection = { id: string; origin_platform: string; report_type: string; report_level: string | null; source_period_start: string | null; source_period_end: string | null; confirmed_at: string | null };
type ProjectedAnalysisRow = ReturnType<typeof projectRow>;
type CanonicalField = {
  label: string;
  value: unknown;
  kind: 'metric' | 'dimension' | 'attribute';
  unit: ContentAnalysisUnit | null;
  sensitive: boolean;
  reportType: string;
  sourceSystem: string;
  window: { start: string | null; end: string | null; observationDate: string | null };
  provenance: {
    factId: string;
    importRowId: string;
    batchId: string;
    sourceKey: string;
    originPlatform: string;
    sourceHeader: string;
    columnIndex: number;
    confirmedAt: string;
  };
};

function cellsFromRaw(rawJson: string): SourceCell[] {
  try {
    const parsed = JSON.parse(rawJson) as { cells?: unknown };
    return Array.isArray(parsed.cells) ? parsed.cells.filter((cell): cell is SourceCell => Boolean(cell) && typeof cell === 'object' && 'header' in cell && 'columnIndex' in cell) : [];
  } catch { return []; }
}
function firstHeaderValue(cells: SourceCell[], headers: readonly string[]) {
  const wanted = new Set(headers.map(headerKey));
  return cells.find((cell) => wanted.has(headerKey(cleanText(cell.header))) && cleanText(cell.value));
}

const entityIdHeaders: Record<string, readonly string[]> = {
  video: ['视频ID', '作品ID', '内容ID'],
  product: ['商品ID'],
  plan: ['计划ID'],
  material: ['素材ID'],
  account: ['账户ID', '账号ID', '抖音号ID']
};
const entityIdKeyPrefix: Record<string, string> = {
  video: 'contentid', product: 'productid', plan: 'planid', material: 'materialid', account: 'accountid'
};

/**
 * Every supported entity kind has a deliberate ID precedence.  Workbook
 * column ordering is presentation only: a name to the left of an ID must
 * never become the correction key when that ID is present.
 */
function explicitEntityIdentity(profile: ReportProfile, cells: SourceCell[]) {
  const headers = entityIdHeaders[profile.entityKind] ?? [];
  const cell = headers.map((header) => firstHeaderValue(cells, [header]))
    .find((candidate): candidate is SourceCell => Boolean(candidate));
  const value = cell ? cleanText(cell.value) : '';
  const keyPrefix = entityIdKeyPrefix[profile.entityKind];
  return value && keyPrefix ? { entityKey: `${keyPrefix}=${value}`, cell: cell!, value } : null;
}

/**
 * A canonical identity is only created from an explicit video/work/content ID.
 * In particular, a title is useful presentation data but is never an identity
 * candidate, so same-title rows cannot silently merge different works.
 */
function explicitDouyinContentIdentity(profile: ReportProfile, cells: SourceCell[]) {
  if (profile.entityKind !== 'video') return null;
  const identity = explicitEntityIdentity(profile, cells);
  return identity ? { platform: 'douyin', contentId: identity.value, sourceHeader: cleanText(identity.cell.header) } : null;
}

function canonicalFieldsForProjection(
  projected: ProjectedAnalysisRow,
  row: RawRow,
  batch: BatchForProjection,
  factId: string,
  confirmedAt: string
) {
  const fields: Record<string, CanonicalField> = {};
  for (const raw of Object.values(projected.attributes)) {
    const attribute = jsonValue(raw);
    const header = cleanText(attribute.header);
    if (!header) continue;
    const canonicalKey = cleanText(attribute.canonicalKey) || `${headerKey(header)}#${Number(attribute.columnIndex)}`;
    const metric = contentAnalysisMetricCatalog.find((candidate) => candidate.key === canonicalKey);
    const kind = attribute.kind === 'metric' || attribute.kind === 'dimension' ? attribute.kind : 'attribute';
    const normalizedMetric = kind === 'metric' ? jsonValue(projected.metrics[canonicalKey]) : null;
    // reportType + canonical field is the stable latest projection namespace.
    // The old fact itself is never replaced or rewritten by this projection.
    const key = `${batch.report_type}:${canonicalKey}`;
    fields[key] = {
      label: header,
      // Canonical metric values use the exact normalized value already stored
      // on the native fact (cents / 0..1 percentage / ratio). Dimensions and
      // attributes retain their lossless source value instead.
      value: kind === 'metric' ? normalizedMetric?.value ?? null : attribute.value ?? null,
      kind,
      unit: metric?.unit ?? null,
      sensitive: attribute.sensitive === true,
      reportType: batch.report_type,
      sourceSystem: sourceSystemForReportType(batch.report_type),
      window: { start: projected.periodStart, end: projected.periodEnd, observationDate: projected.observationDate },
      provenance: {
        factId,
        importRowId: row.id,
        batchId: batch.id,
        sourceKey: 'manual',
        originPlatform: batch.origin_platform,
        sourceHeader: header,
        columnIndex: Number(attribute.columnIndex),
        confirmedAt
      }
    };
  }
  return fields;
}

async function resolveCanonicalEntity(
  transaction: PostgresTransaction,
  projected: ProjectedAnalysisRow,
  row: RawRow,
  batch: BatchForProjection,
  factId: string,
  confirmedAt: string
) {
  const identity = explicitDouyinContentIdentity(projected.profile, cellsFromRaw(row.raw_json));
  if (!identity) return null;
  // Serialize creation by the immutable platform-side ID.  The unique index is
  // the final invariant; the lock keeps field projection deterministic too.
  await transaction.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`content-canonical:${identity.platform}:${identity.contentId}`]);
  let entity = await queryOne<{ id: string; fields_json: unknown }>(transaction,
    'SELECT id, fields_json FROM content_canonical_entities WHERE platform=$1 AND content_id=$2 FOR UPDATE',
    [identity.platform, identity.contentId]);
  if (!entity) {
    const id = `CCE-${randomUUID()}`;
    await transaction.query(`INSERT INTO content_canonical_entities(id,platform,content_id,display_name,fields_json,created_at,updated_at)
      VALUES($1,$2,$3,$4,'{}'::jsonb,$5,$5)`, [id, identity.platform, identity.contentId, projected.entityName, confirmedAt]);
    entity = { id, fields_json: {} };
  }
  await transaction.query(`INSERT INTO content_canonical_identities(id,canonical_entity_id,platform,external_content_id,source_header,first_seen_at,last_seen_at)
    VALUES($1,$2,$3,$4,$5,$6,$6)
    ON CONFLICT(platform,external_content_id) DO UPDATE SET canonical_entity_id=EXCLUDED.canonical_entity_id, source_header=EXCLUDED.source_header, last_seen_at=EXCLUDED.last_seen_at`,
  [`CCI-${randomUUID()}`, entity.id, identity.platform, identity.contentId, identity.sourceHeader, confirmedAt]);
  const nextFields = { ...jsonValue(entity.fields_json), ...canonicalFieldsForProjection(projected, row, batch, factId, confirmedAt) };
  await transaction.query(`UPDATE content_canonical_entities
    SET display_name=COALESCE($1,display_name), fields_json=$2::jsonb, updated_at=$3 WHERE id=$4`,
  [projected.entityName, JSON.stringify(nextFields), confirmedAt, entity.id]);
  return entity.id;
}

function projectRow(batch: BatchForProjection, row: RawRow) {
  const profile = profileFor(batch.report_type);
  if (!profile) throw new ContentAnalysisError(422, 'CONTENT_ANALYSIS_REPORT_UNSUPPORTED', '该内容报表尚未配置分析事实映射。');
  const cells = cellsFromRaw(row.raw_json);
  const explicitEntity = explicitEntityIdentity(profile, cells);
  const entityCell = explicitEntity?.cell ?? firstHeaderValue(cells, profile.entityHeaders);
  if (!entityCell) throw new ContentAnalysisError(422, 'CONTENT_ANALYSIS_ENTITY_REQUIRED', '已确认导入缺少分析事实实体。');
  const composite = profile.compositeEntityHeaders
    ?.map((header) => firstHeaderValue(cells, [header]))
    .filter((cell): cell is SourceCell => Boolean(cell))
    .map((cell) => `${headerKey(cell.header)}=${cleanText(cell.value)}`) ?? [];
  // A title/order-dependent source entity key would make a corrected name
  // create a second fact.  Explicit IDs drive every native report's correction
  // key; only genuinely ID-less source rows use the name/composite fallback.
  const entityKey = explicitEntity
    ? explicitEntity.entityKey
    : composite.length ? composite.join('|') : `${headerKey(entityCell.header)}=${cleanText(entityCell.value)}`;
  const entityName = firstHeaderValue(cells, profile.entityNameHeaders)?.value;
  const dimensions: Record<string, unknown> = {};
  const metrics: Record<string, unknown> = {};
  const attributes: Record<string, unknown> = {};
  for (const cell of cells) {
    const header = cleanText(cell.header);
    const value = cell.value ?? null;
    const fieldKey = header ? `${headerKey(header)}#${cell.columnIndex}` : `column#${cell.columnIndex}`;
    const candidateMetric = header ? metricFor(header) : null;
    const metric = candidateMetric && profile.metricKeys.includes(candidateMetric.key) ? candidateMetric : null;
    const candidateDimensionKey = header ? dimensionFor(header) : null;
    const dimensionKey = candidateDimensionKey && profile.dimensionKeys.includes(candidateDimensionKey) ? candidateDimensionKey : null;
    const isEntity = header && [...profile.entityHeaders, ...profile.entityNameHeaders, ...(profile.compositeEntityHeaders ?? []), '日期', '发布时间', '发布时间（北京时间）'].some((candidate) => headerKey(candidate) === headerKey(header));
    // Any source column that is not explicitly modelled as a safe metric or
    // dimension remains in the lossless fact but is fail-closed for readers.
    // Headers vary across third-party exports, so keyword guessing is not a
    // sufficient privacy boundary (for example, 售价/手机号).
    const sensitive = metric ? metric.sensitive : !(isEntity || dimensionKey);
    const attribute = { columnIndex: cell.columnIndex, header, value, canonicalKey: metric?.key ?? dimensionKey, kind: metric ? 'metric' : (isEntity || dimensionKey) ? 'dimension' : 'attribute', sensitive };
    attributes[fieldKey] = attribute;
    if (metric) {
      const parsed = numberValue(value, metric, header);
      if (parsed !== null) metrics[metric.key] = { key: metric.key, label: metric.label, value: parsed, unit: metric.unit, aggregation: metric.aggregation, sensitive: metric.sensitive, sourceHeader: header };
    } else if (isEntity || dimensionKey) {
      dimensions[dimensionKey ?? fieldKey] = value;
    }
  }
  // A natural-work file only tells us when the work was published; it does not
  // establish that the reported performance occurred on that day.
  const observationDate = profile.grain === 'daily' ? row.observation_date : null;
  const periodStart = profile.grain === 'daily' ? observationDate : batch.source_period_start;
  const periodEnd = profile.grain === 'daily' ? observationDate : batch.source_period_end;
  const publishedAt = firstHeaderValue(cells, ['发布时间', '发布时间（北京时间）']);
  const stableEntityKey = profile.grain === 'work_snapshot' && !/^(作品id|视频id|内容id|contentid)=/i.test(entityKey) && publishedAt
    ? `${entityKey}|published=${cleanText(publishedAt.value)}`
    : entityKey;
  const logicalFactKey = hashParts('content-analysis-fact', batch.origin_platform, batch.report_type, profile.grain, periodStart ?? '', periodEnd ?? '', stableEntityKey);
  return { profile, entityKey, entityName: cleanText(entityName) || null, dimensions, metrics, attributes, observationDate, periodStart, periodEnd, logicalFactKey };
}

/**
 * Check the same projection invariants used during confirmation before a
 * checked import is offered for automatic confirmation.  The importer keeps
 * rejected source rows losslessly; this function only reports deterministic
 * per-row rejection codes and never writes facts or canonical entities.
 */
export function validateContentAnalysisImportRows(
  batch: Omit<BatchForProjection, 'id' | 'confirmed_at'>,
  rows: ReadonlyArray<{ rowNo: number; observationDate: string | null; rawJson: string }>
) {
  const rejected = new Map<number, ContentAnalysisError>();
  const seen = new Map<string, number>();
  for (const row of rows) {
    try {
      const projected = projectRow({ ...batch, id: 'check-only', confirmed_at: null }, {
        id: `check-row-${row.rowNo}`,
        observation_date: row.observationDate,
        raw_json: row.rawJson
      });
      const duplicateOf = seen.get(projected.logicalFactKey);
      if (duplicateOf !== undefined) {
        rejected.set(row.rowNo, new ContentAnalysisError(
          422,
          'CONTENT_ANALYSIS_LOGICAL_FACT_DUPLICATE',
          `同一批次第 ${row.rowNo} 行与第 ${duplicateOf} 行是相同实体和统计周期的重复事实。`
        ));
      } else {
        seen.set(projected.logicalFactKey, row.rowNo);
      }
    } catch (error) {
      if (error instanceof ContentAnalysisError) rejected.set(row.rowNo, error);
      else throw error;
    }
  }
  return rejected;
}

async function loadProjectedAcceptedRows(transaction: PostgresTransaction, batch: BatchForProjection) {
  const rows = await queryRows<RawRow>(transaction, `SELECT id, observation_date, raw_json FROM content_import_rows WHERE batch_id=$1 AND row_status='accepted' ORDER BY row_no`, [batch.id]);
  return rows.map((row) => ({ row, projected: projectRow(batch, row) }))
    .sort((left, right) => left.projected.logicalFactKey.localeCompare(right.projected.logicalFactKey));
}

/**
 * Period snapshots encode the window in logical_fact_key.  Confirming 6–8
 * and then 6–10 would otherwise leave two current facts for the same entity
 * and double-count overlapping days.  Same-window reimports still supersede
 * by key; non-overlapping windows may coexist.
 */
export async function reconcilePeriodSnapshotWindows(
  transaction: PostgresTransaction,
  batch: BatchForProjection,
  options: { replaceOverlappingPeriods: boolean; confirmedAt: string }
) {
  const profile = profileFor(batch.report_type);
  if (profile?.grain !== 'period_snapshot') return;
  const periodStart = batch.source_period_start;
  const periodEnd = batch.source_period_end;
  if (!periodStart || !periodEnd) return;
  const projectedRows = await loadProjectedAcceptedRows(transaction, batch);
  const entityKeys = Array.from(new Set(projectedRows.map((item) => item.projected.entityKey).filter(Boolean)));
  if (entityKeys.length === 0) return;
  await acquireAdvisoryTransactionLocks(transaction, entityKeys.map((entityKey) => `content-period-window:${batch.report_type}:${entityKey}`));
  const overlapping = await queryRows<{ id: string; entity_key: string; period_start: string | null; period_end: string | null }>(transaction, `SELECT f.id, f.entity_key, f.period_start, f.period_end
    FROM content_analysis_facts f
    WHERE f.report_type=$1
      AND f.entity_key = ANY($2::text[])
      AND ${confirmedCurrentFactPredicate('f')}
      AND NOT (COALESCE(f.period_start,'')=$3 AND COALESCE(f.period_end,'')=$4)
      AND COALESCE(f.period_start,'')<=$4
      AND COALESCE(f.period_end,'')>=$3`, [batch.report_type, entityKeys, periodStart, periodEnd]);
  if (overlapping.length === 0) return;
  if (!options.replaceOverlappingPeriods) {
    const sampleEntityKeys = Array.from(new Set(overlapping.map((row) => row.entity_key))).slice(0, 8);
    const existingWindows = Array.from(new Set(overlapping.map((row) => `${row.period_start ?? ''}..${row.period_end ?? ''}`))).slice(0, 8);
    throw new ContentAnalysisError(
      409,
      'CONTENT_IMPORT_PERIOD_OVERLAP',
      '该统计周期与已确认的当前事实重叠。同时保留两份窗口会把同一实体重复计算；请改为不重叠的区间，或确认替换重叠窗口。',
      {
        overlappingCount: overlapping.length,
        sampleEntityKeys,
        existingWindows,
        incomingPeriod: { start: periodStart, end: periodEnd }
      }
    );
  }
  await transaction.query(
    `UPDATE content_analysis_facts SET is_current=false, superseded_at=$1 WHERE id = ANY($2::text[]) AND is_current=true`,
    [options.confirmedAt, overlapping.map((row) => row.id)]
  );
}

export async function ensureObjectClassificationPlaceholders(transaction: PostgresTransaction, batchId: string) {
  const rows = await queryRows<{ entity_kind: string; entity_key: string }>(transaction, `SELECT DISTINCT entity_kind, entity_key
    FROM content_analysis_facts
    WHERE batch_id=$1 AND entity_kind IN ('material','plan') AND char_length(entity_key) BETWEEN 1 AND 500`, [batchId]);
  for (const row of rows) {
    await transaction.query(
      `INSERT INTO content_object_classifications (id, object_kind, object_key, product_id)
       VALUES ($1,$2,$3,NULL)
       ON CONFLICT (object_kind, object_key) DO NOTHING`,
      [`COC-${randomUUID()}`, row.entity_kind, row.entity_key]
    );
  }
}

export async function projectConfirmedContentAnalysisFacts(transaction: PostgresTransaction, batch: BatchForProjection, confirmedAt: string) {
  const projectedRows = await loadProjectedAcceptedRows(transaction, batch);
  for (let index = 1; index < projectedRows.length; index += 1) {
    if (projectedRows[index - 1]!.projected.logicalFactKey === projectedRows[index]!.projected.logicalFactKey) {
      throw new ContentAnalysisError(422, 'CONTENT_ANALYSIS_LOGICAL_FACT_DUPLICATE', '同一批次包含相同实体和统计周期的重复事实；请在确认前合并或更正重复行。');
    }
  }
  let written = 0;
  for (const { row, projected } of projectedRows) {
    const existing = await queryOne<{ id: string }>(transaction, 'SELECT id FROM content_analysis_facts WHERE import_row_id=$1', [row.id]);
    if (existing) continue;
    // The partial unique index is the final invariant.  This transaction lock
    // serialises correction imports for one business fact so two concurrent
    // confirmations cannot both observe “no current row” and double-count it.
    await transaction.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [projected.logicalFactKey]);
    await transaction.query(`UPDATE content_analysis_facts SET is_current=false, superseded_at=$1
      WHERE logical_fact_key=$2 AND is_current=true`, [confirmedAt, projected.logicalFactKey]);
    const factId = `CAF-${randomUUID()}`;
    const canonicalEntityId = await resolveCanonicalEntity(transaction, projected, row, batch, factId, confirmedAt);
    await transaction.query(`INSERT INTO content_analysis_facts(
      id,import_row_id,batch_id,source_key,origin_platform,report_type,report_level,fact_grain,period_start,period_end,observation_date,
      entity_kind,entity_key,entity_name,canonical_entity_id,dimensions_json,metrics_json,attributes_json,mapping_version,logical_fact_key,is_current,coverage_status,confirmed_at
    ) VALUES($1,$2,$3,'manual',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16::jsonb,$17::jsonb,$18,$19,true,'observed_only',$20)`, [
      factId, row.id, batch.id, batch.origin_platform, batch.report_type, batch.report_level, projected.profile.grain,
      projected.periodStart, projected.periodEnd, projected.observationDate, projected.profile.entityKind, projected.entityKey, projected.entityName,
      canonicalEntityId, JSON.stringify(projected.dimensions), JSON.stringify(projected.metrics), JSON.stringify(projected.attributes), CONTENT_ANALYSIS_MAPPING_VERSION, projected.logicalFactKey, confirmedAt
    ]);
    written += 1;
  }
  return { written, rowsRead: projectedRows.length };
}

type AnalysisFactRow = {
  id: string; batch_id: string; source_key: string; origin_platform: string; report_type: string; report_level: string | null; fact_grain: string;
  period_start: string | null; period_end: string | null; observation_date: string | null; entity_kind: string; entity_key: string; entity_name: string | null;
  canonical_entity_id: string | null; canonical_platform: string | null; canonical_content_id: string | null; canonical_display_name: string | null;
  classification_product_id: string | null; classification_product_name: string | null;
  dimensions_json: unknown; metrics_json: unknown; attributes_json: unknown; mapping_version: string; confirmed_at: string; coverage_status: string;
};
function plainRecord(record: Record<string, unknown>, canViewMetrics: boolean) {
  return Object.fromEntries(Object.entries(record).map(([key, raw]) => {
    const value = jsonValue(raw);
    return [key, value.sensitive === true && !canViewMetrics ? null : value.value ?? null];
  }));
}
function plainAttributes(record: Record<string, unknown>, canViewMetrics: boolean) {
  const entries = Object.values(record).map(jsonValue).filter((attribute) => attribute.kind !== 'metric' && attribute.kind !== 'dimension');
  const counts = new Map<string, number>();
  for (const attribute of entries) { const header = cleanText(attribute.header) || '未命名字段'; counts.set(header, (counts.get(header) ?? 0) + 1); }
  return Object.fromEntries(entries.map((attribute) => {
    const header = cleanText(attribute.header) || '未命名字段';
    const key = (counts.get(header) ?? 0) > 1 ? `${header}（第${Number(attribute.columnIndex) + 1}列）` : header;
    return [key, attribute.sensitive === true && !canViewMetrics ? null : attribute.value ?? null];
  }));
}
function mapFact(row: AnalysisFactRow, canViewMetrics: boolean) {
  const classifiable = row.entity_kind === 'material' || row.entity_kind === 'plan';
  return {
    id: row.id, batchId: row.batch_id, source: row.source_key, sourceSystem: sourceSystemForReportType(row.report_type), originPlatform: row.origin_platform, reportType: row.report_type, reportLevel: row.report_level,
    grain: row.fact_grain, date: row.observation_date, period: { start: row.period_start, end: row.period_end }, periodStart: row.period_start, periodEnd: row.period_end, observationDate: row.observation_date,
    entity: { kind: row.entity_kind, key: row.entity_key, name: row.entity_name },
    canonicalContent: row.canonical_entity_id ? { id: row.canonical_entity_id, platform: row.canonical_platform, contentId: row.canonical_content_id, displayName: row.canonical_display_name } : null,
    classification: classifiable ? { productId: row.classification_product_id ?? null, productName: row.classification_product_name ?? null } : null,
    dimensions: jsonValue(row.dimensions_json),
    metrics: plainRecord(jsonValue(row.metrics_json), canViewMetrics), attributes: plainAttributes(jsonValue(row.attributes_json), canViewMetrics),
    mappingVersion: row.mapping_version, confirmedAt: row.confirmed_at, coverage: row.coverage_status
  };
}
function pageInput(value: unknown, fallback: number) {
  if (value == null || value === '') return fallback;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 1) return value;
  if (typeof value === 'string' && /^\d+$/.test(value) && Number(value) >= 1) return Number(value);
  throw new ContentAnalysisError(422, 'CONTENT_ANALYSIS_PAGE_INVALID', 'page 和 pageSize 必须是单个正整数。');
}
function assertKnownAnalysisKeys(input: Record<string, unknown>, allowed: readonly string[]) {
  for (const key of Object.keys(input)) {
    if (!allowed.includes(key)) throw new ContentAnalysisError(422, 'CONTENT_ANALYSIS_QUERY_UNKNOWN', `不支持查询参数 ${key}。`);
  }
}
function isCalendarDate(value: string) {
  const matched = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!matched) return false;
  const year = Number(matched[1]); const month = Number(matched[2]); const day = Number(matched[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}
function analysisQueryText(input: Record<string, unknown>, key: 'reportType' | 'metricKey' | 'groupBy' | 'entity' | 'contentId' | 'dateFrom' | 'dateTo' | 'productId' | 'productStatus') {
  const value = input[key];
  if (value == null) return '';
  if (typeof value !== 'string') throw new ContentAnalysisError(422, 'CONTENT_ANALYSIS_QUERY_INVALID', `${key} 只能提供一个字符串值。`);
  return value.trim();
}
function analysisFilters(input: Record<string, unknown>) {
  const reportType = analysisQueryText(input, 'reportType');
  if (reportType && !profileFor(reportType)) throw new ContentAnalysisError(422, 'CONTENT_ANALYSIS_REPORT_TYPE_INVALID', 'reportType 不受支持。');
  const entity = analysisQueryText(input, 'entity');
  const contentId = analysisQueryText(input, 'contentId');
  const dateFrom = analysisQueryText(input, 'dateFrom'); const dateTo = analysisQueryText(input, 'dateTo');
  if ((dateFrom && !isCalendarDate(dateFrom)) || (dateTo && !isCalendarDate(dateTo)) || (dateFrom && dateTo && dateFrom > dateTo)) throw new ContentAnalysisError(422, 'CONTENT_ANALYSIS_DATE_INVALID', '日期筛选必须为有效 YYYY-MM-DD 且开始不晚于结束。');
  const productId = analysisQueryText(input, 'productId');
  if (productId.length > 120) throw new ContentAnalysisError(422, 'CONTENT_ANALYSIS_PRODUCT_INVALID', 'productId 无效。');
  const productStatus = analysisQueryText(input, 'productStatus') || 'all';
  if (!['all', 'linked', 'unlinked'].includes(productStatus)) throw new ContentAnalysisError(422, 'CONTENT_ANALYSIS_PRODUCT_STATUS_INVALID', 'productStatus 只能是 linked、unlinked 或 all。');
  if (productId && productStatus === 'unlinked') throw new ContentAnalysisError(422, 'CONTENT_ANALYSIS_PRODUCT_FILTER_CONFLICT', '已选择产品时不能再筛选“仅待关联”。');
  return { reportType, entity, contentId, dateFrom, dateTo, productId, productStatus };
}
function factWhere(input: Record<string, unknown>, values: unknown[]) {
  const filters = analysisFilters(input); const clauses = [confirmedCurrentFactPredicate()];
  if (filters.reportType) { values.push(filters.reportType); clauses.push(`f.report_type=$${values.length}`); }
  if (filters.entity) { values.push(`%${filters.entity}%`); clauses.push(`(f.entity_key ILIKE $${values.length} OR COALESCE(f.entity_name,'') ILIKE $${values.length})`); }
  if (filters.contentId) { values.push(filters.contentId); clauses.push(`EXISTS (SELECT 1 FROM content_canonical_entities ce WHERE ce.id=f.canonical_entity_id AND ce.platform='douyin' AND ce.content_id=$${values.length})`); }
  if (filters.dateFrom) { values.push(filters.dateFrom); clauses.push(`COALESCE(f.observation_date,f.period_end) >= $${values.length}`); }
  if (filters.dateTo) { values.push(filters.dateTo); clauses.push(`COALESCE(f.observation_date,f.period_start) <= $${values.length}`); }
  if (filters.productId) { values.push(filters.productId); clauses.push(`oc.product_id=$${values.length}`); }
  if (filters.productStatus === 'linked') clauses.push('oc.product_id IS NOT NULL');
  if (filters.productStatus === 'unlinked') clauses.push('oc.product_id IS NULL');
  return { clauses: clauses.join(' AND '), filters };
}
const classificationJoin = `LEFT JOIN content_object_classifications oc ON oc.object_kind=f.entity_kind AND oc.object_key=f.entity_key
    LEFT JOIN products classification_product ON classification_product.product_id=oc.product_id`;

/**
 * Analysis facts are only consumable after their owning import record has
 * reached the confirmed state.  Keep this predicate at the query boundary so
 * a stale or manually inserted current fact from a checked/failed record
 * cannot leak into facts, aggregates, canonical entity counts, or catalogs.
 */
function confirmedCurrentFactPredicate(alias = 'f') {
  return `${alias}.is_current=true AND EXISTS (
    SELECT 1 FROM content_import_batches b
    WHERE b.id=${alias}.batch_id AND b.status='confirmed'
  )`;
}

export async function listContentAnalysisFacts(database: StagingDatabase, input: Record<string, unknown>, canViewMetrics: boolean) {
  // Keep the wire contract explicit even if a non-TypeScript caller omits the
  // capability argument: undefined must mean masked, never an omitted flag.
  const canViewSensitiveMetrics = canViewMetrics === true;
  assertKnownAnalysisKeys(input, ['reportType', 'entity', 'contentId', 'dateFrom', 'dateTo', 'productId', 'productStatus', 'page', 'pageSize', 'dataRevision']);
  const values: unknown[] = []; const { clauses } = factWhere(input, values);
  const page = Math.min(10000, pageInput(input.page, 1)); const pageSize = Math.min(100, pageInput(input.pageSize, 50));
  const count = await queryOne<{ count: string }>(database, `SELECT COUNT(*)::text AS count FROM content_analysis_facts f ${classificationJoin} WHERE ${clauses}`, values);
  values.push(pageSize, (page - 1) * pageSize);
  const rows = await queryRows<AnalysisFactRow>(database, `SELECT f.id,f.batch_id,f.source_key,f.origin_platform,f.report_type,f.report_level,f.fact_grain,f.period_start,f.period_end,f.observation_date,f.entity_kind,f.entity_key,f.entity_name,
    f.canonical_entity_id,ce.platform AS canonical_platform,ce.content_id AS canonical_content_id,ce.display_name AS canonical_display_name,
    oc.product_id AS classification_product_id, classification_product.product_name AS classification_product_name,
    f.dimensions_json,f.metrics_json,f.attributes_json,f.mapping_version,f.confirmed_at,f.coverage_status
    FROM content_analysis_facts f LEFT JOIN content_canonical_entities ce ON ce.id=f.canonical_entity_id
    ${classificationJoin}
    WHERE ${clauses} ORDER BY COALESCE(f.observation_date,f.period_end,f.confirmed_at) DESC, f.entity_key ASC LIMIT $${values.length - 1} OFFSET $${values.length}`, values);
  return { rows: rows.map((row) => mapFact(row, canViewSensitiveMetrics)), page, pageSize, total: Number(count?.count ?? 0), canViewSensitiveMetrics };
}

type CanonicalEntityRow = {
  id: string;
  platform: string;
  content_id: string;
  display_name: string | null;
  fields_json: unknown;
  fact_count: string;
  latest_fact_at: string | null;
  source_report_types: string[] | null;
  source_origins: string[] | null;
};

function entityQueryText(input: Record<string, unknown>, key: 'q' | 'contentId') {
  const value = input[key];
  if (value == null || value === '') return '';
  if (typeof value !== 'string') throw new ContentAnalysisError(422, 'CONTENT_ENTITY_QUERY_INVALID', `${key} 只能提供一个字符串值。`);
  const text = value.trim();
  if (text.length > 200) throw new ContentAnalysisError(422, 'CONTENT_ENTITY_QUERY_TOO_LONG', `${key} 不能超过 200 个字符。`);
  return text;
}
function entityPageInput(value: unknown, fallback: number, key: 'page' | 'pageSize') {
  if (value == null || value === '') return fallback;
  if (typeof value !== 'string' || !/^\d+$/.test(value) || Number(value) < 1) throw new ContentAnalysisError(422, 'CONTENT_ENTITY_PAGE_INVALID', `${key} 必须是正整数。`);
  return Number(value);
}
function mapCanonicalField(key: string, raw: unknown, canViewMetrics: boolean) {
  const field = jsonValue(raw);
  const provenance = jsonValue(field.provenance);
  const window = jsonValue(field.window);
  const sourceHeader = cleanText(provenance.sourceHeader);
  const observedAt = cleanText(window.observationDate) || cleanText(window.end) || cleanText(provenance.confirmedAt) || null;
  return {
    key,
    label: cleanText(field.label) || '未命名字段',
    value: field.sensitive === true && !canViewMetrics ? null : field.value ?? null,
    kind: field.kind === 'metric' || field.kind === 'dimension' ? field.kind : 'attribute',
    unit: typeof field.unit === 'string' ? field.unit : null,
    sensitive: field.sensitive === true,
    reportType: cleanText(field.reportType),
    sourceSystem: cleanText(field.sourceSystem) || sourceSystemForReportType(cleanText(field.reportType)),
    sourceHeader,
    observedAt,
    originPlatform: cleanText(provenance.originPlatform) || null,
    window,
    provenance
  };
}

/**
 * Read the small canonical master.  This endpoint intentionally exposes a
 * dynamic field map, while facts remain the source of historical observations
 * and their native grains.
 */
export async function listContentCanonicalEntities(database: StagingDatabase, input: Record<string, unknown>, canViewMetrics: boolean) {
  assertKnownAnalysisKeys(input, ['q', 'contentId', 'page', 'pageSize', 'dataRevision']);
  const q = entityQueryText(input, 'q');
  const contentId = entityQueryText(input, 'contentId');
  const page = Math.min(10000, entityPageInput(input.page, 1, 'page'));
  const pageSize = Math.min(100, entityPageInput(input.pageSize, 100, 'pageSize'));
  const values: unknown[] = [];
  const clauses = [
    `e.platform='douyin'`,
    `EXISTS (
      SELECT 1 FROM content_analysis_facts f
      WHERE f.canonical_entity_id=e.id AND ${confirmedCurrentFactPredicate('f')}
    )`
  ];
  if (contentId) { values.push(contentId); clauses.push(`e.content_id=$${values.length}`); }
  if (q) {
    values.push(`%${q}%`);
    clauses.push(`(e.content_id ILIKE $${values.length} OR COALESCE(e.display_name,'') ILIKE $${values.length})`);
  }
  const where = clauses.join(' AND ');
  const count = await queryOne<{ count: string }>(database, `SELECT COUNT(*)::text AS count FROM content_canonical_entities e WHERE ${where}`, values);
  values.push(pageSize, (page - 1) * pageSize);
  const rows = await queryRows<CanonicalEntityRow>(database, `SELECT e.id,e.platform,e.content_id,e.display_name,e.fields_json,
    COUNT(f.id)::text AS fact_count,MAX(f.confirmed_at) AS latest_fact_at,
    ARRAY_REMOVE(ARRAY_AGG(DISTINCT f.report_type),NULL) AS source_report_types,
    ARRAY_REMOVE(ARRAY_AGG(DISTINCT f.origin_platform),NULL) AS source_origins
    FROM content_canonical_entities e
    LEFT JOIN content_analysis_facts f ON f.canonical_entity_id=e.id AND ${confirmedCurrentFactPredicate('f')}
    WHERE ${where}
    GROUP BY e.id,e.platform,e.content_id,e.display_name,e.fields_json
    ORDER BY MAX(f.confirmed_at) DESC NULLS LAST,e.content_id ASC
    LIMIT $${values.length - 1} OFFSET $${values.length}`, values);
  const mappedRows = rows.map((row) => {
    const fields = Object.fromEntries(Object.entries(jsonValue(row.fields_json)).map(([key, value]) => [key, mapCanonicalField(key, value, canViewMetrics)]));
    return {
      id: row.id,
      platform: row.platform,
      contentId: row.content_id,
      displayName: row.display_name,
      title: row.display_name,
      sourceReportTypes: (row.source_report_types ?? []).slice().sort(),
      sourceOrigins: (row.source_origins ?? []).slice().sort(),
      ingestionMethod: 'manual_xlsx',
      sourceSystems: Array.from(new Set(Object.values(fields).map((field) => String((field as { sourceSystem?: unknown }).sourceSystem || 'douyin_compass')))).sort(),
      fields,
      factCount: Number(row.fact_count),
      observationCount: Number(row.fact_count),
      latestFactAt: row.latest_fact_at
      , latestObservedAt: row.latest_fact_at
    };
  });
  const fieldDefinitions = Array.from(new Map(mappedRows.flatMap((row) => Object.entries(row.fields).map(([key, field]) => [key, field]))).values());
  const unmatched = await queryOne<{ count: string }>(database, `SELECT COUNT(*)::text AS count
    FROM content_analysis_facts f WHERE ${confirmedCurrentFactPredicate('f')} AND f.entity_kind='video' AND f.canonical_entity_id IS NULL`);
  return {
    rows: mappedRows,
    fieldDefinitions,
    unmatchedFactCount: Number(unmatched?.count ?? 0),
    page,
    pageSize,
    total: Number(count?.count ?? 0),
    canViewSensitiveMetrics: canViewMetrics === true
  };
}

export async function getContentAnalysisCatalog(database: StagingDatabase) {
  const reportLabel = (profile: ReportProfile) => `${contentAnalysisOriginPlatformForReportType(profile.reportType)}${profile.reportLevel}${profile.grain === 'daily' ? '日报' : profile.grain === 'period_snapshot' ? '周期数据' : '作品快照'}`;
  const allSourceHeaders = uniqueKeys(contentAnalysisReportProfiles.flatMap((profile) => profile.sourceHeaders));
  const supportedDimensionKeys = new Set(contentAnalysisReportProfiles.flatMap((profile) => profile.dimensionKeys));
  const metricCatalog = contentAnalysisMetricCatalog.map(({ key, label, unit, aggregation, sensitive }) => ({
    key, label, unit, aggregation, sensitive,
    sourceHeaders: allSourceHeaders.filter((header) => contentAnalysisMetricKeyForHeader(header) === key)
  }));
  const dimensionCatalog = dimensionDefinitions.filter((dimension) => supportedDimensionKeys.has(dimension.key)).map((dimension) => ({
    ...dimension,
    sourceHeaders: dimension.key === 'entity'
      ? contentAnalysisReportProfiles.flatMap((profile) => profile.entityHeaders)
      : allSourceHeaders.filter((header) => contentAnalysisDimensionKeyForHeader(header) === dimension.key)
  }));
  const dimensionsForProfile = (profile: ReportProfile) => dimensionCatalog.filter((dimension) => profile.dimensionKeys.includes(dimension.key)).map((dimension) => ({
    ...dimension,
    sourceHeaders: dimension.key === 'entity'
      ? profile.entityHeaders
      : profile.sourceHeaders.filter((header) => contentAnalysisDimensionKeyForHeader(header) === dimension.key)
  }));
  const metricsForProfile = (profile: ReportProfile) => metricCatalog.filter((metric) => profile.metricKeys.includes(metric.key)).map((metric) => ({
    ...metric,
    sourceHeaders: profile.sourceHeaders.filter((header) => contentAnalysisMetricKeyForHeader(header) === metric.key)
  }));
  const availability = await queryRows<{ report_type: string; current_fact_count: string; latest_confirmed_at: string | null }>(database,
    `SELECT report_type, COUNT(*)::text AS current_fact_count, MAX(confirmed_at) AS latest_confirmed_at
     FROM content_analysis_facts f WHERE ${confirmedCurrentFactPredicate('f')} GROUP BY report_type`);
  const availabilityByReport = new Map(availability.map((row) => [row.report_type, {
    currentFactCount: Number(row.current_fact_count), latestConfirmedAt: row.latest_confirmed_at
  }]));
  const reportTypes = contentAnalysisReportProfiles.map((profile) => ({
    reportType: profile.reportType, label: reportLabel(profile), originPlatform: contentAnalysisOriginPlatformForReportType(profile.reportType), reportLevel: profile.reportLevel,
    entityKind: profile.entityKind, grain: profile.grain, entityHeaders: profile.entityHeaders, entityNameHeaders: profile.entityNameHeaders,
    dimensionKeys: profile.dimensionKeys, metricKeys: profile.metricKeys,
    dimensions: dimensionsForProfile(profile), metrics: metricsForProfile(profile),
    factCount: availabilityByReport.get(profile.reportType)?.currentFactCount ?? 0,
    latestConfirmedAt: availabilityByReport.get(profile.reportType)?.latestConfirmedAt ?? null
  })).map((profile, catalogIndex) => ({ profile, catalogIndex })).sort((left, right) => right.profile.factCount - left.profile.factCount
    || String(right.profile.latestConfirmedAt ?? '').localeCompare(String(left.profile.latestConfirmedAt ?? ''))
    || left.catalogIndex - right.catalogIndex).map(({ profile }) => profile);
  return {
    mappingVersion: CONTENT_ANALYSIS_MAPPING_VERSION,
    reportTypes,
    dimensions: dimensionCatalog, metrics: metricCatalog
  };
}

export async function getContentAnalysisSummary(database: StagingDatabase, input: Record<string, unknown>, canViewMetrics: boolean) {
  assertKnownAnalysisKeys(input, ['reportType', 'metricKey', 'groupBy', 'entity', 'contentId', 'dateFrom', 'dateTo', 'productId', 'productStatus', 'page', 'pageSize', 'dataRevision']);
  const reportType = analysisQueryText(input, 'reportType'); const metricKey = analysisQueryText(input, 'metricKey');
  if (!reportType || !profileFor(reportType)) throw new ContentAnalysisError(422, 'CONTENT_ANALYSIS_REPORT_TYPE_REQUIRED', 'summary 必须指定受支持的 reportType。');
  const metric = contentAnalysisMetricCatalog.find((candidate) => candidate.key === metricKey);
  if (!metric) throw new ContentAnalysisError(422, 'CONTENT_ANALYSIS_METRIC_KEY_INVALID', 'metricKey 不受支持。');
  const groupBy = analysisQueryText(input, 'groupBy') || 'date';
  if (!['date', 'entity'].includes(groupBy)) throw new ContentAnalysisError(422, 'CONTENT_ANALYSIS_GROUP_BY_INVALID', 'groupBy 只能是 date 或 entity。');
  const profile = profileFor(reportType)!;
  if (!profile.metricKeys.includes(metric.key)) throw new ContentAnalysisError(422, 'CONTENT_ANALYSIS_METRIC_REPORT_MISMATCH', 'metricKey 不属于指定 reportType。');
  const values: unknown[] = []; const { clauses, filters } = factWhere({ ...input, reportType }, values);
  values.push(metric.key);
  const metricSql = `(f.metrics_json -> $${values.length} ->> 'value')::numeric`;
  const aggregation = metric.aggregation;
  const canAggregate = aggregation === 'sum' && profile.grain === 'daily';
  // Non-additive observations must never become an unbounded export response.
  // Keep the same page-size ceiling as fact listing, while preserving the
  // aggregate path's intentionally small grouped result.
  const page = Math.min(10000, pageInput(input.page, 1));
  const pageSize = Math.min(100, pageInput(input.pageSize, 100));
  const factFrom = `FROM content_analysis_facts f ${classificationJoin}`;
  const base = await queryOne<{ rows: string; entities: string; latest: string | null; total: string | null }>(database, `SELECT COUNT(*)::text AS rows, COUNT(DISTINCT f.entity_key)::text AS entities, MAX(f.confirmed_at) AS latest, ${canAggregate ? `SUM(${metricSql})::text` : 'NULL::text'} AS total ${factFrom} WHERE ${clauses} AND f.metrics_json ? $${values.length}`, values);
  const observationTotal = canAggregate ? 0 : Number((await queryOne<{ total: string }>(database,
    `SELECT COUNT(*)::text AS total ${factFrom} WHERE ${clauses} AND f.metrics_json ? $${values.length}`,
    values))?.total ?? 0);
  const observationValues = canAggregate ? values : [...values, pageSize, (page - 1) * pageSize];
  const observationLimit = `$${observationValues.length - 1}`;
  const observationOffset = `$${observationValues.length}`;
  const series = canAggregate
    ? (await queryRows<{ key: string; label: string; total: string }>(database, groupBy === 'date'
      ? `SELECT f.observation_date AS key, f.observation_date AS label, SUM(${metricSql})::text AS total ${factFrom} WHERE ${clauses} AND f.metrics_json ? $${values.length} AND f.observation_date IS NOT NULL GROUP BY f.observation_date ORDER BY f.observation_date`
      : `SELECT f.entity_key AS key, COALESCE(f.entity_name,f.entity_key) AS label, SUM(${metricSql})::text AS total ${factFrom} WHERE ${clauses} AND f.metrics_json ? $${values.length} GROUP BY f.entity_key,f.entity_name ORDER BY f.entity_key`, values))
      .map((row) => ({ key: row.key, label: row.label, value: canViewMetrics || !metric.sensitive ? Number(row.total) : null }))
    : (await queryRows<{ key: string; label: string; value: string }>(database, `SELECT f.id AS key, CONCAT(COALESCE(f.entity_name,f.entity_key), ' · ', COALESCE(f.observation_date, f.period_start || ' 至 ' || f.period_end, '作品快照')) AS label, ${metricSql}::text AS value ${factFrom} WHERE ${clauses} AND f.metrics_json ? $${values.length} ORDER BY COALESCE(f.observation_date,f.period_end,f.confirmed_at), f.entity_key LIMIT ${observationLimit} OFFSET ${observationOffset}`, observationValues))
      .map((row) => ({ key: row.key, label: row.label, value: canViewMetrics || !metric.sensitive ? Number(row.value) : null }));
  const warnings = [
    aggregation !== 'sum' ? `指标“${metric.label}”的聚合方式为 ${aggregation}，多行结果不可相加。` : null,
    profile.grain !== 'daily' ? '该报表是周期或作品快照，周期可能重叠；仅返回逐事实观测，未伪装为日趋势或跨周期求和。' : null,
    '跨 reportType 默认不汇总；本结果仅包含指定报表类型。'
  ].filter((value): value is string => Boolean(value));
  return {
    selection: { reportType, metricKey: metric.key, groupBy, mappingVersion: CONTENT_ANALYSIS_MAPPING_VERSION, dateFrom: filters.dateFrom || null, dateTo: filters.dateTo || null, productId: filters.productId || null, productStatus: filters.productStatus }, metric: { key: metric.key, label: metric.label, unit: metric.unit, aggregation, sensitive: metric.sensitive },
    coverage: { status: 'observed_only', factRows: Number(base?.rows ?? 0), latestConfirmedAt: base?.latest ?? null },
    totals: { value: canViewMetrics || !metric.sensitive ? (canAggregate && base?.total != null ? Number(base.total) : null) : null, entityCount: Number(base?.entities ?? 0) },
    series,
    seriesPagination: canAggregate ? null : {
      page,
      pageSize,
      total: observationTotal,
      totalPages: Math.ceil(observationTotal / pageSize),
      hasMore: page * pageSize < observationTotal
    },
    warnings,
    canViewSensitiveMetrics: canViewMetrics
  };
}
