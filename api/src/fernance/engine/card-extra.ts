import type { CardPurchasePlan, CardPurchaseRow } from './card-purchase';
import type { DateKey } from './dates';
import {
  cents,
  dec,
  maxDec,
  minDec,
  moneyStr,
  sumDec,
  ZERO,
  type Dec,
  type DecLike,
} from './decimal';

/**
 * Lo que pagas de más en una tarjeta a cuotas. La cuota se cubre primero; lo que sobra baja el capital de lo diferido, y
 * con él los intereses. Después el banco hace una de dos cosas: deja la misma parte de capital (terminas antes) o
 * conserva el plazo (baja la cuota). Una sola regla para la tabla de cuotas y para la proyección.
 */
export type CardExtraEffect = 'REDUCE_TERM' | 'REDUCE_INSTALLMENT';

/**
 * Sin saberlo, la app cuenta con que la cuota no baja: así nunca promete un pago menor del que puede llegar.
 */
export const DEFAULT_CARD_EXTRA_EFFECT: CardExtraEffect = 'REDUCE_TERM';

/** La cuota de un mes con lo que de verdad falta de capital. */
export function scaledInstallment(o: {
  /** Lo que faltaba de capital antes de esta cuota, según la tabla. */
  opening: DecLike;
  /** Lo que de verdad falta. */
  left: DecLike;
  principal: DecLike;
  interest: DecLike;
  /** De `interest`, lo de las compras a cuota fija: lo que baja de intereses se va a capital. */
  levelInterest?: DecLike | null;
  effect: CardExtraEffect;
}): { principal: Dec; interest: Dec } {
  const opening = dec(o.opening);
  const left = maxDec(dec(o.left), ZERO);
  if (opening.lte(0) || left.lte(0)) return { principal: ZERO, interest: ZERO };
  const ratio = left.gte(opening) ? dec(1) : left.div(opening);
  const interest = cents(dec(o.interest).times(ratio));
  const last = opening.minus(o.principal).lt('0.01');
  if (last) return { principal: minDec(left, opening), interest };
  const principal =
    o.effect === 'REDUCE_INSTALLMENT'
      ? cents(dec(o.principal).times(ratio))
      : dec(o.principal).plus(
          cents(dec(o.levelInterest ?? 0).times(dec(1).minus(ratio))),
        );
  return { principal: minDec(principal, left), interest };
}

/**
 * La tabla de una compra después de abonos de más. `extras`: con qué cuota se hizo cada uno (la clave es la fecha límite;
 * null = antes de la primera cuota). La fila de esa cuota dice cuánto se abonó de más y su saldo ya lo descuenta.
 */
export function planWithExtras(
  plan: CardPurchasePlan,
  extras: Map<DateKey | null, Dec>,
  o: { effect: CardExtraEffect; level: boolean },
): CardPurchasePlan {
  if (![...extras.values()].some((x) => x.gt(0))) return plan;
  let left = maxDec(
    dec(plan.startPrincipal).minus(extras.get(null) ?? ZERO),
    ZERO,
  );
  const rows: CardPurchaseRow[] = [];
  for (const r of plan.rows) {
    if (left.lte(0)) break;
    const { principal, interest } = scaledInstallment({
      opening: dec(r.closingBalance).plus(r.principal),
      left,
      principal: r.principal,
      interest: r.interest,
      levelInterest: o.level ? r.interest : null,
      effect: o.effect,
    });
    const rest = left.minus(principal);
    const extra = minDec(maxDec(extras.get(r.due) ?? ZERO, ZERO), rest);
    left = rest.minus(extra);
    rows.push({
      ...r,
      principal: moneyStr(principal),
      interest: moneyStr(interest),
      payment: moneyStr(principal.plus(interest)),
      closingBalance: moneyStr(left),
      ...(extra.gt(0) ? { extra: moneyStr(extra) } : {}),
    });
  }
  return {
    ...plan,
    rows,
    startPrincipal: moneyStr(
      maxDec(dec(plan.startPrincipal).minus(extras.get(null) ?? ZERO), ZERO),
    ),
    installments: rows.length ? rows[rows.length - 1].seq : plan.firstSeq - 1,
    totalInterest: moneyStr(sumDec(rows.map((r) => dec(r.interest)))),
  };
}

export interface CardPlanInput {
  id: string;
  /** Desde cuándo se difiere (la fecha de la compra, o la del saldo que se escribió). */
  since: DateKey;
  /** Cuota fija. */
  level: boolean;
  plan: CardPurchasePlan;
}

/**
 * Reparte lo que ya se pagó a la tarjeta entre sus cuotas, mes a mes, y saca lo que se pagó de más.
 *
 * - Un pago es del extracto que ya cortó, hasta el corte siguiente. Si ese mes se paga un día propio, cuenta desde la
 *   fecha límite anterior (`ownDay`): puede caer antes del corte.
 * - Primero cubre lo que pidió ese extracto (`asked`, si se anotó; si no, las cuotas y el cargo) y lo comprado de contado.
 * - Lo que quedó faltando de un mes sale del siguiente.
 * - Nunca baja más de lo que dice el saldo de la tarjeta (`limit`).
 * - Entre varias compras se reparte según lo que falta de cada una: es un estimado.
 */
