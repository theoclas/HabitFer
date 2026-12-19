/** El libro de una cuenta (Personal, Negocio u Otro): dos libros separados. */
export type FinanceAccountType = "PERSONAL" | "BUSINESS" | "OTHER";
export type FinanceAccountKind = "SAVINGS" | "CHECKING" | "CASH" | "WALLET" | "CREDIT_CARD" | "INVESTMENT" | "OTHER";
export type CreditStatus = "ACTIVE" | "PAID_OFF" | "CANCELLED";
export type InstallmentStatus = "PENDING" | "PAID" | "SKIPPED";
export type CategoryKind = "EXPENSE" | "INCOME";
export type TxType = "INCOME" | "EXPENSE" | "TRANSFER" | "ADJUSTMENT";
export type MovementType = TxType | "INSTALLMENT";
/** Lo que se anota a mano (los ajustes salen de «Cuadrar»). */
export type EntryType = "EXPENSE" | "INCOME" | "TRANSFER";

export type FinanceAccount = {
  id: string;
  userId: string;
  name: string;
  /** El libro. */
  type: FinanceAccountType;
  kind: FinanceAccountKind;
  institution: string | null;
  last4: string | null;
  currency: string;
  color: string | null;
  openingBalance: number;
  /** Último cuadre con el banco (AAAA-MM-DD). */
  reconciledAt: string | null;
  reconciledBalance: number | null;
  /** Momento del cuadre (si fue con el saldo de ese mismo día). */
  reconciledMoment: string | null;
  /** Algo de lo ya cuadrado cambió: ya no cuadra. */
  reconcileStale: boolean;
  /** Saldo de hoy (en una tarjeta, negativo = lo que debes). */
  balance: number | null;
  createdAt: string;
  updatedAt: string;
  /** null = activa; con fecha = en la papelera. */
  archivedAt: string | null;
};

export type FinanceCategory = {
  id: string;
  kind: CategoryKind;
  parentId: string | null;
  name: string;
  icon: string | null;
  color: string | null;
  systemKey: string | null;
  sortOrder: number;
  archivedAt: string | null;
  /** Veces que se usó en los últimos 90 días. */
  uses: number;
};

/** En qué se fue lo pagado a un crédito (si se sabe). `waived` no es plata: lo que el banco no cobró. */
export type MovementBreakdown = { principal: number; interest: number; charges: number; other: number; waived: number };

export type MovementItem = {
  id: string;
  /** `payment`: un pago de «Registrar pago» (sale una vez de su cuenta, con su reparto). */
  kind: "tx" | "installment" | "payment";
  type: MovementType;
  date: string;
  /** Positivo, salvo en los ajustes. */
  amount: number;
  /** Lo que le hizo a lo que se mira: + entró, − salió, 0 se movió entre tus cuentas. */
  effect: number;
  title: string;
  accountId: string;
  accountName: string;
  accountColor: string | null;
  toAccountId: string | null;
  toAccountName: string | null;
  categoryId: string | null;
  categoryName: string | null;
  categoryIcon: string | null;
  merchant: string | null;
  note: string | null;
  source: string | null;
  needsReview: boolean;
  creditId: string | null;
  creditName: string | null;
  createdAt: string | null;
  /** Lo pagado a un crédito: capital, intereses, seguros y cargos (si se sabe). */
  breakdown?: MovementBreakdown | null;
  /** Solo en los pagos: cuota, abono o cancelación. */
  paymentKind?: CreditPaymentKind | null;
};

export type MovementTotals = {
  income: number;
  expense: number;
  installments: number;
  transfersIn: number;
  transfersOut: number;
  adjustments: number;
  net: number;
  count: number;
  /** De lo pagado a créditos con reparto conocido: lo que bajó la deuda y lo que costó. */
  creditPrincipal?: number;
  creditCost?: number;
};

export type MovementsResponse = {
  items: MovementItem[];
  totals: MovementTotals;
  truncated: boolean;
  /** «Revisado hasta aquí» de la cuenta filtrada (con el momento, si fue con el saldo de ese día). */
  reconciled: { date: string; balance: number; stale: boolean; moment: string | null } | null;
};

