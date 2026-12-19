import {
  addMonthsKey,
  daysBetween,
  fullMonthsBetween,
  isDateKey,
  longDateEs,
  monthYearEs,
  type DateKey,
} from './dates';
import {
  cents,
  dec,
  decOrNull,
  maxDec,
  minDec,
  moneyStr,
  ZERO,
  type Dec,
  type DecLike,
} from './decimal';
import { EngineError } from './errors';
import { fmtMoney } from './format';

/**
 * Metas: cuánto llevas, cuánto falta, cuánto hay que aportar al mes para llegar a la fecha, cuándo llegarías con lo
 * que aportas y si vas adelantado o atrasado frente a la línea recta desde que la creaste. También los conflictos:
 * metas que piden más de lo que te sobra, dos metas con la misma cuenta y metas que no llegan a su fecha. Nunca mueven
 * plata.
 */

export const GOAL_KINDS = [
  'SAVINGS',
  'EMERGENCY_FUND',
  'PURCHASE',
  'DEBT_PAYOFF',
  'DEBT_LOAD',
  'OTHER',
] as const;
export type GoalKind = (typeof GOAL_KINDS)[number];

export const GOAL_KIND_NAMES: Record<GoalKind, string> = {
  SAVINGS: 'Ahorro',
  EMERGENCY_FUND: 'Fondo de emergencia',
  PURCHASE: 'Compra',
  DEBT_PAYOFF: 'Salir de deudas',
  DEBT_LOAD: 'Bajar la carga',
  OTHER: 'Otra',
};

export type GoalStatus = 'DONE' | 'ON_TRACK' | 'BEHIND' | 'LATE' | 'NO_PLAN';

export interface GoalInput {
  id: string;
  name: string;
  kind: GoalKind;
  priority: number;
  /** Ahorro, fondo, compra u otra: el valor. Salir de deudas: lo que se debía al crearla. Bajar la carga: el %. */
  target: DecLike | null;
  /** Lo que llevas: lo ahorrado; lo que ya se pagó de las deudas; o la carga de hoy (%). */
  current: DecLike;
  /** Con lo que arrancó: lo que tenías (o la carga al crearla). */
  start?: DecLike | null;
  /** Cuándo se creó. */
  startedOn: DateKey;
  targetDate?: DateKey | null;
  /** Lo que piensas aportar al mes. */
  monthly?: DecLike | null;
  accountId?: string | null;
  /** Salir de deudas o bajar la carga: cuándo llega según la proyección de tus planes. */
  projectedDate?: DateKey | null;
}

export interface GoalProgress {
  id: string;
  /** De 0 a 100. */
  pct: string;
  remaining: string;
  /** Meses completos hasta la fecha de la meta. */
  monthsLeft: number | null;
  /** Lo que hay que aportar al mes para llegar a la fecha. */
  neededMonthly: string | null;
  /** Cuándo llegarías con lo que aportas (o según la proyección). */
  estimatedDate: DateKey | null;
  status: GoalStatus;
  /** Frente a la línea recta desde que la creaste: lo que deberías llevar hoy y la diferencia (+ adelantado). */
  expectedNow: string | null;
  deviation: string | null;
  texts: string[];
}

const amountKinds: GoalKind[] = [
  'SAVINGS',
  'EMERGENCY_FUND',
  'PURCHASE',
  'OTHER',
];

function checkGoal(g: GoalInput) {
  if (!GOAL_KINDS.includes(g.kind))
    throw new EngineError(
      'INVALID_INPUT',
      'El tipo de meta no es válido.',
      'kind',
    );
  if (!isDateKey(g.startedOn))
    throw new EngineError(
      'INVALID_DATE',
      'La fecha de inicio no es válida.',
      'startedOn',
    );
  if (g.targetDate && !isDateKey(g.targetDate))
    throw new EngineError(
      'INVALID_DATE',
      'La fecha de la meta no es válida.',
      'targetDate',
    );
  const t = decOrNull(g.target ?? null);
  if (g.kind !== 'DEBT_PAYOFF' && (t === null || t.lte(0)))
    throw new EngineError(
      'MISSING_DATA',
      g.kind === 'DEBT_LOAD'
        ? 'Escribe la carga que quieres (%).'
        : 'Escribe el valor de la meta.',
      'target',
    );
}

const pctOf = (a: Dec, b: Dec) =>
  b.lte(0)
    ? ZERO
    : minDec(maxDec(a.div(b).times(100), ZERO), dec(100)).toDecimalPlaces(2);

