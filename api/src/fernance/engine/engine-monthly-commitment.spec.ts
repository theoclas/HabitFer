import {
  addDaysKey,
  addMonthsKey,
  allocate,
  buildSchedule,
  cents,
  dec,
  maxDec,
  monthlyCommitment,
  projectDebt,
  projectPlans,
  sumDec,
  ZERO,
  type CommitmentDebtInput,
  type DebtDue,
  type DebtProjection,
  type DebtSpec,
  type LoanSpec,
  type MonthlyCommitment,
} from './index';

/**
 * Auditoría de créditos, fase 1: el compromiso de cada mes (mínimo, planeado, adicional, faltante, abonos únicos, ya
 * pagado) y lo que se libera al terminar una deuda. Números genéricos: nada de los datos reales de nadie. Hoy es el 20
 * de diciembre de 2026.
 */

const TODAY = '2026-12-20';

/** `n` cuotas iguales, una por mes desde `first`. */
const monthly = (n: number, amount: number, first = '2027-01-10'): DebtDue[] =>
  Array.from({ length: n }, (_, k) => ({
    date: addMonthsKey(first, k),
    amount: String(amount),
  }));

/** Una deuda sin intereses (las cuotas mandan): lo que se debe es la suma de lo que falta de las cuotas. */
function debt(over: Partial<DebtSpec> & { dues: DebtDue[] }): DebtSpec {
  const balance =
    over.balance ?? sumDec(over.dues.map((d) => dec(d.amount))).toFixed(2);
  return {
    key: 'credit:a',
    name: 'Crédito A',
    monthlyRate: '0',
    duesCloseDebt: true,
    firstPaymentDate: over.dues[0].date,
    paymentDay: Number(over.dues[0].date.slice(8)),
    defaultPayment: null,
    steps: [],
    today: TODAY,
    ...over,
    balance,
  };
}

/** Lo que el compromiso necesita de una deuda ya proyectada (las cuotas del contrato salen de sus fechas). */
function inputOf(
  s: DebtSpec,
  p: DebtProjection,
  over: Partial<CommitmentDebtInput> = {},
): CommitmentDebtInput {
  return {
    key: s.key,
    name: s.name,
    kind: 'credit',
    currency: 'COP',
    factor: '1',
    share: '1',
    singlePayment: !!s.singlePayment,
    installments: s.dues.map((d, k) => ({
      seq: k + 1,
      dueDate: d.date,
      amount: dec(d.amount)
        .plus(d.paid ?? 0)
        .toFixed(2),
      covered: dec(d.paid ?? 0).toFixed(2),
    })),
    rows: p.rows,
    payoffDate: p.payoffDate,
    budgeted:
      s.steps.length > 0 ||
      (s.defaultPayment !== null && s.defaultPayment !== undefined),
    ...over,
  };
}

const lineOf = (m: MonthlyCommitment, key = 'credit:a') =>
  m.lines.find((l) => l.key === key);
const commit = (month: string, s: DebtSpec, p = projectDebt(s)) =>
  monthlyCommitment(month, TODAY, [inputOf(s, p)]);

