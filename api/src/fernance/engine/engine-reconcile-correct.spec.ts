import {
  addDaysKey,
  ALLOCATION_BUCKETS,
  appliedWhenPaid,
  buildSchedule,
  cents,
  D,
  DAY_COUNTS,
  dec,
  dueDateAt,
  EngineError,
  EXTRA_MODES,
  historyOf,
  correctLoan,
  maxDec,
  moneyStr,
  planCorrection,
  planPayment,
  positionOf,
  readStatement,
  reconcile,
  stateAt,
  sumDec,
  withContractPeriods,
  ZERO,
  type AllocationBucket,
  type BankStatement,
  type ChargeSpec,
  type CorrectionOptions,
  type Dec,
  type DecLike,
  type ExtraMode,
  type LoanHistory,
  type LoanSpec,
  type LoanState,
  type OpenInstallment,
  type PaymentKind,
} from './index';

/**
 * La corrección de «Conciliar con el banco»: unas condiciones nuevas que empiezan con el saldo del extracto. Números
 * genéricos: nada de los datos reales de nadie.
 */

/** 12 millones al 24 % E.A. en 24 cuotas: desembolso el 20 de octubre, primera cuota el 20 de noviembre. */
const LOAN: LoanSpec = {
  system: 'FRENCH',
  principal: 12_000_000,
  rate: { percent: '24', kind: 'EA' },
  startDate: '2026-10-20',
  firstDueDate: '2026-11-20',
  periods: 24,
};

const grow = (base: DecLike, ea: string, years: Dec): Dec =>
  cents(dec(base).times(dec(ea).plus(1).pow(years).minus(1)));

const owedOf = (o: OpenInstallment): Dec =>
  sumDec(ALLOCATION_BUCKETS.map((k) => cents(o.owed[k] ?? 0)));

const hist = (loan: LoanSpec = LOAN): LoanHistory => ({
  loan: withContractPeriods(loan),
  startsOn:
    loan.startDate ?? dueDateAt(loan.firstDueDate, -1, loan.periodMonths ?? 1),
  payments: [],
  closed: [],
});

/** Registra un pago como lo haría la aplicación. Sin valor, paga la cuota más vieja completa. */
function pay(
  h: LoanHistory,
  date: string,
  {
    amount,
    kind = 'INSTALLMENT',
    strategy = 'REDUCE_TERM',
  }: { amount?: DecLike; kind?: PaymentKind; strategy?: ExtraMode } = {},
): LoanHistory {
  const s = stateAt(h, date);
  const p = planPayment({
    kind,
    date,
    amount: amount ?? owedOf(s.open[0]),
    strategy,
    open: s.open,
    loan: s.loan,
    notBefore: s.notBefore,
    startsOn: h.startsOn,
  });
  const covers = new Map<string, Partial<Record<AllocationBucket, string>>>();
  let toLoan = ZERO;
  for (const a of p.allocations) {
    if (a.part === 'INTEREST' || a.part === 'PRINCIPAL')
      toLoan = toLoan.plus(a.amount);
    if (a.installmentId && a.part !== 'OTHER' && a.part !== 'WAIVED')
      covers.set(a.installmentId, {
        ...covers.get(a.installmentId),
        [a.part]: a.amount,
      });
  }
  return {
    ...h,
    payments: [
      ...h.payments,
      {
        id: `pago-${h.payments.length + 1}`,
        date,
        amount: p.amount,
        covers: [...covers].map(([dueDate, parts]) => ({ dueDate, parts })),
        extra: p.extra
          ? {
              date: p.extra.date,
              amount: p.extra.amount,
              mode: p.extra.mode,
            }
          : null,
        toLoan,
      },
    ],
  };
}

const at = (h: LoanHistory, date: string) => positionOf(stateAt(h, date));

const correct = (
  statement: BankStatement,
  h: LoanHistory,
  options?: CorrectionOptions,
) => planCorrection({ statement, history: h, options });

/** El motivo por el que no se puede corregir, con el dato que hay que revisar. */
function blocked(
  statement: BankStatement,
  h: LoanHistory,
): { text: string; field?: string } {
  try {
    correct(statement, h);
  } catch (e) {
    if (!(e instanceof EngineError)) throw e;
    expect(e.code).toBe('CANNOT_CORRECT');
    return { text: e.message, field: e.field };
  }
  throw new Error('se esperaba que no dejara corregir');
}

/** Cada cuota que falta, con lo que debe de cada parte. */
const table = (s: LoanState) =>
  s.open.map((o) =>
    [
      o.dueDate,
      ...ALLOCATION_BUCKETS.map((k) => moneyStr(cents(o.owed[k] ?? 0))),
    ].join(' '),
  );

const paymentsOf = (loan: LoanSpec) =>
  buildSchedule(loan)
    .rows.filter((r) => r.kind === 'INSTALLMENT')
    .map((r) => [r.date, r.payment]);