export type MovementsQuery = {
  from?: string;
  to?: string;
  accountId?: string;
  book?: FinanceAccountType;
  type?: MovementType;
  categoryId?: string;
  q?: string;
  min?: number;
  max?: number;
  limit?: number;
};

export type CreditInstallment = {
  id: string;
  creditId: string;
  dueDate: string;
  amount: number;
  status: InstallmentStatus;
  paidAt: string | null;
  /** Día real del pago (AAAA-MM-DD). */
  paidDate: string | null;
  /** Lo que se pagó de verdad; null = el valor de la cuota. */
  paidAmount: number | null;
  /** Cuenta de donde salió; null = la del crédito. */
  paidAccountId: string | null;
  /** Número de la cuota en la tabla (créditos con tasa). */
  seq: number | null;
  termsId: string | null;
  /** Partes de la cuota (créditos con tasa; null en los de antes). */
  principalPart: number | null;
  interestPart: number | null;
  insurancePart: number | null;
  feesPart: number | null;
  lateInterestPart: number | null;
  openingBalance: number | null;
  closingBalance: number | null;
  /** Cuota reemplazada por condiciones nuevas (se guarda, ya no se paga). */
  supersededAt: string | null;
  supersededReason: SupersededReason | null;
  /** Qué la reemplazó: un abono, un pago reversado o cancelar el crédito. */
  supersededCause?: "EXTRA_PAYMENT" | "PAYMENT_REVERSED" | "PAID_OFF" | null;
  supersededPaymentId?: string | null;
  /** Pagada con «Registrar pago» (no con «Pagar» de antes). */
  paidByPayments?: boolean;
  /** Lo que los pagos ya cubrieron (si va pagada en parte). */
  coveredAmount?: number;
  /** Lo que falta de esta cuota. */
  remaining?: number;
};

/* ---------- Créditos con tasa (fase 1) ---------- */

export type CreditMode = "SIMPLE" | "FINANCIAL";
export type CreditKind =
  | "PERSONAL_LOAN"
  | "CONSUMER"
  | "MORTGAGE"
  | "VEHICLE"
  | "MOTORCYCLE"
  | "EDUCATION"
  | "CREDIT_CARD"
  | "FINANCED_PURCHASE"
  | "STORE_CREDIT"
  | "PRIVATE_LOAN"
  | "FAMILY_LOAN"
  | "NO_INTEREST"
  | "FOREIGN_CURRENCY"
  | "INFORMAL"
  | "OTHER";
export type CreditLenderType = "FINANCIAL_ENTITY" | "PERSON" | "FAMILY" | "MERCHANT" | "PLATFORM" | "OTHER";
export type CreditOwnership = "OWN" | "THIRD_PARTY" | "SHARED";
export type LegacyTotalMeaning = "PRINCIPAL" | "TOTAL_TO_PAY" | "CURRENT_BALANCE" | "UNKNOWN";
export type AmortizationSystem = "FRENCH" | "GERMAN" | "AMERICAN" | "ZERO_INTEREST" | "CUSTOM" | "MANUAL";
export type DayCount = "MONTHLY_UNIFORM" | "ACT_365" | "ACT_360" | "D30_360";
export type RateKind = "EA" | "EM" | "NOMINAL";
export type RateTiming = "VENCIDA" | "ANTICIPADA";
export type RateType = "FIXED" | "VARIABLE";
export type RateSource = "CONTRACT" | "IMPLIED" | "USER_ESTIMATE" | "NONE";
export type ChargeType = "LIFE_INSURANCE" | "UNEMPLOYMENT_INSURANCE" | "VEHICLE_INSURANCE" | "HANDLING_FEE" | "ADMIN_FEE" | "OTHER";
export type ChargeCalc = "FIXED" | "PCT_BALANCE" | "PCT_ORIGINAL";
export type ChargeFrequency = "EVERY_PERIOD" | "ANNUAL" | "ONCE";
export type SupersededReason = "REPLACED_BY_TERMS" | "INCLUDED_IN_BALANCE";
export type OverdueAction = "PAID" | "INCLUDED_IN_BALANCE";
export type SolveField = "principal" | "rate" | "periods" | "installment" | "firstDueDate";

/** Condiciones vigentes de un crédito con tasa (con su versión: también es el historial de tasas). */
export type CreditTermsReason = "INITIAL" | "REFINANCE" | "RATE_CHANGE" | "CORRECTION" | "OTHER";

