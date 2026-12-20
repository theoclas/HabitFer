import { isDateKey, type DateKey } from './dates';
import {
  cents,
  dec,
  decOrNull,
  HUNDRED,
  maxDec,
  ZERO,
  type Dec,
  type DecLike,
} from './decimal';
import { EngineError, warning, type EngineMessage } from './errors';
import { fmtMoney } from './format';

/** Seguros y cargos que suele tener un crédito. */
export const CHARGE_TYPES = [
  'LIFE_INSURANCE',
  'UNEMPLOYMENT_INSURANCE',
  'VEHICLE_INSURANCE',
  'HANDLING_FEE',
  'ADMIN_FEE',
  'OTHER',
] as const;
export type ChargeType = (typeof CHARGE_TYPES)[number];

/** Valor fijo, % del capital pendiente o % del capital original. */
export const CHARGE_CALCS = ['FIXED', 'PCT_BALANCE', 'PCT_ORIGINAL'] as const;
export type ChargeCalc = (typeof CHARGE_CALCS)[number];

/** En cada cuota, una vez al año o una sola vez. */
export const CHARGE_FREQUENCIES = ['EVERY_PERIOD', 'ANNUAL', 'ONCE'] as const;
export type ChargeFrequency = (typeof CHARGE_FREQUENCIES)[number];

export interface ChargeSpec {
  name: string;
  type: ChargeType;
  calc: ChargeCalc;
  /** Pesos (FIXED) o porcentaje (0.05 = 0,05 %). */
  value: DecLike;
  frequency: ChargeFrequency;
  startDate?: DateKey | null;
  endDate?: DateKey | null;
  /** true = ya viene dentro de la cuota que conoces; false = se cobra además de la cuota. */
  included: boolean;
  /** Lo causado a la fecha del saldo (créditos en curso): hace parte de la próxima cuota, no se suma otra vez. */
  accrued?: DecLike | null;
}

export type ChargeBucket = 'insurance' | 'fees';

export interface ChargeLine {
  index: number;
  name: string;
  bucket: ChargeBucket;
  amount: Dec;
  included: boolean;
}

export function isInsurance(type: ChargeType): boolean {
  return type.endsWith('_INSURANCE');
}

interface NormalizedCharge {
  spec: ChargeSpec;
  value: Dec;
  accrued: Dec | null;
  firstK: number | null;
}

export function validateCharges(charges: ChargeSpec[]): void {
  charges.forEach((c, k) => {
    const label = `El cargo «${c.name || k + 1}»`;
    if (!(CHARGE_TYPES as readonly string[]).includes(c.type))
      throw new EngineError(
        'INVALID_INPUT',
        `${label} tiene un tipo no válido.`,
        `charges.${k}.type`,
      );
    if (!(CHARGE_CALCS as readonly string[]).includes(c.calc))
      throw new EngineError(
        'INVALID_INPUT',
        `${label} tiene un cálculo no válido.`,
        `charges.${k}.calc`,
      );
    if (!(CHARGE_FREQUENCIES as readonly string[]).includes(c.frequency))
      throw new EngineError(
        'INVALID_INPUT',
        `${label} tiene una periodicidad no válida.`,
        `charges.${k}.frequency`,
      );
    let v: Dec;
    try {
      v = dec(c.value);
    } catch {
      throw new EngineError(
        'INVALID_INPUT',
        `${label} debe tener un valor numérico.`,
        `charges.${k}.value`,
      );
    }
    if (v.isNegative())
      throw new EngineError(
        'INVALID_INPUT',
        `${label} no puede ser negativo.`,
        `charges.${k}.value`,
      );
    if (c.calc !== 'FIXED' && v.gt(HUNDRED))
      throw new EngineError(
        'INVALID_INPUT',
        `${label} no puede ser más del 100 %.`,
        `charges.${k}.value`,
      );
    if (c.startDate && !isDateKey(c.startDate))
      throw new EngineError(
        'INVALID_DATE',
        `${label}: la fecha de inicio no es válida.`,
        `charges.${k}.startDate`,
      );
    if (c.endDate && !isDateKey(c.endDate))
      throw new EngineError(
        'INVALID_DATE',
        `${label}: la fecha final no es válida.`,
        `charges.${k}.endDate`,
      );
    if (c.startDate && c.endDate && c.endDate < c.startDate)
      throw new EngineError(
        'DATE_ORDER',
        `${label}: la fecha final va antes de la de inicio.`,
        `charges.${k}.endDate`,
      );
    const acc = decOrNull(c.accrued ?? null);
    if (acc && acc.isNegative())
      throw new EngineError(
        'INVALID_INPUT',
        `${label}: lo causado no puede ser negativo.`,
        `charges.${k}.accrued`,
      );
  });
}