describe('lo que la tabla necesita para seguir igual después de corregir', () => {
  it('las cuotas del 31 siguen en el 31 aunque la próxima caiga en febrero', () => {
    const { rows } = buildSchedule({
      ...LOAN,
      startDate: '2027-02-10',
      firstDueDate: '2027-02-28',
      dueDay: 31,
      periods: 4,
    });
    expect(rows.map((r) => r.date)).toEqual([
      '2027-02-28',
      '2027-03-31',
      '2027-04-30',
      '2027-05-31',
    ]);
    // Sin ese dato quedarían en el 28 para siempre.
    expect(
      paymentsOf({
        ...LOAN,
        startDate: '2027-02-10',
        firstDueDate: '2027-02-28',
        periods: 3,
      }).map(([d]) => d),
    ).toEqual(['2027-02-28', '2027-03-28', '2027-04-28']);
    expect(() =>
      buildSchedule({ ...LOAN, firstDueDate: '2026-11-20', dueDay: 15 }),
    ).toThrow('no coincide');
  });

  it('un abono fijo a capital: la última cuota se lleva lo que quede', () => {
    const { rows, summary } = buildSchedule({
      ...LOAN,
      system: 'GERMAN',
      principal: 1_050_000,
      periods: 4,
      principalPart: 300_000,
    });
    expect(rows.map((r) => r.principal)).toEqual([
      '300000.00',
      '300000.00',
      '300000.00',
      '150000.00',
    ]);
    expect(summary.principalPart).toBe('300000.00');
    expect(summary.paidOff).toBe(true);
  });

  it('la primera cuota puede ser distinta sin cambiar las demás', () => {
    const { rows } = buildSchedule({
      ...LOAN,
      periods: null,
      installment: 650_000,
      firstInstallment: 700_000,
    });
    expect(rows.slice(0, 3).map((r) => r.payment)).toEqual([
      '700000.00',
      '650000.00',
      '650000.00',
    ]);
  });

  it('un saldo anotado a mitad del periodo da los mismos intereses que el periodo completo', () => {
    const month = grow(12_000_000, '0.24', new D(1).div(12));
    const half = grow(12_000_000, '0.24', new D(16).div(31).div(12));
    const [first] = buildSchedule({
      ...LOAN,
      startDate: '2026-11-05',
      accrued: { interest: moneyStr(half), since: '2026-10-20' },
    }).rows;
    expect(first.interest).toBe(moneyStr(month));
    // Sin decir desde cuándo venían, los dos pedazos por separado dan un poco menos: no se capitaliza lo causado.
    const [alone] = buildSchedule({
      ...LOAN,
      startDate: '2026-11-05',
      accrued: { interest: moneyStr(half) },
    }).rows;
    expect(dec(alone.interest).lt(month)).toBe(true);
    expect(() =>
      buildSchedule({
        ...LOAN,
        accrued: { interest: 1000, since: '2026-10-25' },
      }),
    ).toThrow(EngineError);
  });

  it('las cuotas de antes salen primero y su capital no se cuenta dos veces', () => {
    const loan: LoanSpec = {
      ...LOAN,
      startDate: '2026-12-05',
      firstDueDate: '2026-12-20',
      periods: 3,
      principal: 3_000_000,
      arrears: [
        {
          dueDate: '2026-11-20',
          principal: 400_000,
          interest: 50_000,
          late: 7_000,
        },
      ],
    };
    const { rows, summary } = buildSchedule(loan);
    expect(rows[0]).toMatchObject({
      date: '2026-11-20',
      openingBalance: '3000000.00',
      principal: '400000.00',
      interest: '50000.00',
      lateInterest: '7000.00',
      payment: '457000.00',
      closingBalance: '2600000.00',
    });
    expect(rows).toHaveLength(4);
    expect(sumDec(rows.map((r) => dec(r.principal))).toFixed(2)).toBe(
      '3000000.00',
    );
    expect(summary.paidOff).toBe(true);
    // Al cancelar todo se cobran con lo demás.
    const { currentDebt, lateInterest } = at(
      historyOf(loan, '2026-12-05'),
      '2026-12-05',
    );
    expect(lateInterest).toBe('7000.00');
    expect(currentDebt).toBe('3057000.00');
    expect(() =>
      buildSchedule({
        ...loan,
        arrears: [{ dueDate: '2026-11-20', principal: 3_000_001 }],
      }),
    ).toThrow(EngineError);
  });

  it('se puede comparar desde el día del extracto aunque la tabla empiece en la cuota ya pagada', () => {
    const loan: LoanSpec = { ...LOAN, startDate: '2026-11-20' };
    const h: LoanHistory = {
      loan: { ...loan, firstDueDate: '2026-12-20' },
      startsOn: '2026-11-20',
      knownFrom: '2026-11-14',
      payments: [],
      closed: [],
    };
    expect(
      reconcile({
        statement: { date: '2026-11-15', principal: 12_000_000 },
        history: h,
      }).status,
    ).toBe('MATCH');
    expect(() =>
      reconcile({
        statement: { date: '2026-11-13', principal: 12_000_000 },
        history: h,
      }),
    ).toThrow(EngineError);
  });
});

