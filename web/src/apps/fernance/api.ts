import { api } from "../../api/client";
import type {
  AccountPayload,
  BulkPayload,
  CategoryPayload,
  CategoryUpdate,
  CompleteFinancialPayload,
  CreateFinancialPayload,
  Credit,
  CreditPayload,
  CreditPayment,
  CreditPaymentHistory,
  CreditPaymentInput,
  CreditPaymentResult,
  CreditScheduleResponse,
  CreditsOverview,
  CreditUpdate,
  ExtraComparison,
  FinancialPreview,
  LoanTermsPayload,
  RateEquivalence,
  RatePayload,
  SolveResponse,
  FinanceAccount,
  FinanceAccountType,
  FinanceCategory,
  FinanceImportReport,
  FinanceKeyword,
  FinanceShortcut,
  FinanceSummary,
  InstallmentUpdate,
  MovementItem,
  MovementsQuery,
  MovementsResponse,
  ParseResult,
  PaymentPreview,
  PayPayload,
  QuickData,
  ReconcileResult,
  ReplanPayload,
  ShortcutPayload,
  TransactionPayload,
  TransactionUpdate,
} from "./types";

/** Lo que se mira: una cuenta, un libro o todo. */
export type ScopeParams = { accountId?: string; book?: FinanceAccountType };

/* ---------- Cuentas ---------- */

export async function fetchFinanceAccounts(opts: { archived?: boolean } = {}) {
  const { data } = await api.get<FinanceAccount[]>("/fernance/accounts", { params: opts.archived ? { archivadas: "1" } : undefined });
  return data;
}

export async function createFinanceAccount(payload: AccountPayload) {
  const { data } = await api.post<FinanceAccount>("/fernance/accounts", payload);
  return data;
}

export async function updateFinanceAccount(id: string, payload: Partial<AccountPayload>) {
  const { data } = await api.patch<FinanceAccount>("/fernance/accounts/" + id, payload);
  return data;
}

/** A la papelera (se puede restaurar). */
export async function archiveFinanceAccount(id: string) {
  const { data } = await api.delete<FinanceAccount>("/fernance/accounts/" + id);
  return data;
}

export async function restoreFinanceAccount(id: string) {
  const { data } = await api.post<FinanceAccount>("/fernance/accounts/" + id + "/restore");
  return data;
}

/** Para siempre, con sus movimientos y créditos. Solo desde la papelera. */
export async function purgeFinanceAccount(id: string) {
  await api.delete("/fernance/accounts/" + id + "/permanent");
}

/** Cuadrar con el banco: el saldo que dice el banco (y su fecha, por defecto hoy). */
export async function reconcileAccount(id: string, balance: number, date?: string) {
  const { data } = await api.post<ReconcileResult>("/fernance/accounts/" + id + "/reconcile", { balance, ...(date ? { date } : {}) });
  return data;
}

/* ---------- Movimientos ---------- */

export async function fetchMovements(params: MovementsQuery) {
  const { data } = await api.get<MovementsResponse>("/fernance/movements", { params });
  return data;
}

export async function createTransaction(payload: TransactionPayload) {
  const { data } = await api.post<MovementItem>("/fernance/transactions", payload);
  return data;
}

export async function updateTransaction(id: string, payload: TransactionUpdate) {
  const { data } = await api.patch<MovementItem>("/fernance/transactions/" + id, payload);
  return data;
}

export async function deleteTransaction(id: string) {
  await api.delete("/fernance/transactions/" + id);
}

export async function bulkTransactions(payload: BulkPayload) {
  const { data } = await api.post<{ count: number; skipped: number }>("/fernance/transactions/bulk", payload);
  return data;
}

/* ---------- Categorías, palabras y lo de siempre ---------- */

export async function fetchCategories(opts: { archived?: boolean } = {}) {
  const { data } = await api.get<FinanceCategory[]>("/fernance/categories", { params: opts.archived ? { archivadas: "1" } : undefined });
  return data;
}

export async function createCategory(payload: CategoryPayload) {
  const { data } = await api.post<FinanceCategory>("/fernance/categories", payload);
  return data;
}

export async function updateCategory(id: string, payload: CategoryUpdate) {
  const { data } = await api.patch<FinanceCategory>("/fernance/categories/" + id, payload);
  return data;
}