export const TERMS_REASON_LABELS: Record<CreditTermsReason, string> = {
  INITIAL: "Al registrarlo",
  REFINANCE: "Refinanciación",
  RATE_CHANGE: "Cambio de tasa",
  CORRECTION: "Corrección de datos",
  OTHER: "Otro motivo",
};

export type CreditTerms = {
  id: string;
  version: number;
  /** Por qué cambiaron (null en las de antes de la fase 2). */
  reason?: CreditTermsReason | null;
  effectiveFrom: string;
  /**
   * Desde qué día se puede anotar un pago: desde que rigen o, si empiezan más adelante (se cambiaron con la cuota del
   * periodo ya pagada), desde el día en que se anotaron.
   */
  paymentsFrom?: string;
  system: AmortizationSystem;
  periodMonths: number;
  dayCount: DayCount;
  hasInterest: boolean;
  rateType: RateType;
  /** La tasa como se escribió (29.25) y su forma. */
  rateInput: number | null;
  rateKind: RateKind | null;
  compoundingPerYear: number | null;
  rateTiming: RateTiming | null;
  /** Normalizadas, en texto decimal (0.2925). */
  eaRate: string | null;
  periodicRate: string | null;
  rateSource: RateSource;
  rateLabels: { ea: string; em: string } | null;
  startDate: string | null;
  principal: number;
  accruedInterest: number;
  lateInterest: number;
  otherAccrued: number;
  declaredDebt: number | null;
  periods: number | null;
  installment: number | null;
  firstDueDate: string;
  customPlan: unknown;
  manualRows: unknown;
  note: string | null;
  createdAt: string;
};

export type CreditCharge = {
  id: string;
  name: string;
  type: ChargeType;
  calc: ChargeCalc;
  /** Pesos (FIXED) o porcentaje (0.05 = 0,05 %), en texto decimal. */
  value: string;
  frequency: ChargeFrequency;
  startDate: string | null;
  endDate: string | null;
  included: boolean;
  accrued: number | null;
};

export type Credit = {
  id: string;
  userId: string;
  accountId: string;
  name: string;
  totalAmount: number;
  installmentAmount: number;
  status: CreditStatus;
  createdAt: string;
  updatedAt: string;
  account: { id: string; name: string; color: string | null; archived: boolean };
  mode: CreditMode;
  kind: CreditKind | null;
  lenderType: CreditLenderType | null;
  ownership: CreditOwnership;
  ownSharePct: number | null;
  institution: string | null;
  reference: string | null;
  description: string | null;
  holderName: string | null;
  currency: string;
  originalPrincipal: number | null;
  disbursementDate: string | null;
  originalTermPeriods: number | null;
  installmentsPaidDeclared: number | null;
  minimumPayment: number | null;
  plannedPayment: number | null;
  paymentDay: number | null;
  legacyTotalMeaning: LegacyTotalMeaning | null;
  financialSince: string | null;
  terms: CreditTerms | null;
  charges: CreditCharge[];
  /** Capital que falta (solo créditos con tasa). */
  principalOutstanding: number | null;
  capitalProgress: { amortized: string | null; percent: string | null } | null;
  installments: CreditInstallment[];
  /** Cuotas reemplazadas por condiciones nuevas: historia, ya no se pagan. */
  replacedInstallments: CreditInstallment[];
  paidCount: number;
  paidTotal: number;
  pendingCount: number;
  pendingTotal: number;
  overdueCount: number;
  overdueTotal: number;
  nextDue: { id: string; dueDate: string; amount: number; remaining?: number; daysLate: number } | null;
  /** Pagos de «Registrar pago» (activos). */
  paymentsCount?: number;
  paymentsTotal?: number;
  extraPrincipalTotal?: number;
  interestPaidByPayments?: number;
  lastPaymentDate?: string | null;
};

/** Un aviso del motor, en español claro. `field` dice qué dato revisar. */
export type EngineMessage = { level: "error" | "warning" | "info"; code: string; text: string; field?: string };

export type RateOut = {
  ea: string;
  em: string;
  periodic: string;
  nominalMonthly: string;
  daily365: string;
  daily360: string;
  input: { percent: string; kind: RateKind; compoundingPerYear: number | null; timing: RateTiming | null };
  labels: { ea: string; em: string; emPrecise: string; nominalMonthly: string; daily: string };
};