describe('motor: el compromiso del mes', () => {
  it('el mínimo son las cuotas del mes y lo que planeas de más es adicional', () => {
    const s = debt({ dues: monthly(6, 200_000), defaultPayment: '250000' });
    const p = projectDebt(s);
    expect(p.payoffDate).toBe('2027-05-10');
    const jan = commit('2027-01', s, p);
    expect(lineOf(jan)).toMatchObject({
      minimum: '200000.00',
      planned: '250000.00',
      payment: '250000.00',
      additional: '50000.00',
      shortfall: '0.00',
      frequency: 'MONTHLY',
    });
    expect(jan.totals).toMatchObject({
      minimum: '200000.00',
      payment: '250000.00',
      additional: '50000.00',
      recurring: '250000.00',
    });
    // El mes en que termina, lo planeado no pasa de lo que falta (presupuestas 250.000 y quedan 200.000).
    expect(lineOf(commit('2027-05', s, p))).toMatchObject({
      planned: '200000.00',
      payment: '200000.00',
      additional: '0.00',
      shortfall: '0.00',
      frequency: 'LAST',
    });
    // Con lo que pagas de más ya terminó: en junio no hay nada, aunque el contrato tenga una cuota ese mes.
    expect(commit('2027-06', s, p).lines).toEqual([]);
    // Lo que se libera es lo que presupuestas (no la última cuota, que es menor).
    expect(p.freed).toEqual({
      from: '2027-06-10',
      monthly: '250000.00',
      kind: 'BUDGET',
      redirectedTo: null,
    });
  });

  it('si lo planeado no alcanza para la cuota, se paga la cuota y queda el faltante, con aviso', () => {
    const s = debt({ dues: monthly(4, 500_000), defaultPayment: '300000' });
    const p = projectDebt(s);
    const below = p.messages.filter((m) => m.code === 'PLAN_BELOW_CONTRACT');
    expect(below).toHaveLength(1);
    expect(below[0].field).toBe('plannedPayment');
    expect(below[0].text).toContain('$ 300.000');
    expect(below[0].text).toContain('$ 500.000');
    const jan = commit('2027-01', s, p);
    expect(lineOf(jan)).toMatchObject({
      minimum: '500000.00',
      planned: '300000.00',
      payment: '500000.00',
      additional: '0.00',
      shortfall: '200000.00',
    });
    expect(jan.totals.shortfall).toBe('200000.00');
    // Lo que se libera es la cuota del contrato, que es lo que de verdad se paga.
    expect(p.freed).toMatchObject({ monthly: '500000.00', kind: 'CONTRACT' });
  });

  it('una cuota pagada en parte: lo ya pagado cuenta en su mes y no se planea dos veces', () => {
    const dues = monthly(3, 300_000);
    dues[0] = { ...dues[0], amount: '100000', paid: '200000' };
    const s = debt({ dues, defaultPayment: '300000' });
    const p = projectDebt(s);
    expect(p.rows[0]).toMatchObject({
      required: '100000.00',
      planned: '100000.00',
      payment: '100000.00',
    });
    expect(p.rows[0].notes.join(' ')).toContain('Ya pagaste $ 200.000');
    expect(p.messages.some((m) => m.code === 'PLAN_BELOW_CONTRACT')).toBe(
      false,
    );
    expect(lineOf(commit('2027-01', s, p))).toMatchObject({
      minimum: '300000.00',
      alreadyPaid: '200000.00',
      pending: '100000.00',
      planned: '300000.00',
      payment: '300000.00',
      additional: '0.00',
      shortfall: '0.00',
    });
    // Con 400.000 planeados: ya van 200.000, faltan 200.000 y 100.000 de esos son de más.
    const more = debt({ dues, defaultPayment: '400000' });
    expect(lineOf(commit('2027-01', more))).toMatchObject({
      planned: '400000.00',
      payment: '400000.00',
      additional: '100000.00',
    });
  });

  it('sin pago planeado, de una cuota pagada en parte se paga solo lo que falta', () => {
    const dues = monthly(3, 300_000);
    dues[0] = { ...dues[0], amount: '100000', paid: '200000' };
    const s = debt({ dues });
    expect(lineOf(commit('2027-01', s))).toMatchObject({
      minimum: '300000.00',
      alreadyPaid: '200000.00',
      planned: '300000.00',
      payment: '300000.00',
      shortfall: '0.00',
    });
  });

  it('una tarjeta que se paga completa de una vez no libera nada al mes; si toma varios pagos, sí', () => {
    const card = {
      ...debt({
        key: 'card:visa',
        name: 'Visa',
        dues: [{ date: '2027-01-04', amount: '0' }],
      }),
      dues: [],
      duesCloseDebt: false,
      monthlyRate: null,
      balance: 90_000,
      firstPaymentDate: '2027-01-04',
      paymentDay: 4,
      revolving: true,
      singlePayment: false,
      usualPayment: null,
      steps: [],
    };
    const once = projectDebt({ ...card, defaultPayment: 90_000 });
    expect(once.payoffDate).toBe('2027-01-04');
    expect(once.freed).toMatchObject({ kind: 'ONE_TIME', monthly: '0.00' });
    const many = projectDebt({ ...card, defaultPayment: 30_000 });
    expect(many.freed).toMatchObject({ kind: 'BUDGET', monthly: '30000.00' });
  });

  it('una deuda de un solo pago: «pagas $X y queda en cero», no es plata de cada mes', () => {
    const s = debt({
      key: 'credit:amigo',
      name: 'Préstamo de un amigo',
      dues: [{ date: '2026-12-20', amount: '400000', paid: '500000' }],
      monthlyRate: null,
      noRateInfo: true,
      singlePayment: true,
    });
    const p = projectDebt(s);
    expect(p.freed).toEqual({
      from: '2027-01-20',
      monthly: '0.00',
      kind: 'ONE_TIME',
      redirectedTo: null,
    });
    const m = commit('2026-12', s, p);
    expect(lineOf(m, 'credit:amigo')).toMatchObject({
      minimum: '900000.00',
      alreadyPaid: '500000.00',
      pending: '400000.00',
      payment: '900000.00',
      frequency: 'ONE_TIME',
    });
    expect(m.totals).toMatchObject({
      singlePayments: '900000.00',
      recurring: '0.00',
    });
  });

  it('un abono único del plan va aparte: no es adicional ni compromiso de cada mes', () => {
    const s = debt({
      dues: monthly(6, 200_000),
      steps: [{ kind: 'ONE_TIME', amount: 500_000, startDate: '2027-01-05' }],
    });
    const p = projectDebt(s);
    expect(p.rows[0]).toMatchObject({
      planned: '700000.00',
      payment: '700000.00',
      oneTime: '500000.00',
    });
    const jan = commit('2027-01', s, p);
    expect(lineOf(jan)).toMatchObject({
      minimum: '200000.00',
      payment: '700000.00',
      oneTime: '500000.00',
      additional: '0.00',
      shortfall: '0.00',
    });
    expect(jan.totals).toMatchObject({
      oneTime: '500000.00',
      recurring: '200000.00',
    });
  });

  it('cuotas decrecientes: la frecuencia es variable', () => {
    const dues = [300, 290, 280, 270, 260].map((a, k) => ({
      date: addMonthsKey('2027-01-10', k),
      amount: String(a * 1000),
    }));
    expect(lineOf(commit('2027-02', debt({ dues })))?.frequency).toBe(
      'VARIABLE',
    );
  });

  it('las cuotas vencidas de antes solo cuentan en el mes de hoy', () => {
    const s = debt({
      dues: [
        { date: '2026-11-10', amount: '200000' },
        { date: '2027-01-10', amount: '200000' },
      ],
    });
    const p = projectDebt(s);
    expect(lineOf(commit('2026-12', s, p))).toMatchObject({
      minimum: '0.00',
      overdue: '200000.00',
      payment: '200000.00',
      additional: '0.00',
    });
    expect(lineOf(commit('2027-01', s, p))).toMatchObject({
      minimum: '200000.00',
      overdue: '0.00',
      payment: '200000.00',
    });
  });

  it('los totales van en pesos y con tu parte; sin tasa de cambio una deuda se muestra pero no se suma', () => {
    const a = debt({ dues: monthly(3, 200_000) });
    const b = debt({
      key: 'credit:b',
      name: 'En dólares',
      dues: monthly(3, 100),
    });
    const c = debt({ key: 'credit:c', name: 'En euros', dues: monthly(3, 50) });
    const m = monthlyCommitment('2027-01', TODAY, [
      inputOf(a, projectDebt(a), { share: '0.5' }),
      inputOf(b, projectDebt(b), { currency: 'USD', factor: '4000' }),
      inputOf(c, projectDebt(c), { currency: 'EUR', factor: null }),
    ]);
    // La mitad de 200.000 más 100 dólares a 4.000.
    expect(m.totals.minimum).toBe('500000.00');
    expect(m.converted).toBe(true);
    expect(m.withoutRate).toEqual(['En euros']);
    expect(lineOf(m, 'credit:c')).toMatchObject({
      minimum: '50.00',
      counted: false,
    });
  });
});