describe('corregir: el seguro anotado en «otros cargos pendientes»', () => {
  /** El seguro ya viene en la cuota, pero su valor causado se anotó aparte: la primera cuota queda más alta. */
  const loan: LoanSpec = {
    system: 'FRENCH',
    principal: 8_000_000,
    rate: { percent: 27, kind: 'EA' },
    installment: 420_000,
    startDate: '2026-11-05',
    firstDueDate: '2026-11-25',
    charges: [
      {
        name: 'Seguro de vida',
        type: 'LIFE_INSURANCE',
        calc: 'FIXED',
        value: 6_000,
        frequency: 'EVERY_PERIOD',
        included: true,
      },
    ],
    accrued: { interest: 40_000, other: 6_000 },
  };

  it('pasa al seguro y la primera cuota queda como las demás, con o sin el detalle del extracto', () => {
    const h = hist(loan);
    expect(stateAt(h, '2026-11-10').open[0].amount).toBe('426000.00');
    const full: BankStatement = {
      date: '2026-11-10',
      principal: 8_000_000,
      insurance: 6_000,
      fees: 0,
      nextPayment: 420_000,
      nextDueDate: '2026-11-25',
    };
    const short: BankStatement = {
      date: '2026-11-10',
      principal: 8_000_000,
      nextPayment: 420_000,
    };
    for (const s of [full, short]) {
      const c = correct(s, h);
      expect(c.check.status).toBe('MATCH');
      expect(c.before).toMatchObject({
        fees: '6000.00',
        insurance: '0.00',
        nextPayment: '426000.00',
      });
      expect(c.after).toMatchObject({
        fees: '0.00',
        insurance: '6000.00',
        nextPayment: '420000.00',
        principal: '8000000.00',
        currentDebt: c.before.currentDebt,
        installments: c.before.installments,
        endDate: c.before.endDate,
      });
      expect(
        dec(c.before.projectedTotal).minus(c.after.projectedTotal).toFixed(2),
      ).toBe('6000.00');
      expect(c.messages.map((m) => m.text).join()).toContain(
        'no se suman aparte',
      );
    }
  });

  it('si ya la pagaste con el valor del banco, queda pagada y sin ese resto', () => {
    const h = pay(hist(loan), '2026-11-12', { amount: 420_000 });
    const before = at(h, '2026-11-15');
    expect(stateAt(h, '2026-11-15').open[0]).toMatchObject({
      dueDate: '2026-11-25',
      partial: true,
    });
    const statement: BankStatement = {
      date: '2026-11-15',
      principal: dec(before.principal).minus(6_000),
      nextPayment: 420_000,
    };
    const r = reconcile({ statement, history: h });
    expect(r.causes.map((c) => c.code)).toEqual(['REST_NOT_OWED']);
    expect(r.action).toBe('CORRECT');
    expect(r.causes[0].text).toContain('quedó sumado dos veces');
    for (const s of [statement, { ...statement, nextDueDate: '2026-12-25' }]) {
      const c = correct(s, h);
      expect(c.check.status).toBe('MATCH');
      expect(c.dropped).toEqual([
        { dueDate: '2026-11-25', left: '6000.00', partial: true },
      ]);
      expect(c.after).toMatchObject({
        nextDueDate: '2026-12-25',
        nextPayment: '420000.00',
        installments: c.before.installments - 1,
        endDate: c.before.endDate,
      });
      // El mismo saldo que si la primera cuota hubiera salido bien desde el principio.
      const right = pay(
        hist({ ...loan, accrued: { interest: 40_000 } }),
        '2026-11-12',
      );
      expect(c.after.principal).toBe(at(right, '2026-11-15').principal);
      expect(table(stateAt(historyOf(c.loan, c.date), c.date))).toEqual(
        table(stateAt(right, '2026-11-15')),
      );
    }
  });

  it('lo mismo cuando esa cuota ya venció', () => {
    const h = pay(hist(loan), '2026-11-12', { amount: 420_000 });
    const c = correct(
      {
        date: '2026-12-05',
        principal: dec(at(h, '2026-12-05').principal).minus(6_000),
        nextDueDate: '2026-12-25',
      },
      h,
    );
    expect(c.before.overdue).toBe(1);
    expect(c.after.overdue).toBe(0);
    expect(c.loan.arrears).toEqual([]);
    expect(c.check.status).toBe('MATCH');
  });
});