export type RateEquivalence = RateOut & { messages: EngineMessage[] };

/** Una fila de la tabla de amortización (dinero en texto con dos decimales). */
export type ScheduleRow = {
  kind: "INSTALLMENT" | "EXTRA";
  seq: number | null;
  date: string;
  openingBalance: string;
  interest: string;
  principal: string;
  insurance: string;
  fees: string;
  lateInterest: string;
  payment: string;
  closingBalance: string;
  unpaidInterest: string;
  cumulativePrincipal: string;
  cumulativeInterest: string;
  cumulativePaid: string;
  charges: { name: string; amount: string; included: boolean; bucket: "insurance" | "fees" }[];
};

export type ScheduleSummary = {
  principal: string;
  periods: number;
  firstDueDate: string | null;
  endDate: string | null;
  levelInstallment: string | null;
  typicalPayment: string;
  firstPayment: string;
  lastPayment: string;
  maxPayment: string;
  totalPrincipal: string;
  totalInterest: string;
  totalInsurance: string;
  totalFees: string;
  totalLateInterest: string;
  totalExtra: string;
  totalPaid: string;
  totalCost: string;
  paidOff: boolean;
  remainingBalance: string;
};

export type DebtCheck = {
  expected: string;
  declared: string | null;
  difference: string | null;
  matches: boolean | null;
  message: EngineMessage | null;
};

/** Lo que el motor resolvió con lo que sabes (vista previa: 4 filas; tabla completa: todas). */
export type SolveResponse = {
  status: "OK" | "MISSING" | "INCONSISTENT";
  solvedFor: "INSTALLMENT" | "PERIODS" | "PRINCIPAL" | "RATE" | "NOTHING" | null;
  rateSource: RateSource;
  values: {
    principal: string | null;
    periods: number | null;
    installment: string | null;
    typicalPayment: string | null;
    lastPayment: string | null;
    rate: RateOut | null;
    noInterest: boolean;
  };
  missing: SolveField[];
  messages: EngineMessage[];
  assumptions: string[];
  alternatives: { label: string; text: string }[];
  schedule: {
    summary: ScheduleSummary;
    rate: RateOut | null;
    periodicRate: string;
    rows: ScheduleRow[];
    rowsTotal: number;
  } | null;
  /** Avisos que dependen de hoy (cuotas anteriores a hoy) o de la deuda que escribiste. */
  notices: EngineMessage[];
  pastInstallments: number;
  debt: DebtCheck | null;
};

export type ScenarioMetrics = {
  principalOutstanding: string;
  nextInstallment: string;
  futureInterest: string;
  futureCharges: string;
  remainingInstallments: number;
  endDate: string | null;
  futureTotal: string;
};

export type ExtraScenario = ScenarioMetrics & {
  interestSaved: string;
  installmentsSaved: number;
  monthlyRelief: string;
  freeFrom: string | null;
  balances: { date: string; balance: string }[];
};

/** Simular un abono: antes, reducir plazo, reducir cuota y cancelar todo. */
export type ExtraComparison = {
  date: string;
  amount: string;
  payoffAmount: string;
  coversPayoff: boolean;
  before: ScenarioMetrics & { balances: { date: string; balance: string }[] };
  reduceTerm: ExtraScenario | null;
  reduceInstallment: ExtraScenario | null;
  payoff: { amount: string; interestSaved: string; installmentsSaved: number };
  messages: EngineMessage[];
  assumptions: string[];
};

/** «Tu plan»: lo que pasa si pagas lo que planeas cada periodo. */
export type PlannedPaymentPlan =
  | { plannedPayment: number; available: false; message: string }
  | {
      plannedPayment: number;
      available: true;
      rows: ScheduleRow[];
      summary: ScheduleSummary;
      saved: { interest: string; installments: number; endDate: string | null };
      messages: EngineMessage[];
    };

