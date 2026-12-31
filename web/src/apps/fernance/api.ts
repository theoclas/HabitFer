import { api } from "../../api/client";
import type {
  AccountPayload,
  OpeningChange,
  PlanDraft,
  RecurringTxMatch,
  BulkPayload,
  CategoryPayload,
  CategoryUpdate,
  CompleteFinancialPayload,
  CreatedMovement,
  CreateFinancialPayload,
  CreateOpenPayload,
  ReminderPayload,
  Credit,
  CreditPayload,
  CreditPayment,
  CreditPaymentHistory,
  CreditPaymentInput,
  CreditPaymentResult,
  CreditScheduleResponse,
  CreditsOverview,
  MonthlyCommitment,
  CreditUpdate,
  ExtraComparison,
  FinancialPreview,
  LoanTermsPayload,
  RateEquivalence,
  RatePayload,
  SolveResponse,
  FinanceAccount,
  FinanceAccountType,
  FinanceBalance,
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
  CardDetail,
  CardCurrencyPayload,
  CardProfilePayload,
  CardPurchase,
  CardPurchasePayload,
  CardStatementPayload,
  CardSummary,
  Cashflow,
  Fortnights,
  ConfirmRecurringPayload,
  ConfirmRecurringResult,
  FxRate,
  FxRatePayload,
  FxRatesResponse,
  TrmUpdate,
  FxScenariosResponse,
  MonthBudget,
  PlanPreview,
  PlansOverview,
  PreviewPlanPayload,
  Recurring,
  RecurringPayload,
  ResponsibilitiesView,
  RedeferPayload,
  RedeferPreview,
  SavePlanPayload,
  Capacity,
  CapacityPayload,
  DebtPath,
  Goal,
  GoalPayload,
  GoalsResponse,
  Health,
  CreditsDashboard,
  EvolutionPayload,
  EvolutionResponse,
  PlanningSettings,
  Projection,
  ProjectionQuery,
  Scenario,
  ScenarioComparison,
  ScenarioPayload,
  SettingsPayload,
  StrategiesPayload,
  StrategiesResponse,
  AlertSettingsPayload,
  AlertsResponse,
  AlertTestResult,
  CreditCharts,
  CreditFx,
  ExchangeInput,
  PurchaseInputs,
  PurchasePreview,
  SavedPurchase,
  BankStatement,
  CorrectionOptions,
  Reconciliation,
  ReconcilePreview,
} from "./types";

/** Lo que se mira: una cuenta, un libro o todo. */
export type ScopeParams = { accountId?: string; book?: FinanceAccountType };

/* ---------- Cuentas ---------- */

export async function fetchFinanceAccounts(opts: { archived?: boolean } = {}) {
  const { data } = await api.get<FinanceAccount[]>("/fernance/accounts", { params: opts.archived ? { archivadas: "1" } : undefined });
  return data;
}

/** Un 409 que pide confirmar (no un error): su mensaje, si es de ese tipo. */
export function conflictOf(err: unknown, code: string): { message: string } | null {
  const res = (err as { response?: { status?: number; data?: { code?: unknown; message?: unknown } } })?.response;
  return res?.status === 409 && res.data?.code === code ? { message: String(res.data.message ?? "") } : null;
}

export async function createFinanceAccount(payload: AccountPayload) {
  const { data } = await api.post<FinanceAccount>("/fernance/accounts", payload);
  return data;
}

/** Una tarjeta que ya existe empieza a llevar también otra moneda. */
export async function addCardCurrency(id: string, payload: CardCurrencyPayload) {
  const { data } = await api.post<FinanceAccount>("/fernance/accounts/" + id + "/currencies", payload);
  return data;
}

/** Los cambios del saldo inicial de una cuenta, el último primero. */
export async function fetchOpeningChanges(id: string) {
  const { data } = await api.get<OpeningChange[]>("/fernance/accounts/" + id + "/opening-changes");
  return data;
}

export async function updateFinanceAccount(id: string, payload: Partial<AccountPayload>) {
  const { data } = await api.patch<FinanceAccount>("/fernance/accounts/" + id, payload);
  return data;
}