describe('motor: lo que se libera al terminar una deuda', () => {
  it('cuota fija: lo que se libera es la cuota de siempre, no la última parcial', () => {
    const dues = monthly(4, 300_000);
    dues[3] = { ...dues[3], amount: '120000' };
    expect(projectDebt(debt({ dues })).freed).toMatchObject({
      monthly: '300000.00',
      kind: 'CONTRACT',
    });
  });

  it('con una sola cuota por pagar de un crédito de cada mes, se libera la cuota de siempre', () => {
    const s = debt({
      dues: [{ date: '2027-01-10', amount: '120000' }],
      usualPayment: '300000',
    });
    expect(projectDebt(s).freed).toMatchObject({
      monthly: '300000.00',
      kind: 'CONTRACT',
    });
  });

  it('lo que otra deuda se lleva con «al terminar…» no queda libre', () => {
    const a = debt({ dues: monthly(2, 200_000) });
    const b = debt({
      key: 'credit:b',
      name: 'Crédito B',
      dues: monthly(6, 200_000),
      steps: [{ kind: 'ROLLOVER', afterDebt: 'credit:a' }],
    });
    const r = projectPlans([a, b]);
    const freedA = r.debts.find((d) => d.key === 'credit:a')?.freed;
    expect(freedA).toMatchObject({
      monthly: '200000.00',
      redirectedTo: 'Crédito B',
    });
    expect(r.debts.find((d) => d.key === 'credit:b')?.freed?.redirectedTo).toBe(
      null,
    );
  });
});