export function goalProgress(g: GoalInput, today: DateKey): GoalProgress {
  checkGoal(g);
  const texts: string[] = [];
  const monthsLeft = g.targetDate
    ? fullMonthsBetween(today, g.targetDate)
    : null;
  const target = decOrNull(g.target ?? null) ?? ZERO;
  const current = cents(g.current);

  if (g.kind === 'DEBT_LOAD') {
    // Bajar la carga: de la carga con que arrancó a la meta.
    const start = decOrNull(g.start ?? null) ?? current;
    const done = current.lte(target);
    const pct = done
      ? dec(100)
      : start.lte(target)
        ? ZERO
        : pctOf(start.minus(current), start.minus(target));
    const est = done ? today : (g.projectedDate ?? null);
    const status: GoalStatus = done
      ? 'DONE'
      : !est
        ? 'NO_PLAN'
        : g.targetDate && est > g.targetDate
          ? g.targetDate < today
            ? 'LATE'
            : 'BEHIND'
          : 'ON_TRACK';
    texts.push(
      done
        ? `Tu carga ya está en ${current.toFixed(2).replace('.', ',')} %: lo lograste.`
        : est
          ? `Con tus planes, tu carga baja a ${target.toFixed(0)} % en ${monthYearEs(est)}.`
          : `Con tus planes de hoy tu carga no baja a ${target.toFixed(0)} % en los próximos meses.`,
    );
    return {
      id: g.id,
      pct: pct.toFixed(2),
      remaining: moneyStr(maxDec(current.minus(target), ZERO)),
      monthsLeft,
      neededMonthly: null,
      estimatedDate: est,
      status,
      expectedNow: null,
      deviation: null,
      texts,
    };
  }

  if (g.kind === 'DEBT_PAYOFF') {
    // Salir de deudas: lo que se debía al crearla es el 100 %; lo pagado, lo que llevas.
    const owedAtStart = cents(g.target ?? 0);
    const paid = minDec(maxDec(current, ZERO), owedAtStart);
    const remaining = maxDec(owedAtStart.minus(paid), ZERO);
    const done = owedAtStart.gt(0) ? remaining.lte('0.5') : current.lte(0);
    const est = done ? today : (g.projectedDate ?? null);
    const status: GoalStatus = done
      ? 'DONE'
      : !est
        ? 'NO_PLAN'
        : g.targetDate && est > g.targetDate
          ? g.targetDate < today
            ? 'LATE'
            : 'BEHIND'
          : 'ON_TRACK';
    texts.push(
      done
        ? 'Ya no debes nada de estas deudas.'
        : est
          ? `Con tus planes terminas el ${longDateEs(est)}.`
          : 'Con tus planes de hoy estas deudas no terminan: revisa sus planes.',
    );
    if (status === 'BEHIND' && g.targetDate && est)
      texts.push(
        `Tu meta es el ${longDateEs(g.targetDate)}: te faltarían unos ${Math.max(1, fullMonthsBetween(g.targetDate, est))} meses. Prueba con más plata en Estrategias.`,
      );
    const exp = expected(g, owedAtStart, ZERO, today);
    return {
      id: g.id,
      pct: pctOf(paid, owedAtStart).toFixed(2),
      remaining: moneyStr(remaining),
      monthsLeft,
      neededMonthly:
        monthsLeft && monthsLeft > 0 && !done
          ? moneyStr(cents(remaining.div(monthsLeft)))
          : null,
      estimatedDate: est,
      status,
      expectedNow: exp ? moneyStr(exp) : null,
      deviation: exp ? moneyStr(paid.minus(exp)) : null,
      texts,
    };
  }

  // Ahorro, fondo de emergencia, compra u otra.
  if (!amountKinds.includes(g.kind))
    throw new EngineError('INVALID_INPUT', 'El tipo de meta no es válido.');
  const remaining = maxDec(target.minus(current), ZERO);
  const done = remaining.isZero();
  const monthly = decOrNull(g.monthly ?? null);
  const needed =
    done || monthsLeft === null
      ? null
      : monthsLeft > 0
        ? cents(remaining.div(monthsLeft))
        : remaining;
  const est = done
    ? today
    : monthly && monthly.gt(0)
      ? addMonthsKey(today, remaining.div(monthly).ceil().toNumber())
      : null;
  let status: GoalStatus;
  if (done) status = 'DONE';
  else if (g.targetDate && g.targetDate < today) status = 'LATE';
  else if (!est) status = g.targetDate ? 'BEHIND' : 'NO_PLAN';
  else status = g.targetDate && est > g.targetDate ? 'BEHIND' : 'ON_TRACK';
  if (done) texts.push('Lo lograste: ya tienes el valor de la meta.');
  else {
    if (needed && g.targetDate)
      texts.push(
        monthsLeft && monthsLeft > 0
          ? `Para llegar al ${longDateEs(g.targetDate)} necesitas ${fmtMoney(needed)} al mes.`
          : `La fecha ya llegó: te faltan ${fmtMoney(remaining)}.`,
      );
    if (est)
      texts.push(
        `Aportando ${fmtMoney(cents(monthly as Dec))} al mes llegas en ${monthYearEs(est)}.`,
      );
    else
      texts.push(
        'Escribe cuánto piensas aportar al mes para saber cuándo llegas.',
      );
  }
  const start = decOrNull(g.start ?? null) ?? ZERO;
  const exp = expected(g, target, start, today);
  return {
    id: g.id,
    pct: pctOf(current, target).toFixed(2),
    remaining: moneyStr(remaining),
    monthsLeft,
    neededMonthly: needed ? moneyStr(needed) : null,
    estimatedDate: est,
    status,
    expectedNow: exp ? moneyStr(exp) : null,
    deviation: exp ? moneyStr(current.minus(exp)) : null,
    texts,
  };
}

