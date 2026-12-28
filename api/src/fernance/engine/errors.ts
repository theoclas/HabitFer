/** Códigos estables: la API y la web los usan para decidir qué mostrar. */
export type EngineCode =
  | 'INVALID_INPUT'
  | 'INVALID_DATE'
  | 'DATE_ORDER'
  | 'RATE_OUT_OF_RANGE'
  | 'HIGH_RATE'
  | 'TOO_MANY_PERIODS'
  | 'NEVER_AMORTIZES'
  | 'NO_SOLUTION'
  | 'NOT_CONVERGED'
  | 'MULTIPLE_RATES'
  | 'MISSING_DATA'
  | 'INCONSISTENT'
  | 'FIRST_PERIOD_LONGER'
  | 'ACCRUED_TOO_HIGH'
  | 'DEBT_MISMATCH'
  | 'LATE_INTEREST'
  | 'EXTRA_EXCEEDS'
  | 'EXTRA_AFTER_END'
  | 'PAYMENT_BELOW_COSTS'
  | 'PLAN_BELOW_CONTRACT'
  | 'CUSTOM_SHORT'
  | 'MANUAL_NOT_CLOSING'
  | 'MANUAL_PARTS_MISMATCH'
  | 'CHARGE_ACCRUED_HIGH'
  | 'IGNORED_CHARGES'
  | 'IMPLIED_RATE'
  | 'RATE_ESTIMATE'
  | 'DERIVED_VALUE'
  | 'NOTHING_OWED'
  | 'PAYMENT_EXCEEDS_DEBT'
  | 'PAYOFF_SHORT'
  | 'PARTIAL_PAYMENT'
  | 'OVERDUE_FIRST'
  | 'EXTRA_NOT_SUPPORTED'
  | 'RATE_UNKNOWN'
  | 'PLAN_SHORT'
  | 'ROLLOVER_UNRESOLVED'
  | 'FX_MISSING'
  | 'INSURANCE_IN_PROGRESS'
  | 'PAYMENT_BELOW_INSTALLMENT'
  | 'FIRST_ABOVE_INSTALLMENT'
  | 'LATER_PAYMENTS'
  | 'CANNOT_CORRECT'
  | 'CORRECTION';

export type EngineLevel = 'error' | 'warning' | 'info';

/** Un aviso para la persona, en español claro. `field` dice qué dato revisar. */
export interface EngineMessage {
  level: EngineLevel;
  code: EngineCode;
  text: string;
  field?: string;
}

/** Error del motor: datos que no permiten calcular. La API lo convierte en un 400 con el mismo texto. */
export class EngineError extends Error {
  constructor(
    public readonly code: EngineCode,
    message: string,
    public readonly field?: string,
  ) {
    super(message);
    this.name = 'EngineError';
  }

  toMessage(): EngineMessage {
    return {
      level: 'error',
      code: this.code,
      text: this.message,
      ...(this.field ? { field: this.field } : {}),
    };
  }
}

export function warning(
  code: EngineCode,
  text: string,
  field?: string,
): EngineMessage {
  return { level: 'warning', code, text, ...(field ? { field } : {}) };
}

export function info(
  code: EngineCode,
  text: string,
  field?: string,
): EngineMessage {
  return { level: 'info', code, text, ...(field ? { field } : {}) };
}