describe('corregir: el saldo', () => {
  it('pone el capital del banco y deja la misma cuota, las mismas fechas y el mismo final', () => {
    const h = pay(hist(), '2026-11-20');
    const p = at(h, '2026-12-05');
    const c = correct(
      {
        date: '2026-12-05',
        principal: dec(p.principal).minus(30_000),
        interest: p.interest,
      },
      h,
    );
    expect(c.after.principal).toBe(moneyStr(dec(p.principal).minus(30_000)));
    expect(c.after.interest).toBe(p.interest);
    expect(c.after.installment).toBe(c.before.installment);
    expect(c.after.installments).toBe(23);
    expect(c.after.endDate).toBe(c.before.endDate);
    expect(c.check.status).toBe('MATCH');
    expect(c.schedule.summary.paidOff).toBe(true);
    expect(c.schedule.summary.totalPrincipal).toBe(c.after.principal);
  });

  it('con mucho más saldo y la misma cuota, son más cuotas: lo dice', () => {
    const h = pay(hist(), '2026-11-20');
    const c = correct({ date: '2026-12-05', principal: 14_500_000 }, h);
    expect(c.after.installment).toBe(c.before.installment);
    expect(c.after.installments).toBeGreaterThan(c.before.installments);
    expect(c.messages.map((m) => m.text).join()).toMatch(
      /quedan \d+ cuotas más: terminas el/,
    );
    const last = c.schedule.rows[c.schedule.rows.length - 1];
    expect(dec(last.payment).lte(dec(c.after.installment!).times('1.5'))).toBe(
      true,
    );
  });

  it('una cuota vencida sigue por pagar, y la mora del extracto va con ella', () => {
    const h = hist();
    const p = at(h, '2026-12-05');
    const c = correct(
      {
        date: '2026-12-05',
        principal: 12_010_000,
        interest: p.interest,
        lateInterest: 9_000,
      },
      h,
    );
    expect(c.check.status).toBe('MATCH');
    expect(c.after).toMatchObject({
      overdue: 1,
      installments: 24,
      lateInterest: '9000.00',
      nextDueDate: '2026-12-20',
    });
    const [first, second] = stateAt(historyOf(c.loan, c.date), c.date).open;
    const [mine] = stateAt(h, '2026-12-05').open;
    expect(first.dueDate).toBe('2026-11-20');
    expect(owedOf(first).toFixed(2)).toBe(owedOf(mine).plus(9_000).toFixed(2));
    expect(second.dueDate).toBe('2026-12-20');
    expect(c.messages.map((m) => m.text)).toContain(
      'La cuota vencida sigue por pagar, con lo que le falta.',
    );
  });

  it('en cuota decreciente, un abono a mitad de periodo baja la cuota desde la siguiente', () => {
    let h = hist({
      system: 'GERMAN',
      principal: 6_000_000,
      rate: { percent: 26, kind: 'EA' },
      periods: 24,
      startDate: '2026-10-04',
      firstDueDate: '2026-11-04',
    });
    h = pay(h, '2026-11-04');
    h = pay(h, '2026-11-20', {
      amount: 500_000,
      kind: 'EXTRA',
      strategy: 'REDUCE_INSTALLMENT',
    });
    const p = at(h, '2026-11-25');
    const c = correct(
      {
        date: '2026-11-25',
        principal: dec(p.principal).minus(20_000),
        interest: p.interest,
      },
      h,
    );
    const mine = stateAt(h, '2026-11-25').open;
    const [next, then] = c.schedule.rows;
    expect(next.principal).toBe('250000.00');
    expect(then.principal).toBe(moneyStr(dec(mine[1].owed.PRINCIPAL ?? 0)));
    expect(c.after.endDate).toBe(c.before.endDate);
    expect(c.check.status).toBe('MATCH');
  });

  it('el banco aplica el pago el día en que se hace: quedan su capital y sus intereses', () => {
    const h = pay(hist(), '2026-11-12');
    const w = appliedWhenPaid(h, stateAt(h, '2026-11-28'))!;
    const c = correct(
      {
        date: '2026-11-28',
        principal: w.principal.toFixed(0),
        interest: w.interest.toFixed(0),
        nextDueDate: '2026-12-20',
      },
      h,
    );
    expect(c.check.status).toBe('MATCH');
    expect(c.startsOn).toBe('2026-11-28');
    // Los intereses de la próxima cuota corren desde el día del pago: los del extracto más los que faltan.
    const [next] = c.schedule.rows;
    expect(next.date).toBe('2026-12-20');
    const until = new D(8).div(31).plus(new D(8).div(30)).div(12);
    const whole = new D(8).div(31).plus(1).div(12);
    const expected = w.interest
      .toDecimalPlaces(0)
      .plus(grow(w.principal, '0.24', whole))
      .minus(grow(w.principal, '0.24', until));
    expect(
      dec(next.interest).minus(expected).abs().toNumber(),
    ).toBeLessThanOrEqual(1);
  });

  it('si la cuota del mes ya está pagada, los intereses empiezan en su fecha', () => {
    const h = pay(hist(), '2026-11-12');
    const p = at(h, '2026-11-14');
    const c = correct(
      { date: '2026-11-14', principal: dec(p.principal).minus(50_000) },
      h,
    );
    expect(c.startsOn).toBe('2026-11-20');
    expect(c.after.interest).toBe('0.00');
    expect(c.after.nextDueDate).toBe('2026-12-20');
    expect(c.schedule.rows[0].interest).toBe(
      moneyStr(grow(c.after.principal, '0.24', new D(1).div(12))),
    );
  });

  it('las cuotas del 31 siguen en el 31', () => {
    const h = pay(
      hist({ ...LOAN, startDate: '2026-12-31', firstDueDate: '2027-01-31' }),
      '2027-01-31',
    );
    const c = correct({ date: '2027-02-10', principal: 11_610_000 }, h);
    expect(c.schedule.rows.slice(0, 3).map((r) => r.date)).toEqual([
      '2027-02-28',
      '2027-03-31',
      '2027-04-30',
    ]);
    expect(c.after.endDate).toBe(c.before.endDate);
  });
});

