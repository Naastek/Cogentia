import type { WaterfallStep } from '@bc/ProfitWaterfall';
import { apiGet, apiPost } from '../client';
import type { ApiResponse } from '../types';

export interface ProfitSummary {
  salesAmount: number | null;
  refunds: number | null;
  netSales: number | null;
  productGrossProfit: number | null;
  fulfillmentProfit: number | null;
  channelContributionProfit: number | null;
  contributionMargin: number | null;
  expenseRatio: number | null;
  refundRatio: number | null;
}

export interface ChannelContributionRow extends Record<string, unknown> {
  id: string;
  channel: string;
  channelLabel: string;
  shop: string;
  settlementMonth: string;
  netSales: number | null;
  productGrossProfit: number | null;
  expressCost: number | null;
  fulfillmentProfit: number | null;
  platformCommission: number | null;
  influencerCommission: number | null;
  adSpend: number | null;
  salesCommission: number | null;
  otherChannelExpenses: number | null;
  channelContributionProfit: number | null;
  contributionMargin: number | null;
  status: string;
  owner: string;
}

export interface InfluencerProfitRow extends Record<string, unknown> {
  id: string;
  influencer: string;
  channel: string;
  campaign: string;
  netSales: number | null;
  influencerCommission: number | null;
  adSpend: number | null;
  contributionProfit: number | null;
  contributionMargin: number | null;
  status: string;
}

export interface SalesUnitProfitRow extends Record<string, unknown> {
  id: string;
  salesUnitCode: string;
  salesUnitName: string;
  quantity: number | null;
  netSales: number | null;
  productGrossProfit: number | null;
  fulfillmentProfit: number | null;
  contributionProfit: number | null;
  contributionMargin: number | null;
  status: string;
}

export interface ExpenseLedgerRow extends Record<string, unknown> {
  id: string;
  expenseDate: string;
  category: string;
  source: string;
  channel: string;
  amount: number | null;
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
  } | null;
  summary: ProfitSummary;
  waterfall: WaterfallStep[];
  channelContribution: ChannelContributionRow[];
  influencers: InfluencerProfitRow[];
  salesUnits: SalesUnitProfitRow[];
  expenseLedger: ExpenseLedgerRow[];
}

export const emptyProfitSummary: ProfitSummary = {
  salesAmount: null,
  refunds: null,
  netSales: null,
  productGrossProfit: null,
  fulfillmentProfit: null,
  channelContributionProfit: null,
  contributionMargin: null,
  expenseRatio: null,
  refundRatio: null
};

function nullableFiniteNumber(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function normalizeProfitSummary(summary: Partial<ProfitSummary> | undefined): ProfitSummary {
  return {
    salesAmount: nullableFiniteNumber(summary?.salesAmount),
    refunds: nullableFiniteNumber(summary?.refunds),
    netSales: nullableFiniteNumber(summary?.netSales),
    productGrossProfit: nullableFiniteNumber(summary?.productGrossProfit),
    fulfillmentProfit: nullableFiniteNumber(summary?.fulfillmentProfit),
    channelContributionProfit: nullableFiniteNumber(summary?.channelContributionProfit),
    contributionMargin: nullableFiniteNumber(summary?.contributionMargin),
    expenseRatio: nullableFiniteNumber(summary?.expenseRatio),
    refundRatio: nullableFiniteNumber(summary?.refundRatio)
  };
}

export function profitWaterfallFromSummary(summary: ProfitSummary): WaterfallStep[] {
  const requiredValues = [
    summary.salesAmount,
    summary.refunds,
    summary.netSales,
    summary.productGrossProfit,
    summary.fulfillmentProfit,
    summary.channelContributionProfit
  ];
  if (!requiredValues.every((value): value is number => typeof value === 'number' && Number.isFinite(value))) {
    return [];
  }
  const [salesAmount, refunds, netSales, productGrossProfit, fulfillmentProfit, channelContributionProfit] = requiredValues;
  return [
    { key: 'salesAmount', label: '销售总额', type: 'total', value: salesAmount },
    { key: 'refunds', label: '退款', type: 'decrease', value: -Math.abs(refunds) },
    { key: 'netSales', label: '净销售额', type: 'subtotal', value: netSales },
    { key: 'productCost', label: '产品成本', type: 'decrease', value: productGrossProfit - netSales },
    { key: 'productGrossProfit', label: '产品毛利', type: 'subtotal', value: productGrossProfit },
    { key: 'fulfillmentCost', label: '履约成本', type: 'decrease', value: fulfillmentProfit - productGrossProfit },
    { key: 'fulfillmentProfit', label: '履约后利润', type: 'subtotal', value: fulfillmentProfit },
    {
      key: 'channelExpenses',
      label: '店铺费用',
      type: 'decrease',
      value: channelContributionProfit - fulfillmentProfit
    },
    { key: 'channelContributionProfit', label: '店铺贡献利润', type: 'subtotal', value: channelContributionProfit }
  ];
}

export function buildProfitDashboardResource(
  summary: ProfitSummary,
  channelContribution: ChannelContributionRow[],
  influencers: InfluencerProfitRow[],
  salesUnits: SalesUnitProfitRow[],
  expenseLedger: ExpenseLedgerRow[]
): ProfitDashboardResource {
  return {
    monthClose: null,
    summary,
    waterfall: profitWaterfallFromSummary(summary),
    channelContribution,
    influencers,
    salesUnits,
    expenseLedger
  };
}

export async function getProfitDashboardSummary(): Promise<ApiResponse<ProfitSummary>> {
  const response = await apiGet<Partial<ProfitSummary>>('/profit-dashboard/summary');
  return { ...response, data: normalizeProfitSummary(response.data) };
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