/** Calcula los cargos de cada cuota. Guarda estado (cuándo empezó cada cargo anual o único). */
export class ChargeSchedule {
  private readonly items: NormalizedCharge[];

  constructor(
    charges: ChargeSpec[],
    private readonly originalPrincipal: Dec,
    private readonly periodMonths: number,
  ) {
    validateCharges(charges);
    this.items = charges.map((spec) => ({
      spec,
      value: dec(spec.value),
      accrued: decOrNull(spec.accrued ?? null),
      firstK: null,
    }));
  }

  get isEmpty(): boolean {
    return this.items.length === 0;
  }

  /** Cargos de la cuota `k` (1 = la primera), con fecha `due` y saldo de capital `balance`. */
  linesFor(
    k: number,
    due: DateKey,
    balance: Dec,
    first: boolean,
  ): { lines: ChargeLine[]; warnings: EngineMessage[] } {
    const lines: ChargeLine[] = [];
    const warnings: EngineMessage[] = [];
    this.items.forEach((item, index) => {
      const c = item.spec;
      let regular = ZERO;
      const inRange =
        (!c.startDate || due >= c.startDate) &&
        (!c.endDate || due <= c.endDate);
      if (inRange) {
        if (item.firstK === null) item.firstK = k;
        const sinceFirst = k - item.firstK;
        const every = Math.max(1, Math.round(12 / this.periodMonths));
        const applies =
          c.frequency === 'EVERY_PERIOD' ||
          (c.frequency === 'ANNUAL' && sinceFirst % every === 0) ||
          (c.frequency === 'ONCE' && sinceFirst === 0);
        if (applies) regular = this.amountOf(item, balance);
      }
      let amount = regular;
      if (first && item.accrued) {
        if (regular.gt(0) && item.accrued.gt(regular))
          warnings.push(
            warning(
              'CHARGE_ACCRUED_HIGH',
              `Lo causado de «${c.name}» (${fmtMoney(item.accrued)}) es más que un periodo completo (${fmtMoney(regular)}): usé lo causado para la próxima cuota. Revisa el valor.`,
              `charges.${index}.accrued`,
            ),
          );
        amount = maxDec(regular, item.accrued);
      }
      if (amount.gt(0))
        lines.push({
          index,
          name: c.name,
          bucket: isInsurance(c.type) ? 'insurance' : 'fees',
          amount: cents(amount),
          included: c.included,
        });
    });
    return { lines, warnings };
  }

  private amountOf(item: NormalizedCharge, balance: Dec): Dec {
    switch (item.spec.calc) {
      case 'FIXED':
        return cents(item.value);
      case 'PCT_BALANCE':
        return cents(item.value.div(HUNDRED).times(balance));
      case 'PCT_ORIGINAL':
        return cents(item.value.div(HUNDRED).times(this.originalPrincipal));
    }
  }

  /** Suma de los cargos que se cobran en todas las cuotas: fijos (o % del original) y % del saldo. */
  regularStructure(): {
    fixedIncluded: Dec;
    pctBalanceIncluded: Dec;
    ignored: number;
  } {
    let fixedIncluded = ZERO;
    let pctBalanceIncluded = ZERO;
    let ignored = 0;
    for (const item of this.items) {
      if (!item.spec.included) continue;
      if (
        item.spec.frequency !== 'EVERY_PERIOD' ||
        item.spec.startDate ||
        item.spec.endDate
      ) {
        ignored++;
        continue;
      }
      if (item.spec.calc === 'PCT_BALANCE')
        pctBalanceIncluded = pctBalanceIncluded.plus(item.value.div(HUNDRED));
      else fixedIncluded = fixedIncluded.plus(this.amountOf(item, ZERO));
    }
    return { fixedIncluded, pctBalanceIncluded, ignored };
  }

  /** Lo causado de los cargos que cobra la primera cuota, por concepto: seguros y otros cargos. */
  accruedByBucket(): { insurance: Dec; fees: Dec } {
    let insurance = ZERO;
    let fees = ZERO;
    for (const it of this.items) {
      if (!it.accrued || it.accrued.lte(0)) continue;
      if (isInsurance(it.spec.type))
        insurance = insurance.plus(cents(it.accrued));
      else fees = fees.plus(cents(it.accrued));
    }
    return { insurance, fees };
  }

  /** Lo causado de todos los cargos (para cuadrar la deuda a la fecha). */
  totalAccrued(): Dec {
    return this.items.reduce((s, it) => s.plus(it.accrued ?? ZERO), ZERO);
  }
}