describe('corregir: lo que se puede escoger', () => {
  const next = stateAt(hist(), '2026-11-05').open[0];
  const bank = owedOf(next).plus(7_000).toDecimalPlaces(0).toFixed(2);
  const statement: BankStatement = {
    date: '2026-11-05',
    principal: 12_000_000,
    nextPayment: bank,
    nextDueDate: '2026-11-20',
  };

  it('la cuota del banco es otra: solo la próxima, todas o ninguna', () => {
    const h = hist();
    const only = correct(statement, h);
    expect(only.choices.installment).toEqual({
      bank,
      ours: moneyStr(owedOf(next)),
      selected: 'NEXT',
      options: ['KEEP', 'NEXT', 'ALL'],
    });
    expect(only.after.nextPayment).toBe(bank);
    expect(only.after.installment).toBe(only.before.installment);
    expect(only.check.status).toBe('MATCH');

    const all = correct(statement, h, { installment: 'ALL' });
    expect(all.after.nextPayment).toBe(bank);
    expect(all.after.installment).toBe(bank);
    expect(dec(all.after.futureInterest).lt(only.after.futureInterest)).toBe(
      true,
    );

    const none = correct(statement, h, { installment: 'KEEP' });
    expect(none.after.nextPayment).toBe(moneyStr(owedOf(next)));
    expect(none.choices.installment!.selected).toBe('KEEP');
    expect(none.check.status).toBe('DIFFERENT');
    expect(none.check.causes.map((c) => c.code)).toEqual(['NEXT_VALUE']);
  });

  it('en cuota decreciente se cambia el abono a capital; en pago al final no se ofrece', () => {
    const german = hist({ ...LOAN, system: 'GERMAN' });
    const mine = owedOf(stateAt(german, '2026-11-05').open[0]);
    const s: BankStatement = {
      date: '2026-11-05',
      principal: 12_000_000,
      nextPayment: mine.minus(20_000),
    };
    const all = correct(s, german, { installment: 'ALL' });
    expect(all.loan.principalPart).toBe('480000.00');
    expect(all.after.nextPayment).toBe(moneyStr(mine.minus(20_000)));
    expect(all.schedule.summary.paidOff).toBe(true);

    const american = hist({ ...LOAN, system: 'AMERICAN' });
    const c = correct(
      {
        date: '2026-11-05',
        principal: 12_100_000,
        nextPayment: owedOf(stateAt(american, '2026-11-05').open[0]).plus(
          90_000,
        ),
      },
      american,
    );
    expect(c.choices.installment).toBeNull();
    expect(c.messages.map((m) => m.text).join()).toContain(
      'revisa en el extracto qué más cobra',
    );
  });

  it('en pagos personalizados cambia solo el de esa fecha', () => {
    const h = hist({
      ...LOAN,
      system: 'CUSTOM',
      periods: null,
      customDefault: 700_000,
    });
    const c = correct(
      {
        date: '2026-11-05',
        principal: 12_000_000,
        nextPayment: 900_000,
        nextDueDate: '2026-11-20',
      },
      h,
    );
    expect(c.choices.installment!.options).toEqual(['KEEP', 'NEXT']);
    expect(c.schedule.rows.slice(0, 3).map((r) => r.payment)).toEqual([
      '900000.00',
      '700000.00',
      '700000.00',
    ]);
  });

  it('contar los días como el banco, o dejar los de FerFinance', () => {
    const h = hist();
    const theirs = grow(12_000_000, '0.24', new D(16).div(365));
    const s: BankStatement = {
      date: '2026-11-05',
      principal: 12_000_000,
      interest: theirs,
    };
    const c = correct(s, h);
    expect(c.choices.dayCount).toEqual({
      bank: 'ACT_365',
      ours: 'MONTHLY_UNIFORM',
      selected: true,
    });
    expect(c.loan.dayCount).toBe('ACT_365');
    expect(c.after.interest).toBe(moneyStr(theirs));
    expect(c.check.status).toBe('MATCH');
    expect(c.schedule.rows[0].interest).toBe(
      moneyStr(grow(12_000_000, '0.24', new D(31).div(365))),
    );

    // Sin ese cambio, la tabla queda igual y la diferencia sigue siendo normal.
    const same = correct(s, h, { bankDayCount: false });
    expect(same.choices.dayCount!.selected).toBe(false);
    expect(same.check.status).toBe('EXPECTED');
    expect(paymentsOf(same.loan)).toEqual(paymentsOf(h.loan));
  });
});

describe('corregir: la fecha de la próxima cuota', () => {
  const h = pay(hist(), '2026-11-20');
  const principal = at(h, '2026-12-05').principal;

  it('usa la del banco si cobra otro día', () => {
    const c = correct(
      { date: '2026-12-05', principal, nextDueDate: '2026-12-28' },
      h,
    );
    expect(c.schedule.rows.slice(0, 2).map((r) => r.date)).toEqual([
      '2026-12-28',
      '2027-01-28',
    ]);
    expect(c.after.installments).toBe(23);
    expect(c.check.status).toBe('MATCH');
  });

  it('si el banco solo la corrió por el fin de semana, sigue en su día', () => {
    // El 20 de diciembre de 2026 es domingo.
    const c = correct(
      {
        date: '2026-12-05',
        principal: dec(principal).minus(40_000),
        nextDueDate: '2026-12-21',
      },
      h,
    );
    expect(c.after.nextDueDate).toBe('2026-12-20');
    expect(c.check.status).toBe('EXPECTED');
  });

  it('una cuota sin pagar que el banco ya no espera se quita, y avisa', () => {
    const c = correct(
      {
        date: '2026-12-05',
        principal: dec(principal).minus(1_000_000),
        nextDueDate: '2027-01-20',
      },
      h,
    );
    expect(c.dropped).toEqual([
      {
        dueDate: '2026-12-20',
        left: moneyStr(owedOf(stateAt(h, '2026-12-05').open[0])),
        partial: false,
      },
    ]);
    expect(c.after.nextDueDate).toBe('2027-01-20');
    const [warn] = c.messages.filter((m) => m.level === 'warning');
    expect(warn.text).toContain('es mejor registrar ese pago');
  });

  it('una cuota pagada a medias: la fecha del extracto dice si el banco todavía la espera', () => {
    const half = pay(hist(), '2026-11-12', { amount: 400_000 });
    const p = at(half, '2026-11-14');
    const s: BankStatement = {
      date: '2026-11-14',
      principal: dec(p.principal).plus(25_000),
    };
    expect(blocked(s, half)).toEqual({
      text: expect.stringContaining('está pagada en parte') as string,
      field: 'nextDueDate',
    });

    const waits = correct({ ...s, nextDueDate: '2026-11-20' }, half);
    const [mine] = stateAt(half, '2026-11-14').open;
    expect(waits.dropped).toEqual([]);
    expect(waits.after).toMatchObject({
      nextDueDate: '2026-11-20',
      nextPayment: moneyStr(owedOf(mine)),
      installments: 24,
    });

    // El banco la da por pagada, y su capital no es exactamente el de FerFinance sin ese resto.
    const paidThere = dec(p.principal)
      .minus(mine.owed.PRINCIPAL ?? 0)
      .plus(5_000);
    const done = correct(
      { ...s, principal: paidThere, nextDueDate: '2026-12-20' },
      half,
    );
    expect(done.dropped).toHaveLength(1);
    expect(done.after).toMatchObject({
      nextDueDate: '2026-12-20',
      installments: 23,
      principal: moneyStr(paidThere),
    });
  });
});

