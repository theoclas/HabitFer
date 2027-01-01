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
  /** El día en que tenía ese saldo: lo anotado antes es historia. null = va antes de todo lo anotado. */
  openingDate: string | null;
  /** Último cuadre con el banco (AAAA-MM-DD). */
  reconciledAt: string | null;
  reconciledBalance: number | null;
  /** Momento del cuadre (si fue con el saldo de ese mismo día). */
  reconciledMoment: string | null;
  /** Algo de lo ya cuadrado cambió: ya no cuadra. */
  reconcileStale: boolean;
  /** Es la cuenta con que abre FerFinance (una sola). */
  isDefault?: boolean;
  /** Es el saldo en otra moneda de esta tarjeta (null = es una cuenta por sí sola). */
  partOfId?: string | null;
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
  /** La moneda de la cuenta de salida (o de la cuenta del movimiento). */
  currency?: string;
  /** El valor en la moneda de lo que se mira (en pesos si se mezclan monedas). */
  baseAmount?: number;
  /** Transferencia entre monedas: lo que llegó, en la moneda de la cuenta de llegada. */
  toAmount?: number | null;
  toCurrency?: string | null;
  /** Pesos por unidad de la otra moneda en esa transferencia. */
  fxRate?: number | null;
  /** Es de antes del saldo inicial de su cuenta: ya está dentro de ese saldo y no lo cambia. */
  history?: boolean;
  /** Un ingreso que no es de cada mes (prima, cesantías, una devolución…). */
  extraordinary?: boolean;
  /** Lo que marcó la persona (null = automático). */
  extraordinaryChoice?: boolean | null;
  /** Lo pagado a un crédito en otra moneda (o desde una cuenta en otra moneda): en su moneda y con su tasa. */
  creditFx?: OutflowFx | null;
};

/** El cambio de un pago ya hecho, con la tasa que quedó guardada. */
export type OutflowFx = {
  /** Lo que se pagó, en la moneda del crédito. */
  creditAmount: number;
  creditCurrency: string;
  /** Pesos por unidad de la otra moneda, y de qué día (null = falta la tasa). */
  rate: number | null;
  rateDate: string | null;
  principal: number | null;
  /** La tasa es la del cambio que se hizo; false = la de referencia de ese día (estimada). */
  real: boolean;
  base: number | null;
  /** De lo abonado a capital, los pesos que se deben solo a que la tasa cambió (positivo = costó más). */
  diff: number | null;
};

/** Una responsabilidad por pagar que este gasto puede estar pagando. */
export type ResponsibilityMatch = { recurringId: string; name: string; amount: number; dueDate: string; date: string };

/** Lo que devuelve anotar: el movimiento, si ya estaba guardado y la responsabilidad que puede estar pagando. */
export type CreatedMovement = MovementItem & { duplicate: boolean; responsibility: ResponsibilityMatch | null };

/** Un movimiento ya anotado que puede ser el pago de una vez de un fijo. */
export type RecurringTxMatch = { id: string; title: string; date: string; amount: number; currency: string; accountName: string };

/** Un cambio del saldo inicial, con lo que le hizo al saldo de ese día. */
export type OpeningChange = {
  id: string;
  previousBalance: number;
  previousDate: string | null;
  newBalance: number;
  newDate: string | null;
  todayBefore: number;
  todayAfter: number;
  createdAt: string;
};

/** Las cuotas de un crédito sin tasa, calculadas por la API antes de guardar. */
export type PlanDraft = { count: number; amount: number; last: number; firstKey: string | null; lastKey: string | null; total: number };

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
  /** De lo que bajó la deuda en otra moneda, los pesos que se deben solo al cambio de la tasa (ya están en el capital). */
  creditFxDiff?: number;
};

export type MovementsResponse = {
  items: MovementItem[];
  totals: MovementTotals;
  truncated: boolean;
  /** «Revisado hasta aquí» de la cuenta filtrada (con el momento, si fue con el saldo de ese día). */
  reconciled: { date: string; balance: number; stale: boolean; moment: string | null } | null;
  /** La moneda de los totales. */
  currency?: string;
  /** Monedas sin tasa de cambio: lo suyo no se sumó a los totales en pesos. */
  missingRates?: string[];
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
  /** Desde una cuenta en otra moneda: lo que salió de ella, en su moneda, y la tasa de ese día. */
  paidAccountAmount?: number | null;
  paidFxRate?: number | null;
  paidFxRateDate?: string | null;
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
  /** Lo que le faltaba a una cuota que el banco ya da por pagada (la cerró una corrección con el extracto). */
  notCharged?: number | null;
};

/* ---------- Créditos con tasa (fase 1) ---------- */

/** SIMPLE = cuotas sin tasa · FINANCIAL = con tabla · OPEN = sin fecha fija (se debe y se abona cuando se puede). */
export type CreditMode = "SIMPLE" | "FINANCIAL" | "OPEN";

/** Cada cuánto recordar el abono de una deuda sin fecha fija. */
export type ReminderEvery = "WEEKLY" | "SEMIMONTHLY" | "MONTHLY" | "BIMONTHLY" | "QUARTERLY";

/** Una deuda sin fecha fija: lo que se debe, lo abonado y su recordatorio. Todo lo calcula la API. */
export type OpenCredit = {
  owed: number;
  /** Lo que se debía al anotarla, con lo que se le haya sumado después. */
  base: number;
  paid: number;
  since: string | null;
  lastPaymentDate: string | null;
  /** `due`: ya toca abonar (desde ese día); `next`: la próxima vez. */
  reminder: { every: ReminderEvery; from: string; due: string | null; next: string | null } | null;
  /** Tenía cuotas y se le quitaron. */
  converted: boolean;
  canUndo: boolean;
};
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
  /** Corregidas con el extracto del banco de ese día (null en las demás). */
  balanceDate?: string | null;
  /** El capital del que sale el avance si el crédito no dice cuánto te prestaron. */
  referencePrincipal?: number | null;
  /** La primera cuota, si el banco cobra otra solo esa vez. */
  firstInstallment?: number | null;
  /** Cuotas de antes que seguían sin pagar al corregir. */
  arrearsCount?: number;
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
  account: { id: string; name: string; color: string | null; archived: boolean; currency?: string };
  mode: CreditMode;
  kind: CreditKind | null;
  lenderType: CreditLenderType | null;
  ownership: CreditOwnership;
  ownSharePct: number | null;
  institution: string | null;
  reference: string | null;
  description: string | null;
  holderName: string | null;
  /** La moneda del crédito: capital, cuotas y pagos van en ella (puede no ser la de la cuenta). */
  currency: string;
  /** En otra moneda: la tasa con que se anotó la deuda (pesos por unidad) y su día. */
  fxBaseRate?: number | null;
  fxBaseDate?: string | null;
  /** El crédito que reemplazó al pasarlo a otra moneda. */
  replacesCreditId?: string | null;
  originalPrincipal: number | null;
  disbursementDate: string | null;
  originalTermPeriods: number | null;
  installmentsPaidDeclared: number | null;
  minimumPayment: number | null;
  plannedPayment: number | null;
  paymentDay: number | null;
  /** Sin fecha fija (null en los demás). */
  open?: OpenCredit | null;
  /** Se le pueden quitar las cuotas y dejarla sin fecha fija. */
  canBeOpen?: boolean;
  legacyTotalMeaning: LegacyTotalMeaning | null;
  financialSince: string | null;
  terms: CreditTerms | null;
  charges: CreditCharge[];
  /** Capital que falta (solo créditos con tasa). */
  principalOutstanding: number | null;
  /** La cuota obligatoria, calculada por la API (la «Cuota» de la lista y del detalle). */
  requiredPayment?: number | null;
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

/* ---------- Conciliar con el banco ---------- */