describe('motor: el compromiso del mes en 500 deudas al azar', () => {
  function rng(seed: number) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** Las cuotas de la tabla como las arma Planear: la primera puede ir pagada en parte (mora → intereses → … → capital). */
  function duesOf(loan: LoanSpec, cover: number) {
    const inst = buildSchedule(loan).rows.filter(
      (x) => x.kind === 'INSTALLMENT',
    );
    let balance = dec(inst[0].openingBalance);
    const dues: DebtDue[] = inst.map((r, k) => {
      const parts = {
        LATE_INTEREST: dec(r.lateInterest),
        INTEREST: dec(r.interest),
        INSURANCE: dec(r.insurance),
        FEES: dec(r.fees),
        PRINCIPAL: dec(r.principal),
      };
      const paid = cents(dec(r.payment).times(k === 0 ? cover : 0));
      const applied = allocate(paid, parts).applied;
      if (k === 0) balance = balance.minus(applied.PRINCIPAL);
      return {
        date: r.date,
        amount: dec(r.payment).minus(paid).toFixed(2),
        interest: parts.INTEREST.minus(applied.INTEREST).toFixed(2),
        charges: parts.LATE_INTEREST.minus(applied.LATE_INTEREST)
          .plus(parts.INSURANCE.minus(applied.INSURANCE))
          .plus(parts.FEES.minus(applied.FEES))
          .toFixed(2),
        paid: paid.toFixed(2),
      };
    });
    return { dues, balance };
  }

  it('la suma de los mínimos de todos los meses da lo que falta de las cuotas, y nada se paga dos veces', () => {
    const r = rng(20261221);
    const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
    let checked = 0;
    for (let n = 0; n < 500; n++) {
      const system = pick([
        'FRENCH',
        'FRENCH',
        'GERMAN',
        'AMERICAN',
        'ZERO_INTEREST',
      ] as const);
      const periods = 1 + Math.floor(r() * 36);
      const principal = cents(10 ** (5 + r() * 3)).toFixed(2);
      const firstDueDate = addDaysKey('2026-10-01', Math.floor(r() * 150));
      const loan: LoanSpec = {
        system,
        principal,
        rate:
          system === 'ZERO_INTEREST'
            ? null
            : { percent: (5 + r() * 40).toFixed(2), kind: 'EA' },
        startDate: addDaysKey(firstDueDate, -30),
        firstDueDate,
        periods,
        dayCount: 'MONTHLY_UNIFORM',
        charges:
          r() < 0.4
            ? [
                {
                  name: 'Seguro',
                  type: 'LIFE_INSURANCE',
                  calc: 'PCT_BALANCE',
                  value: '0.08',
                  frequency: 'EVERY_PERIOD',
                  included: false,
                },
              ]
            : [],
      };
      const cover = r() < 0.4 ? r() * 0.9 : 0;
      const { dues, balance } = duesOf(loan, cover);
      const paid = dec(dues[0].paid ?? 0);
      const rate =
        system === 'ZERO_INTEREST'
          ? '0'
          : dec(1)
              .plus(dec(loan.rate?.percent ?? 0).div(100))
              .pow(dec(1).div(12))
              .minus(1)
              .toString();
      const budget =
        r() < 0.5
          ? null
          : cents(dec(dues.at(-1)?.amount ?? 0).times(0.5 + r()));
      const s = debt({
        dues,
        balance: balance.toFixed(2),
        monthlyRate: rate,
        defaultPayment: budget?.toFixed(2) ?? null,
      });
      const p = projectDebt(s);
      const ctx = `${n}: ${system} ${periods} cuotas desde ${firstDueDate}`;
      expect([ctx, p.payoffDate !== null]).toEqual([ctx, true]);

      // Desde el mes de hoy hasta el último pago (lo vencido de antes cuenta en el mes de hoy).
      const payoffMonth = (p.payoffDate as string).slice(0, 7);
      const maxMonth =
        payoffMonth > TODAY.slice(0, 7) ? payoffMonth : TODAY.slice(0, 7);
      const months: string[] = [];
      for (
        let m = TODAY.slice(0, 7);
        m <= maxMonth;
        m = addMonthsKey(`${m}-01`, 1).slice(0, 7)
      )
        months.push(m);
      const all = months.map((m) =>
        monthlyCommitment(m, TODAY, [inputOf(s, p)]),
      );
      const total = (pick: (c: MonthlyCommitment) => string) =>
        sumDec(all.map((c) => dec(pick(c)))).toFixed(2);
      const rowsTotal = (pick: (r: DebtProjection['rows'][number]) => string) =>
        sumDec(p.rows.map((x) => dec(pick(x)))).toFixed(2);
      // Lo ya pagado de la primera cuota cuenta en su mes (si es este mes o después; si venció antes, ya pasó).
      const paidCounted =
        dues[0].date.slice(0, 7) >= TODAY.slice(0, 7) ? paid : ZERO;

      expect([ctx, total((c) => c.totals.pending)]).toEqual([
        ctx,
        dec(rowsTotal((x) => x.required))
          .minus(
            p.rows
              .filter((x) => x.date.slice(0, 7) < TODAY.slice(0, 7))
              .reduce((t, x) => t.plus(x.required), ZERO),
          )
          .toFixed(2),
      ]);
      expect([
        ctx,
        dec(total((c) => c.totals.payment))
          .minus(paidCounted)
          .toFixed(2),
      ]).toEqual([ctx, p.totalPaid]);
      if (budget === null) {
        // Sin pago planeado: los mínimos de todos los meses (con lo vencido) son lo que falta de las cuotas.
        expect([
          ctx,
          dec(total((c) => c.totals.minimum))
            .plus(total((c) => c.totals.overdue))
            .minus(paidCounted)
            .toFixed(2),
        ]).toEqual([ctx, sumDec(dues.map((x) => dec(x.amount))).toFixed(2)]);
        expect([ctx, total((c) => c.totals.additional)]).toEqual([ctx, '0.00']);
      } else {
        // Lo ya pagado sale de lo presupuestado para esa cuota: nunca se planea dos veces.
        expect([ctx, p.rows[0].planned]).toEqual([
          ctx,
          maxDec(budget.minus(paid), ZERO).toFixed(2),
        ]);
      }
      for (const c of all) {
        const t = c.totals;
        expect([
          ctx,
          c.month,
          dec(t.recurring).plus(t.singlePayments).plus(t.oneTime).toFixed(2),
        ]).toEqual([ctx, c.month, dec(t.payment).toFixed(2)]);
        for (const v of [t.additional, t.shortfall, t.pending, t.overdue])
          expect([ctx, c.month, dec(v).gte(0)]).toEqual([ctx, c.month, true]);
        // Nunca se planea más de lo que se paga.
        for (const l of c.lines)
          expect([ctx, c.month, dec(l.planned).lte(l.payment)]).toEqual([
            ctx,
            c.month,
            true,
          ]);
      }
      checked++;
    }
    expect(checked).toBe(500);
  });
});
