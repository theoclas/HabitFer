import { BadRequestException } from '@nestjs/common';
import { decimalToNumber, MAX_AMOUNT } from './fernance.utils';

/** Lo que comparten la exportación y la importación del respaldo de FerFinance. */
export const MAX_ROWS = 50_000;
export const MAX_DATE = '2200-12-31';

export type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
export const list = (v: unknown): unknown[] => {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v))
    throw new BadRequestException(
      'El respaldo de FerFinance tiene un formato inesperado.',
    );
  if (v.length > MAX_ROWS)
    throw new BadRequestException(
      'El respaldo es demasiado grande para importarlo de una vez.',
    );
  return v;
};
export const money = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0.01 && v <= MAX_AMOUNT
    ? Math.round(v * 100) / 100
    : null;
/** Un valor que puede ser cero (un extracto en cero, un cupo disponible agotado). */
export const moneyOrZero = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= MAX_AMOUNT
    ? Math.round(v * 100) / 100
    : null;
/** Un saldo o un ajuste: puede ser negativo. */
export const signedMoney = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= MAX_AMOUNT
    ? Math.round(v * 100) / 100
    : null;
export const instant = (v: unknown): Date | null => {
  if (typeof v !== 'string') return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
export const str = (v: unknown): string | null =>
  typeof v === 'string' ? v : null;
export const num = (v: { toString(): string } | null): number | null =>
  v === null ? null : decimalToNumber(v);
/** Un entero entre `min` y `max`, o null. */
export const intIn = (v: unknown, min: number, max: number): number | null =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max
    ? v
    : null;
/** Una tasa como texto decimal (para no perder precisión), entre 0 y `max`. */
export const rateText = (v: unknown, max: number): string | null => {
  const t =
    typeof v === 'number' && Number.isFinite(v)
      ? String(v)
      : typeof v === 'string'
        ? v.trim()
        : null;
  if (!t || !/^\d{1,8}(\.\d{1,18})?$/.test(t)) return null;
  const x = Number(t);
  return x >= 0 && x <= max ? t : null;
};