describe('corregir: seguros y otros cargos del extracto', () => {
  it('un seguro que no está anotado se cobra una sola vez, y avisa', () => {
    const h = hist();
    const c = correct(
      { date: '2026-11-05', principal: 12_000_000, insurance: 15_000 },
      h,
    );
    expect(c.after.insurance).toBe('15000.00');
    expect(dec(c.schedule.rows[0].insurance).toFixed(2)).toBe('15000.00');
    expect(c.schedule.rows[1].insurance).toBe('0.00');
    expect(c.schedule.rows[1].payment).toBe(c.before.installment);
    expect(c.messages.map((m) => m.text).join()).toContain('una sola vez');
    expect(c.check.status).toBe('MATCH');
  });

  it('los cargos de cada año y los de una sola vez siguen en su cuota', () => {
    const charges: ChargeSpec[] = [
      {
        name: 'Póliza anual',
        type: 'VEHICLE_INSURANCE',
        calc: 'FIXED',
        value: 90_000,
        frequency: 'ANNUAL',
        included: false,
        startDate: '2026-12-20',
      },
      {
        name: 'Estudio',
        type: 'OTHER',
        calc: 'FIXED',
        value: 30_000,
        frequency: 'ONCE',
        included: false,
      },
    ];
    const h = pay(hist({ ...LOAN, charges }), '2026-11-20');
    const c = correct(
      {
        date: '2026-12-05',
        principal: dec(at(h, '2026-12-05').principal).minus(10_000),
      },
      h,
    );
    const where = c.schedule.rows
      .filter((r) => dec(r.insurance).gt(0))
      .map((r) => r.date);
    expect(where).toEqual(['2026-12-20', '2027-12-20']);
    // El de una sola vez ya se cobró en noviembre.
    expect(c.schedule.summary.totalFees).toBe('0.00');
  });

  it('otros cargos y mora que el banco ya no cobra desaparecen', () => {
    const h = hist({
      ...LOAN,
      accrued: { late: 12_000, other: 8_000 },
    });
    const c = correct(
      {
        date: '2026-11-05',
        principal: 12_000_000,
        fees: 3_000,
        lateInterest: 0,
      },
      h,
    );
    expect(c.after).toMatchObject({ fees: '3000.00', lateInterest: '0.00' });
    expect(c.schedule.rows[0]).toMatchObject({
      fees: '3000.00',
      lateInterest: '0.00',
    });
  });
});

describe('corregir: cuándo no se puede (y qué hacer)', () => {
  const h = pay(hist(), '2026-11-20');
  const DAY = '2026-12-05';
  const p = at(h, DAY);

  it('no hace falta: todo cuadra o las diferencias son normales', () => {
    expect(blocked({ date: DAY, principal: p.principal }, h).text).toContain(
      'Todo cuadra',
    );
    expect(
      blocked({ date: DAY, principal: p.principal, interest: 0 }, h).text,
    ).toContain('son normales');
  });

  it('falta un pago: primero se registra', () => {
    const next = stateAt(h, DAY).open[0];
    expect(
      blocked(
        { date: DAY, principal: dec(p.principal).minus(next.owed.PRINCIPAL!) },
        h,
      ).text,
    ).toContain('Primero registra el pago que falta');
  });

  it('un pago que el banco no ha aplicado: hay que esperar', () => {
    const recent = pay(h, '2026-12-04', { amount: 300_000, kind: 'EXTRA' });
    expect(
      blocked({ date: DAY, principal: p.principal }, recent).text,
    ).toContain('Espera el próximo extracto');
  });

  it('un extracto de antes de tus pagos no sirve para corregir', () => {
    const r = blocked({ date: '2026-11-10', principal: 11_900_000 }, h);
    expect(r).toEqual({
      text: expect.stringContaining('1 pago después') as string,
      field: 'date',
    });
  });

  it('faltan datos o no suman', () => {
    expect(blocked({ date: DAY, total: 11_000_000 }, h).field).toBe(
      'principal',
    );
    expect(
      blocked(
        {
          date: DAY,
          principal: 11_000_000,
          interest: 1000,
          insurance: 0,
          fees: 0,
          lateInterest: 0,
          total: 12_000_000,
        },
        h,
      ).field,
    ).toBe('total');
  });

  it('un crédito ya pagado o con el cronograma del banco', () => {
    const done = pay(h, '2026-12-01', {
      kind: 'PAYOFF',
      amount: at(h, '2026-12-01').currentDebt,
    });
    expect(blocked({ date: DAY, principal: 250_000 }, done).text).toContain(
      'ya está pagado',
    );
    const manual = hist({
      system: 'MANUAL',
      principal: 1_000_000,
      firstDueDate: '2026-11-20',
      startDate: '2026-10-20',
      manualRows: [
        { dueDate: '2026-11-20', amount: 520_000, interest: 20_000 },
        { dueDate: '2026-12-20', amount: 510_000, interest: 10_000 },
      ],
    });
    expect(
      blocked({ date: '2026-11-05', principal: 900_000 }, manual).text,
    ).toContain('escribe el cronograma nuevo');
  });

  it('nunca cambia lo que recibe', () => {
    const before = JSON.stringify(h);
    correct({ date: DAY, principal: dec(p.principal).minus(33_000) }, h);
    expect(JSON.stringify(h)).toBe(before);
  });
});

