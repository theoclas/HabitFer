import type { AllocationBucket } from './allocation';
import type { ChargeSpec } from './charges';
import type { DateKey } from './dates';
import type { DecLike } from './decimal';
import type { EngineMessage } from './errors';
import type { RateOut, RateSpec } from './rates';

/** Francés (cuota fija), alemán (capital fijo), americano (capital al final), sin intereses, personalizadas, manual. */
export const AMORTIZATION_SYSTEMS = [
  'FRENCH',
  'GERMAN',
  'AMERICAN',
  'ZERO_INTEREST',
  'CUSTOM',
  'MANUAL',
] as const;
export type AmortizationSystem = (typeof AMORTIZATION_SYSTEMS)[number];

/** Cómo se cuentan los días para los intereses. */
export const DAY_COUNTS = [
  'MONTHLY_UNIFORM',
  'ACT_365',
  'ACT_360',
  'D30_360',
] as const;
export type DayCount = (typeof DAY_COUNTS)[number];

/** Qué hacer con un abono extraordinario: bajar el plazo (misma cuota) o bajar la cuota (mismo plazo). */
export const EXTRA_MODES = ['REDUCE_TERM', 'REDUCE_INSTALLMENT'] as const;
export type ExtraMode = (typeof EXTRA_MODES)[number];

/** Lo máximo que se proyecta: 50 años de cuotas mensuales. */
export const MAX_PERIODS = 600;

export interface ExtraPaymentSpec {
  date: DateKey;
  amount: DecLike;
  mode?: ExtraMode;
  /**
   * Cancela el crédito: también paga los seguros y cargos ya causados que la próxima cuota iba a cobrar (los que se
   * anotaron como causados en cada cargo). Solo para cancelar: un abono no los toca y quedan en la cuota.
   */
  settlesCharges?: boolean;
}

export interface CustomPaymentSpec {
  dueDate: DateKey;
  amount: DecLike;
}

/** Una fila del cronograma que da el banco. Las partes son opcionales. */
export interface ManualRowSpec {
  dueDate: DateKey;
  amount: DecLike;
  principal?: DecLike | null;
  interest?: DecLike | null;
  insurance?: DecLike | null;
  fees?: DecLike | null;
}

export interface AccruedSpec {
  /** Intereses corrientes ya causados a la fecha de inicio (crédito en curso). */
  interest?: DecLike | null;
  /** Intereses de mora. */
  late?: DecLike | null;
  /** Otros cargos causados. */
  other?: DecLike | null;
}

/** Todo lo que el motor necesita para armar la tabla de un crédito. */
export interface LoanSpec {
  system: AmortizationSystem;
  /** Capital al empezar (el prestado, o el pendiente a la fecha de inicio si el crédito ya va por la mitad). */
  principal: DecLike;
  rate?: RateSpec | null;
  /** Meses entre cuotas: 1 = mensual (por defecto). */
  periodMonths?: number;
  dayCount?: DayCount;
  /** Desde cuándo corren los intereses: el desembolso o la fecha del saldo. Sin ella, un periodo antes de la primera cuota. */
  startDate?: DateKey | null;
  firstDueDate: DateKey;
  /** Número de cuotas. Francés: si no viene, se paga hasta terminar con `installment`. */
  periods?: number | null;
  /** La cuota que conoces, con los cargos que vienen «incluidos». Francés: si no viene, sale de la fórmula. */
  installment?: DecLike | null;
  /** Para los cargos que son % del capital original. Por defecto, `principal`. */
  originalPrincipal?: DecLike | null;
  charges?: ChargeSpec[];
  accrued?: AccruedSpec | null;
  /** CUSTOM: lo que pagarás en cada fecha (total, con todo incluido). */
  customPayments?: CustomPaymentSpec[];
  /** CUSTOM: lo que pagas en las fechas que no están en la lista (por defecto, nada). */
  customDefault?: DecLike | null;
  manualRows?: ManualRowSpec[];
  extraPayments?: ExtraPaymentSpec[];
  allocationOrder?: AllocationBucket[];
}

export type RowKind = 'INSTALLMENT' | 'EXTRA';

export interface ChargeLineOut {
  name: string;
  amount: string;
  included: boolean;
  bucket: 'insurance' | 'fees';
}

/** Una fila de la tabla (dinero en texto con dos decimales). */
export interface ScheduleRow {
  kind: RowKind;
  /** Número de la cuota (solo en las cuotas). */
  seq: number | null;
  date: DateKey;
  openingBalance: string;
  interest: string;
  principal: string;
  insurance: string;
  fees: string;
  lateInterest: string;
  /** Lo que se paga en esta fila. */
  payment: string;
  closingBalance: string;
  /** Intereses que no alcanzó a cubrir el pago y pasan a la siguiente fila (solo con pagos personalizados). */
  unpaidInterest: string;
  cumulativePrincipal: string;
  cumulativeInterest: string;
  cumulativePaid: string;
  charges: ChargeLineOut[];
}

export interface ScheduleSummary {
  principal: string;
  /** Cuotas (sin contar abonos). */
  periods: number;
  firstDueDate: DateKey | null;
  endDate: DateKey | null;
  /** Cuota «nivel» del francés (financiera + cargos incluidos), o null si no aplica. */
  levelInstallment: string | null;
  /** Cuota típica: la segunda (la primera puede traer días de más o lo ya causado). */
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
  /** Todo lo que se paga (cuotas y abonos). */
  totalPaid: string;
  /** Intereses + seguros + cargos: lo que cuesta el crédito además del capital. */
  totalCost: string;
  paidOff: boolean;
  /** Lo que queda debiendo al final (solo si los pagos no alcanzan). */
  remainingBalance: string;
}

export interface ScheduleResult {
  rows: ScheduleRow[];
  summary: ScheduleSummary;
  rate: RateOut | null;
  periodicRate: string;
  messages: EngineMessage[];
  assumptions: string[];
}