export type CreditScheduleResponse = {
  creditId: string;
  terms: CreditTerms;
  charges: CreditCharge[];
  contract: { rows: ScheduleRow[]; summary: ScheduleSummary; rate: RateOut | null; messages: EngineMessage[]; assumptions: string[] };
  installments: CreditInstallment[];
  stats: {
    principalOutstanding: number;
    paidInterest: number;
    paidPrincipal: number;
    pendingInterest: number;
    pendingCharges: number;
    pendingTotal: number;
    pendingCount: number;
    overdueCount: number;
    endDate: string | null;
    pastNotRecorded: number;
    /** Abonado a capital con pagos de verdad y cuántos pagos. `interestSaved`: lo que te ahorras con los abonos (intereses, seguros y cargos). */
    extraPrincipal?: number;
    paymentsCount?: number;
    interestSaved?: number;
    installmentsSaved?: number;
  };
  plan: PlannedPaymentPlan | null;
};

/** Antes y después de completar la información financiera (o de cambiar condiciones). */
export type FinancialPreview = SolveResponse & {
  currentVersion: number;
  versionMatches: boolean;
  before: {
    mode: CreditMode;
    paidCount: number;
    pendingCount: number;
    pendingTotal: number;
    installmentAmount: number;
    endDate: string | null;
    totalAmount: number;
    legacyTotalMeaning: LegacyTotalMeaning | null;
    principalOutstanding: number | null;
    pendingInterest: number | null;
    /** Seguros y cargos de las cuotas pendientes (solo créditos con tabla). */
    pendingCharges: number | null;
    nextDueDate: string | null;
  };
  after: { count: number; total: string; interest: string; charges: string; endDate: string | null; typicalPayment: string; firstDueDate: string } | null;
  /** Al cambiar condiciones de un crédito con tasa: cuánto cambia lo que falta (positivo = ahorras). */
  savings?: {
    total: number;
    costs: number;
    installment: number;
    installmentsLess: number;
    endDateBefore: string | null;
    endDateAfter: string | null;
  } | null;
  overdue: { id: string; dueDate: string; amount: number }[];
  needsOverdueAction: boolean;
  replacedCount: number;
};

/** Indicadores de todos tus créditos y «Tu camino hacia una vida sin deudas». */
export type CreditsOverview = {
  today: string;
  counts: { active: number; finished: number; financial: number; withoutInfo: number };
  pendingTotal: number;
  ownPending: number;
  othersPending: number;
  principalOutstanding: number;
  month: { key: string; total: number; paid: number; pending: number; interest: number };
  overdue: { count: number; total: number };
  nextDue: { creditId: string; name: string; dueDate: string; amount: number; daysLate: number } | null;
  path: {
    currentDebt: number;
    monthlyCommitted: number;
    nextToFinish: { creditId: string; name: string; endDate: string | null; freedMonthly: number } | null;
    scheduledEndDate: string | null;
    debtFreeDate: string | null;
    pendingReasons: string[];
    timeline: { creditId: string; name: string; endDate: string | null; freedMonthly: number }[];
    cards: { id: string; name: string; balance: number }[];
  };
};

export type RatePayload = { percent: number; kind: RateKind; compoundingPerYear?: number; timing?: RateTiming };

export type ChargePayload = {
  name: string;
  type: ChargeType;
  calc: ChargeCalc;
  /** Pesos (FIXED) o porcentaje (0.05 = 0,05 %). */
  value: number;
  frequency: ChargeFrequency;
  startDate?: string;
  endDate?: string;
  included: boolean;
  accrued?: number;
};

/** Lo que sabes de tu crédito. Lo que no sabes, se deja vacío y el motor lo calcula si se puede. */
export type LoanTermsPayload = {
  system: AmortizationSystem;
  principal?: number;
  rate?: RatePayload;
  noInterest?: boolean;
  rateIsEstimate?: boolean;
  rateType?: RateType;
  periods?: number;
  installment?: number;
  periodMonths?: number;
  dayCount?: DayCount;
  startDate?: string;
  firstDueDate?: string;
  originalPrincipal?: number;
  charges?: ChargePayload[];
  accrued?: { interest?: number; late?: number; other?: number };
  declaredDebt?: number;
  customPayments?: { dueDate: string; amount: number }[];
  customDefault?: number;
  manualRows?: { dueDate: string; amount: number; principal?: number; interest?: number; insurance?: number; fees?: number }[];
  note?: string;
};

