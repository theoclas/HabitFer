import type { FinanceOpeningChange } from '@prisma/client';
import { toDateKey } from '../common/date.utils';
import { decimalToNumber } from './fernance.utils';

/** Un cambio del saldo inicial de una cuenta: cómo estaba, cómo quedó y qué le hizo al saldo de ese día. */
export const serializeOpeningChange = (c: FinanceOpeningChange) => ({
  id: c.id,
  previousBalance: decimalToNumber(c.previousBalance),
  previousDate: c.previousDate ? toDateKey(c.previousDate) : null,
  newBalance: decimalToNumber(c.newBalance),
  newDate: c.newDate ? toDateKey(c.newDate) : null,
  todayBefore: decimalToNumber(c.todayBefore),
  todayAfter: decimalToNumber(c.todayAfter),
  createdAt: c.createdAt.toISOString(),
});