describe('corregir: créditos al azar (propiedades)', () => {
  let seed = 0;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  const pick = <T>(xs: readonly T[]): T => xs[int(0, xs.length - 1)];

  const SYSTEMS = [
    'FRENCH',
    'FRENCH',
    'FRENCH',
    'GERMAN',
    'AMERICAN',
    'ZERO_INTEREST',
    'CUSTOM',
  ] as const;

  function randomCharges(first: string, withStart: boolean): ChargeSpec[] {
    return Array.from({ length: int(0, 2) }, (_, k): ChargeSpec => {
      const calc = pick(['FIXED', 'FIXED', 'PCT_BALANCE', 'PCT_ORIGINAL']);
      return {
        name: `cargo ${k}`,
        type: pick(['LIFE_INSURANCE', 'HANDLING_FEE', 'VEHICLE_INSURANCE']),
        calc: calc as ChargeSpec['calc'],
        value: calc === 'FIXED' ? int(1, 20) * 1000 : pick([0.02, 0.05]),
        frequency: pick(['EVERY_PERIOD', 'EVERY_PERIOD', 'ANNUAL', 'ONCE']),
        included: rnd() < 0.5,
        accrued: rnd() < 0.3 && withStart ? int(1, 5) * 100 : null,
        startDate: rnd() < 0.2 ? addDaysKey(first, int(0, 200)) : null,
      };
    });
  }

  function randomLoan(): LoanSpec {
    const system = pick(SYSTEMS);
    const periodMonths = pick([1, 1, 1, 2, 3] as const);
    const firstDueDate = addDaysKey('2025-01-01', int(0, 500));
    const startDate =
      rnd() < 0.6 ? addDaysKey(firstDueDate, -int(5, 40 * periodMonths)) : null;
    const periods = int(2, 30);
    const loan: LoanSpec = {
      system,
      principal: int(5, 400) * 100_000,
      rate:
        system === 'ZERO_INTEREST' ? null : { percent: int(8, 45), kind: 'EA' },
      periodMonths,
      dayCount: pick(DAY_COUNTS),
      startDate,
      firstDueDate,
      periods,
      charges: randomCharges(firstDueDate, !!startDate),
      accrued:
        startDate && rnd() < 0.4
          ? {
              interest: system === 'ZERO_INTEREST' ? 0 : int(0, 30) * 100,
              late: rnd() < 0.3 ? int(1, 30) * 100 : 0,
              other: rnd() < 0.3 ? int(1, 30) * 100 : 0,
            }
          : undefined,
    };
    if (system === 'CUSTOM') {
      const { summary } = buildSchedule({ ...loan, system: 'FRENCH' });
      return {
        ...loan,
        periods: null,
        customDefault: dec(summary.typicalPayment).toDecimalPlaces(0),
      };
    }
    if (system !== 'GERMAN' && system !== 'AMERICAN' && rnd() < 0.6) {
      const { summary } = buildSchedule(loan);
      return {
        ...loan,
        installment: dec(summary.typicalPayment)
          .times(rnd() < 0.5 ? 1 : 1.1)
          .toDecimalPlaces(0),
        periods: rnd() < 0.5 ? null : periods,
      };
    }
    return loan;
  }

  /** Paga algunas cuotas: a tiempo, antes, tarde o a medias, y a veces un abono. */
  function randomPayments(h: LoanHistory, from: string, max: number) {
    let day = from;
    const months = int(0, max);
    for (let m = 0; m < months; m++) {
      const [o] = stateAt(h, day).open;
      if (!o) break;
      let when = addDaysKey(o.dueDate, pick([0, 0, 0, -3, -12, 4]));
      if (when < day) when = day;
      const s = stateAt(h, when);
      if (!s.open.length) break;
      const kind = pick(['INSTALLMENT', 'INSTALLMENT', 'EXTRA'] as const);
      const due = owedOf(s.open[0]);
      const amount =
        kind === 'EXTRA'
          ? due.times(pick([0.5, 1.4])).toDecimalPlaces(0)
          : m === months - 1 && rnd() < 0.3
            ? due.times(0.6).toDecimalPlaces(0)
            : due;
      if (dec(positionOf(s).currentDebt).lte(amount.times(2))) break;
      try {
        h = pay(h, when, { kind, amount, strategy: pick(EXTRA_MODES) });
      } catch (e) {
        if (!(e instanceof EngineError)) throw e;
        continue;
      }
      day = when;
    }
    return { h, day };
  }

  it('con los mismos números de FerFinance, la tabla corregida es la misma al centavo', () => {
    seed = 20261228;
    let checked = 0;
    for (let n = 0; n < 45; n++) {
      const start = hist(randomLoan());
      const { h, day } = randomPayments(start, start.startsOn, 6);
      const date = addDaysKey(day, int(0, 50));
      const state = stateAt(h, date);
      if (!state.open.length) continue;
      const p = positionOf(state);
      const statement: BankStatement = {
        date,
        principal: p.principal,
        interest: p.interest,
        lateInterest: p.lateInterest,
        insurance: p.insurance,
        fees: p.fees,
        total: p.currentDebt,
        nextDueDate: state.open.find((o) => o.dueDate >= date)?.dueDate,
      };
      const c = correctLoan({ statement, history: h });
      const after = stateAt(historyOf(c.loan, date), date);
      const label = `${n} ${h.loan.system} ${date}`;
      expect([label, ...table(after)]).toEqual([label, ...table(state)]);
      expect(positionOf(after)).toEqual({
        ...p,
        // Lo que viene después de los avisos no cambia; los avisos sí pueden ser otros.
        messages: expect.anything() as unknown,
      });
      expect(c.check.status).toBe('MATCH');
      checked++;
    }
    expect(checked).toBeGreaterThan(35);
  }, 60_000);

  it('con otros números queda lo del banco, y se puede corregir otra vez', () => {
    seed = 1228;
    const CONCEPTS = {
      PRINCIPAL: 'principal',
      INTEREST: 'interest',
      INSURANCE: 'insurance',
      FEES: 'fees',
      LATE_INTEREST: 'lateInterest',
    } as const;
    const near = (v: string, by: number) => maxDec(dec(v).plus(by), ZERO);
    let corrected = 0;
    for (let n = 0; n < 18; n++) {
      const start = hist(randomLoan());
      let { h, day } = randomPayments(start, start.startsOn, 4);
      for (let round = 0; round < 2; round++) {
        const date = addDaysKey(day, int(1, 40));
        const state = stateAt(h, date);
        const next = state.open.find((o) => o.dueDate >= date);
        if (!next) break;
        const p = positionOf(state);
        const sign = () => pick([0, 1, -1]);
        const statement: BankStatement = {
          date,
          principal: near(p.principal, sign() * int(200, 90_000)),
          interest:
            rnd() < 0.6 ? near(p.interest, sign() * int(100, 9_000)) : null,
          insurance: rnd() < 0.5 ? pick([0, int(1, 20) * 1000]) : null,
          fees: rnd() < 0.4 ? pick([0, int(1, 20) * 1000]) : null,
          lateInterest: rnd() < 0.3 ? int(0, 9) * 1000 : null,
          nextDueDate: pick([
            next.dueDate,
            next.dueDate,
            addDaysKey(next.dueDate, 7),
          ]),
          nextPayment:
            rnd() < 0.5
              ? near(moneyStr(owedOf(next)), sign() * int(100, 40_000))
              : null,
        };
        let c: ReturnType<typeof correct>;
        try {
          c = correct(statement, h, {
            installment: pick([null, 'NEXT', 'ALL'] as const),
            bankDayCount: pick([true, false]),
          });
        } catch (e) {
          if (!(e instanceof EngineError)) throw e;
          break;
        }
        const r = reconcile({ statement, history: h });
        const after = at(historyOf(c.loan, date), date);
        const { known } = readStatement(statement);
        for (const k of ALLOCATION_BUCKETS) {
          const typed = known[k];
          const normal = r.causes.some(
            (x) => x.harmless && x.concepts.includes(k),
          );
          if (!typed || normal) continue;
          expect([
            n,
            k,
            dec(after[CONCEPTS[k]]).minus(typed).abs().lte(1),
          ]).toEqual([n, k, true]);
        }
        expect(c.schedule.summary.totalPrincipal).toBe(c.after.principal);
        for (const x of c.schedule.rows)
          for (const v of [
            x.principal,
            x.interest,
            x.payment,
            x.closingBalance,
          ])
            expect(dec(v).gte(0)).toBe(true);
        corrected++;
        ({ h, day } = randomPayments(historyOf(c.loan, date), date, 3));
      }
    }
    expect(corrected).toBeGreaterThan(20);
  }, 60_000);
});

describe('Un interés que no se pudo explicar', () => {
  it('no impide corregir si el extracto ya lo trae: se usa el del banco', () => {
    const p = correct(
      {
        date: '2026-12-10',
        principal: 11_000_000,
        interest: 40_000,
        total: 11_040_000,
      },
      hist(),
    );
    expect(p.after).toMatchObject({
      principal: '11000000.00',
      interest: '40000.00',
      currentDebt: '11040000.00',
    });
  });

  it('si falta saber en qué está la diferencia del total, lo pide', () => {
    expect(
      blocked(
        { date: '2026-12-10', principal: 11_000_000, total: 11_040_000 },
        hist(),
      ).text,
    ).toContain('escribe también los intereses');
  });
});
