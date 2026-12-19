import { Decimal } from 'decimal.js';

/**
 * Decimal propio del motor: 40 dígitos significativos y redondeo «mitad hacia arriba».
 * Todo el dinero y todas las tasas del motor pasan por aquí; nunca por `number`.
 */
export const D = Decimal.clone({
  precision: 40,
  rounding: Decimal.ROUND_HALF_UP,
  toExpNeg: -40,
  toExpPos: 40,
});

export type Dec = Decimal;
/** Lo que se acepta como número: un Decimal, un texto decimal («1234.56») o un número de JS. */
export type DecLike = Decimal | string | number;

export const ZERO = new D(0);
export const ONE = new D(1);
export const HUNDRED = new D(100);
/** Un centavo. */
export const CENT = new D('0.01');

export function dec(value: DecLike): Dec {
  if (Decimal.isDecimal(value)) return new D(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('Número no válido.');
    return new D(value);
  }
  return new D(value.trim());
}

/** `null`/`undefined`/texto vacío → null; lo demás, Decimal. */
export function decOrNull(value: DecLike | null | undefined): Dec | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  return dec(value);
}

/** Redondea a centavos, mitad hacia arriba (0,005 → 0,01). */
export function cents(value: DecLike): Dec {
  return dec(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

/** Dinero como texto con dos decimales («1234.50»). Nunca «-0.00». */
export function moneyStr(value: DecLike): string {
  const v = cents(value);
  return v.isZero() ? '0.00' : v.toFixed(2);
}

/** Una tasa (fracción) como texto, con 16 decimales y sin ceros sobrantes. */
export function rateStr(value: DecLike): string {
  const v = dec(value).toDecimalPlaces(16, Decimal.ROUND_HALF_UP);
  return v.isZero() ? '0' : v.toFixed();
}

export function maxDec(a: Dec, b: Dec): Dec {
  return a.gte(b) ? a : b;
}

export function minDec(a: Dec, b: Dec): Dec {
  return a.lte(b) ? a : b;
}

export function sumDec(values: Dec[]): Dec {
  return values.reduce((s, v) => s.plus(v), ZERO);
}
