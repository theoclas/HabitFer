import { cents, dec, HUNDRED, type DecLike } from './decimal';

function groupThousands(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** «$ 1.500.000» o «$ 1.234.567,89» (los centavos solo si los hay). Para los mensajes del motor. */
export function fmtMoney(value: DecLike, currency = 'COP'): string {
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