/** Lo que dice el extracto. Lo que no trae no se envía. */
export type BankStatement = {
  date: string;
  principal?: number;
  interest?: number;
  lateInterest?: number;
  insurance?: number;
  fees?: number;
  total?: number;
  nextPayment?: number;
  nextDueDate?: string;
};
export type ReconcileConcept = "PRINCIPAL" | "INTEREST" | "LATE_INTEREST" | "INSURANCE" | "FEES" | "TOTAL" | "NEXT_PAYMENT" | "NEXT_DUE_DATE";
/** MATCH: cuadra. EXPECTED: hay diferencias, pero ninguna es un error. DIFFERENT: hay algo por revisar. */
export type ReconcileStatus = "MATCH" | "EXPECTED" | "DIFFERENT";
export type ReconcileAction = "NONE" | "REGISTER_PAYMENT" | "REVIEW_PAYMENTS" | "WAIT" | "CORRECT" | "CHANGE_TERMS" | "CHECK_STATEMENT";
export type ReconcileRow = {
  concept: ReconcileConcept;
  /** Plata en texto o, en «Vence», un día. */
  ours: string | null;
  bank: string | null;
  /** El extracto no lo dice: sale del saldo total. */
  derived: boolean;
  /** Banco − FerFinance. */
  difference: string | null;
  days: number | null;
  /** null = no se comparó. */
  matches: boolean | null;
};
export type ReconcileCause = {
  code: string;
  title: string;
  text: string;
  certainty: "EXACT" | "LIKELY" | "CHECK";
  harmless: boolean;
  concepts: ReconcileConcept[];
  amount: string | null;
  action: ReconcileAction;
};
export type InstallmentChoice = "KEEP" | "NEXT" | "ALL";
export type CorrectionOptions = { installment?: InstallmentChoice; bankDayCount?: boolean };
/** El crédito ese día. Plata en texto. */
export type CorrectionView = {
  principal: string;
  interest: string;
  lateInterest: string;
  insurance: string;
  fees: string;
  currentDebt: string;
  nextDueDate: string | null;
  nextPayment: string | null;
  installment: string | null;
  installments: number;
  overdue: number;
  endDate: string | null;
  futureInterest: string;
  futureCharges: string;
  projectedTotal: string;
};
export type CorrectionSummary = {
  before: CorrectionView;
  after: CorrectionView;
  check: { status: ReconcileStatus; rows: ReconcileRow[]; causes: ReconcileCause[] };
  dropped: { dueDate: string; left: string; partial: boolean }[];
  messages: EngineMessage[];
};
export type ReconcilePreview = {
  creditId: string;
  date: string;
  status: ReconcileStatus;
  result: { rows: ReconcileRow[]; causes: ReconcileCause[]; action: ReconcileAction; messages: EngineMessage[] };
  /** Por qué no se puede corregir con este extracto (null = se puede). */
  blocked: { text: string; field: string | null } | null;
  /** Solo si se pidió con `correct`. */
  correction:
    | (CorrectionSummary & {
        choices: {
          installment: { bank: string; ours: string; selected: InstallmentChoice; options: InstallmentChoice[] } | null;
          dayCount: { bank: DayCount; ours: DayCount; selected: boolean } | null;
        };
        token: string;
      })
    | null;
  stateToken: string;
};
/** Una conciliación guardada y, si se corrigió el crédito con ella, su corrección. */
export type Reconciliation = {
  id: string;
  createdAt: string;
  statement: { date: string };
  status: ReconcileStatus;
  result: { rows: ReconcileRow[]; causes: ReconcileCause[] };
  note: string | null;
  adjustment: {
    id: string;
    status: "APPLIED" | "UNDONE";
    summary: CorrectionSummary;
    createdAt: string;
    undoneAt: string | null;
    undoReason: string | null;
    canUndo: boolean;
    undoBlocked: string | null;
  } | null;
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
    /** Seguros y cargos que faltan (sin la mora, que va aparte). */
    pendingCharges: number;
    pendingLateInterest?: number;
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
    /** Seguros y cargos de las cuotas pendientes (solo créditos con tabla), sin la mora. */
    pendingCharges: number | null;
    pendingLateInterest?: number | null;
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

/** De qué tipo es lo que se libera al terminar una deuda: su cuota, tu pago planeado o un pago único. */
export type FreedKind = "CONTRACT" | "BUDGET" | "ONE_TIME";

/** Lo que se debe hoy de un crédito, en su moneda (lo que pide «Cancelar todo»), y lo que falta según el contrato. */
export type CreditPosition = {
  kind: "FINANCIAL" | "SIMPLE" | "OPEN";
  payoffDate: string | null;
  principal: number | null;
  /** Intereses corrientes causados hasta hoy (estimado). */
  interest: number | null;
  insurance: number | null;
  fees: number | null;
  lateInterest: number | null;
  currentDebt: number;
  futureInterest: number | null;
  futureCharges: number | null;
  pendingCost: number | null;
  projectedTotal: number;
  principalGap: number;
  estimated: boolean;
  notes: string[];
};

/** Totales en pesos de la deuda de hoy (lo de otra moneda, con la tasa de referencia). */
export type DebtTotals = {
  currentDebt: number;
  principal: number;
  accruedInterest: number;
  lateInterest: number;
  /** Seguros y cargos causados sin pagar. */
  accruedCharges: number;
  futureInterest: number;
  futureCharges: number;
  pendingCost: number;
  projectedTotal: number;
  /** Créditos sin tabla: cuentan con lo que falta de sus cuotas. */
  withoutInfo: number;
  estimated: boolean;
};

/** Los totales del compromiso de un mes en «Tu camino» (en pesos y con tu parte). */
export type CommitmentSummary = {
  month: string;
  minimum: number;
  planned: number;
  payment: number;
  alreadyPaid: number;
  pending: number;
  overdue: number;
  additional: number;
  oneTime: number;
  singlePayments: number;
  shortfall: number;
  recurring: number;
  converted: boolean;
  withoutRate: string[];
  shortfalls: { key: string; name: string; currency: string; amount: number }[];
};

export type CommitmentFrequency = "MONTHLY" | "VARIABLE" | "ONE_TIME" | "LAST" | "OPTIONAL";

/** Una deuda en el compromiso del mes, en su moneda y completa (sin tu parte), con de dónde sale cada valor. */
export type CommitmentLine = {
  key: string;
  name: string;
  kind: "credit" | "card";
  currency: string;
  minimum: string;
  alreadyPaid: string;
  pending: string;
  overdue: string;
  planned: string;
  payment: string;
  additional: string;
  oneTime: string;
  shortfall: string;
  frequency: CommitmentFrequency;
  counted: boolean;
  share: string;
  installments: { seq: number | null; dueDate: string; amount: string; covered: string }[];
  payments: { date: string; required: string; planned: string; payment: string; oneTime: string; notes: string[] }[];
};

/** GET /fernance/credits/commitment?month=AAAA-MM: el compromiso de un mes con tus deudas. */
export type MonthlyCommitment = {
  today: string;
  month: string;
  lines: CommitmentLine[];
  /** En pesos y con tu parte de cada deuda. */
  totals: {
    minimum: string;
    alreadyPaid: string;
    pending: string;
    overdue: string;
    planned: string;
    payment: string;
    additional: string;
    oneTime: string;
    singlePayments: string;
    shortfall: string;
    recurring: string;
  };
  converted: boolean;
  withoutRate: string[];
  notes: string[];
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
  /** El valor va en la moneda del crédito (`currency`); las sumas de arriba, en pesos. */
  nextDue: { creditId: string; name: string; dueDate: string; amount: number; daysLate: number; currency?: string } | null;
  /** Las sumas van en pesos: lo de otra moneda, con la tasa de referencia (estimado). */
  currency?: "COP";
  /** Hay créditos en otra moneda pasados a pesos. */
  converted?: boolean;
  /** Créditos en otra moneda que no se sumaron porque falta su tasa. */
  withoutRate?: { id: string; name: string; currency: string }[];
  /** La deuda de hoy por crédito y en total (todo y tu parte). null si no se pudo calcular. */
  debt?: {
    all: DebtTotals;
    own: DebtTotals;
    credits: { creditId: string; name: string; currency: string; ownShare: number; factor: number; position: CreditPosition | null }[];
  } | null;
  /** Cuánto es cada crédito dentro del capital pendiente (una copia guardada de antes no lo trae). */
  distribution?: DebtDistribution;
  path: {
    /** Lo que debes hoy de tus deudas (tu parte): lo que pide cancelarlas. */
    currentDebt: number;
    /** Lo que falta de las cuotas, con intereses futuros. */
    projectedTotal?: number;
    /** Lo que pagas cada mes desde el próximo mes, sin pagos únicos ni abonos únicos. */
    monthlyCommitted: number;
    /** El compromiso de este mes y del siguiente (el detalle, en GET /credits/commitment). */
    commitment?: { current: CommitmentSummary; next: CommitmentSummary } | null;
    nextToFinish: {
      creditId: string;
      kind?: "credit" | "card";
      name: string;
      endDate: string | null;
      freedMonthly: number;
      freedKind?: FreedKind | null;
      redirectedTo?: string | null;
    } | null;
    scheduledEndDate: string | null;
    debtFreeDate: string | null;
    pendingReasons: string[];
    timeline: {
      creditId: string;
      kind?: "credit" | "card";
      name: string;
      endDate: string | null;
      freedMonthly: number;
      freedKind?: FreedKind | null;
      redirectedTo?: string | null;
      hasPlan?: boolean;
    }[];
    cards: { id: string; name: string; balance: number; currency?: string; counted?: boolean; payoffDate?: string | null }[];
    /** Con la proyección de los planes: las tarjetas con pago planeado ya cuentan. */
    withPlans?: boolean;
  };
};

/** Una porción de la dona. Todo en pesos. */
export type DebtSlice = {
  creditId: string;
  name: string;
  converted: boolean;
  ownership?: string;
  principal: number;
  pct: number;
  currentDebt: number | null;
  accruedInterest: number | null;
  pendingCost: number | null;
  projectedTotal: number | null;
  payoffDate: string | null;
};
export type DebtDistribution = {
  total: number;
  slices: DebtSlice[];
  /** Lo que se debe y no está en la dona. */
  apart: { id: string; kind: "credit" | "card"; name: string; amount: number }[];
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
  /** Solo para calcular sin guardar: al guardar manda la del crédito. */
  currency?: string;
};

/** En qué moneda queda un crédito nuevo y con qué tasa se anota. */
export type CreditCurrencyPayload = { currency?: string; fxBaseRate?: number; fxBaseDate?: string; replacesCreditId?: string };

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

export type CreateFinancialPayload = GeneralInfoPayload & CreditCurrencyPayload & { mode: "FINANCIAL"; accountId: string; name: string; terms: LoanTermsPayload };

/** `reminderEvery: null` quita el recordatorio. */
export type ReminderPayload = { reminderEvery?: ReminderEvery | null; reminderFrom?: string | null };
/** Una deuda sin fecha fija: a quién y cuánto. */
export type CreateOpenPayload = GeneralInfoPayload & Omit<CreditCurrencyPayload, "replacesCreditId"> & ReminderPayload & { mode: "OPEN"; accountId: string; name: string; owed: number };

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
  /** La moneda del crédito si no es pesos (`amount` va en ella). */
  currency?: string;
};

export type FinanceProjectionMonth = {
  month: string;
  label: string;
  total: number;
  installments: { id: string; creditId: string; creditName: string; dueDate: string; amount: number; currency?: string }[];
};

