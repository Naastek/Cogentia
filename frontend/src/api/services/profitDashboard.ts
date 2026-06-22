import type { WaterfallStep } from '@bc/ProfitWaterfall';
import { apiGet, apiPost } from '../client';
import type { ApiResponse } from '../types';

export interface ProfitSummary {
  salesAmount: number;
  refunds: number;
  netSales: number;
  productGrossProfit: number;
  fulfillmentProfit: number;
  channelContributionProfit: number;
  contributionMargin: number;
  expenseRatio: number;
  refundRatio: number;
}

export interface ChannelContributionRow extends Record<string, unknown> {
  id: string;
  channel: string;
  shop: string;
  settlementMonth: string;
  netSales: number;
  productGrossProfit: number;
  expressCost: number;
  fulfillmentProfit: number;
  platformCommission: number;
  influencerCommission: number;
  adSpend: number;
  salesCommission: number;
  otherChannelExpenses: number;
  channelContributionProfit: number;
  contributionMargin: number;
  status: string;
  owner: string;
}

export interface InfluencerProfitRow extends Record<string, unknown> {
  id: string;
  influencer: string;
  channel: string;
  campaign: string;
  netSales: number;
  influencerCommission: number;
  adSpend: number;
  contributionProfit: number;
  contributionMargin: number;
  status: string;
}

export interface SalesUnitProfitRow extends Record<string, unknown> {
  id: string;
  salesUnitCode: string;
  salesUnitName: string;
  quantity: number;
  netSales: number;
  productGrossProfit: number;
  fulfillmentProfit: number;
  contributionProfit: number;
  contributionMargin: number;
  status: string;
}

export interface ExpenseLedgerRow extends Record<string, unknown> {
  id: string;
  expenseDate: string;
  category: string;
  source: string;
  channel: string;
  amount: number;
  settlementMonth: string;
  locked: boolean;
  status: string;
  owner: string;
}

export interface ProfitDashboardResource {
  monthClose: {
    month: string;
    status: string;
    locked: boolean;
    reason: string;
  };
  summary: ProfitSummary;
  waterfall: WaterfallStep[];
  channelContribution: ChannelContributionRow[];
  influencers: InfluencerProfitRow[];
  salesUnits: SalesUnitProfitRow[];
  expenseLedger: ExpenseLedgerRow[];
}

export const emptyProfitSummary: ProfitSummary = {
  salesAmount: 0,
  refunds: 0,
  netSales: 0,
  productGrossProfit: 0,
  fulfillmentProfit: 0,
  channelContributionProfit: 0,
  contributionMargin: 0,
  expenseRatio: 0,
  refundRatio: 0
};

export function profitWaterfallFromSummary(summary: ProfitSummary): WaterfallStep[] {
  return [
    { key: 'salesAmount', label: '销售总额', type: 'total', value: summary.salesAmount },
    { key: 'refunds', label: '退款', type: 'decrease', value: -Math.abs(summary.refunds) },
    { key: 'netSales', label: '净销售额', type: 'subtotal', value: summary.netSales },
    { key: 'productCost', label: '产品成本', type: 'decrease', value: summary.productGrossProfit - summary.netSales },
    { key: 'productGrossProfit', label: '产品毛利', type: 'subtotal', value: summary.productGrossProfit },
    { key: 'fulfillmentCost', label: '履约成本', type: 'decrease', value: summary.fulfillmentProfit - summary.productGrossProfit },
    { key: 'fulfillmentProfit', label: '履约后利润', type: 'subtotal', value: summary.fulfillmentProfit },
    {
      key: 'channelExpenses',
      label: '渠道费用',
      type: 'decrease',
      value: summary.channelContributionProfit - summary.fulfillmentProfit
    },
    { key: 'channelContributionProfit', label: '渠道贡献利润', type: 'subtotal', value: summary.channelContributionProfit }
  ];
}

export function buildProfitDashboardResource(
  summary: ProfitSummary,
  channelContribution: ChannelContributionRow[],
  influencers: InfluencerProfitRow[],
  salesUnits: SalesUnitProfitRow[],
  expenseLedger: ExpenseLedgerRow[]
): ProfitDashboardResource {
  const month = expenseLedger[0]?.settlementMonth ?? channelContribution[0]?.settlementMonth ?? '';
  return {
    monthClose: {
      month,
      status: month ? '接口数据' : '暂无数据',
      locked: false,
      reason: month ? `${month} 利润数据来自后端接口。` : '后端暂无利润数据。'
    },
    summary,
    waterfall: profitWaterfallFromSummary(summary),
    channelContribution,
    influencers,
    salesUnits,
    expenseLedger
  };
}

export function getProfitDashboardSummary(): Promise<ApiResponse<ProfitSummary>> {
  return apiGet('/profit-dashboard/summary');
}

export function listChannelContribution(): Promise<ApiResponse<ChannelContributionRow[]>> {
  return apiGet('/profit-dashboard/channel-contribution');
}

export function listInfluencerProfitability(): Promise<ApiResponse<InfluencerProfitRow[]>> {
  return apiGet('/profit-dashboard/influencers');
}

export function listSalesUnitProfitability(): Promise<ApiResponse<SalesUnitProfitRow[]>> {
  return apiGet('/profit-dashboard/sales-units');
}

export function listExpenseLedger(): Promise<ApiResponse<ExpenseLedgerRow[]>> {
  return apiGet('/profit-dashboard/expense-ledger');
}

export function addExpenseLedger(input: Record<string, unknown>): Promise<ApiResponse<ExpenseLedgerRow>> {
  return apiPost('/profit-dashboard/expense-ledger', input);
}
