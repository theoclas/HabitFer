import { annuityPayment } from './annuity';
import {
  cents,
  dec,
  decOrNull,
  maxDec,
  moneyStr,
  ZERO,
  type Dec,
  type DecLike,
} from './decimal';
import { addMonthsKey, longDateEs, type DateKey } from './dates';
import { EngineError } from './errors';
import { fmtMoney, plural } from './format';
import { monthlyFromEa, type ScenarioChange } from './scenario';

/**
 * «¿Puedo permitirme esta compra?» (sección 21). Lo que cuesta tenerla (cuota, intereses, costos de cada mes y de
 * cada año, lo que dejas de gastar) y los cambios de escenario para cada opción: comprar ahora, en 3 o 6 meses, con
 * más cuota inicial, de contado o seguir como vas. La proyección de la plata y las deudas la hace el simulador de
 * escenarios (fase 4) con estos cambios; aquí también sale la conclusión, a partir de esos números. Nada de esto
 * mueve plata.
 */

export const PURCHASE_VARIANTS = [
  'NOW',
  'IN_3',
  'IN_6',
  'MORE_DOWN',
  'CASH',
  'KEEP',
] as const;
export type PurchaseVariant = (typeof PURCHASE_VARIANTS)[number];

export const PURCHASE_VARIANT_NAMES: Record<PurchaseVariant, string> = {
  NOW: 'Comprar ahora',
  IN_3: 'En 3 meses',
  IN_6: 'En 6 meses',
  MORE_DOWN: 'Con más cuota inicial',
  CASH: 'De contado',
  KEEP: 'Seguir como vas',
};

/** Hasta cuántos meses se financia una compra en el simulador. */
export const MAX_PURCHASE_TERM = 120;

export interface PurchaseInput {
  name: string;
  price: DecLike;
  downPayment: DecLike;
  /** Tasa E.A. en % (24 = 24 % E.A.). 0 = sin intereses. Hace falta si se financia algo. */
  eaPercent: DecLike | null;
  termMonths: number | null;
  /** Costos de cada mes: seguro, combustible, mantenimiento, parqueadero y otros. */
  insurance?: DecLike | null;
  fuel?: DecLike | null;
  maintenance?: DecLike | null;
  parking?: DecLike | null;
  otherMonthly?: DecLike | null;
  /** Costos de cada año: SOAT e impuestos. */
  soat?: DecLike | null;
  taxes?: DecLike | null;
  /** Lo que gastas hoy en transporte y dejarías de gastar. */
  replacedMonthly?: DecLike | null;
  /** La cuota inicial de «con más cuota inicial». Si no se dice, la de siempre más el 10 % del precio. */
  altDownPayment?: DecLike | null;
}

export interface PurchaseCosts {
  downPayment: string;
  financed: string;
  /** La cuota del crédito (0 si no se financia). */
  installment: string;
  /** La última cuota (cierra el saldo exacto). */
  lastInstallment: string;
  termMonths: number;
  totalInterest: string;
  totalInstallments: string;
  /** Costos de tenerla al mes (los de cada año, repartidos en 12). */
  runningMonthly: string;
  monthlyCosts: string;
  yearlyCosts: string;
  /** Cuota + costos de tenerla. */
  ownershipMonthly: string;
  replacedMonthly: string;
  /** Lo que cambia tu gasto de cada mes mientras pagas la cuota (positivo = gastas más). */
  netMonthly: string;
  /** Lo mismo cuando terminas de pagarla. */
  afterNetMonthly: string;
  /** Lo que pagas mientras dura la financiación: cuota inicial, cuotas y costos de esos meses. */
  totalDuringFinancing: string;
}

const money = (v: DecLike | null | undefined) => {
  const d = decOrNull(v ?? null);
  return d === null ? ZERO : cents(d);
};

function bad(field: string, text: string): never {
  throw new EngineError('INVALID_INPUT', text, field);
}