/** Con qué cuenta abre FerFinance (null = con todas). Responde las cuentas activas. */
export async function setDefaultAccount(accountId: string | null) {
  const { data } = await api.put<FinanceAccount[]>("/fernance/accounts/default", { accountId });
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
export async function reconcileAccount(id: string, payload: { balance: number; date?: string; idempotencyKey?: string }) {
  const { data } = await api.post<ReconcileResult>("/fernance/accounts/" + id + "/reconcile", payload);
  return data;
}

/* ---------- Movimientos ---------- */

export async function fetchMovements(params: MovementsQuery) {
  const { data } = await api.get<MovementsResponse>("/fernance/movements", { params });
  return data;
}

export async function createTransaction(payload: TransactionPayload) {
  const { data } = await api.post<CreatedMovement>("/fernance/transactions", payload);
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

/** Cuántas cuotas salen de un total y una cuota (sin tasa), y cuándo termina. No guarda. */
export async function previewSimpleCredit(payload: { totalAmount: number; installmentAmount: number; firstDueDate: string; currency?: string }, signal?: AbortSignal) {
  const { data } = await api.post<PlanDraft>("/fernance/credits/simple/preview", payload, { signal });
  return data;
}

/** Cómo quedarían las cuotas que faltan al rehacerlas. No guarda. */
export async function previewReplan(payload: ReplanPayload, signal?: AbortSignal) {
  const { data } = await api.post<PlanDraft>("/fernance/credits/plan/preview", payload, { signal });
  return data;
}

export async function replanCredit(id: string, payload: ReplanPayload) {
  const { data } = await api.put<Credit>("/fernance/credits/" + id + "/plan", payload);
  return data;
}

/** El crédito visto en pesos: la tasa con que se anotó, la de hoy, la diferencia en cambio y las tasas de cada pago. */
export async function fetchCreditFx(id: string) {
  const { data } = await api.get<CreditFx>("/fernance/credits/" + id + "/fx");
  return data;
}

/** Deshace el paso a otra moneda: devuelve el crédito de antes, otra vez activo. */
export async function undoCreditCurrency(id: string) {
  const { data } = await api.post<Credit>("/fernance/credits/" + id + "/undo-currency");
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

/** Una deuda sin fecha fija: solo a quién y cuánto. */
export async function createOpenCredit(payload: CreateOpenPayload) {
  const { data } = await api.post<Credit>("/fernance/credits", payload);
  return data;
}

/** Corrige lo que se debe. `seenOwed` es lo que mostraba la pantalla: si cambió mientras tanto, la API responde 409. */
export async function updateOwed(id: string, payload: { owed: number; seenOwed: number; note?: string }) {
  const { data } = await api.put<Credit>("/fernance/credits/" + id + "/owed", payload);
  return data;
}

/** Le quita las cuotas a un crédito sin intereses: queda sin fecha fija. */
export async function convertToOpen(id: string, payload: ReminderPayload & { plannedPayment?: number | null }) {
  const { data } = await api.post<Credit>("/fernance/credits/" + id + "/open", payload);
  return data;
}

/** Le devuelve sus cuotas, tal como estaban. */
export async function undoOpenCredit(id: string) {
  const { data } = await api.post<Credit>("/fernance/credits/" + id + "/undo-open", {});
  return data;
}

export async function fetchCreditsOverview() {
  const { data } = await api.get<CreditsOverview>("/fernance/credits/overview");
  return data;
}

/** El compromiso de un mes con tus deudas (AAAA-MM; sin mes, el de hoy): mínimo, planeado, adicional y de dónde sale. */
export async function fetchCommitment(month?: string) {
  const { data } = await api.get<MonthlyCommitment>("/fernance/credits/commitment", { params: month ? { month } : undefined });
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
export async function updateCreditPayment(paymentId: string, payload: ExchangeInput & { accountId?: string; date?: string; note?: string }) {
  const { data } = await api.patch<{ payment: CreditPayment; credit: Credit }>("/fernance/credit-payments/" + paymentId, payload);
  return data;
}

/** Reversa el último pago: las cuotas vuelven a como estaban y la plata vuelve a la cuenta. */
export async function reverseCreditPayment(paymentId: string, reason?: string) {
  const { data } = await api.post<{ payment: CreditPayment; credit: Credit }>("/fernance/credit-payments/" + paymentId + "/reverse", reason ? { reason } : {});
  return data;
}

/* ---------- Conciliar con el banco ---------- */

/** Compara con el extracto y, con `correct`, muestra cómo quedaría corregido. No guarda nada. */
export async function previewReconcile(id: string, payload: { statement: BankStatement; correct?: CorrectionOptions }, signal?: AbortSignal) {
  const { data } = await api.post<ReconcilePreview>("/fernance/credits/" + id + "/reconcile/preview", payload, { signal });
  return data;
}

/** Guarda la comparación y, solo con `apply`, aplica la corrección que se vio (con su huella). */
export async function saveReconciliation(
  id: string,
  payload: { statement: BankStatement; note?: string; idempotencyKey: string; stateToken: string; apply?: CorrectionOptions & { token: string } },
) {
  const { data } = await api.post<{ duplicate: boolean; reconciliation: Reconciliation; credit: Credit }>("/fernance/credits/" + id + "/reconciliations", payload);
  return data;
}

export async function fetchReconciliations(id: string) {
  const { data } = await api.get<{ reconciliations: Reconciliation[] }>("/fernance/credits/" + id + "/reconciliations");
  return data;
}

/** Deshace una corrección: el crédito vuelve a como estaba. */
export async function undoAdjustment(adjustmentId: string, reason?: string) {
  const { data } = await api.post<{ credit: Credit }>("/fernance/credit-adjustments/" + adjustmentId + "/undo", reason ? { reason } : {});
  return data;
}

/* ---------- Resumen y respaldo ---------- */

export async function fetchFinanceSummary(params?: ScopeParams & { from?: string; to?: string }) {
  const { data } = await api.get<FinanceSummary>("/fernance/summary", { params });
  return data;
}

/** El balance del periodo: qué entró, qué salió, cuándo y en qué, con lo que se espera hasta el final. */
export async function fetchFinanceBalance(params: ScopeParams & { from: string; to: string }) {
  const { data } = await api.get<FinanceBalance>("/fernance/balance", { params });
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

/* ---------- Fase 3: tasas de cambio ---------- */

export async function fetchFxRates(currency?: string) {
  const { data } = await api.get<FxRatesResponse>("/fernance/fx/rates", { params: currency ? { currency } : undefined });
  return data;
}

export async function saveFxRate(payload: FxRatePayload) {
  const { data } = await api.post<FxRate>("/fernance/fx/rates", payload);
  return data;
}

export async function deleteFxRate(id: string) {
  await api.delete("/fernance/fx/rates/" + id);
}

/** Pone el dólar al día con la TRM oficial (datos abiertos del Gobierno). Solo se descarga: no se envía nada tuyo. */
export async function fetchTrm() {
  const { data } = await api.post<TrmUpdate>("/fernance/fx/trm", {}, { timeout: 20000 });
  return data;
}

export async function fxScenarios(payload: { amount: number; currency: string; rates?: { label: string; rate: number }[] }) {
  const { data } = await api.post<FxScenariosResponse>("/fernance/fx/scenarios", payload);
  return data;
}

/* ---------- Fase 3: tarjetas ---------- */

export async function fetchCards() {
  const { data } = await api.get<CardSummary[]>("/fernance/cards");
  return data;
}

export async function fetchCard(accountId: string) {
  const { data } = await api.get<CardDetail>("/fernance/cards/" + accountId);
  return data;
}

export async function saveCardProfile(accountId: string, payload: CardProfilePayload) {
  const { data } = await api.put<CardDetail>("/fernance/cards/" + accountId + "/profile", payload);
  return data;
}

export async function createCardStatement(accountId: string, payload: CardStatementPayload) {
  const { data } = await api.post<CardDetail>("/fernance/cards/" + accountId + "/statements", payload);
  return data;
}

export async function updateCardStatement(id: string, payload: Partial<CardStatementPayload>) {
  const { data } = await api.patch<CardDetail>("/fernance/cards/statements/" + id, payload);
  return data;
}

export async function deleteCardStatement(id: string) {
  const { data } = await api.delete<CardDetail>("/fernance/cards/statements/" + id);
  return data;
}

export async function previewCardPurchase(payload: CardPurchasePayload & { accountId: string }) {
  const { data } = await api.post<CardPurchase>("/fernance/cards/purchases/preview", payload);
  return data;
}

export async function createCardPurchase(accountId: string, payload: CardPurchasePayload & { idempotencyKey?: string }) {
  const { data } = await api.post<CardPurchase>("/fernance/cards/" + accountId + "/purchases", payload);
  return data;
}

export async function updateCardPurchase(id: string, payload: Partial<CardPurchasePayload>) {
  const { data } = await api.patch<CardPurchase>("/fernance/cards/purchases/" + id, payload);
  return data;
}

export async function cancelCardPurchase(id: string) {
  const { data } = await api.post<CardPurchase>("/fernance/cards/purchases/" + id + "/cancel", {});
  return data;
}

export async function deleteCardPurchase(id: string) {
  const { data } = await api.delete<{ ok: true; accountId: string }>("/fernance/cards/purchases/" + id);
  return data;
}

export async function previewRedefer(accountId: string, payload: RedeferPayload) {
  const { data } = await api.post<RedeferPreview>("/fernance/cards/" + accountId + "/redefer/preview", payload);
  return data;
}

export async function applyRedefer(accountId: string, payload: RedeferPayload) {
  const { data } = await api.post<CardPurchase>("/fernance/cards/" + accountId + "/redefer", payload);
  return data;
}

/* ---------- Fase 3: lo que se repite ---------- */

export async function fetchRecurring(opts: { book?: FinanceAccountType; archived?: boolean } = {}) {
  const { data } = await api.get<Recurring[]>("/fernance/recurring", {
    params: { ...(opts.book ? { book: opts.book } : {}), ...(opts.archived ? { archivados: "1" } : {}) },
  });
  return data;
}

export async function createRecurring(payload: RecurringPayload) {
  const { data } = await api.post<Recurring>("/fernance/recurring", payload);
  return data;
}

export async function updateRecurring(id: string, payload: RecurringPayload) {
  const { data } = await api.patch<Recurring>("/fernance/recurring/" + id, payload);
  return data;
}

/** Lo archiva (no borra lo ya confirmado). */
export async function archiveRecurring(id: string) {
  await api.delete("/fernance/recurring/" + id);
}

/** Lo restaura. Con `skipPaused`, lo que tocaba mientras estuvo pausado queda saltado (no sale como pendiente). */
export async function restoreRecurring(id: string, opts: { skipPaused?: boolean } = {}) {
  const { data } = await api.post<Recurring>("/fernance/recurring/" + id + "/restore", opts.skipPaused ? { skipPaused: true } : {});
  return data;
}

/** Confirma una vez: crea un solo movimiento real (aunque se confirme dos veces). */
export async function confirmRecurring(id: string, payload: ConfirmRecurringPayload) {
  const { data } = await api.post<ConfirmRecurringResult>("/fernance/recurring/" + id + "/confirm", payload);
  return data;
}

/** Los movimientos ya anotados que pueden ser el pago de esa vez. */
export async function fetchRecurringMatches(id: string, dueDate: string, signal?: AbortSignal) {
  const { data } = await api.get<RecurringTxMatch[]>("/fernance/recurring/" + id + "/matches", { params: { dueDate }, signal });
  return data;
}

/** Marca una vez con un movimiento que ya estaba anotado (no crea otro). */
export async function linkRecurring(id: string, dueDate: string, transactionId: string) {
  const { data } = await api.post<ConfirmRecurringResult>("/fernance/recurring/" + id + "/link", { dueDate, transactionId });
  return data;
}

export async function skipRecurring(id: string, dueDate: string) {
  const { data } = await api.post<Recurring>("/fernance/recurring/" + id + "/skip", { dueDate });
  return data;
}

/** Deshace lo confirmado o saltado de una vez (borra el movimiento que creó; si ya estaba anotado, se queda). */
export async function unconfirmRecurring(id: string, dueDate: string) {
  const { data } = await api.post<Recurring>("/fernance/recurring/" + id + "/unconfirm", { dueDate });
  return data;
}

/* ---------- Responsabilidades (arriendo, servicios, suscripciones…) ---------- */

/** Lo del mes por grupo, con los totales que suma la API. `brief`: solo lo del mes (para el Resumen). */
export async function fetchResponsibilities(params: { month?: string; book?: FinanceAccountType; brief?: boolean } = {}) {
  const { data } = await api.get<ResponsibilitiesView>("/fernance/responsibilities", {
    params: {
      ...(params.month ? { month: params.month } : {}),
      ...(params.book ? { book: params.book } : {}),
      ...(params.brief ? { breve: "1" } : {}),
    },
  });
  return data;
}

/* ---------- Fase 3: planes, presupuesto y calendario ---------- */

export async function fetchPlans() {
  const { data } = await api.get<PlansOverview>("/fernance/plans");
  return data;
}

export async function previewPlan(payload: PreviewPlanPayload) {
  const { data } = await api.post<PlanPreview>("/fernance/plans/preview", payload);
  return data;
}

export async function saveCreditPlan(creditId: string, payload: SavePlanPayload) {
  const { data } = await api.put<PlansOverview>("/fernance/plans/credit/" + creditId, payload);
  return data;
}

export async function saveCardPlan(accountId: string, payload: SavePlanPayload) {
  const { data } = await api.put<PlansOverview>("/fernance/plans/card/" + accountId, payload);
  return data;
}

export async function deletePlan(planId: string) {
  const { data } = await api.delete<PlansOverview>("/fernance/plans/" + planId);
  return data;
}

export async function fetchBudget(params: { month?: string; book?: FinanceAccountType } = {}) {
  const { data } = await api.get<MonthBudget>("/fernance/budget", { params });
  return data;
}

export async function fetchCalendar(params: { from?: string; to?: string; book?: FinanceAccountType; accountId?: string } = {}) {
  const { data } = await api.get<Cashflow>("/fernance/calendar", { params });
  return data;
}

/** El mes por quincenas, como una hoja: cuánto entra, qué se paga y cuánto queda. */
export async function fetchFortnights(params: { month: string; months?: number; book?: FinanceAccountType; accountId?: string }) {
  const { data } = await api.get<Fortnights>("/fernance/fortnights", { params });
  return data;
}

/* ---------- Fase 4: planear ---------- */

/** La proyección de la plata (nunca toca el saldo real). */
export async function fetchProjection(query: ProjectionQuery) {
  const { months, ...rest } = query;
  const { data } = await api.get<Projection>("/fernance/forecast/projection", {
    params: { ...rest, ...(months ? { months: String(months) } : {}) },
  });
  return data;
}

export async function fetchHealth() {
  const { data } = await api.get<Health>("/fernance/forecast/health");
  return data;
}

export async function fetchPlanningSettings() {
  const { data } = await api.get<PlanningSettings>("/fernance/forecast/settings");
  return data;
}

export async function savePlanningSettings(payload: SettingsPayload) {
  const { data } = await api.put<PlanningSettings>("/fernance/forecast/settings", payload);
  return data;
}

/** Capacidad de endeudamiento con lo que quieras cambiar (no guarda nada). */
export async function computeCapacity(payload: CapacityPayload, signal?: AbortSignal) {
  const { data } = await api.post<Capacity>("/fernance/forecast/capacity", payload, { signal });
  return data;
}

/** Las estrategias de pago con el mismo presupuesto (no guarda nada). */
export async function compareStrategies(payload: StrategiesPayload, signal?: AbortSignal) {
  const { data } = await api.post<StrategiesResponse>("/fernance/forecast/strategies", payload, { signal });
  return data;
}

/** Tablero de créditos: los tres escenarios de la deuda. No guarda nada. */
export async function fetchEvolution(payload: EvolutionPayload, signal?: AbortSignal) {
  const { data } = await api.post<EvolutionResponse>("/fernance/forecast/evolution", payload, { signal });
  return data;
}

/** Tablero de créditos: el compromiso frente a tus ingresos y el flujo de caja (real y proyectado). */
export async function fetchCreditsDashboard() {
  const { data } = await api.get<CreditsDashboard>("/fernance/forecast/dashboard");
  return data;
}

/** «Tu camino sin deudas»: los puntos del deslizador, ya calculados. */
export async function fetchDebtPath() {
  const { data } = await api.get<DebtPath>("/fernance/forecast/path");
  return data;
}

export async function fetchScenarios() {
  const { data } = await api.get<Scenario[]>("/fernance/scenarios");
  return data;
}

/** Un escenario sin guardarlo: antes y después. */
export async function previewScenario(payload: ScenarioPayload, signal?: AbortSignal) {
  const { data } = await api.post<ScenarioComparison>("/fernance/scenarios/preview", payload, { signal });
  return data;
}

export async function previewSavedScenario(id: string, signal?: AbortSignal) {
  const { data } = await api.post<ScenarioComparison>("/fernance/scenarios/" + id + "/preview", {}, { signal });
  return data;
}

export async function createScenario(payload: ScenarioPayload) {
  const { data } = await api.post<Scenario>("/fernance/scenarios", payload);
  return data;
}

export async function updateScenario(id: string, payload: ScenarioPayload) {
  const { data } = await api.put<Scenario>("/fernance/scenarios/" + id, payload);
  return data;
}

export async function deleteScenario(id: string) {
  await api.delete("/fernance/scenarios/" + id);
}

export async function fetchGoals() {
  const { data } = await api.get<GoalsResponse>("/fernance/goals");
  return data;
}

export async function createGoal(payload: GoalPayload) {
  const { data } = await api.post<Goal>("/fernance/goals", payload);
  return data;
}

export async function updateGoal(id: string, payload: GoalPayload) {
  const { data } = await api.patch<Goal>("/fernance/goals/" + id, payload);
  return data;
}

export async function archiveGoal(id: string) {
  const { data } = await api.post<Goal>("/fernance/goals/" + id + "/archive");
  return data;
}

export async function restoreGoal(id: string) {
  const { data } = await api.post<Goal>("/fernance/goals/" + id + "/restore");
  return data;
}

export async function deleteGoal(id: string) {
  await api.delete("/fernance/goals/" + id);
}

/* ---------- Fase 5: gráficas, Excel, avisos y compras ---------- */

/** Las seis gráficas de un crédito, calculadas en la API. */
export async function fetchCreditCharts(id: string) {
  const { data } = await api.get<CreditCharts>(`/fernance/credits/${id}/charts`);
  return data;
}

export type XlsxKind =
  | { kind: "credit"; id: string }
  | { kind: "credits" }
  | { kind: "movements"; params: Record<string, string | undefined> }
  | { kind: "projection"; params: Record<string, string | undefined> };

/** Descarga un Excel armado en la API y devuelve el nombre del archivo. */
export async function downloadXlsx(what: XlsxKind): Promise<string> {
  const path =
    what.kind === "credit"
      ? `/fernance/export/xlsx/credit/${what.id}`
      : what.kind === "credits"
        ? "/fernance/export/xlsx/credits"
        : `/fernance/export/xlsx/${what.kind}`;
  const params = "params" in what ? Object.fromEntries(Object.entries(what.params).filter(([, v]) => v !== undefined && v !== "")) : undefined;
  const res = await api.get<Blob>(path, { params, responseType: "blob", timeout: 120000 });
  const header = String(res.headers["content-disposition"] ?? "");
  const name = /filename="([^"]+)"/.exec(header)?.[1] ?? "ferfinance.xlsx";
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

export async function fetchAlerts() {
  const { data } = await api.get<AlertsResponse>("/fernance/alerts");
  return data;
}

export async function dismissAlert(key: string, fingerprint: string) {
  await api.post("/fernance/alerts/dismiss", { key, fingerprint });
}

export async function restoreAlert(key: string) {
  await api.post("/fernance/alerts/restore", { key });
}

export async function saveAlertSettings(payload: AlertSettingsPayload) {
  const { data } = await api.put<Pick<AlertsResponse, "settings" | "channels">>("/fernance/alerts/settings", payload);
  return data;
}

export async function testAlerts() {
  const { data } = await api.post<AlertTestResult>("/fernance/alerts/test");
  return data;
}

/** «¿Puedo permitirme esta compra?»: las seis opciones con tu proyección. Nunca guarda ni mueve plata. */
export async function previewPurchase(payload: PurchaseInputs, signal?: AbortSignal) {
  const { data } = await api.post<PurchasePreview>("/fernance/purchases/preview", payload, { signal, timeout: 60000 });
  return data;
}

export async function fetchPurchases() {
  const { data } = await api.get<SavedPurchase[]>("/fernance/purchases");
  return data;
}

export async function createPurchase(payload: PurchaseInputs) {
  const { data } = await api.post<SavedPurchase>("/fernance/purchases", payload);
  return data;
}

export async function updatePurchase(id: string, payload: PurchaseInputs) {
  const { data } = await api.put<SavedPurchase>(`/fernance/purchases/${id}`, payload);
  return data;
}

export async function deletePurchase(id: string) {
  await api.delete(`/fernance/purchases/${id}`);
}

export async function previewSavedPurchase(id: string) {
  const { data } = await api.post<PurchasePreview>(`/fernance/purchases/${id}/preview`, undefined, { timeout: 60000 });
  return data;
}