export async function archiveCategory(id: string) {
  const { data } = await api.delete<FinanceCategory>("/fernance/categories/" + id);
  return data;
}

export async function restoreCategory(id: string) {
  const { data } = await api.post<FinanceCategory>("/fernance/categories/" + id + "/restore");
  return data;
}

export async function parseMoneyText(text: string, signal?: AbortSignal) {
  const { data } = await api.post<ParseResult>("/fernance/parse", { text }, { signal });
  return data;
}

export async function fetchKeywords() {
  const { data } = await api.get<FinanceKeyword[]>("/fernance/keywords");
  return data;
}

export async function teachKeyword(payload: { keyword: string; categoryId?: string; accountId?: string }) {
  const { data } = await api.post<FinanceKeyword>("/fernance/keywords", payload);
  return data;
}

export async function deleteKeyword(id: string) {
  await api.delete("/fernance/keywords/" + id);
}

export async function fetchQuick() {
  const { data } = await api.get<QuickData>("/fernance/quick");
  return data;
}

export async function createShortcut(payload: ShortcutPayload) {
  const { data } = await api.post<FinanceShortcut>("/fernance/shortcuts", payload);
  return data;
}

export async function updateShortcut(id: string, payload: Partial<ShortcutPayload>) {
  const { data } = await api.patch<FinanceShortcut>("/fernance/shortcuts/" + id, payload);
  return data;
}

export async function deleteShortcut(id: string) {
  await api.delete("/fernance/shortcuts/" + id);
}

/* ---------- Créditos y cuotas ---------- */

export async function fetchCredits(params?: ScopeParams) {
  const { data } = await api.get<Credit[]>("/fernance/credits", { params });
  return data;
}

export async function fetchCredit(id: string) {
  const { data } = await api.get<Credit>("/fernance/credits/" + id);
  return data;
}

export async function createCredit(payload: CreditPayload) {
  const { data } = await api.post<Credit>("/fernance/credits", payload);
  return data;
}

export async function updateCredit(id: string, payload: CreditUpdate) {
  const { data } = await api.patch<Credit>("/fernance/credits/" + id, payload);
  return data;
}

export async function replanCredit(id: string, payload: ReplanPayload) {
  const { data } = await api.put<Credit>("/fernance/credits/" + id + "/plan", payload);
  return data;
}

export async function deleteCredit(id: string) {
  await api.delete("/fernance/credits/" + id);
}

export async function payInstallment(id: string, payload: PayPayload = {}) {
  const { data } = await api.patch<Credit>("/fernance/installments/" + id + "/pay", payload);
  return data;
}

export async function unpayInstallment(id: string) {
  const { data } = await api.patch<Credit>("/fernance/installments/" + id + "/unpay");
  return data;
}

export async function updateInstallment(id: string, payload: InstallmentUpdate) {
  const { data } = await api.patch<Credit>("/fernance/installments/" + id, payload);
  return data;
}

export async function deleteInstallment(id: string) {
  const { data } = await api.delete<Credit>("/fernance/installments/" + id);
  return data;
}

/* ---------- Créditos con tasa: motor (sin guardar) y crédito ---------- */

/** Equivalencias de una tasa: E.A., E.M., nominal y diaria. */
export async function engineRates(payload: RatePayload & { periodMonths?: number }, signal?: AbortSignal) {
  const { data } = await api.post<RateEquivalence>("/fernance/engine/rates", payload, { signal });
  return data;
}

/** Lo que sabes → lo que falta (cuota, plazo, capital o tasa implícita), con supuestos y avisos. */
export async function engineSolve(terms: LoanTermsPayload, signal?: AbortSignal) {
  const { data } = await api.post<SolveResponse>("/fernance/engine/solve", terms, { signal });
  return data;
}

/** La tabla completa sin guardar. */
export async function engineSchedule(terms: LoanTermsPayload, signal?: AbortSignal) {
  const { data } = await api.post<SolveResponse>("/fernance/engine/schedule", terms, { signal });
  return data;
}

export async function createFinancialCredit(payload: CreateFinancialPayload) {
  const { data } = await api.post<Credit>("/fernance/credits", payload);
  return data;
}