/** Revisa lo que se escribió: precio, cuota inicial, tasa y plazo si se financia, y costos sin negativos. */
export function checkPurchase(x: PurchaseInput): void {
  const price = decOrNull(x.price);
  if (price === null || price.lte(0))
    bad('price', 'Escribe el precio de la compra.');
  const down = decOrNull(x.downPayment ?? 0);
  if (down === null || down.lt(0))
    bad('downPayment', 'La cuota inicial no puede ser negativa.');
  if (down.gt(price))
    bad('downPayment', 'La cuota inicial no puede pasar del precio.');
  if (price.minus(down).gt(0)) {
    const t = x.termMonths;
    if (!t || !Number.isInteger(t) || t < 1 || t > MAX_PURCHASE_TERM)
      bad(
        'termMonths',
        `Escribe el plazo del crédito (de 1 a ${MAX_PURCHASE_TERM} meses).`,
      );
    const ea = decOrNull(x.eaPercent ?? null);
    if (ea === null)
      throw new EngineError(
        'MISSING_DATA',
        'Escribe la tasa del crédito (E.A.). Si no cobra intereses, marca «Sin intereses».',
        'eaPercent',
      );
    if (ea.lt(0) || ea.gt(1000))
      throw new EngineError(
        'RATE_OUT_OF_RANGE',
        'La tasa va de 0 % a 1.000 % E.A.',
        'eaPercent',
      );
  }
  for (const f of [
    'insurance',
    'fuel',
    'maintenance',
    'parking',
    'otherMonthly',
    'soat',
    'taxes',
    'replacedMonthly',
  ] as const) {
    const v = decOrNull(x[f] ?? null);
    if (v !== null && v.lt(0)) bad(f, 'Los costos no pueden ser negativos.');
  }
  const alt = decOrNull(x.altDownPayment ?? null);
  if (alt !== null && (alt.lt(0) || alt.gt(price)))
    bad('altDownPayment', 'La cuota inicial más alta va de 0 al precio.');
}

/** La cuota inicial de «con más cuota inicial»: la escrita o la de siempre más el 10 % del precio (sin pasar del precio). */
export function altDownOf(x: PurchaseInput): Dec {
  const price = cents(x.price);
  const alt = decOrNull(x.altDownPayment ?? null);
  if (alt !== null) return cents(alt);
  const more = cents(x.downPayment).plus(cents(price.times('0.1')));
  return more.gt(price) ? price : more;
}

/**
 * Lo que cuesta la compra con una cuota inicial. La tabla del crédito se hace mes a mes con centavos (como la de los
 * créditos de verdad): la última cuota cierra el saldo exacto.
 */
export function purchaseCosts(
  x: PurchaseInput,
  downPayment: DecLike = x.downPayment,
): PurchaseCosts {
  const price = cents(x.price);
  const down = cents(downPayment);
  const financed = maxDec(price.minus(down), ZERO);
  const monthlyCosts = money(x.insurance)
    .plus(money(x.fuel))
    .plus(money(x.maintenance))
    .plus(money(x.parking))
    .plus(money(x.otherMonthly));
  const yearlyCosts = money(x.soat).plus(money(x.taxes));
  const running = cents(monthlyCosts.plus(yearlyCosts.div(12)));
  const replaced = money(x.replacedMonthly);

  let installment = ZERO;
  let last = ZERO;
  let totalInterest = ZERO;
  let totalPaid = ZERO;
  const n = financed.gt(0) ? (x.termMonths as number) : 0;
  if (n > 0) {
    const i = monthlyFromEa(dec(x.eaPercent ?? 0).div(100));
    installment = cents(annuityPayment(financed, i, n));
    let balance = financed;
    for (let k = 1; k <= n; k++) {
      const interest = cents(balance.times(i));
      let pay = installment;
      if (k === n || pay.gt(balance.plus(interest)))
        pay = balance.plus(interest);
      totalInterest = totalInterest.plus(interest);
      totalPaid = totalPaid.plus(pay);
      balance = balance.plus(interest).minus(pay);
      last = pay;
      if (balance.lte(0)) break;
    }
  }
  const ownership = installment.plus(running);
  return {
    downPayment: moneyStr(down),
    financed: moneyStr(financed),
    installment: moneyStr(installment),
    lastInstallment: moneyStr(last),
    termMonths: n,
    totalInterest: moneyStr(totalInterest),
    totalInstallments: moneyStr(totalPaid),
    runningMonthly: moneyStr(running),
    monthlyCosts: moneyStr(monthlyCosts),
    yearlyCosts: moneyStr(yearlyCosts),
    ownershipMonthly: moneyStr(ownership),
    replacedMonthly: moneyStr(replaced),
    netMonthly: moneyStr(ownership.minus(replaced)),
    afterNetMonthly: moneyStr(running.minus(replaced)),
    totalDuringFinancing: moneyStr(down.plus(totalPaid).plus(running.times(n))),
  };
}