export function plansWithPayments(o: {
  purchases: CardPlanInput[];
  payments: { date: DateKey; amount: DecLike }[];
  /** Los ciclos de la tarjeta, en orden, desde el primero que cobra alguna cuota hasta el de hoy. */
  cycles: { cutoff: DateKey; due: DateKey }[];
  asked: Map<DateKey, DecLike>;
  spot: { date: DateKey; amount: DecLike }[];
  fee: DecLike;
  today: DateKey;
  ownDay: (due: DateKey) => boolean;
  limit: DecLike;
  effect: CardExtraEffect;
}): {
  plans: Map<string, CardPurchasePlan>;
  extra: Dec;
  /** Lo pagado a la cuota que viene: ya bajó el saldo, pero esa cuota todavía sale en la tabla. */
  open: Dec;
} {
  const extras = new Map(
    o.purchases.map((p) => [p.id, new Map<DateKey | null, Dec>()]),
  );
  const now = (p: CardPlanInput) =>
    planWithExtras(p.plan, extras.get(p.id) as Map<DateKey | null, Dec>, {
      effect: o.effect,
      level: p.level,
    });
  const inside = (
    list: { date: DateKey; amount: DecLike }[],
    after: DateKey,
    until: DateKey,
  ) =>
    sumDec(
      list
        .filter((x) => x.date > after && x.date <= until && x.date <= o.today)
        .map((x) => dec(x.amount)),
    );
  let room = maxDec(dec(o.limit), ZERO);
  let total = ZERO;
  let short = ZERO;
  let open = ZERO;
  /** Desde cuándo un pago es de ese ciclo: los ciclos quedan uno tras otro, sin huecos. */
  const startOf = (k: number): DateKey | null => {
    const c = o.cycles[k];
    if (!c) return null;
    const before = o.cycles[k - 1];
    return before && o.ownDay(c.due) ? before.due : c.cutoff;
  };
  o.cycles.forEach((c, k) => {
    const prev = o.cycles[k - 1] ?? null;
    const from = startOf(k) as DateKey;
    const until = startOf(k + 1) ?? o.today;
    if (from >= o.today) return;
    const plans = o.purchases.map((p) => ({ p, plan: now(p) }));
    const billed = plans.filter((x) =>
      x.plan.rows.some((r) => r.due === c.due),
    );
    // Antes de la primera cuota, cuenta lo pagado después de diferir.
    const target = billed.length
      ? billed
      : plans.filter((x) => (x.plan.rows[0]?.due ?? '') > c.due);
    if (!target.length) return;
    const since = billed.length
      ? from
      : target.reduce((m, x) => (x.p.since < m ? x.p.since : m), o.today);
    const after = since > from ? since : from;
    const paid = inside(o.payments, after, until);
    if (billed.length && c.due >= o.today) open = open.plus(paid);
    const rowsDue = sumDec(
      billed.map((x) =>
        dec(x.plan.rows.find((r) => r.due === c.due)?.payment ?? 0),
      ),
    );
    const said = o.asked.get(c.cutoff);
    const spot = prev ? inside(o.spot, prev.cutoff, c.cutoff) : ZERO;
    const wanted = (
      said !== undefined
        ? maxDec(dec(said).minus(inside(o.payments, from, after)), ZERO)
        : rowsDue.plus(billed.length ? o.fee : ZERO).plus(spot)
    ).plus(short);
    short = maxDec(wanted.minus(short).minus(paid), ZERO);
    const over = minDec(maxDec(paid.minus(wanted), ZERO), room);
    if (over.lte(0)) return;
    const shares = target
      .map((x) => {
        const row = x.plan.rows.find((r) => r.due === c.due);
        return {
          id: x.p.id,
          key: row ? c.due : null,
          left: dec(row ? row.closingBalance : x.plan.startPrincipal),
        };
      })
      .filter((x) => x.left.gt(0));
    const sum = sumDec(shares.map((x) => x.left));
    const give = minDec(over, sum);
    if (give.lte(0)) return;
    room = room.minus(give);
    total = total.plus(give);
    let rest = give;
    shares.forEach((x, i) => {
      const part =
        i === shares.length - 1
          ? rest
          : minDec(cents(give.times(x.left).div(sum)), rest);
      rest = rest.minus(part);
      const own = extras.get(x.id) as Map<DateKey | null, Dec>;
      own.set(x.key, (own.get(x.key) ?? ZERO).plus(part));
    });
  });
  return {
    plans: new Map(o.purchases.map((p) => [p.id, now(p)])),
    extra: total,
    open,
  };
}