/** Datos generales: se agregan o cambian sin recalcular nada. `null` borra el dato. */
export type GeneralInfoPayload = {
  kind?: CreditKind | null;
  lenderType?: CreditLenderType | null;
  ownership?: CreditOwnership;
  ownSharePct?: number | null;
  institution?: string | null;
  reference?: string | null;
  description?: string | null;
  holderName?: string | null;
  minimumPayment?: number | null;
  plannedPayment?: number | null;
  paymentDay?: number | null;
  originalPrincipal?: number | null;
  disbursementDate?: string | null;
  originalTermPeriods?: number | null;
  installmentsPaidDeclared?: number | null;
};

export type CreateFinancialPayload = GeneralInfoPayload & { mode: "FINANCIAL"; accountId: string; name: string; terms: LoanTermsPayload };

export type CompleteFinancialPayload = GeneralInfoPayload & {
  /** La versión de condiciones que viste (0 si no tenía): si cambió mientras tanto, la API responde 409. */
  expectedVersion: number;
  /** Por qué cambian las condiciones (refinanciación, cambio de tasa…). */
  reason?: CreditTermsReason;
  legacyTotalMeaning?: LegacyTotalMeaning;
  overdueAction?: OverdueAction;
  terms: LoanTermsPayload;
};

export type DueItem = {
  id: string;
  creditId: string;
  creditName: string;
  accountId: string;
  accountName: string;
  dueDate: string;
  amount: number;
  daysLate?: number;
  /** Cuota de un crédito con tasa: se paga con «Registrar pago» en su crédito, no con «Pagar». */
  financial?: boolean;
};

export type FinanceProjectionMonth = {
  month: string;
  label: string;
  total: number;
  installments: { id: string; creditId: string; creditName: string; dueDate: string; amount: number }[];
};

export type AccountBalance = {
  id: string;
  name: string;
  type: FinanceAccountType;
  kind: FinanceAccountKind;
  color: string | null;
  institution: string | null;
  balance: number;
  reconciledAt: string | null;
};

export type FinanceSummary = {
  from: string;
  to: string;
  accountId: string | null;
  book: FinanceAccountType | null;
  today: string;
  totals: {
    income: number;
    expense: number;
    paidInstallments: number;
    transfersIn: number;
    transfersOut: number;
    adjustments: number;
    net: number;
    available: number;
    committed: number;
    overdue: number;
  };
  recent: MovementItem[];
  movementCount: number;
  overdue: DueItem[];
  upcoming: DueItem[];
  projection: FinanceProjectionMonth[];
  balances: { total: number; accounts: AccountBalance[] };
};

export type ParseResult = {
  type: EntryType;
  amount: number | null;
  assumedThousands: boolean;
  date: string;
  accountId: string | null;
  toAccountId: string | null;
  categoryId: string | null;
  merchant: string | null;
  note: string | null;
  unknown: string[];
  hints: string[];
};

export type FinanceKeyword = {
  id: string;
  keyword: string;
  categoryId: string | null;
  categoryName: string | null;
  categoryIcon: string | null;
  accountId: string | null;
  accountName: string | null;
};

export type FinanceShortcut = {
  id: string;
  label: string;
  icon: string | null;
  type: "INCOME" | "EXPENSE";
  amount: number;
  accountId: string;
  categoryId: string | null;
  merchant: string | null;
  sortOrder: number;
};

export type ShortcutSuggestion = {
  label: string | null;
  type: "INCOME" | "EXPENSE";
  accountId: string;
  categoryId: string | null;
  amount: number;
  merchant: string | null;
  count: number;
  lastDate: string;
};

export type QuickData = { shortcuts: FinanceShortcut[]; suggestions: ShortcutSuggestion[] };

