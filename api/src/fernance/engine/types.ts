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
  /**
   * Desde qué día corrían esos intereses, si se sabe (el último vencimiento o el último abono). Con él, la primera cuota
   * cobra lo causado más lo que falta del mismo periodo, y no un periodo nuevo desde la fecha del saldo: si lo causado
   * es lo que dice el motor, la cuota sale igual que si el saldo nunca se hubiera vuelto a anotar.
   */
  since?: DateKey | null;
  /** Intereses de mora. */
  late?: DecLike | null;
  /** Otros cargos causados. */
  other?: DecLike | null;
}

/**
 * Una cuota de antes que seguía sin pagar (o a medias) el día en que se anotó el saldo, con lo que le falta de cada
 * concepto. Va primero en la tabla: su capital hace parte del saldo y no se reparte entre las cuotas que vienen.
 */
export interface ArrearsSpec {
  dueDate: DateKey;
  principal: DecLike;
  interest?: DecLike | null;
  insurance?: DecLike | null;
  fees?: DecLike | null;
  late?: DecLike | null;
}

/** Todo lo que el motor necesita para armar la tabla de un crédito. */
export interface LoanSpec {
  /** La moneda del crédito: solo cambia cómo se escriben los avisos y las tolerancias de redondeo (por defecto, pesos). */
  currency?: string | null;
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
  /**
   * Día del mes en que vencen las cuotas, si la primera cae en un mes más corto: con 31, la de febrero es el 28 y la de
   * marzo el 31. Sin él, el día de la primera cuota.
   */
  dueDay?: number | null;
  /** Número de cuotas. Francés: si no viene, se paga hasta terminar con `installment`. */
  periods?: number | null;
  /** La cuota que conoces, con los cargos que vienen «incluidos». Francés: si no viene, sale de la fórmula. */
  installment?: DecLike | null;
  /** Alemán: lo que baja el capital en cada cuota, si ya se conoce. Sin él, el capital dividido por las cuotas. */
  principalPart?: DecLike | null;
  /**
   * La primera cuota, si es distinta a las demás: la cuota cambió a mitad del periodo o el banco cobra otra solo esa
   * vez. En el alemán, lo que baja el capital en la primera cuota.
   */
  firstInstallment?: DecLike | null;
  /** Cuotas de antes que siguen sin pagar: van primero en la tabla y ninguna vence después de `startDate`. */
  arrears?: ArrearsSpec[] | null;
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
  /** Alemán: lo que baja el capital en cada cuota, o null si no aplica. */
  principalPart: string | null;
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
