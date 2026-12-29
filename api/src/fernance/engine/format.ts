import { cents, dec, HUNDRED, type Dec, type DecLike } from './decimal';

/**
 * La moneda de la deuda que se está calculando. El motor es síncrono: `inCurrency` la pone mientras corre un cálculo y
 * la devuelve al terminar (también si falla). Así los mensajes («US$ 40» y no «$ 40») y las tolerancias de redondeo van
 * en la moneda del crédito sin pasarla por cada función. Sin moneda (undefined), sigue la de afuera.
 */
let active = 'COP';

export function inCurrency<T>(
  currency: string | null | undefined,
  fn: () => T,
): T {
  if (!currency || currency === active) return fn();
  const before = active;
  active = currency;
  try {
    return fn();
  } finally {
    active = before;
  }
}

export const activeCurrency = () => active;

/**
 * Una tolerancia pensada en pesos, en la moneda de la deuda: el peso que se perdona por redondeo es un centavo en
 * dólares o en euros.
 */
export function pesosTolerance(pesos: number): Dec {
  return active === 'COP' ? dec(pesos) : dec(pesos).div(HUNDRED);
}

function groupThousands(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** «$ 1.500.000» o «$ 1.234.567,89» (los centavos solo si los hay). Para los mensajes del motor. */
export function fmtMoney(value: DecLike, currency = active): string {
  const v = cents(value);
  const negative = v.isNegative() && !v.isZero();
  const [intPart, decPart] = v.abs().toFixed(2).split('.');
  const body =
    groupThousands(intPart) + (decPart === '00' ? '' : `,${decPart}`);
  const prefix = currency === 'COP' ? '$ ' : `${currency} `;
  return `${negative ? '-' : ''}${prefix}${body}`;
}

/** Una tasa (fracción) como porcentaje: 0.2925 → «29,25%». */
export function fmtPercent(fraction: DecLike, decimals = 2): string {
  const p = dec(fraction).times(HUNDRED).toDecimalPlaces(decimals);
  return `${p.toFixed(decimals).replace('.', ',')}%`;
}

export function fmtEA(fraction: DecLike, decimals = 2): string {
  return `${fmtPercent(fraction, decimals)} E.A.`;
}

export function fmtEM(fraction: DecLike, decimals = 2): string {
  return `${fmtPercent(fraction, decimals)} M.V.`;
}

export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}