export type AccountPayload = {
  name: string;
  type?: FinanceAccountType;
  kind?: FinanceAccountKind;
  color?: string;
  institution?: string;
  last4?: string;
  openingBalance?: number;
};
export type TransactionPayload = {
  type: EntryType;
  accountId: string;
  toAccountId?: string;
  amount: number;
  date: string;
  categoryId?: string | null;
  merchant?: string;
  note?: string;
  source?: "MANUAL" | "TEXT" | "SHORTCUT";
  rawText?: string;
};
export type TransactionUpdate = {
  type?: EntryType;
  accountId?: string;
  toAccountId?: string | null;
  amount?: number;
  date?: string;
  categoryId?: string | null;
  merchant?: string;
  note?: string;
};
export type BulkPayload = { ids: string[]; delete?: boolean; categoryId?: string | null; accountId?: string; date?: string };
export type CategoryPayload = { name: string; kind?: CategoryKind; parentId?: string; icon?: string; color?: string };
export type CategoryUpdate = { name?: string; parentId?: string | null; icon?: string; color?: string | null };
export type ShortcutPayload = {
  label: string;
  icon?: string;
  type?: "INCOME" | "EXPENSE";
  amount: number;
  accountId: string;
  categoryId?: string | null;
  merchant?: string;
};
export type CreditPayload = { accountId: string; name: string; totalAmount: number; installmentAmount: number; firstDueDate: string };
export type CreditUpdate = GeneralInfoPayload & { name?: string; accountId?: string; status?: CreditStatus; installmentAmount?: number };
export type ReplanPayload = { count: number; amount: number; firstDueDate: string; lastAmount?: number };
export type PayPayload = { paidDate?: string; paidAmount?: number; accountId?: string };
export type InstallmentUpdate = { dueDate?: string; amount?: number };
export type ReconcileResult = { account: FinanceAccount; adjustment: number; previousBalance: number };
export type FinanceImportReport = {
  accounts: number;
  categories: number;
  transactions: number;
  incomes: number;
  keywords: number;
  shortcuts: number;
  credits: number;
  installments: number;
  /** Pagos de créditos con su reparto (respaldo v4). */
  creditPayments?: number;
};

/** Los libros. */
export const ACCOUNT_TYPE_LABELS: Record<FinanceAccountType, string> = {
  PERSONAL: "Personal",
  BUSINESS: "Negocio",
  OTHER: "Otro",
};

export const ACCOUNT_KIND_LABELS: Record<FinanceAccountKind, string> = {
  SAVINGS: "Ahorros",
  CHECKING: "Corriente",
  CASH: "Efectivo",
  WALLET: "Billetera (Nequi, Daviplata)",
  CREDIT_CARD: "Tarjeta de crédito",
  INVESTMENT: "Inversión",
  OTHER: "General",
};

export const ACCOUNT_KIND_ICONS: Record<FinanceAccountKind, string> = {
  SAVINGS: "🏦",
  CHECKING: "🏛️",
  CASH: "💵",
  WALLET: "📱",
  CREDIT_CARD: "💳",
  INVESTMENT: "📈",
  OTHER: "🗂️",
};

export const ENTRY_TYPE_LABELS: Record<EntryType, string> = {
  EXPENSE: "Gasto",
  INCOME: "Ingreso",
  TRANSFER: "Transferencia",
};

export const MOVEMENT_TYPE_LABELS: Record<MovementType, string> = {
  INCOME: "Ingresos",
  EXPENSE: "Gastos",
  TRANSFER: "Transferencias",
  ADJUSTMENT: "Ajustes",
  INSTALLMENT: "Cuotas",
};

export const CREDIT_STATUS_LABELS: Record<CreditStatus, string> = {
  ACTIVE: "Activo",
  PAID_OFF: "Pagado",
  CANCELLED: "Cancelado",
};

/** Bancos y billeteras de Colombia, para sugerir al crear una cuenta. */
export const INSTITUTIONS = [
  "Bancolombia",
  "Nequi",
  "Daviplata",
  "Davivienda",
  "Banco de Bogotá",
  "BBVA",
  "Nu",
  "Banco de Occidente",
  "Banco Popular",
  "AV Villas",
  "Scotiabank Colpatria",
  "Banco Caja Social",
  "Itaú",
  "Banco Falabella",
  "Lulo Bank",
  "RappiPay",
  "Movii",
  "Banco Agrario",
  "Banco Pichincha",
  "Banco Finandina",
  "Ualá",
  "Global66",
  "Dale!",
];

/* ---------- Pagos de verdad (fase 2) ---------- */

export type CreditPaymentKind = "INSTALLMENT" | "EXTRA" | "PAYOFF";
export type CreditExtraStrategy = "REDUCE_TERM" | "REDUCE_INSTALLMENT";
export type CreditPaymentStatus = "ACTIVE" | "REVERSED";
export type CreditAllocationPart = "LATE_INTEREST" | "INTEREST" | "INSURANCE" | "FEES" | "PRINCIPAL" | "OTHER" | "WAIVED";