export interface PurchasePlan {
  variant: PurchaseVariant;
  /** El día de la compra (null: seguir como vas). */
  date: DateKey | null;
  downPayment: string;
  costs: PurchaseCosts | null;
  /** Los cambios para el simulador de escenarios (tasa en %, como los guarda el simulador). */
  changes: ScenarioChange[];
}

/**
 * Los cambios de escenario de una opción: la cuota inicial (o el pago de contado) el día de la compra, el crédito
 * (primera cuota un mes después), los costos de cada mes desde ese día, el SOAT y los impuestos ese día y cada año,
 * y lo que dejas de gastar en transporte. `until`: hasta dónde se mira.
 */
export function purchasePlan(
  x: PurchaseInput,
  variant: PurchaseVariant,
  today: DateKey,
  until: DateKey,
): PurchasePlan {
  if (variant === 'KEEP')
    return {
      variant,
      date: null,
      downPayment: '0.00',
      costs: null,
      changes: [],
    };
  const date =
    variant === 'IN_3'
      ? addMonthsKey(today, 3)
      : variant === 'IN_6'
        ? addMonthsKey(today, 6)
        : today;
  const down =
    variant === 'CASH'
      ? cents(x.price)
      : variant === 'MORE_DOWN'
        ? altDownOf(x)
        : cents(x.downPayment);
  const costs = purchaseCosts(x, down);
  const name = x.name.trim() || 'la compra';
  const changes: ScenarioChange[] = [];
  if (date > until)
    return { variant, date, downPayment: moneyStr(down), costs, changes };
  if (down.gt(0))
    changes.push({
      kind: 'EXPENSE_ONCE',
      date,
      amount: moneyStr(down),
      name:
        variant === 'CASH'
          ? `Compra de contado: ${name}`
          : `Cuota inicial: ${name}`,
    });
  if (dec(costs.financed).gt(0))
    changes.push({
      kind: 'NEW_DEBT',
      date: addMonthsKey(date, 1),
      amount: costs.financed,
      eaRate: dec(x.eaPercent ?? 0).toString(),
      termMonths: costs.termMonths,
      name: `Crédito: ${name}`,
    });
  if (dec(costs.monthlyCosts).gt(0))
    changes.push({
      kind: 'EXPENSE_MONTHLY',
      date,
      amount: costs.monthlyCosts,
      name: `Costos de tener: ${name}`,
    });
  if (dec(costs.yearlyCosts).gt(0))
    for (let k = 0; k < 4; k++) {
      const d = addMonthsKey(date, 12 * k);
      if (d > until) break;
      changes.push({
        kind: 'EXPENSE_ONCE',
        date: d,
        amount: costs.yearlyCosts,
        name: `SOAT e impuestos: ${name}`,
      });
    }
  if (dec(costs.replacedMonthly).gt(0))
    changes.push({
      kind: 'INCOME_MONTHLY',
      date,
      amount: costs.replacedMonthly,
      name: 'Lo que dejas de gastar en transporte',
    });
  return { variant, date, downPayment: moneyStr(down), costs, changes };
}

/** Lo que salió de la proyección (fase 4) para una opción. */
export interface PurchaseOutcome {
  variant: PurchaseVariant;
  date: DateKey | null;
  costs: PurchaseCosts | null;
  lowest: { date: DateKey; balance: DecLike };
  firstRedDay: DateKey | null;
  redDays: number;
  closing: DecLike;
  debtFreeDate: DateKey | null;
  /** Intereses de todas tus deudas en el horizonte (con la compra, si la hay). */
  totalInterest: DecLike;
}

export type PurchaseVerdict =
  'BUY_NOW' | 'MORE_DOWN' | 'WAIT' | 'CASH' | 'TIGHT' | 'NOT_YET' | 'FIX_FIRST';

export interface PurchaseConclusion {
  verdict: PurchaseVerdict;
  /** La opción que mejor cuadra según las reglas (null si ninguna). */
  best: PurchaseVariant | null;
  headline: string;
  lines: string[];
}