export type AccountBalance = {
  id: string;
  name: string;
  type: FinanceAccountType;
  kind: FinanceAccountKind;
  color: string | null;
  institution: string | null;
  currency?: string;
  /** El saldo en otra moneda de esta tarjeta. */
  partOfId?: string | null;
  balance: number;
  /** El saldo en la moneda del total (en pesos si se mezclan monedas; null = sin tasa). */
  baseBalance?: number | null;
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
    /** De lo que bajó la deuda en otra moneda, los pesos que se deben solo al cambio de la tasa. */
    creditFxDiff?: number;
  };
  recent: MovementItem[];
  movementCount: number;
  overdue: DueItem[];
  upcoming: DueItem[];
  projection: FinanceProjectionMonth[];
  balances: { total: number; currency?: string; accounts: AccountBalance[] };
  /** La moneda de los totales: la de las cuentas, o pesos si se mezclan. */
  currency?: string;
  missingRates?: string[];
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
  /** El día de ese saldo (null = sin fecha: todo lo anotado cuenta). */
  openingDate?: string | null;
  /** Vio cómo queda el saldo de hoy y aceptó el cambio. */
  confirmOpening?: boolean;
  /** COP, USD o EUR. Solo se cambia si la cuenta no tiene movimientos. */
  currency?: string;
  /** Al crear una tarjeta: lo que también debes en otra moneda (negativo), con el mismo cupo. */
  foreign?: CardCurrencyPayload;
};
export type CardCurrencyPayload = { currency: string; openingBalance?: number; openingDate?: string | null };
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
  /** Transferencia entre monedas: lo que llegó. */
  toAmount?: number;
  /** Clave de una sola vez: lo mismo enviado dos veces se guarda una sola vez. */
  idempotencyKey?: string;
  /** La persona confirmó que no es el pago que se le parece. */
  confirmDuplicate?: boolean;
  /** Solo en ingresos: no es de cada mes. null = automático por la categoría. */
  extraordinary?: boolean | null;
};
export type TransactionUpdate = {
  extraordinary?: boolean | null;
  type?: EntryType;
  accountId?: string;
  toAccountId?: string | null;
  amount?: number;
  date?: string;
  categoryId?: string | null;
  merchant?: string;
  note?: string;
  toAmount?: number;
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
export type CreditPayload = CreditCurrencyPayload & { accountId: string; name: string; totalAmount: number; installmentAmount: number; firstDueDate: string };
export type CreditUpdate = GeneralInfoPayload & ReminderPayload & { name?: string; accountId?: string; status?: CreditStatus; installmentAmount?: number; fxBaseRate?: number; fxBaseDate?: string };
export type ReplanPayload = { count: number; amount: number; firstDueDate: string; lastAmount?: number; currency?: string };
/** Desde una cuenta en otra moneda: lo que salió de ella o la tasa (uno de los dos; el otro lo calcula la API). */
export type ExchangeInput = { accountAmount?: number; fxRate?: number };
export type PayPayload = ExchangeInput & { paidDate?: string; paidAmount?: number; accountId?: string };
export type InstallmentUpdate = { dueDate?: string; amount?: number };
export type ReconcileResult = { account: FinanceAccount; adjustment: number; previousBalance: number; duplicate: boolean };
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
  /** Desde el respaldo v8. */
  reconciliations?: number;
  /** Respaldo v5: tarjetas, tasas de cambio, fijos y planes. */
  cardProfiles?: number;
  cardStatements?: number;
  cardPurchases?: number;
  fxRates?: number;
  recurrings?: number;
  recurringOccurrences?: number;
  paymentPlans?: number;
  /** Respaldo v6: ajustes de planear, escenarios y metas. */
  planningSettings?: number;
  scenarios?: number;
  goals?: number;
  /** Respaldo v7: compras guardadas. */
  purchases?: number;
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
  /** En la moneda del crédito. */
  amount: number;
  accountId: string;
  currency?: string;
  /** Desde una cuenta en otra moneda: lo que salió de ella (null = lo mismo que `amount`) y la tasa. */
  accountAmount?: number | null;
  fxRate?: number | null;
  fxRateDate?: string | null;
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

export type CreditPaymentInput = ExchangeInput & {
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

/** Cómo sale de la cuenta un pago cuando el crédito o la cuenta no están en pesos. */
export type PaymentExchange = {
  creditCurrency: string;
  accountCurrency: string;
  accountAmount: number | null;
  /** Pesos por unidad de la otra moneda, y de qué día. */
  rate: number | null;
  rateDate: string | null;
  real: boolean;
  /** Falta decir lo que salió: el valor es una propuesta con la tasa de referencia. */
  suggested: boolean;
  reference: { rate: number; date: string } | null;
  warning: string | null;
  base: number | null;
  baseRate: number | null;
  /** Lo que se debe solo a que la tasa cambió desde que se anotó la deuda. */
  diff: number | null;
};

/** Un crédito en otra moneda visto en pesos, con lo que cambió la tasa aparte (`GET /credits/:id/fx`). */
export type CreditFx = {
  currency: string;
  today: string;
  base: { rate: number; date: string | null } | null;
  reference: { rate: number; date: string; source: FxSource } | null;
  position: {
    outstanding: string;
    outstandingBase: string | null;
    outstandingAtStart: string | null;
    unrealized: string | null;
    realized: string | null;
    principal: string;
    principalBase: string | null;
    costsBase: string | null;
    paid: string;
    paidBase: string | null;
    averageRate: string | null;
    withoutRate: number;
  } | null;
  history: (OutflowFx & { id: string; source: "payment" | "installment"; date: string; accountName: string; accountCurrency: string; accountAmount: number })[];
  replaces: { id: string; canUndo: boolean } | null;
};

export type PaymentPreview = {
  kind: CreditPaymentKind;
  date: string;
  amount: number;
  accountId: string;
  currency?: string;
  exchange?: PaymentExchange | null;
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
  /** Sin fecha fija: lo que quedarías debiendo. */
  owedAfter?: number | null;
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

/* ---------- Fase 3: monedas, tarjetas, lo que se repite y planes ---------- */

export type Currency = "COP" | "USD" | "EUR";
export const CURRENCIES: Currency[] = ["COP", "USD", "EUR"];
export const CURRENCY_LABELS: Record<Currency, string> = { COP: "Pesos (COP)", USD: "Dólares (USD)", EUR: "Euros (EUR)" };

export type FxSource = "MANUAL" | "TRM" | "BUDGET";
export const FX_SOURCE_LABELS: Record<FxSource, string> = { MANUAL: "Escrita por ti", TRM: "TRM oficial", BUDGET: "De presupuesto" };
export type FxRate = { id: string; currency: string; date: string; rate: number; source: FxSource; note: string | null; createdAt: string; updatedAt?: string };
/** La TRM recién traída, con la tasa que había antes. */
export type TrmUpdate = FxRate & { previous?: { rate: number; date: string; source: FxSource } | null };
export type PickedRate = { rate: string; date: string; source: FxSource; approximate: boolean };
export type FxRatesResponse = {
  rates: FxRate[];
  summary: { currency: "USD" | "EUR"; reference: PickedRate | null; budget: PickedRate | null }[];
  currenciesInUse: string[];
  today: string;
};
export type FxRatePayload = { currency: string; date: string; rate: number; source: "MANUAL" | "BUDGET"; note?: string };
export type FxScenario = { label: string; rate: string; base: string; difference: string };
export type FxScenariosResponse = {
  currency: string;
  amount: number;
  reference: PickedRate | null;
  budget: PickedRate | null;
  scenarios: FxScenario[];
  actual: { count: number; foreign: string; budgeted: string; actual: string; difference: string; averageRate: string | null } | null;
};

/* Tarjetas */
export type CardDetailMode = "SIMPLE" | "DETAILED";
export type CardRateSource = "CONTRACT" | "USER_ESTIMATE";
export type CardPurchaseKind = "PURCHASE" | "CASH_ADVANCE" | "REDEFERRED";
export type CardPurchaseLedger = "NEW_MOVEMENT" | "LINKED" | "IN_BALANCE";
export type CardPurchaseStatus = "ACTIVE" | "REDEFERRED" | "CANCELLED";
export type StatementStatus = "NOTHING_DUE" | "PAID" | "MINIMUM_PAID" | "PENDING" | "OVERDUE";

export const STATEMENT_STATUS_LABELS: Record<StatementStatus, string> = {
  NOTHING_DUE: "Sin pago",
  PAID: "Pagado",
  MINIMUM_PAID: "Mínimo pagado",
  PENDING: "Por pagar",
  OVERDUE: "Vencido",
};
export const PURCHASE_KIND_LABELS: Record<CardPurchaseKind, string> = {
  PURCHASE: "Compra",
  CASH_ADVANCE: "Avance",
  REDEFERRED: "Rediferido",
};
export const PURCHASE_STATUS_LABELS: Record<CardPurchaseStatus, string> = {
  ACTIVE: "Activa",
  REDEFERRED: "Rediferida",
  CANCELLED: "Anulada",
};

export type CardRateView = {
  percent: number;
  kind: RateKind;
  ea: string;
  em: string;
  labels: { ea: string; em: string };
  source: string | null;
};

export type CardProfile = {
  detailMode: CardDetailMode;
  detailSince: string | null;
  creditLimit: number | null;
  availableReported: number | null;
  availableReportedAt: string | null;
  statementDay: number | null;
  dueDay: number | null;
  monthlyRate: string | null;
  rateSource: string;
  handlingFee: number | null;
  plannedPayment: number | null;
  payFromAccountId: string | null;
  franchise: string | null;
  defaultInstallments: number | null;
  /** Qué hace el banco con lo que pagas de más: menos cuotas o cuota más baja (null = no se sabe). */
  extraEffect?: CardExtraEffect | null;
  rate: CardRateView | null;
  updatedAt: string;
};

export type CardCycle = { cutoff: string; due: string };
export type CardStatement = {
  id: string;
  statementDate: string;
  dueDate: string;
  totalDue: number;
  minimumDue: number | null;
  interestCharged: number | null;
  feesCharged: number | null;
  note: string | null;
  paid: number;
  remaining: number;
  remainingMinimum: number | null;
  status: StatementStatus;
};

export type CardExtraEffect = "REDUCE_TERM" | "REDUCE_INSTALLMENT";
/** `extra`: lo que pagaste de más con esa cuota y bajó el capital. */
export type CardPurchaseRow = { seq: number; cutoff: string; due: string; principal: number; interest: number; payment: number; closingBalance: number; extra?: number };
export type CardPurchase = {
  id: string;
  kind: CardPurchaseKind;
  description: string;
  date: string;
  amount: number;
  originalAmount: number | null;
  originalCurrency: string | null;
  installments: number;
  system: "GERMAN" | "FRENCH";
  hasInterest: boolean;
  rate: CardRateView | null;
  monthlyRate: string | null;
  rateSource: string;
  paidInstallmentsDeclared: number | null;
  balanceDate: string | null;
  balanceDeclared: number | null;
  firstDueDate: string | null;
  status: CardPurchaseStatus;
  closedAt: string | null;
  redeferredIntoId: string | null;
  ledger: CardPurchaseLedger;
  transactionId: string | null;
  note: string | null;
  createdAt: string | null;
  previous: { installments: number | null; system: string | null; monthlyRate: string | null } | null;
  schedule: {
    rows: CardPurchaseRow[];
    startPrincipal: number;
    firstSeq: number;
    rateUnknown: boolean;
    totalInterest: number;
    messages: EngineMessage[];
    assumptions: string[];
  } | null;
  state: { paidCount: number; billedCount: number; outstanding: number; next: CardPurchaseRow | null; remaining: number; done: boolean } | null;
  planError: string | null;
};

export type CardNextPayment = {
  date: string;
  source: "STATEMENT" | "ESTIMATE" | "PLANNED";
  total: number | null;
  minimum: number | null;
  planned: number | null;
  estimated: boolean;
  cutoff: string | null;
  statementId: string | null;
  overdue: boolean;
  /** Tu plan dice que lo pagas antes: qué día (null = en la fecha límite). */
  payOn?: string | null;
  /** Lo que ya le pagaste a este pago (`planned` ya no lo cuenta). */
  paid?: number;
};

export type CardSummary = {
  id: string;
  name: string;
  color: string | null;
  institution: string | null;
  last4: string | null;
  type: FinanceAccountType;
  currency: string;
  archived: boolean;
  balance: number;
  profile: CardProfile | null;
  debt: number;
  inFavor: number;
  cycles: { last: CardCycle; next: CardCycle } | null;
  limit: number | null;
  availableEstimated: number | null;
  availableReported: number | null;
  availableReportedAt: string | null;
  utilization: number | null;
  detailed: boolean;
  purchases: { active: number; outstanding: number; undetailed: number | null };
  latestStatement: CardStatement | null;
  next: CardNextPayment | null;
  estimate: {
    due: string;
    purchases: number;
    handlingFee: number;
    total: number;
    lines: { purchaseId: string; description: string; seq: number; installments: number; payment: number; interest: number }[];
  } | null;
  messages: EngineMessage[];
  assumptions: string[];
  statements: CardStatement[];
  dues: { date: string; amount: number; interest: number; charges: number }[];
  plan: { id: string; steps: number } | null;
  today: string;
  purchaseCount?: number;
  /** Es el saldo en otra moneda de esta tarjeta. */
  partOfId?: string | null;
  /** Sus saldos en otras monedas: comparten el cupo, el corte y la fecha de pago. */
  parts?: CardSummary[];
  /** El cupo con todas las monedas juntas, en la de la tarjeta (null = una sola moneda). */
  shared?: {
    /** Lo usado del cupo (null = falta una tasa). */
    used: number | null;
    estimated: boolean;
    rates: { currency: string; rate: string; date: string }[];
    missingRates: string[];
  } | null;
};

export type CardDetail = Omit<CardSummary, "parts"> & {
  parts?: CardDetail[];
  purchaseList: CardPurchase[];
  payFrom: { id: string; name: string; currency: string; archived: boolean } | null;
  unlinkedExpenses: { id: string; date: string; amount: number; merchant: string | null; note: string | null; categoryName: string | null; categoryIcon: string | null }[];
  recentPayments: { id: string; date: string; type: TxType; amount: number; fromName: string | null; fromCurrency: string | null; sent: number | null; note: string | null }[];
};

export type CardProfilePayload = {
  detailMode?: CardDetailMode;
  franchise?: string | null;
  creditLimit?: number | null;
  availableReported?: number | null;
  availableReportedAt?: string | null;
  statementDay?: number | null;
  dueDay?: number | null;
  rate?: RatePayload | null;
  rateSource?: CardRateSource;
  handlingFee?: number | null;
  plannedPayment?: number | null;
  defaultInstallments?: number | null;
  extraEffect?: CardExtraEffect | null;
  payFromAccountId?: string | null;
};

export type CardStatementPayload = {
  statementDate: string;
  dueDate: string;
  totalDue: number;
  minimumDue?: number | null;
  interestCharged?: number | null;
  feesCharged?: number | null;
  note?: string;
};

export type CardPurchasePayload = {
  kind?: "PURCHASE" | "CASH_ADVANCE";
  description: string;
  date: string;
  amount?: number;
  installments: number;
  system?: "GERMAN" | "FRENCH";
  hasInterest: boolean;
  rate?: RatePayload | null;
  rateSource?: CardRateSource;
  paidInstallmentsDeclared?: number | null;
  balanceDate?: string | null;
  balanceDeclared?: number | null;
  firstDueDate?: string | null;
  originalAmount?: number | null;
  originalCurrency?: string | null;
  note?: string;
  ledger?: CardPurchaseLedger;
  transactionId?: string;
  categoryId?: string | null;
};

export type RedeferPayload = {
  purchaseIds?: string[];
  amount?: number;
  date: string;
  installments: number;
  system?: "GERMAN" | "FRENCH";
  hasInterest: boolean;
  rate?: RatePayload | null;
  rateSource?: CardRateSource;
  previousInstallments?: number | null;
  description?: string;
  note?: string;
};

export type RedeferSide = { firstPayment: number; remainingInterest: number; remainingTotal: number; endDate: string | null; installments: number };
export type RedeferPreview = {
  currency: string;
  amount: number;
  sources: { id: string; description: string; outstanding: number; remaining: number }[];
  before: RedeferSide | null;
  after: RedeferSide;
  difference: { firstPayment: number; interest: number; total: number } | null;
  schedule: { rows: CardPurchaseRow[]; rateUnknown: boolean; messages: EngineMessage[]; assumptions: string[] };
  switchesToDetailed: boolean;
  notes: string[];
};

/* Lo que se repite */
export type RecurringType = "INCOME" | "EXPENSE" | "TRANSFER";
export type Recurrence = "ONCE" | "WEEKLY" | "BIWEEKLY" | "SEMIMONTHLY" | "MONTHLY" | "YEARLY" | "DAYS";
export type WeekendShift = "NONE" | "BEFORE" | "AFTER";
export const RECURRENCE_LABELS: Record<Recurrence, string> = {
  ONCE: "Una vez",
  WEEKLY: "Cada semana",
  BIWEEKLY: "Cada 14 días",
  SEMIMONTHLY: "Cada quincena",
  MONTHLY: "Cada mes",
  YEARLY: "Cada año",
  DAYS: "Cada cierto número de días",
};
export const RECURRING_TYPE_LABELS: Record<RecurringType, string> = { INCOME: "Ingreso", EXPENSE: "Gasto", TRANSFER: "Transferencia" };
export type Occurrence = { dueDate: string; date: string };

export type Recurring = {
  id: string;
  type: RecurringType;
  name: string;
  amount: number;
  estimated: boolean;
  accountId: string;
  accountName: string;
  accountKind: FinanceAccountKind;
  currency: string;
  toAccountId: string | null;
  toAccountName: string | null;
  toAccountKind: FinanceAccountKind | null;
  toCurrency: string | null;
  categoryId: string | null;
  categoryName: string | null;
  categoryIcon: string | null;
  frequency: Recurrence;
  intervalCount: number;
  dayOfMonth: number | null;
  secondDay: number | null;
  month: number | null;
  startDate: string;
  endDate: string | null;
  weekendShift: WeekendShift;
  note: string | null;
  /** Una responsabilidad familiar (lo que das para tu familia). */
  family: boolean;
  /** Un ingreso que no cuenta como de cada mes. */
  extraordinary: boolean;
  /** Lo que marcó la persona (null = automático). */
  extraordinaryChoice: boolean | null;
  archived: boolean;
  monthly: number;
  next: Occurrence | null;
  pending: Occurrence[];
  /** `linked`: se marcó con un movimiento que ya estaba anotado; al deshacer, ese movimiento se queda. */
  lastConfirmed: { dueDate: string; transactionId: string | null; linked: boolean } | null;
  occurrences: { dueDate: string; status: "CONFIRMED" | "SKIPPED"; transactionId: string | null; linked: boolean }[];
};

export type RecurringPayload = {
  type?: RecurringType;
  name?: string;
  amount?: number;
  estimated?: boolean;
  accountId?: string;
  toAccountId?: string | null;
  categoryId?: string | null;
  frequency?: Recurrence;
  intervalCount?: number;
  dayOfMonth?: number | null;
  secondDay?: number | null;
  month?: number | null;
  startDate?: string;
  endDate?: string | null;
  weekendShift?: WeekendShift;
  note?: string;
  family?: boolean;
  extraordinary?: boolean | null;
};
export type ConfirmRecurringPayload = { dueDate: string; amount?: number; date?: string; toAmount?: number };
export type ConfirmRecurringResult = { alreadyConfirmed: boolean; recurring: Recurring };

/* Responsabilidades: los pagos de cada mes que no son deudas (por dentro son fijos de gasto). */
export type ResponsibilityStatus = "PAID" | "SKIPPED" | "OVERDUE" | "TODAY" | "PENDING";
export type ResponsibilityGroupKey = "vivienda" | "servicios" | "suscripciones" | "transporte" | "educacion" | "salud" | "mascotas" | "otras";
export type ResponsibilityOccurrence = {
  dueDate: string;
  date: string;
  status: ResponsibilityStatus;
  /** Lo planeado, en la moneda de la cuenta. */
  amount: number;
  /** Lo que se pagó de verdad. */
  paidAmount: number | null;
  paidDate: string | null;
};
export type Responsibility = Recurring & {
  group: ResponsibilityGroupKey;
  /** Se carga a una tarjeta de crédito. */
  card: boolean;
  paused: boolean;
  accountArchived: boolean;
  thisMonth: ResponsibilityOccurrence[];
  /** De meses anteriores, sin pagar (solo en el mes de hoy). */
  earlier: ResponsibilityOccurrence[];
  /** Lo de un mes típico en la moneda en que se suma (null si falta la tasa). */
  monthlyInView: number | null;
  missingRate: boolean;
};
export type ResponsibilityPreset = {
  key: string;
  name: string;
  group: ResponsibilityGroupKey;
  estimated: boolean;
  frequency: "MONTHLY" | "YEARLY";
  helper: "fare" | null;
  categoryId: string | null;
};
export type ResponsibilityDue = {
  id: string;
  name: string;
  dueDate: string;
  date: string;
  status: ResponsibilityStatus;
  amount: number;
  currency: string;
  estimated: boolean;
  card: boolean;
};
export type ResponsibilitiesView = {
  month: string;
  today: string;
  from: string;
  to: string;
  currency: string;
  totals: {
    monthly: number;
    month: number;
    paid: number;
    pending: number;
    overdue: number;
    carried: number;
    cardCharged: number;
    estimated: boolean;
    counts: { active: number; paused: number; paid: number; pending: number; overdue: number };
  };
  due: ResponsibilityDue[];
  groups: { key: ResponsibilityGroupKey; label: string; icon: string; monthly: number; items: Responsibility[] }[];
  paused: Responsibility[];
  commitments: { responsibilities: number; debts: number; total: number; estimated: boolean } | null;
  presets: ResponsibilityPreset[];
  missingRates: string[];
  notes: string[];
};

/* Planes de pago (solo proyección) */
export type PlanStepKind = "RECURRING" | "ONE_TIME" | "PAYOFF" | "ROLLOVER";
export const PLAN_STEP_LABELS: Record<PlanStepKind, string> = {
  RECURRING: "Cada mes",
  ONE_TIME: "Un abono",
  PAYOFF: "Pagar todo",
  ROLLOVER: "Al terminar otra deuda",
};
export type PlanStep = {
  id?: string;
  kind: PlanStepKind;
  amount: number | null;
  startDate: string | null;
  endDate: string | null;
  repetitions: number | null;
  /** El día del mes en que lo pagas (null = la fecha límite). En un crédito puede ir sin valor: la cuota de siempre ese día. */
  dayOfMonth: number | null;
  afterCreditId: string | null;
  afterCardAccountId: string | null;
  label: string | null;
};
export type PlanStepPayload = Partial<Omit<PlanStep, "id">> & { kind: PlanStepKind };
export type SavePlanPayload = { steps: PlanStepPayload[]; fromAccountId?: string | null; note?: string };
export type PreviewPlanPayload = SavePlanPayload & { creditId?: string; cardAccountId?: string };

export type ProjectionRow = {
  date: string;
  opening: string;
  interest: string;
  charges: string;
  required: string;
  planned: string;
  payment: string;
  principal: string;
  closing: string;
  leftover: string;
  /** Cuándo sale la plata, si no es toda en `date`. */
  cash?: { date: string; amount: string; oneTime: string }[];
  notes: string[];
};
export type DebtProjection = {
  key: string;
  name: string;
  rows: ProjectionRow[];
  payoffDate: string | null;
  lastPayment: string | null;
  totalInterest: string;
  totalCharges: string;
  totalPaid: string;
  leftoverTotal: string;
  freed: { from: string; monthly: string } | null;
  rateUnknown: boolean;
  rateEstimated: boolean;
  hasPlan: boolean;
  messages: EngineMessage[];
  assumptions: string[];
};
export type PlanDebt = {
  key: string;
  kind: "credit" | "card";
  id: string;
  name: string;
  currency: string;
  accountId: string;
  fromAccountId: string | null;
  fromAccountName: string | null;
  ownership: CreditOwnership | null;
  balance: number;
  rateLabel: string | null;
  /** Sin fecha fija: nada es obligatorio (null en las demás). */
  open?: { reminderDue: string | null } | null;
  /** El pago mensual anotado (crédito o tarjeta). */
  plannedPayment?: number | null;
  plan: { id: string; fromAccountId: string | null; note: string | null; steps: PlanStep[] } | null;
  projection: DebtProjection;
};
export type PlansOverview = {
  today: string;
  debts: PlanDebt[];
  debtFreeDate: string | null;
  timeline: { key: string; name: string; payoffDate: string; freedMonthly: string; currency: string }[];
  notes: string[];
};
export type PlanPreview = {
  today: string;
  key: string;
  before: DebtProjection | null;
  after: PlanDebt;
  debtFreeBefore: string | null;
  debtFreeAfter: string | null;
  difference: { interest: number; paid: number; payoffBefore: string | null; payoffAfter: string | null } | null;
  others: { key: string; name: string; payoffBefore: string | null; payoffAfter: string | null }[];
};

/* Presupuesto del mes y calendario */
export type BudgetKind = "INCOME" | "EXPENSE" | "SAVINGS" | "DEBT";
export type BudgetLine = { name: string; kind: BudgetKind; total: string; times: number; dates: string[]; card: boolean; extra: boolean; estimated: boolean; ref?: string };
export type MonthBudget = {
  month: string;
  income: string;
  /** De lo que entra, lo que no es de cada mes. */
  extraIncome: string;
  expense: string;
  savings: string;
  debt: string;
  debtCards: string;
  available: string;
  availableWithoutCards: string;
  lines: BudgetLine[];
  currency: string;
  today: string;
  from: string;
  to: string;
  cardCharges: { name: string; card: string; cardId: string; total: number; dates: string[] }[];
  notes: string[];
  missingRates: string[];
};

/** GOAL: la fecha de una meta (solo un aviso, sin plata). */
export type CashEventKind = "INCOME" | "EXPENSE" | "TRANSFER" | "INSTALLMENT" | "CARD_PAYMENT" | "PLAN_PAYMENT" | "CARD_CUTOFF" | "CARD_DUE" | "GOAL";
export type CashEvent = {
  date: string;
  amount: string;
  kind: CashEventKind;
  label: string;
  projected: boolean;
  overdue?: boolean;
  estimated?: boolean;
  ref?: string;
  dueDate?: string;
  currency?: string;
  originalAmount?: string;
  /** Un ingreso sin confirmar no suma: lo que se esperaba. */
  expected?: string;
};
export type CashDay = { date: string; opening: string; income: string; expense: string; closing: string; projected: boolean; events: CashEvent[] };
export type CashPeriod = { key: string; from: string; to: string; income: string; expense: string; net: string; closing: string; lowest: string };
export type Cashflow = {
  from: string;
  to: string;
  opening: string;
  closing: string;
  income: string;
  expense: string;
  days: CashDay[];
  quincenas: CashPeriod[];
  lowest: { date: string; balance: string };
  negativeDays: string[];
  currency: string;
  today: string;
  accounts: { id: string; name: string; currency: string }[];
  notes: string[];
  missingRates: string[];
};

/* El mes por quincenas: los eventos del calendario, en una hoja */
export type FortnightGroup = "INCOME" | "DEBT" | "FIXED" | "OTHER";
export type FortnightCellStatus = "PAID" | "PENDING" | "PARTIAL" | "UNCONFIRMED";
export type FortnightEvent = {
  date: string;
  amount: string;
  kind: CashEventKind;
  label: string;
  projected: boolean;
  overdue: boolean;
  estimated: boolean;
  ref: string | null;
  dueDate: string | null;
  expected: string | null;
};
export type FortnightCell = {
  amount: string;
  done: string;
  pending: string;
  /** Un ingreso sin confirmar: no suma. */
  expected: string;
  status: FortnightCellStatus;
  estimated: boolean;
  overdue: boolean;
  events: FortnightEvent[];
};
export type FortnightRow = { key: string; name: string; icon: string | null; group: FortnightGroup; cells: (FortnightCell | null)[]; total: string };
export type FortnightColumn = {
  key: string;
  from: string;
  to: string;
  opening: string;
  income: string;
  incomeDone: string;
  expense: string;
  expenseDone: string;
  expensePending: string;
  net: string;
  closing: string;
  lowest: { date: string; balance: string };
  past: boolean;
  current: boolean;
};
export type Fortnights = {
  month: string;
  months: number;
  today: string;
  currency: string;
  accounts: { id: string; name: string; currency: string }[];
  opening: string;
  income: string;
  expense: string;
  closing: string;
  columns: FortnightColumn[];
  rows: FortnightRow[];
  notes: string[];
  missingRates: string[];
};

/* ---------- Fase 4: planear (proyección, salud, estrategias, escenarios y metas) ---------- */

export type ProjectionLine =
  | "INCOME"
  | "EXTRA_INCOME"
  | "OTHER_IN"
  | "FIXED"
  | "VARIABLE"
  | "MIN_PAYMENT"
  | "EXTRA_PAYMENT"
  | "SAVINGS"
  | "FAMILY"
  | "OTHER_OUT";
export type ProjectionView = "DAY" | "WEEK" | "QUINCENA" | "MONTH" | "YEAR";
export type ProjectionItem = { date: string; label: string; amount: string; line: ProjectionLine; estimated: boolean; ref?: string };
export type ProjectionPeriod = {
  key: string;
  from: string;
  to: string;
  opening: string;
  /** Lo de cada línea en el periodo, en positivo. */
  lines: Record<ProjectionLine, string>;
  income: string;
  expense: string;
  net: string;
  closing: string;
  lowest: string;
  lowestDate: string;
  redDays: number;
  /** Termina en positivo pero algún día queda en rojo. */
  hiddenRed: boolean;
  debt: string | null;
  top: ProjectionItem[];
};
export type VariableEstimate = { monthly: number; source: "SETTING" | "AVERAGE" | "NONE"; months: number; skipped?: { fixed: number; debts: number } };
export type Projection = {
  from: string;
  to: string;
  view: ProjectionView;
  opening: string;
  closing: string;
  income: string;
  expense: string;
  lines: Record<ProjectionLine, string>;
  periods: ProjectionPeriod[];
  lowest: { date: string; balance: string };
  firstRedDay: string | null;
  redDays: number;
  redStretches: { from: string; to: string; lowest: string; lowestDate: string }[];
  endDebt: string | null;
  variableMonthly: string;
  today: string;
  currency: string;
  accounts: { id: string; name: string; currency: string }[];
  variable: VariableEstimate;
  scenario: Scenario | null;
  notes: string[];
  assumptions: string[];
  missingRates: string[];
};
export type ProjectionQuery = {
  months?: number;
  to?: string;
  view?: ProjectionView;
  book?: FinanceAccountType;
  accountId?: string;
  scenarioId?: string;
};

export type StrategyMethod = "AVALANCHE" | "SNOWBALL" | "CASHFLOW" | "CUSTOM" | "COMBINED";
export type StrategyWeights = { interest: number; liquidity: number; currency: number; count: number; endDate: number };
export type StrategyChoice = {
  method: StrategyMethod;
  extraMonthly: number;
  rollover: boolean;
  customOrder: string[];
  weights: StrategyWeights | null;
};

export type PlanningSettings = {
  saved: boolean;
  loadLow: number;
  loadModerate: number;
  loadHigh: number;
  cardAlertPct: number;
  capacityLimitPct: number;
  effortAlertPct: number;
  minFreePct: number;
  minCoverageMonths: number;
  variableMonthly: number | null;
  essentialMonthly: number | null;
  familyMonthly: number | null;
  minSavingsMonthly: number | null;
  reserveMonthly: number | null;
  strategy: StrategyChoice | null;
  updatedAt: string | null;
};
export type SettingsPayload = Partial<Omit<PlanningSettings, "saved" | "updatedAt" | "strategy">> & {
  strategy?: (Partial<StrategyChoice> & { method: StrategyMethod }) | null;
};

export type LoadLevel = "LOW" | "MODERATE" | "ELEVATED" | "HIGH";
export type FreeLevel = "NEGATIVE" | "LOW" | "OK";
export type HealthFlag = "LOAD" | "EFFORT" | "FREE" | "COVERAGE";
/** Los indicadores de un mes, en pesos y con tu parte de las deudas compartidas. */
export type HealthMonth = {
  month: string;
  current: boolean;
  income: string;
  extraIncome: string;
  fixed: string;
  variable: string;
  /** Solo en el mes de hoy: lo ya anotado del día a día (el resto es estimado). */
  variableReal: string | null;
  family: string;
  savings: string;
  required: string;
  /** Los pagos planeados a tus deudas (sin abonos únicos). */
  planned: string;
  overdue: string;
  additional: string;
  shortfall: string;
  /** De las cuotas del mes, lo que ya habías pagado antes (esa plata ya salió). */
  prepaid: string;
  /** Este mes: abonos, cuotas de otros meses e intereses anotados como gasto que ya pagaste. */
  paidApart: string;
  cardPaid: string | null;
  oneTime: string;
  otherIncome: string | null;
  /** Endeudamiento: cuotas obligatorias ÷ ingresos de cada mes. */
  load: string | null;
  level: LoadLevel | null;
  /** Esfuerzo planificado: pagos planeados ÷ ingresos de cada mes. */
  budgeted: string | null;
  effortLevel: "OK" | "OVER" | null;
  freeMoney: string;
  /** Capacidad de ahorro: dinero libre ÷ ingresos de cada mes. */
  freePct: string | null;
  freeLevel: FreeLevel | null;
  savingsRate: string | null;
  /** El dinero libre después de lo que apartas para ahorrar. */
  liquidity: string;
  /** Con lo extraordinario del mes (lo que llega y los abonos únicos). */
  withExtra: string;
  texts: { load: string; effort: string; free: string; capacity: string };
};
export type HealthCoverage = {
  liquid: string;
  pendingNow: string;
  available: string;
  shortNow: string | null;
  months: string | null;
  atLeast: boolean;
  runsOut: string | null;
  status: "LOW" | "OK" | null;
  steps: { month: string; amount: string; covered: string }[];
  /** Responsabilidades de meses pasados sin marcar: van en lo que falta pagar. */
  overdueFixed: string;
};
export type CardUseStatus = "NO_LIMIT" | "OK" | "NEAR" | "OVER";
export type CardUse = {
  key: string;
  name: string;
  owed: string;
  limit: string | null;
  available: string | null;
  over: string | null;
  pct: string | null;
  status: CardUseStatus;
};
export type CapacitySource = "INPUT" | "SETTING" | "ESTIMATE";
export type Capacity = {
  month: string;
  inputs: { income: number; payments: number; essential: number; family: number; minSavings: number; reserve: number; limitPct: number };
  sources: { essential: CapacitySource; family: CapacitySource; minSavings: CapacitySource; reserve: CapacitySource };
  byLoad: { limit: string; margin: string };
  byCashflow: { margin: string };
  margin: string;
  binding: "LOAD" | "CASHFLOW";
  steps: string[];
  warnings: string[];
  loan: { eaRate: number; termMonths: number; amount: string; monthlyRate: string } | null;
};
export type CapacityPayload = {
  income?: number;
  payments?: number;
  essential?: number;
  family?: number;
  minSavings?: number;
  reserve?: number;
  limitPct?: number;
  /** % E.A. */
  eaRate?: number;
  termMonths?: number;
};
export type HealthDebt = {
  key: string;
  name: string;
  kind: "credit" | "card";
  currency: string;
  ownership: CreditOwnership | null;
  balance: number;
  balanceCop: number;
  interestLeft: number;
  payoffDate: string | null;
  rateLabel: string | null;
  estimated: boolean;
};
export type Health = {
  today: string;
  /** El mes de hoy; en `months`, los 12 que siguen. */
  current: HealthMonth;
  months: HealthMonth[];
  coverage: HealthCoverage;
  /** Los umbrales que pasa el próximo mes. */
  flags: HealthFlag[];
  limits: { low: number; moderate: number; high: number; effortPct: number; minFreePct: number; minCoverageMonths: number };
  variable: VariableEstimate;
  extraIncomeYear: string;
  position: {
    principal: string;
    interestLeft: string;
    totalDebt: string;
    helping: string;
    debtFreeDate: string | null;
    pendingDebtFree: boolean;
    assets: string;
    netWorth: string;
    netWorthEstimated: boolean;
  };
  ranges: { low: number; moderate: number; high: number };
  disclaimer: string;
  cards: {
    cards: CardUse[];
    total: { owed: string; limit: string; available: string; pct: string | null; status: CardUseStatus };
    near: number;
    over: number;
    withoutLimit: number;
  };
  cardAlertPct: number;
  debts: HealthDebt[];
  accounts: { id: string; name: string; kind: FinanceAccountKind; currency: string; balance: number; balanceCop: number }[];
  capacity: Capacity;
  settings: PlanningSettings;
  notes: string[];
  missingRates: string[];
};

export type StrategyDebtInfo = {
  key: string;
  name: string;
  kind: "credit" | "card";
  currency: string;
  balance: string;
  monthlyRate: string | null;
  rateLabel: string | null;
  obligation: string;
  payments: number;
  payoffDate: string | null;
  shared: boolean;
  /** De un solo pago: no se paga «al mes». */
  oneTime: boolean;
};
export type StrategySummary = {
  method: StrategyMethod | "CURRENT";
  name: string;
  order: { key: string; name: string }[];
  totalInterest: string;
  totalPaid: string;
  debtFreeDate: string | null;
  interestSaved: string;
  monthsEarlier: number | null;
  freed6: string;
  freed12: string;
  timeline: { key: string; name: string; payoffDate: string | null }[];
  explanation: string[];
  unused: string;
};
export type StrategiesResponse = {
  today: string;
  extraMonthly: number;
  rollover: boolean;
  customOrder: string[];
  weights: StrategyWeights;
  /** La estrategia que guardaste (sus valores ya vienen arriba: plata adicional, orden y pesos). */
  chosen: StrategyMethod | null;
  debts: StrategyDebtInfo[];
  current: StrategySummary;
  strategies: StrategySummary[];
  recommended: StrategyMethod | null;
  lump: { method: StrategyMethod; debtFreeDate: string | null; totalInterest: string } | null;
  notes: string[];
  /** Lo que falta en tus planes (lo mismo que muestra «Tus planes»). */
  planNotes: string[];
};
/** Los tres escenarios del tablero de créditos: solo las cuotas, tu plan y tu plan con abonos. */
export type EvolutionScenarioKey = "CONTRACT" | "PLAN" | "EXTRA";
export type EvolutionPoint = { date: string; principal: string; capital: string; interest: string; charges: string; paid: string; voluntary: string };
export type EvolutionScenario = {
  key: EvolutionScenarioKey;
  debtFreeDate: string | null;
  unfinished: string[];
  totalInterest: string;
  totalCharges: string;
  cost: string;
  totalPaid: string;
  voluntary: string;
  saved: string | null;
  monthsEarlier: number | null;
  points: EvolutionPoint[];
};
export type EvolutionStrategy = {
  method: StrategyMethod;
  name: string;
  first: { key: string; name: string } | null;
  debtFreeDate: string | null;
  interestSaved: string;
  monthsEarlier: number | null;
  explanation: string[];
};
export type EvolutionResponse = {
  today: string;
  extraMonthly: number;
  savedExtraMonthly: number | null;
  savedMethod: StrategyMethod | null;
  lumpSums: { date: string; amount: number }[];
  notes: string[];
  evolution: {
    principal: string;
    debts: { key: string; name: string; principal: string; kind: "credit" | "card"; rateLabel: string | null }[];
    scenarios: EvolutionScenario[];
    contractFromPlan: string[];
    method: StrategyMethod;
    methodName: string;
    recommended: StrategyMethod | null;
    strategies: EvolutionStrategy[];
  } | null;
};
export type EvolutionPayload = { extraMonthly?: number; method?: StrategyMethod; lumpSums?: { date: string; amount: number }[] };

/** El flujo de caja de un mes, por partes. */
export type CashParts = {
  income: number;
  extraIncome: number;
  fromSavings: number;
  personal: number;
  responsibilities: number;
  installments: number;
  extraPayments: number;
  savings: number;
};
export type CashMonth = {
  month: string;
  kind: "REAL" | "CURRENT" | "PROJECTED";
  real: CashParts | null;
  projected: CashParts | null;
  total: CashParts;
  /** Dinero libre. null: falta tu ingreso y no se puede saber. */
  free: number | null;
};
export type DashboardCommitment = {
  month: string;
  minimum: string;
  overdue: string;
  payment: string;
  planned: string;
  additional: string;
  oneTime: string;
  alreadyPaid: string;
  left: string;
  income: string | null;
  requiredPct: string | null;
  paymentPct: string | null;
  freeMoney: string | null;
};
export type CreditsDashboard = {
  today: string;
  currency: "COP";
  commitment: DashboardCommitment[];
  cashflow: { months: CashMonth[]; missingIncome: boolean; hasCards: boolean };
  notes: string[];
  missingRates: string[];
};

export type StrategiesPayload = {
  extraMonthly?: number;
  rollover?: boolean;
  customOrder?: string[];
  weights?: StrategyWeights | null;
  lumpSums?: { date: string; amount: number }[];
};
export type PathPoint = {
  extra: string;
  debtFreeDate: string | null;
  monthsEarlier: number | null;
  totalInterest: string;
  interestSaved: string;
  cardsFreeDate: string | null;
  /** La primera deuda en terminar; `oneTime`: era de un solo pago y no deja plata libre al mes. */
  firstFreed: { key: string; name: string; date: string; monthly: string; oneTime: boolean } | null;
};
export type DebtPath = {
  today: string;
  currentDebt: string;
  monthlyCommitted: string;
  order: string[];
  points: PathPoint[];
  debts: StrategyDebtInfo[];
  notes: string[];
  /** Lo que falta en tus planes (lo mismo que muestra «Tus planes»). */
  planNotes: string[];
};

export type ScenarioChangeKind =
  | "EXTRA_PAYMENT"
  | "MONTHLY_PAYMENT"
  | "PAYOFF"
  | "RATE_CHANGE"
  | "REFINANCE"
  | "NEW_DEBT"
  | "INCOME_ONCE"
  | "EXPENSE_ONCE"
  | "INCOME_MONTHLY"
  | "EXPENSE_MONTHLY";
export type ScenarioChange = {
  kind: ScenarioChangeKind;
  debtKey: string | null;
  amount: number | null;
  date: string;
  endDate: string | null;
  /** % E.A. (25,5 = 25,5 % E.A.). */
  eaRate: number | null;
  termMonths: number | null;
  name: string | null;
};
export type Scenario = {
  id: string;
  name: string;
  note: string | null;
  horizonMonths: number;
  changes: ScenarioChange[];
  strategy: StrategyChoice | null;
  createdAt: string;
  updatedAt: string;
};
export type ScenarioPayload = {
  name?: string;
  note?: string | null;
  horizonMonths?: number;
  changes?: ScenarioChange[];
  strategy?: (Partial<StrategyChoice> & { method: StrategyMethod }) | null;
};
export type ScenarioCashPeriod = {
  key: string;
  income: string;
  expense: string;
  net: string;
  closing: string;
  lowest: string;
  lowestDate: string;
  redDays: number;
  hiddenRed: boolean;
  debt: string | null;
  lines: Record<ProjectionLine, string>;
};
export type ScenarioSide = {
  debtFreeDate: string | null;
  totalInterest: string;
  totalPaid: string;
  debts: { key: string; name: string; payoffDate: string | null; totalInterest: string }[];
  timeline: { key: string; name: string; payoffDate: string | null }[];
  cash: {
    closing: string;
    lowest: { date: string; balance: string };
    firstRedDay: string | null;
    redDays: number;
    endDebt: string | null;
    periods: ScenarioCashPeriod[];
  };
};
export type ScenarioComparison = {
  today: string;
  to: string;
  horizonMonths: number;
  currency: string;
  before: ScenarioSide;
  after: ScenarioSide;
  diff: { monthsEarlier: number | null; interestSaved: string; closing: string; lowest: string };
  strategy: { method: StrategyMethod; name: string; extraMonthly: number } | null;
  changes: (ScenarioChange & { debtName: string | null })[];
  variable: VariableEstimate;
  notes: string[];
  assumptions: string[];
  scenario?: Scenario;
};

export type GoalKind = "SAVINGS" | "EMERGENCY_FUND" | "PURCHASE" | "DEBT_PAYOFF" | "DEBT_LOAD" | "OTHER";
export type GoalStatus = "DONE" | "ON_TRACK" | "BEHIND" | "LATE" | "NO_PLAN";
export type GoalProgress = {
  id: string;
  pct: string;
  remaining: string;
  monthsLeft: number | null;
  neededMonthly: string | null;
  estimatedDate: string | null;
  status: GoalStatus;
  expectedNow: string | null;
  deviation: string | null;
  texts: string[];
};
export type Goal = {
  id: string;
  name: string;
  kind: GoalKind;
  kindName: string;
  priority: number;
  targetAmount: number | null;
  savedAmount: number;
  startAmount: number | null;
  startPct: number | null;
  targetPct: number | null;
  targetDate: string | null;
  monthlyContribution: number | null;
  accountId: string | null;
  accountName: string | null;
  useAccountBalance: boolean;
  debtKeys: string[];
  debtNames: string[];
  note: string | null;
  current: number | null;
  achievedAt: string | null;
  archivedAt: string | null;
  createdAt: string;
  progress: GoalProgress;
  notes: string[];
};
export type GoalConflict = { kind: "MONEY" | "ACCOUNT" | "DATE"; text: string; goalIds: string[] };
export type GoalsResponse = {
  today: string;
  available: string | null;
  availableMonth: string | null;
  goals: Goal[];
  archived: Goal[];
  conflicts: GoalConflict[];
  covered: string[];
  uncovered: string[];
  debts: { key: string; name: string; kind: "credit" | "card"; balanceCop: number }[];
  load: string | null;
  notes: string[];
};
export type GoalPayload = {
  name?: string;
  kind?: GoalKind;
  targetAmount?: number | null;
  savedAmount?: number;
  targetPct?: number | null;
  targetDate?: string | null;
  priority?: number;
  monthlyContribution?: number | null;
  accountId?: string | null;
  useAccountBalance?: boolean;
  debtKeys?: string[] | null;
  note?: string | null;
};

/* ---------- Fase 5: gráficas de un crédito, avisos y compras ---------- */

/** Un punto del saldo: lo real (hasta hoy) y lo proyectado (desde hoy); el de hoy lleva los dos. */
export type ChartBalancePoint = { date: string; real: string | null; projected: string | null };
export type ChartYearRow = { year: string; principal: string; interest: string; charges: string; total: string };
export type ChartInstallmentRow = { seq: number; date: string; principal: string; interest: string; charges: string; payment: string };
export type ChartPaidPoint = { month: string; expected: string; paid: string };
export type PlanSummary = { version: number; endDate: string | null; periods: number; payment: string | null; totalInterest: string; totalCost: string };

/** Las seis gráficas de un crédito (sección 24), calculadas en la API. `message` dice por qué falta una. */
export type CreditCharts = {
  creditId: string;
  name: string;
  currency: string;
  mode: CreditMode;
  today: string;
  balance: { points: ChartBalancePoint[]; kind: "PRINCIPAL" | "DEBT"; message: string | null };
  years: { rows: ChartYearRow[] | null; message: string | null };
  installments: { rows: ChartInstallmentRow[] | null; message: string | null };
  paidVsExpected: { points: ChartPaidPoint[]; difference: string | null; message: string | null };
  extras: {
    points: { date: string; withExtras: string | null; withoutExtras: string | null }[] | null;
    message: string | null;
    summary: { totalExtra: string; interestSaved: string; installmentsSaved: number; endWith: string | null; endWithout: string | null } | null;
  };
  plans: {
    points: { date: string; original: string | null; current: string | null }[] | null;
    message: string | null;
    original: PlanSummary | null;
    current: PlanSummary | null;
  };
  assumptions: string[];
  estimated: boolean;
};

export type AlertLevel = "critical" | "warning" | "info" | "good";
export type AlertCode =
  | "OVERDUE"
  | "DUE_SOON"
  | "NEGATIVE_BALANCE"
  | "UNCONFIRMED_EXTRA_INCOME"
  | "FORTNIGHT_DEFICIT"
  | "PLAN_BELOW_MINIMUM"
  | "CARD_USAGE"
  | "HEALTH_LIMITS"
  | "EXTRA_PAYMENT_TIP"
  | "GOAL_BEHIND"
  | "DEBT_ENDING"
  | "CAPITAL_REDUCED"
  | "DEBT_REMINDER"
  | "TO_CONFIRM"
  | "PLANNED_DUE";

/** Un aviso de FerFinance: sale de un cálculo real; `link` va dentro de /app/fernance. */
export type FinanceAlert = {
  key: string;
  code: AlertCode;
  level: AlertLevel;
  title: string;
  text: string;
  privateText: string;
  link: string | null;
  date: string | null;
  fingerprint: string;
  data: Record<string, string | number | boolean | null>;
};

export type AlertSettings = { push: boolean; email: boolean; whatsapp: boolean; detail: boolean; insist: boolean; daysBefore: number; time: string; sentOn: string | null };
export type AlertChannels = {
  push: { available: boolean; devices: number };
  email: { available: boolean };
  whatsapp: { available: boolean; numbers: number };
};
export type AlertsResponse = {
  today: string;
  alerts: FinanceAlert[];
  hidden: FinanceAlert[];
  settings: AlertSettings;
  channels: AlertChannels;
  rules: string;
};
export type AlertSettingsPayload = Partial<Omit<AlertSettings, "sentOn">>;
export type AlertTestResult = { ok: boolean; message: string; sent: { push: number; email: boolean; whatsapp: number } };

/** Lo que se escribe para «¿Puedo permitirme esta compra?» (en pesos; null = no aplica). */
export type PurchaseInputs = {
  name: string;
  price: number;
  downPayment: number;
  eaPercent: number | null;
  termMonths: number | null;
  insurance: number | null;
  fuel: number | null;
  maintenance: number | null;
  parking: number | null;
  otherMonthly: number | null;
  soat: number | null;
  taxes: number | null;
  replacedMonthly: number | null;
  altDownPayment: number | null;
  horizonMonths: 12 | 24 | 36;
};

export type PurchaseVariant = "NOW" | "IN_3" | "IN_6" | "MORE_DOWN" | "CASH" | "KEEP";
export type PurchaseVerdict = "BUY_NOW" | "MORE_DOWN" | "WAIT" | "CASH" | "TIGHT" | "NOT_YET" | "FIX_FIRST";

export type PurchaseCosts = {
  downPayment: string;
  financed: string;
  installment: string;
  lastInstallment: string;
  termMonths: number;
  totalInterest: string;
  totalInstallments: string;
  runningMonthly: string;
  monthlyCosts: string;
  yearlyCosts: string;
  ownershipMonthly: string;
  replacedMonthly: string;
  netMonthly: string;
  afterNetMonthly: string;
  totalDuringFinancing: string;
};

export type PurchaseOption = {
  variant: PurchaseVariant;
  name: string;
  date: string | null;
  downPayment: string;
  costs: PurchaseCosts | null;
  lowest: { date: string; balance: string };
  firstRedDay: string | null;
  redDays: number;
  closing: string;
  debtFreeDate: string | null;
  totalInterest: string;
  outside: boolean;
  months: { key: string; closing: string; lowest: string; redDays: number }[];
};

export type PurchasePreview = {
  today: string;
  until: string;
  horizonMonths: number;
  name: string;
  costs: PurchaseCosts | null;
  options: PurchaseOption[];
  conclusion: { verdict: PurchaseVerdict; best: PurchaseVariant | null; headline: string; lines: string[] };
  load: { month: string; income: string; required: string; before: string | null; after: string | null; ranges: { low: number; moderate: number; high: number } };
  liquidity: { month: string; before: string; after: string };
  capacity: { margin: string; binding: "LOAD" | "CASHFLOW"; steps: string[] };
  assumptions: string[];
  notes: string[];
  estimated: true;
  purchase?: SavedPurchase;
};

export type SavedPurchase = { id: string; name: string; inputs: PurchaseInputs; createdAt: string; updatedAt: string };

/* ---------- Balance: qué entró, qué salió, cuándo y en qué (todo lo calcula la API) ---------- */

/** Los grupos de lo que sale: fijos (responsabilidades), deudas (capital, intereses y seguros, sin desglose) y día a día. */
export type BalanceGroup = "fixed" | "capital" | "costs" | "unsplit" | "daily";
export type BalanceGroups = Record<BalanceGroup, number>;
export type BalanceGranularity = "day" | "week" | "month";

/** Un tramo de la gráfica (un día, una semana o un mes). Lo proyectado va aparte de lo que ya pasó. */
export type BalanceBucket = {
  key: string;
  from: string;
  to: string;
  income: number;
  outflow: number;
  groups: BalanceGroups;
  transfers: number;
  adjustments: number;
  count: number;
  projectedIncome: number;
  projectedOutflow: number;
  projectedGroups: BalanceGroups;
  projectedCount: number;
  /** El saldo de tus cuentas al final del tramo (null después de hoy). */
  balance: number | null;
  /** El saldo esperado al final del tramo (null antes de hoy o si el periodo ya terminó). */
  projectedBalance: number | null;
};

/** Una fila de «De dónde entra» o «En qué se va». */
export type BalanceRow = {
  key: string;
  label: string;
  icon: string | null;
  categoryId: string | null;
  recurringId: string | null;
  creditId: string | null;
  amount: number;
  projected: number;
  count: number;
  projectedCount: number;
  dates: string[];
  projectedDates: string[];
  /** Un ingreso que no es de cada mes (va en su propia fila). */
  extra?: boolean;
};

export type BalanceDebtRow = BalanceRow & {
  capital: number;
  costs: number;
  unsplit: number;
  projectedCapital: number;
  projectedCosts: number;
  projectedUnsplit: number;
};

export type BalanceMovement = {
  id: string;
  source: "tx" | "payment" | "installment" | "recurring" | "pending";
  date: string;
  section: "income" | "fixed" | "debts" | "daily" | "transfer" | "adjustment";
  title: string;
  icon: string | null;
  accountName: string;
  /** + entró, − salió, 0 se movió entre tus cuentas. */
  effect: number;
  amount: number;
  groups: BalanceGroups;
  projected: boolean;
  late: boolean;
  estimated: boolean;
  creditId: string | null;
  recurringId: string | null;
  /** El nombre corto y el porqué: su categoría, el comercio y qué parte fue de lo que entró o salió ese día. */
  name: string;
  category: string | null;
  detail: string | null;
  dayPct: number | null;
};

/** «Día a día»: un día con movimientos. */
export type BalanceDay = {
  date: string;
  opening: number;
  income: number;
  outflow: number;
  projectedIncome: number;
  projectedOutflow: number;
  /** Con otro libro u otra cuenta, y los cuadres con el banco. */
  other: number;
  closing: number | null;
  projectedClosing: number | null;
  /** En qué salió; `pct` es sobre todo lo de ese día (con lo que falta). */
  out: { section: "fixed" | "debts" | "daily"; amount: number; projected: number; pct: number | null }[];
};

/** «Hoja»: concepto por fecha. */
export type BalanceSheetCell = { amount: number; projected: number };
export type BalanceSheetLine = { label: string; cells: BalanceSheetCell[]; total: number; projected: number };
export type BalanceSheetData = {
  /** Las llaves de los tramos (`buckets`) con movimientos. */
  columns: string[];
  sections: (BalanceSheetLine & {
    key: "income" | "fixed" | "debts" | "daily" | "other";
    rows: (BalanceSheetLine & { key: string; icon: string | null; extra: boolean })[];
  })[];
};

export type BalanceInsight = {
  key: string;
  tone: "good" | "warn" | "info";
  text: string;
  action?: { kind: "add" | "credits" | "credit" | "responsibilities"; id?: string; label: string };
};

export type BalanceMonth = {
  month: string;
  income: number;
  outflow: number;
  groups: BalanceGroups;
  left: number;
  leftPct: number | null;
  /** El mes va en curso. */
  partial: boolean;
  count: number;
};

export type FinanceBalance = {
  from: string;
  to: string;
  today: string;
  currency: string;
  granularity: BalanceGranularity;
  /** El periodo llega a hoy o después: hay una parte proyectada. */
  hasFuture: boolean;
  accountId: string | null;
  book: FinanceAccountType | null;
  missingRates: string[];
  totals: {
    income: number;
    outflow: number;
    groups: BalanceGroups;
    left: number;
    leftPct: number | null;
    /** De lo que entró, lo extraordinario; y lo que quedó sin contarlo. */
    extraIncome: number;
    leftRecurring: number;
    leftRecurringPct: number | null;
    transfersIn: number;
    transfersOut: number;
    adjustments: number;
    count: number;
    opening: number;
    today: number | null;
    closing: number | null;
    projected: {
      income: number;
      extraIncome: number;
      outflow: number;
      groups: BalanceGroups;
      transfers: number;
      count: number;
      late: number;
      estimated: boolean;
      closing: number;
    } | null;
  };
  previous: {
    from: string;
    to: string;
    partial: boolean;
    month: string | null;
    income: number;
    outflow: number;
    left: number;
    leftPct: number | null;
    incomeChange: number | null;
    outflowChange: number | null;
  } | null;
  share: {
    base: "income" | "outflow";
    total: number;
    parts: { key: BalanceGroup | "left"; label: string; amount: number; pct: number }[];
    shortfall: number;
  } | null;
  buckets: BalanceBucket[];
  lowest: { date: string; balance: number } | null;
  lowestProjected: { date: string; balance: number } | null;
  incomes: BalanceRow[];
  outflows: {
    fixed: { total: number; projected: number; items: BalanceRow[] };
    debts: {
      total: number;
      capital: number;
      costs: number;
      unsplit: number;
      projected: number;
      projectedCapital: number;
      projectedCosts: number;
      projectedUnsplit: number;
      /** Créditos en otra moneda: de lo abonado a capital, lo que se debe solo al cambio de la tasa (ya está en `capital`). */
      fxDiff?: number;
      items: BalanceDebtRow[];
    };
    daily: { total: number; items: (BalanceRow & { pct: number | null })[] };
  };
  months: BalanceMonth[];
  /** Solo cuando se mira por días. */
  movements: BalanceMovement[];
  /** Solo cuando se mira por días. */
  days: BalanceDay[];
  sheet: BalanceSheetData;
  insights: BalanceInsight[];
  notes: string[];
};
