export interface MoneyAmount { commodity: string; quantity: string; }
export interface AppliedRange { begin: string | null; end: string | null; }
export interface AccountAmounts { account: string; amounts: MoneyAmount[]; }
export interface ReportSection { accounts: AccountAmounts[]; totals: MoneyAmount[]; }
export interface Posting { account: string; amount?: string; }
export interface Transaction { date: string; description: string; postings: Posting[]; }
export interface DateRange { begin?: string; end?: string; }
export interface AccountQuery extends DateRange { account?: string; }
/** 只在构建账户页快照时索取账本根账户配置。 */
export interface BalanceQuery extends AccountQuery { includeAccountTypes?: boolean; }
/** 完整流水在账户区间之上扩展的搜索与分页参数。 */
export interface RegisterQuery extends AccountQuery { text?: string; limit?: number; includeAccountTypes?: boolean; }
export type MetadataValue = string | boolean | null | MetadataValue[] | { [key: string]: MetadataValue };
export interface Cost { currency: string; number: string; date: string | null; label: string | null; }
export interface RegisterPosting { account: string; units: MoneyAmount; cost: Cost | null; price: MoneyAmount | null; flag: string | null; metadata: Record<string, MetadataValue>; }
export interface RegisterTransaction { date: string; flag: string; payee: string | null; narration: string; tags: string[]; links: string[]; metadata: Record<string, MetadataValue>; postings: RegisterPosting[]; }
export interface RegisterAccountTypes { assets: string; liabilities: string; income: string; expenses: string; }
export interface RegisterResult {
  range: AppliedRange;
  truncated: boolean;
  transactions: RegisterTransaction[];
  accountTypes?: RegisterAccountTypes;
}
export interface SpendCategory { account: string; commodity: string; }
export interface MonthlySpendPeriod {
  month?: string;
  /** 事实截止日，包含当天。 */
  asOf: string;
  /** 可选归属区间结束日，包含当天。 */
  periodEnd?: string;
}
export interface MonthlySpendQuery extends MonthlySpendPeriod {
  detail?: SpendCategory & { page?: number };
}
export interface PendingRefundPageQuery extends MonthlySpendPeriod {
  page: number;
}
export interface SpendTransaction {
  transaction: RegisterTransaction;
  attributedDate: string;
  amount: MoneyAmount;
}
export interface SpendEntry {
  transactionId: string;
  date: string;
  attributedDate: string;
  accounts: AccountAmounts[];
}
export interface PendingRefund {
  transactionId: string;
  transaction: RegisterTransaction;
  amounts: MoneyAmount[];
}
export interface RefundAllocation extends MoneyAmount { account: string; }
export interface RefundPreviewQuery {
  asOf: string;
  refundId: string;
  purchaseId?: string;
  allocations?: RefundAllocation[];
}
export interface RefundPurchaseCandidate {
  transactionId: string;
  date: string;
  payee: string | null;
  narration: string;
  amounts: MoneyAmount[];
  ambiguous: boolean;
}
export type RefundPreview =
  | { status: "refund_unavailable" | "purchase_unavailable"; reason: "ambiguous" | "ineligible" }
  | { status: "choose_purchase"; refund: RegisterTransaction; candidates: RefundPurchaseCandidate[] }
  | { status: "allocate"; refund: RegisterTransaction; purchase: RegisterTransaction; month: string;
      amounts: MoneyAmount[]; options: RefundAllocation[]; invalidAllocation: boolean }
  | { status: "ready"; refund: RegisterTransaction; purchase: RegisterTransaction; month: string;
      allocations: RefundAllocation[]; snapshot: string };
interface MonthlySpendReport extends ReportSection {
  month: string;
  asOf: string;
  begin: string;
  end: string;
  months: string[];
}
export interface MonthlySpendSummary extends MonthlySpendReport {
  pendingRefundCount: number;
  pendingRefundAmounts: MoneyAmount[];
}
export interface PendingRefundPage {
  pendingRefunds: PendingRefund[];
  matchedCount: number;
}
export interface MonthlySpend extends MonthlySpendReport {
  entries: SpendEntry[];
  pendingRefunds: PendingRefund[];
  detail?: SpendTransaction[];
  /** 指定明细页时，明细在切片前的匹配条数。 */
  detailMatchedCount?: number;
}
export interface BalanceResult {
  range: AppliedRange;
  accounts: AccountAmounts[];
  totals: MoneyAmount[];
  accountTypes?: Pick<RegisterAccountTypes, "assets" | "liabilities">;
}
export interface IncomeStatement { range: AppliedRange; income: ReportSection; expenses: ReportSection; netIncome: MoneyAmount[]; }
export interface BalanceSheet { range: AppliedRange; assets: ReportSection; liabilities: ReportSection; equity: ReportSection; totals: { assets: MoneyAmount[]; liabilitiesAndEquity: MoneyAmount[]; }; }
export interface DuplicateWarning {
  candidateIndex: number;
  source: "ledger" | "batch";
  matchedCandidateIndex: number | null;
  existingDate: string;
  existingPayee: string | null;
  existingNarration: string;
  reasons: Array<"same_payee_and_narration" | "same_expense_accounts">;
}
export interface AmountSummary { commodity: string; income: string; expenses: string; netIncome: string; }
export interface TransactionPreview {
  targetFile: string;
  createsFile: boolean;
  transactions: string[];
  transactionText: string;
  validation: "passed";
  amountSummary: AmountSummary[];
  duplicateWarnings: DuplicateWarning[];
}
export interface TransactionCommit { targetFile: string; transactions: string[]; transactionText: string; warnings?: string[]; }
/** 上层唯一依赖的账本领域 seam。 */
export interface LedgerEngine {
  validateJournal(signal?: AbortSignal): Promise<{ valid: true }>;
  listAccounts(signal?: AbortSignal): Promise<{ accounts: string[] }>;
  queryRegister(query?: RegisterQuery, signal?: AbortSignal): Promise<RegisterResult>;
  getRefundPreview(query: RefundPreviewQuery, signal?: AbortSignal): Promise<RefundPreview>;
  getMonthlySpend(query: MonthlySpendQuery, signal?: AbortSignal): Promise<MonthlySpend>;
  getBalance(query?: BalanceQuery, signal?: AbortSignal): Promise<BalanceResult>;
  getIncomeStatement(range?: DateRange, signal?: AbortSignal): Promise<IncomeStatement>;
  getBalanceSheet(range?: DateRange, signal?: AbortSignal): Promise<BalanceSheet>;
}