const monthsDiff = (a: DateKey, b: DateKey) =>
  (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 +
  (Number(b.slice(5, 7)) - Number(a.slice(5, 7)));

/**
 * La conclusión, con reglas que se pueden revisar. Una opción «cuadra» si la proyección no deja ningún día en rojo y,
 * si lleva cuota, la cuota cabe en tu capacidad de endeudamiento prudente (cuando se conoce). En orden: si aun sin
 * comprar hay días en rojo, eso va primero; luego comprar ahora, con más cuota inicial, esperar 3 o 6 meses y pagar de
 * contado. Si solo alcanza pasándose de la capacidad, se dice así («alcanza, pero aprieta»). Cada frase sale de los
 * números de la proyección y de los costos.
 */
export function purchaseConclusion(
  outcomes: PurchaseOutcome[],
  opts: { name: string; capacityMonthly?: DecLike | null },
): PurchaseConclusion {
  const by = new Map(outcomes.map((o) => [o.variant, o]));
  const keep = by.get('KEEP');
  const now = by.get('NOW');
  const cash = by.get('CASH');
  const more = by.get('MORE_DOWN');
  const lines: string[] = [];
  const name = opts.name.trim() || 'la compra';
  const cap = decOrNull(opts.capacityMonthly ?? null);
  const noRed = (o: PurchaseOutcome | undefined) => !!o && !o.firstRedDay;
  const fits = (o: PurchaseOutcome) =>
    cap === null ||
    !o.costs ||
    dec(o.costs.installment).lte(0) ||
    dec(o.costs.installment).lte(cap);
  const ok = (o: PurchaseOutcome | undefined) => !!o && noRed(o) && fits(o);
  const lowestText = (o: PurchaseOutcome) =>
    `tu saldo más bajo sería ${fmtMoney(o.lowest.balance)} (${longDateEs(o.lowest.date)})`;
  const overCapText = (o: PurchaseOutcome) =>
    `la cuota (${fmtMoney(o.costs?.installment ?? 0)}) pasa tu capacidad de endeudamiento prudente (${fmtMoney(cap ?? 0)} al mes)`;
  // «Con más cuota inicial» solo cuenta si todavía se financia algo (si no, es lo mismo que de contado).
  const moreCounts =
    !!more?.costs &&
    !!now?.costs &&
    dec(more.costs.financed).gt(0) &&
    dec(more.costs.downPayment).gt(now.costs.downPayment);
  const financed = (
    [
      ['NOW', 'comprando ahora'],
      ...(moreCounts && more?.costs
        ? [
            [
              'MORE_DOWN',
              `con ${fmtMoney(more.costs.downPayment)} de cuota inicial`,
            ],
          ]
        : []),
      ['IN_3', 'si esperas 3 meses'],
      ['IN_6', 'si esperas 6 meses'],
    ] as [PurchaseVariant, string][]
  ).flatMap(([v, when]) => {
    const o = by.get(v);
    return o ? [{ o, when }] : [];
  });

  let verdict: PurchaseVerdict;
  let best: PurchaseVariant | null = null;
  let headline: string;
  const tight = financed.find((f) => noRed(f.o));
  if (keep && keep.firstRedDay) {
    verdict = 'FIX_FIRST';
    headline = `Aun sin comprar, tu saldo proyectado queda en rojo el ${longDateEs(keep.firstRedDay)}: primero hay que cuadrar eso.`;
  } else if (now && ok(now)) {
    verdict = 'BUY_NOW';
    best = 'NOW';
    headline = `Con tus números de hoy, puedes comprar ${name} ahora: ${lowestText(now)} y ningún día queda en rojo.`;
  } else if (moreCounts && more?.costs && now?.costs && ok(more)) {
    verdict = 'MORE_DOWN';
    best = 'MORE_DOWN';
    const why = now.firstRedDay
      ? `Comprando ahora con ${fmtMoney(now.costs.downPayment)} de cuota inicial, tu saldo quedaría en rojo el ${longDateEs(now.firstRedDay)}.`
      : `Con ${fmtMoney(now.costs.downPayment)} de cuota inicial, ${overCapText(now)}.`;
    headline = `${why} Con ${fmtMoney(more.costs.downPayment)}, la cuota baja a ${fmtMoney(more.costs.installment)} y cuadra: ${lowestText(more)}.`;
  } else if (ok(by.get('IN_3')) || ok(by.get('IN_6'))) {
    verdict = 'WAIT';
    best = ok(by.get('IN_3')) ? 'IN_3' : 'IN_6';
    const w = by.get(best) as PurchaseOutcome;
    headline = now?.firstRedDay
      ? `Si compras ${name} ahora, tu saldo quedaría en rojo el ${longDateEs(now.firstRedDay)}. Si esperas ${best === 'IN_3' ? '3' : '6'} meses, no: ${lowestText(w)}.`
      : `Si esperas ${best === 'IN_3' ? '3' : '6'} meses para comprar ${name}, cuadra: ${lowestText(w)}.`;
  } else if (cash && ok(cash)) {
    verdict = 'CASH';
    best = 'CASH';
    headline =
      now?.costs && noRed(now)
        ? `A crédito, ${overCapText(now)}; de contado no hay cuota: ${lowestText(cash)}.`
        : `A crédito tu saldo quedaría en rojo; de contado no: ${lowestText(cash)}.`;
  } else if (tight) {
    verdict = 'TIGHT';
    best = tight.o.variant;
    headline = `Tu saldo alcanzaría ${tight.when}, pero ${overCapText(tight.o)}: te quedaría muy poco margen para imprevistos.`;
  } else {
    verdict = 'NOT_YET';
    headline = now?.firstRedDay
      ? `Con tus números de hoy, ninguna opción evita que tu saldo quede en rojo: comprando ahora, el primer día sería el ${longDateEs(now.firstRedDay)}.`
      : 'Con tus números de hoy, ninguna opción evita que tu saldo quede en rojo.';
  }

  const c = now?.costs;
  if (c) {
    if (dec(c.installment).gt(0))
      lines.push(
        `La cuota sería ${fmtMoney(c.installment)} al mes por ${plural(c.termMonths, 'mes', 'meses')}; con los costos de tenerla, ${fmtMoney(c.ownershipMonthly)} al mes. Pagarías ${fmtMoney(c.totalInterest)} de intereses.`,
      );
    else if (dec(c.runningMonthly).gt(0))
      lines.push(`Tenerla cuesta ${fmtMoney(c.runningMonthly)} al mes.`);
    const replaced = dec(c.replacedMonthly);
    if (replaced.gt(0)) {
      const after = dec(c.afterNetMonthly);
      lines.push(
        after.lte(0)
          ? `Frente a tu transporte de hoy (${fmtMoney(replaced)} al mes), cuando termines de pagarla te ahorras ${fmtMoney(after.neg())} al mes.`
          : `Aun sin cuota, tenerla cuesta ${fmtMoney(after)} al mes más que tu transporte de hoy (${fmtMoney(replaced)}).`,
      );
    }
    if (cap !== null && dec(c.installment).gt(0))
      lines.push(
        dec(c.installment).gt(cap)
          ? `La cuota pasa tu capacidad de endeudamiento prudente (${fmtMoney(cap)} al mes).`
          : `La cuota cabe en tu capacidad de endeudamiento prudente (${fmtMoney(cap)} al mes).`,
      );
  }
  if (now && cash && c && dec(c.totalInterest).gt(0))
    lines.push(
      noRed(cash)
        ? `De contado te ahorras ${fmtMoney(c.totalInterest)} de intereses; ${lowestText(cash)}.`
        : `De contado te ahorras ${fmtMoney(c.totalInterest)} de intereses, pero tu saldo quedaría en rojo el ${longDateEs(cash.firstRedDay as DateKey)}.`,
    );
  if (
    now &&
    more?.costs &&
    c &&
    dec(more.costs.downPayment).gt(c.downPayment)
  ) {
    const saved = dec(c.totalInterest).minus(more.costs.totalInterest);
    const tail = !noRed(more)
      ? ', pero tu saldo quedaría en rojo'
      : !fits(more)
        ? `, aunque la cuota (${fmtMoney(more.costs.installment)}) seguiría pasando tu capacidad de endeudamiento prudente`
        : '';
    if (saved.gt(0))
      lines.push(
        `Con ${fmtMoney(more.costs.downPayment)} de cuota inicial pagarías ${fmtMoney(saved)} menos de intereses${tail}.`,
      );
  }
  if (
    keep?.debtFreeDate &&
    now?.debtFreeDate &&
    now.debtFreeDate > keep.debtFreeDate
  ) {
    const m = monthsDiff(keep.debtFreeDate, now.debtFreeDate);
    if (m > 0)
      lines.push(
        `Tu fecha sin deudas pasaría del ${longDateEs(keep.debtFreeDate)} al ${longDateEs(now.debtFreeDate)} (${plural(m, 'mes', 'meses')} después).`,
      );
  }
  return { verdict, best, headline, lines };
}
