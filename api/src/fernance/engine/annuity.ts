import { ONE, type Dec } from './decimal';
import { EngineError } from './errors';

/** El texto que pidió la especificación, tal cual. */
export const NEVER_AMORTIZES_TEXT =
  'Con este valor de cuota, tu deuda no disminuirá porque los intereses y cargos consumen la totalidad del pago.';

/**
 * Cuota fija del sistema francés: C = P · i(1+i)^n / ((1+i)^n − 1). Con tasa 0, C = P / n.
 * Sin redondear: quien la use decide cómo redondearla.
 */
export function annuityPayment(principal: Dec, i: Dec, n: number): Dec {
  if (n < 1)
    throw new EngineError(
      'INVALID_INPUT',
      'Debe haber al menos una cuota.',
      'periods',
    );
  if (i.isZero()) return principal.div(n);
  const f = ONE.plus(i).pow(n);
  return principal.times(i).times(f).div(f.minus(ONE));
}

/** Capital que se paga con `n` cuotas de `C`: P = C · (1 − (1+i)^−n) / i. Con tasa 0, C · n. */
export function annuityPrincipal(payment: Dec, i: Dec, n: number): Dec {
  if (n < 1)
    throw new EngineError(
      'INVALID_INPUT',
      'Debe haber al menos una cuota.',
      'periods',
    );
  if (i.isZero()) return payment.times(n);
  return payment.times(ONE.minus(ONE.plus(i).pow(-n))).div(i);
}

/**
 * Número de cuotas (con decimales) para pagar `P` con cuotas de `C`: n = −ln(1 − P·i/C) / ln(1+i).
 * Solo existe si la cuota es mayor que los intereses del periodo; con tasa 0, n = P / C.
 */
export function annuityPeriods(principal: Dec, i: Dec, payment: Dec): Dec {
  if (payment.lte(0))
    throw new EngineError(
      'INVALID_INPUT',
      'La cuota debe ser mayor que cero.',
      'installment',
    );
  if (i.isZero()) return principal.div(payment);
  const interest = principal.times(i);
  if (payment.lte(interest))
    throw new EngineError(
      'NEVER_AMORTIZES',
      NEVER_AMORTIZES_TEXT,
      'installment',
    );
  return ONE.minus(interest.div(payment)).ln().neg().div(ONE.plus(i).ln());
}

/** Redondea hacia arriba a un número entero de cuotas, con una tolerancia para el ruido numérico. */
export function ceilPeriods(n: Dec): number {
  const rounded = n.toDecimalPlaces(9);
  return rounded.ceil().toNumber();
}