export async function fetchCreditsOverview() {
  const { data } = await api.get<CreditsOverview>("/fernance/credits/overview");
  return data;
}

export async function fetchCreditSchedule(id: string) {
  const { data } = await api.get<CreditScheduleResponse>("/fernance/credits/" + id + "/schedule");
  return data;
}

/** Antes y después de completar la información financiera o cambiar las condiciones. No guarda nada. */
export async function previewFinancial(id: string, payload: CompleteFinancialPayload, signal?: AbortSignal) {
  const { data } = await api.post<FinancialPreview>("/fernance/credits/" + id + "/financial/preview", payload, { signal });
  return data;
}

/** Aplica la información financiera (o las condiciones nuevas). 409 si la versión cambió mientras tanto. */
export async function applyFinancial(id: string, payload: CompleteFinancialPayload) {
  const { data } = await api.put<Credit>("/fernance/credits/" + id + "/financial", payload);
  return data;
}

/** ¿Qué pasa si abono? Antes, reducir plazo, reducir cuota y cancelar todo. No guarda nada. */
export async function simulateExtraPayment(id: string, payload: { date: string; amount: number }, signal?: AbortSignal) {
  const { data } = await api.post<ExtraComparison>("/fernance/credits/" + id + "/simulate/extra-payment", payload, { signal });
  return data;
}

/* ---------- Pagos de verdad (fase 2) ---------- */

/** Cómo se repartiría un pago (cuota, abono o cancelar) y qué le pasa a la tabla. No guarda nada. */
export async function previewCreditPayment(id: string, payload: CreditPaymentInput, signal?: AbortSignal) {
  const { data } = await api.post<PaymentPreview>("/fernance/credits/" + id + "/payments/preview", payload, { signal });
  return data;
}

/**
 * Registra el pago. `idempotencyKey` es la misma en los reintentos (doble clic, red): el pago se guarda una vez.
 * Con `stateToken` (de la vista previa), si el crédito cambió mientras tanto responde 409.
 */
export async function createCreditPayment(id: string, payload: CreditPaymentInput & { idempotencyKey: string; stateToken?: string; note?: string }) {
  const { data } = await api.post<CreditPaymentResult>("/fernance/credits/" + id + "/payments", payload);
  return data;
}

export async function fetchCreditPayments(id: string) {
  const { data } = await api.get<CreditPaymentHistory>("/fernance/credits/" + id + "/payments");
  return data;
}

/** Corrige la cuenta, el día (si no tiene abono) o la nota de un pago. */
export async function updateCreditPayment(paymentId: string, payload: { accountId?: string; date?: string; note?: string }) {
  const { data } = await api.patch<{ payment: CreditPayment; credit: Credit }>("/fernance/credit-payments/" + paymentId, payload);
  return data;
}

/** Reversa el último pago: las cuotas vuelven a como estaban y la plata vuelve a la cuenta. */
export async function reverseCreditPayment(paymentId: string, reason?: string) {
  const { data } = await api.post<{ payment: CreditPayment; credit: Credit }>("/fernance/credit-payments/" + paymentId + "/reverse", reason ? { reason } : {});
  return data;
}

/* ---------- Resumen y respaldo ---------- */

export async function fetchFinanceSummary(params?: ScopeParams & { from?: string; to?: string }) {
  const { data } = await api.get<FinanceSummary>("/fernance/summary", { params });
  return data;
}

/** Descarga el respaldo (JSON) o los movimientos (CSV) y devuelve el nombre del archivo. */
export async function downloadFinanceBackup(kind: "json" | "csv"): Promise<string> {
  const res = await api.get<Blob>(kind === "json" ? "/fernance/export" : "/fernance/export/csv", { responseType: "blob" });
  const header = String(res.headers["content-disposition"] ?? "");
  const name = /filename="([^"]+)"/.exec(header)?.[1] ?? (kind === "json" ? "ferfinance-respaldo.json" : "ferfinance-movimientos.csv");
  const url = URL.createObjectURL(res.data);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return name;
}

export async function importFinanceBackup(body: unknown) {
  const { data } = await api.post<FinanceImportReport>("/fernance/export/import", body, { timeout: 120000 });
  return data;
}
