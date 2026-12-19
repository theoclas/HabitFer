import { minDec, ZERO, type Dec } from './decimal';
import { EngineError } from './errors';

/** Conceptos entre los que se reparte un pago. */
export const ALLOCATION_BUCKETS = [
  'LATE_INTEREST',
  'INTEREST',
  'INSURANCE',
  'FEES',
  'PRINCIPAL',
] as const;
export type AllocationBucket = (typeof ALLOCATION_BUCKETS)[number];

/**
 * Orden por defecto: mora, intereses causados, seguros, comisiones y al final capital
 * (en Colombia, si se deben capital e intereses, el pago va primero a intereses).
 */
export const DEFAULT_ALLOCATION_ORDER: readonly AllocationBucket[] =
  ALLOCATION_BUCKETS;

export type BucketAmounts = Record<AllocationBucket, Dec>;

export function emptyBuckets(): BucketAmounts {
  return {
    LATE_INTEREST: ZERO,
    INTEREST: ZERO,
    INSURANCE: ZERO,
    FEES: ZERO,
    PRINCIPAL: ZERO,
  };
}

export function validateOrder(order: readonly string[]): AllocationBucket[] {
  const set = new Set(order);
  if (
    order.length !== ALLOCATION_BUCKETS.length ||
    set.size !== order.length ||
    !ALLOCATION_BUCKETS.every((b) => set.has(b))
  )
    throw new EngineError(
      'INVALID_INPUT',
      'El orden de imputación debe incluir mora, intereses, seguros, comisiones y capital, una vez cada uno.',
      'allocationOrder',
    );
  return order as AllocationBucket[];
}

/**
 * Reparte `amount` entre lo que se debe, en el orden dado. Nunca paga más de lo que se debe en cada concepto:
 * lo que sobra queda en `remaining`.
 */
export function allocate(
  amount: Dec,
  due: Partial<BucketAmounts>,
  order: readonly AllocationBucket[] = DEFAULT_ALLOCATION_ORDER,
): { applied: BucketAmounts; remaining: Dec } {
  const applied = emptyBuckets();
  let left = amount;
  for (const bucket of order) {
    const owed = due[bucket] ?? ZERO;
    if (left.lte(0) || owed.lte(0)) continue;
    const pay = minDec(left, owed);
    applied[bucket] = pay;
    left = left.minus(pay);
  }
  return { applied, remaining: left };
}