export const PAYMENT_KIND_LABELS: Record<CreditPaymentKind, string> = {
  INSTALLMENT: "Cuota",
  EXTRA: "Abono a capital",
  PAYOFF: "Cancelar el crédito",
};

export const ALLOCATION_PART_LABELS: Record<CreditAllocationPart, string> = {
  LATE_INTEREST: "Mora",
  INTEREST: "Intereses",
  INSURANCE: "Seguros",
  FEES: "Cargos",
  PRINCIPAL: "Capital",
  OTHER: "Cobrado de más",
  WAIVED: "No cobrado",
};

/** Lo de un pago por concepto. `extraPrincipal` = capital abonado por fuera de las cuotas. */
export type PaymentTotals = { principal: number; extraPrincipal: number; interest: number; charges: number; other: number; waived: number };

export type CreditPaymentAllocation = {
  installmentId: string | null;
  seq: number | null;
  dueDate: string | null;
  part: CreditAllocationPart;
  amount: number;
};

export type CreditPayment = {
  id: string;
  kind: CreditPaymentKind;
  status: CreditPaymentStatus;
  date: string;
  amount: number;
  accountId: string;
  termsId: string | null;
  extraAmount: number;
  extraDate: string | null;
  extraStrategy: CreditExtraStrategy | null;
  note: string | null;
  createdAt: string;
  reversedAt: string | null;
  reversalReason: string | null;
  totals: PaymentTotals;
  allocations: CreditPaymentAllocation[];
};

export type CreditPaymentInput = {
  kind: CreditPaymentKind;
  date: string;
  amount: number;
  strategy?: CreditExtraStrategy;
  bankCharged?: boolean;
  accountId?: string;
};

/** Lo que pasa con una cuota: lo que debía, lo que paga este pago y lo que le queda. */
export type InstallmentEffect = {
  id: string;
  seq: number | null;
  dueDate: string;
  amount: string;
  owedBefore: string;
  paidNow: string;
  owedAfter: string;
  completes: boolean;
  waived: string;
  charged: string;
};

export type PaymentPreview = {
  kind: CreditPaymentKind;
  date: string;
  amount: number;
  accountId: string;
  allocations: CreditPaymentAllocation[];
  installments: InstallmentEffect[];
  totals: PaymentTotals;
  /** Lo que se debe de las cuotas que cubre y, al cancelar, todo lo que se necesita. */
  due: string;
  needed: string;
  extra: { amount: string; date: string; mode: CreditExtraStrategy; interest: string; lateInterest: string; insurance: string; fees: string; principal: string } | null;
  payoffAmount: string | null;
  paysOff: boolean;
  excess: string;
  waived: string;
  charged: string;
  /** Antes y después del abono (null si no hay abono). */
  comparison: ExtraComparison | null;
  supportsReduceInstallment: boolean;
  overdueCount: number;
  messages: EngineMessage[];
  assumptions: string[];
  /** Con ella la API sabe si el crédito cambió desde esta vista previa. */
  stateToken: string;
};

export type CreditPaymentResult = { duplicate: boolean; payment: CreditPayment; credit: Credit };

export type CreditPaymentHistory = {
  /** `dateFrom`: desde qué día puede ir su fecha (el de las condiciones con que se repartió). */
  payments: (CreditPayment & { canReverse: boolean; canEditDate: boolean; dateFrom?: string | null })[];
  /** Cuotas pagadas con «Pagar» de antes. */
  legacy: {
    installmentId: string;
    seq: number | null;
    dueDate: string;
    date: string | null;
    amount: number;
    accountId: string;
    principalPart: number | null;
    interestPart: number | null;
  }[];
  summary: {
    /** Lo mínimo para quedar al día: lo vencido y la cuota de este periodo. */
    minimumDue: number;
    nextDueDate: string | null;
    minimumPayment: number | null;
    plannedPayment: number | null;
    paidThisMonth: number;
    extraPrincipalTotal: number;
    paymentsTotal: number;
    paymentsCount: number;
    lastPaymentDate: string | null;
    overdueCount: number;
  };
};
