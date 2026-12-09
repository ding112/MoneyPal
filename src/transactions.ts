import { createLedgerEngine } from "./finance/engine.js";
import { dayAfter } from "./finance/date.js";
import type { AccountAmounts, MoneyAmount, RegisterTransaction } from "./finance/types.js";

export type TransactionType = "expense" | "income" | "refund" | "transfer" | "other";

export function isTransactionType(value: unknown): value is TransactionType {
  return value === "expense" || value === "income" || value === "refund" || value === "transfer" || value === "other";
}

export interface LedgerTransactionsFilter {
  account?: string;
  commodity?: string;
  search?: string;
  kind?: TransactionType;
  /** 支出分析按精确费用账户回查。商品同时限制该费用账户的分录。 */
  expenseAccount?: string;
  compareMonth?: boolean;
  page?: number;
}

export interface LedgerCashTotals {
  income: MoneyAmount[];
  expenses: MoneyAmount[];
  net: MoneyAmount[];
}

export interface LedgerTransactionsSummary extends LedgerCashTotals {
  commodities: string[];
  categories: AccountAmounts[];
  comparison?: { begin: string; end: string; expenses: MoneyAmount[] };
}

export interface LedgerTransactionRow {
  kind: TransactionType;
  income: MoneyAmount[];
  expenses: MoneyAmount[];
  funding: string[];
  categories: string[];
}

export interface LedgerTransactionsPage {
  transactions: RegisterTransaction[];
  hasMore: boolean;
  /** 账户筛选后的商品选项，不受其他筛选影响。 */
  commodityOptions: string[];
  accountOptions?: string[];
  matchedCount?: number;
  summary?: LedgerTransactionsSummary;
  /** 仅返回当页涉及的日期，金额基于该日全部匹配交易。 */
  daily?: Record<string, Pick<LedgerCashTotals, "income" | "expenses">>;
  rows?: LedgerTransactionRow[];
}

export type LedgerTransactionsQuery = Omit<LedgerTransactionsFilter, "compareMonth"> & {
  begin: string;
  /** 排他结束日期，与流水引擎一致。 */
  end: string;
  /** 比较区间的结束日期包含当天，与页面显示一致。 */
  comparison?: { begin: string; end: string };
};

export async function readLedgerTransactions(
  workspace: string,
  begin: string,
  end: string,
  filter: LedgerTransactionsFilter = {},
  signal?: AbortSignal,
): Promise<LedgerTransactionsPage> {
  const comparison = filter.compareMonth ? comparisonRange(begin, end) : undefined;
  const { account, commodity, search, kind, expenseAccount, page } = filter;
  return createLedgerEngine({ ledgerWorkspace: workspace }).queryTransactionsPage({
    begin, end: dayAfter(end, "结束日期"), comparison, account, commodity, search, kind, expenseAccount, page,
  }, signal);
}

function comparisonRange(begin: string, end: string): { begin: string; end: string } | undefined {
  if (!begin.endsWith("-01") || begin.slice(0, 7) !== end.slice(0, 7)) return undefined;
  const previousEnd = new Date(`${begin}T00:00:00Z`);
  previousEnd.setUTCDate(0);
  const previousMonth = previousEnd.toISOString().slice(0, 7);
  if (previousEnd.getUTCFullYear() < 100) return undefined;
  if (dayAfter(end).slice(0, 7) === begin.slice(0, 7)) {
    previousEnd.setUTCDate(Math.min(Number(end.slice(-2)), previousEnd.getUTCDate()));
  }
  return { begin: previousMonth + "-01", end: previousEnd.toISOString().slice(0, 10) };
}