/** Lo que deberías llevar hoy si avanzaras en línea recta desde que la creaste hasta su fecha. */
function expected(
  g: GoalInput,
  target: Dec,
  start: Dec,
  today: DateKey,
): Dec | null {
  if (!g.targetDate || g.targetDate <= g.startedOn) return null;
  const total = daysBetween(g.startedOn, g.targetDate);
  const elapsed = Math.min(Math.max(daysBetween(g.startedOn, today), 0), total);
  return cents(start.plus(target.minus(start).times(elapsed).div(total)));
}

export interface GoalConflict {
  kind: 'MONEY' | 'ACCOUNT' | 'DATE';
  text: string;
  goalIds: string[];
}

/**
 * Conflictos entre metas. `available` es lo que te sobra al mes (tu liquidez); null = no se sabe. Las metas piden su
 * aporte (o lo que necesitan para llegar a la fecha) en orden de prioridad.
 */
export function goalConflicts(
  goals: {
    id: string;
    name: string;
    kind: GoalKind;
    priority: number;
    targetDate?: DateKey | null;
    monthly?: DecLike | null;
    neededMonthly?: DecLike | null;
    accountId?: string | null;
    usesAccount?: boolean;
    status: GoalStatus;
  }[],
  available: DecLike | null,
): { conflicts: GoalConflict[]; covered: string[]; uncovered: string[] } {
  const conflicts: GoalConflict[] = [];
  const active = goals.filter(
    (g) => g.status !== 'DONE' && amountKinds.includes(g.kind),
  );
  const asks = active
    .map((g) => ({
      g,
      ask:
        decOrNull(g.monthly ?? null) ??
        decOrNull(g.neededMonthly ?? null) ??
        ZERO,
    }))
    .filter((a) => a.ask.gt(0))
    .sort(
      (a, b) =>
        a.g.priority - b.g.priority ||
        (a.g.targetDate ?? '9999').localeCompare(b.g.targetDate ?? '9999'),
    );
  const covered: string[] = [];
  const uncovered: string[] = [];
  if (available !== null && asks.length) {
    let left = maxDec(cents(available), ZERO);
    for (const a of asks) {
      if (a.ask.lte(left)) {
        covered.push(a.g.id);
        left = left.minus(a.ask);
      } else uncovered.push(a.g.id);
    }
    if (uncovered.length) {
      const total = asks.reduce((s, a) => s.plus(a.ask), ZERO);
      const names = (ids: string[]) =>
        ids
          .map(
            (id) =>
              `«${(asks.find((a) => a.g.id === id) as (typeof asks)[number]).g.name}»`,
          )
          .join(', ');
      conflicts.push({
        kind: 'MONEY',
        text: covered.length
          ? `Tus metas piden ${fmtMoney(total)} al mes y te sobran ${fmtMoney(cents(available))}: alcanza para ${names(covered)}, no para ${names(uncovered)}.`
          : `Tus metas piden ${fmtMoney(total)} al mes y te sobran ${fmtMoney(maxDec(cents(available), ZERO))}: no alcanza para ${names(uncovered)}.`,
        goalIds: uncovered,
      });
    }
  }
  const byAccount = new Map<string, typeof goals>();
  for (const g of goals.filter(
    (x) => x.status !== 'DONE' && x.usesAccount && x.accountId,
  )) {
    const list = byAccount.get(g.accountId as string) ?? [];
    list.push(g);
    byAccount.set(g.accountId as string, list);
  }
  for (const list of byAccount.values())
    if (list.length > 1)
      conflicts.push({
        kind: 'ACCOUNT',
        text: `${list.map((g) => `«${g.name}»`).join(' y ')} siguen la misma cuenta: su saldo cuenta para todas a la vez.`,
        goalIds: list.map((g) => g.id),
      });
  for (const g of goals)
    if (g.status === 'BEHIND' || g.status === 'LATE')
      conflicts.push({
        kind: 'DATE',
        text:
          g.status === 'LATE'
            ? `«${g.name}» ya pasó su fecha sin lograrse.`
            : `«${g.name}» no llega a su fecha con lo que aportas.`,
        goalIds: [g.id],
      });
  return { conflicts, covered, uncovered };
}
