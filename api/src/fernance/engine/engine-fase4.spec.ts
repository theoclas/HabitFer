import {
  addMonthsKey,
  annuityPayment,
  annuityPrincipal,
  applyScenario,
  buildProjection,
  cardUsage,
  checkLoadRanges,
  compareStrategies,
  dec,
  debtByMonth,
  debtCapacity,
  DEFAULT_LOAD_RANGES,
  EngineError,
  firstMonthAtLoad,
  debtObligation,
  freedBy,
  flowsByMonth,
  fullMonthsBetween,
  goalConflicts,
  goalProgress,
  loadLevel,
  loadSeries,
  loadText,
  loanForPayment,
  monthlyFromEa,
  monthYearEs,
  payMorePath,
  percentOf,
  periodKey,
  projectDebt,
  projectPlans,
  simulateDebts,
  sliderSteps,
  strategyDebtFrom,
  strategyOrder,
  variableShare,
  type DebtSpec,
  type StrategyDebt,
} from './index';

function engineCode(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (e) {
    return e instanceof EngineError ? e.code : 'OTHER';
  }
}

/** Una deuda sin intereses que paga lo mismo cada mes: `n` pagos el día `day` desde `first`. */
function flat(
  key: string,
  balance: number,
  payment: number,
  first: string,
  extra: Partial<StrategyDebt> = {},
): StrategyDebt {
  const n = Math.ceil(balance / payment);
  return {
    key,
    name: key.toUpperCase(),
    balance: String(balance),
    monthlyRate: '0',
    rows: Array.from({ length: n }, (_, k) => {
      const pay = Math.min(payment, balance - payment * k);
      return {
        date: addMonthsKey(first, k),
        interest: '0',
        charges: '0',
        required: String(pay),
        payment: String(pay),
      };
    }),
    monthly: String(payment),
    closes: true,
    ...extra,
  };
}

describe('fechas de la fase 4', () => {
  it('mes y año, meses completos', () => {
    expect(monthYearEs('2027-01-20')).toBe('enero de 2027');
    expect(monthYearEs('2027-12')).toBe('diciembre de 2027');
    expect(fullMonthsBetween('2027-01-20', '2027-03-19')).toBe(1);
    expect(fullMonthsBetween('2027-01-20', '2027-03-20')).toBe(2);
    expect(fullMonthsBetween('2027-03-20', '2027-01-20')).toBe(0);
  });
});

describe('estrategias: todas las deudas juntas', () => {
  const card: DebtSpec = {
    key: 'card:a',
    name: 'Tarjeta A',
    balance: '2400000',
    monthlyRate: '0.025',
    dues: [],
    firstPaymentDate: '2027-01-15',
    paymentDay: 15,
    steps: [{ kind: 'RECURRING', amount: '300000', startDate: '2027-01-01' }],
  };
  const installment = annuityPayment(
    dec(5000000),
    dec('0.015'),
    24,
  ).toDecimalPlaces(2);
  const loan: DebtSpec = {
    key: 'credit:b',
    name: 'Crédito B',
    balance: '5000000',
    monthlyRate: '0.015',
    dues: Array.from({ length: 24 }, (_, k) => ({
      date: addMonthsKey('2027-01-05', k),
      amount: installment.toFixed(2),
    })),
    duesCloseDebt: true,
    firstPaymentDate: '2027-01-05',
    paymentDay: 5,
    steps: [],
  };
  const friend: DebtSpec = {
    key: 'credit:c',
    name: 'Préstamo C',
    balance: '600000',
    monthlyRate: null,
    noRateInfo: true,
    dues: Array.from({ length: 6 }, (_, k) => ({
      date: addMonthsKey('2027-01-28', k),
      amount: '100000',
    })),
    duesCloseDebt: true,
    firstPaymentDate: '2027-01-28',
    paymentDay: 28,
    steps: [],
  };
  const specs = [card, loan, friend];
  const plans = projectPlans(specs);
  const debts = plans.debts.map((p, k) =>
    strategyDebtFrom(p, {
      monthlyRate: specs[k].monthlyRate,
      card: specs[k].key.startsWith('card:'),
    }),
  );

  it('sin plata adicional da exactamente tu proyección de hoy', () => {
    const r = simulateDebts(debts, {
      start: '2027-01-01',
      order: ['card:a', 'credit:b', 'credit:c'],
      extraMonthly: 0,
    });
    for (const p of plans.debts) {
      const s = r.debts.find((d) => d.key === p.key);
      expect(s).toMatchObject({
        payoffDate: p.payoffDate,
        totalInterest: p.totalInterest,
        totalPaid: p.totalPaid,
        extraPaid: '0.00',
      });
    }
    expect(r.debtFreeDate).toBe(plans.debtFreeDate);
    expect(r.unused).toBe('0.00');
  });

  it('la plata adicional baja los intereses y adelanta la fecha', () => {
    const base = simulateDebts(debts, {
      start: '2027-01-01',
      order: [],
      extraMonthly: 0,
    });
    const more = simulateDebts(debts, {
      start: '2027-01-01',
      order: ['card:a', 'credit:b', 'credit:c'],
      extraMonthly: 400000,
    });
    expect(dec(more.totalInterest).lt(base.totalInterest)).toBe(true);
    expect((more.debtFreeDate as string) < (base.debtFreeDate as string)).toBe(
      true,
    );
    // La tarjeta (primera) recibe la plata adicional desde el primer mes.
    expect(dec(more.debts[0].extraPaid).gt(0)).toBe(true);
  });

  it('el mismo presupuesto: lo que pagabas a una deuda terminada va a la siguiente', () => {
    const a = flat('a', 300000, 100000, '2027-01-05');
    const b = flat('b', 1000000, 100000, '2027-01-10');
    const r = simulateDebts([a, b], {
      start: '2027-01-01',
      order: ['a', 'b'],
      extraMonthly: 100000,
    });
    expect(r.debts.map((d) => [d.key, d.payoffDate, d.extraPaid])).toEqual([
      ['a', '2027-02-05', '100000.00'],
      // Febrero 100.000, marzo 200.000 (los 100.000 de A que quedaron libres), abril y mayo 100.000.
      ['b', '2027-05-10', '500000.00'],
    ]);
    expect(r.balances).toEqual([
      { month: '2027-01', balance: '1000000.00' },
      { month: '2027-02', balance: '700000.00' },
      { month: '2027-03', balance: '400000.00' },
      { month: '2027-04', balance: '200000.00' },
      { month: '2027-05', balance: '0.00' },
    ]);
    expect(r.totalPaid).toBe('1300000.00');
    expect(r.debtFreeDate).toBe('2027-05-10');
  });

  it('sumar lo que liberas termina antes (o igual)', () => {
    const a = flat('a', 200000, 100000, '2027-01-05');
    const b = flat('b', 2000000, 100000, '2027-01-10');
    const plain = simulateDebts([a, b], {
      start: '2027-01-01',
      order: ['a', 'b'],
    });
    const roll = simulateDebts([a, b], {
      start: '2027-01-01',
      order: ['a', 'b'],
      rollover: true,
    });
    expect(plain.debtFreeDate).toBe('2028-08-10');
    // Desde marzo B recibe los $ 100.000 de A: 200.000 al mes.
    expect(roll.debtFreeDate).toBe('2027-11-10');
  });

  it('un abono de una vez (la prima) va a la primera de la lista', () => {
    const a = flat('a', 1000000, 100000, '2027-01-05');
    const r = simulateDebts([a], {
      start: '2027-01-01',
      order: ['a'],
      lumpSums: [{ date: '2027-06-20', amount: 500000 }],
    });
    // Enero a mayo se pagan 500.000; la prima llega en junio: el pago de junio cierra los 500.000 que faltan y sobran
    // 100.000.
    expect(r.debts[0].extraPaid).toBe('400000.00');
    expect(r.debtFreeDate).toBe('2027-06-05');
    expect(r.unused).toBe('100000.00');
  });

  it('una deuda que su plan no termina sigue con lo de cada mes', () => {
    const a = flat('a', 500000, 100000, '2027-01-05');
    a.rows = a.rows.slice(0, 2);
    a.closes = false;
    const r = simulateDebts([a], { start: '2027-01-01', order: ['a'] });
    expect(r.debts[0].payoffDate).toBe('2027-05-05');
  });

  it('una deuda que no baja (el pago no cubre los intereses) no termina', () => {
    const a: StrategyDebt = {
      key: 'a',
      name: 'A',
      balance: '1000000',
      monthlyRate: '0.05',
      rows: [
        {
          date: '2027-01-05',
          interest: '50000',
          charges: '0',
          required: '40000',
          payment: '40000',
        },
      ],
      monthly: '40000',
      closes: false,
    };
    const r = simulateDebts([a], { start: '2027-01-01', order: ['a'] });
    expect(r.debtFreeDate).toBeNull();
    expect(r.debts[0].payoffDate).toBeNull();
  });

  it('valida lo que recibe', () => {
    const a = flat('a', 100000, 100000, '2027-01-05');
    expect(
      engineCode(() =>
        simulateDebts([a, a], { start: '2027-01-01', order: [] }),
      ),
    ).toBe('INVALID_INPUT');
    expect(
      engineCode(() => simulateDebts([a], { start: '2027-13-01', order: [] })),
    ).toBe('INVALID_DATE');
    expect(
      engineCode(() =>
        simulateDebts([a], {
          start: '2027-01-01',
          order: [],
          extraMonthly: -1,
        }),
      ),
    ).toBe('INVALID_INPUT');
    expect(
      engineCode(() =>
        simulateDebts([{ ...a, monthlyRate: '0.3' }], {
          start: '2027-01-01',
          order: [],
        }),
      ),
    ).toBe('RATE_OUT_OF_RANGE');
  });
});

describe('estrategias: el orden y su porqué', () => {
  const expensive: StrategyDebt = {
    ...flat('cara', 3000000, 150000, '2027-01-15'),
    name: 'Tarjeta cara',
    monthlyRate: '0.03',
    card: true,
  };
  const small: StrategyDebt = {
    ...flat('chica', 400000, 100000, '2027-01-05'),
    name: 'Préstamo chico',
    monthlyRate: '0.01',
  };
  const fast: StrategyDebt = {
    ...flat('rapida', 900000, 300000, '2027-01-20'),
    name: 'Libre inversión',
    monthlyRate: '0.02',
    foreign: true,
  };
  const all = [expensive, small, fast];
  const start = '2027-01-01';

  it('avalancha: la más cara primero, con números', () => {
    const o = strategyOrder(all, 'AVALANCHE', { start });
    expect(o.order).toEqual(['cara', 'rapida', 'chica']);
    expect(o.explanation[0]).toContain('3,00% M.V.');
    expect(o.explanation[0]).toContain('$ 3.000');
  });

  it('bola de nieve: la más pequeña primero', () => {
    const o = strategyOrder(all, 'SNOWBALL', { start });
    expect(o.order).toEqual(['chica', 'rapida', 'cara']);
    expect(o.explanation[0]).toContain('$ 400.000');
    expect(o.explanation[1]).toContain('más cara');
  });

  it('liberar flujo: pago ÷ saldo, con menos peso a la que termina sola pronto', () => {
    const o = strategyOrder(all, 'CASHFLOW', { start });
    // chica: 100.000 ÷ 400.000 × 4/6 = 16,67; rapida: 300.000 ÷ 900.000 × 3/6 = 16,67 (empate: la de menos saldo);
    // cara: 150.000 ÷ 3.000.000 = 5.
    expect(o.scores).toEqual({ cara: '5.00', chica: '16.67', rapida: '16.67' });
    expect(o.order).toEqual(['chica', 'rapida', 'cara']);
    expect(o.explanation.some((t) => t.includes('termina sola'))).toBe(true);
  });

  it('personalizada: tu orden y las que falten al final (avalancha)', () => {
    expect(
      strategyOrder(all, 'CUSTOM', { start, customOrder: ['chica'] }).order,
    ).toEqual(['chica', 'cara', 'rapida']);
    expect(strategyOrder(all, 'CUSTOM', { start }).explanation[0]).toContain(
      'avalancha',
    );
  });

  it('combinada: solo intereses da la avalancha; solo moneda pone primero la de otra moneda', () => {
    const w = { interest: 1, liquidity: 0, currency: 0, count: 0, endDate: 0 };
    expect(strategyOrder(all, 'COMBINED', { start, weights: w }).order).toEqual(
      ['cara', 'rapida', 'chica'],
    );
    const fx = { interest: 0, liquidity: 0, currency: 1, count: 0, endDate: 0 };
    expect(
      strategyOrder(all, 'COMBINED', { start, weights: fx }).order[0],
    ).toBe('rapida');
  });

  it('la avalancha paga menos intereses que la bola de nieve con el mismo presupuesto', () => {
    const a: StrategyDebt = {
      ...flat('a', 2000000, 100000, '2027-01-05'),
      monthlyRate: '0.03',
    };
    const b: StrategyDebt = {
      ...flat('b', 500000, 100000, '2027-01-05'),
      monthlyRate: '0.01',
    };
    // Con intereses la proyección cambia: se arma con projectDebt para que las filas cuadren.
    const toDebt = (s: StrategyDebt, rate: string) =>
      strategyDebtFrom(
        projectDebt({
          key: s.key,
          name: s.name,
          balance: s.balance,
          monthlyRate: rate,
          dues: [],
          firstPaymentDate: '2027-01-05',
          paymentDay: 5,
          steps: [
            { kind: 'RECURRING', amount: '100000', startDate: '2027-01-01' },
          ],
        }),
        { monthlyRate: rate },
      );
    const debts = [toDebt(a, '0.03'), toDebt(b, '0.01')];
    const c = compareStrategies(debts, { start, extraMonthly: 200000 });
    const by = (m: string) => c.strategies.find((s) => s.method === m)!;
    expect(
      dec(by('AVALANCHE').totalInterest).lt(by('SNOWBALL').totalInterest),
    ).toBe(true);
    expect(c.recommended).toBe('AVALANCHE');
    expect(dec(by('AVALANCHE').interestSaved).gt(0)).toBe(true);
    expect(by('AVALANCHE').monthsEarlier).toBeGreaterThan(0);
    expect(c.current.interestSaved).toBe('0.00');
    expect(c.notes[0]).toContain('se cubre lo que pide cada deuda');
  });

  it('el deslizador: pasos redondos y cada punto con meses e intereses', () => {
    expect(sliderSteps(1200000).map((v) => v.toNumber())).toEqual(
      Array.from({ length: 13 }, (_, k) => k * 100000),
    );
    expect(sliderSteps(100000).at(-1)!.toNumber()).toBe(300000);
    expect(sliderSteps(100000)[1].toNumber()).toBe(20000);
    expect(sliderSteps(9000000).at(-1)!.toNumber()).toBe(3000000);
    expect(sliderSteps(9000000).length).toBeLessThanOrEqual(21);

    // Con filas que cuadran (la proyección de cada una con su plan).
    const planned = (s: StrategyDebt, rate: string, payment: number) =>
      strategyDebtFrom(
        projectDebt({
          key: s.key,
          name: s.name,
          balance: s.balance,
          monthlyRate: rate,
          dues: [],
          firstPaymentDate: s.rows[0].date,
          paymentDay: Number(s.rows[0].date.slice(8, 10)),
          steps: [
            {
              kind: 'RECURRING',
              amount: String(payment),
              startDate: '2027-01-01',
            },
          ],
        }),
        { monthlyRate: rate, card: s.card },
      );
    const real = [
      planned(expensive, '0.03', 150000),
      planned(small, '0.01', 100000),
      planned(fast, '0.02', 300000),
    ];
    const path = payMorePath(real, { start, steps: [0, 100000, 300000] });
    expect(path.order).toEqual(['cara', 'rapida', 'chica']);
    const [p0, p1, p2] = path.points;
    expect(p0).toMatchObject({
      extra: '0.00',
      monthsEarlier: 0,
      interestSaved: '0.00',
    });
    expect(dec(p1.interestSaved).gt(0)).toBe(true);
    expect(dec(p2.interestSaved).gt(p1.interestSaved)).toBe(true);
    expect((p2.debtFreeDate as string) <= (p1.debtFreeDate as string)).toBe(
      true,
    );
    expect(p2.cardsFreeDate).not.toBeNull();
    expect(p0.firstFreed).toMatchObject({
      key: 'rapida',
      monthly: '300000.00',
      oneTime: false,
    });
  });

  it('un pago único no deja plata libre al mes: ni en el deslizador ni en «plata libre» (auditoría, sección 9)', () => {
    // Un préstamo de un amigo: un solo pago, sin intereses a propósito.
    const friend = strategyDebtFrom(
      projectDebt({
        key: 'amigo',
        name: 'Préstamo de un amigo',
        balance: '500000',
        monthlyRate: null,
        noRateInfo: true,
        dues: [{ date: '2027-01-10', amount: '500000' }],
        duesCloseDebt: true,
        firstPaymentDate: '2027-01-10',
        paymentDay: 10,
        singlePayment: true,
        steps: [],
      }),
      { monthlyRate: null },
    );
    const loan = strategyDebtFrom(
      projectDebt({
        key: 'cuota',
        name: 'Crédito con plan',
        balance: '1200000',
        monthlyRate: '0.02',
        dues: [],
        firstPaymentDate: '2027-01-15',
        paymentDay: 15,
        steps: [
          { kind: 'RECURRING', amount: '200000', startDate: '2027-01-01' },
        ],
      }),
      { monthlyRate: '0.02' },
    );
    expect(friend.oneTime).toBe(true);
    expect(loan.oneTime).toBe(false);

    const path = payMorePath([friend, loan], { start, steps: [0] });
    expect(path.points[0].firstFreed).toMatchObject({
      key: 'amigo',
      date: '2027-01-10',
      monthly: '0.00',
      oneTime: true,
    });

    const sim = simulateDebts([friend, loan], {
      start,
      order: ['cuota', 'amigo'],
    });
    // Lo que pide hoy sigue igual; lo que se libera al terminar es lo de «Tu camino».
    expect(sim.debts.find((d) => d.key === 'amigo')).toMatchObject({
      obligation: '500000.00',
      freed: '0.00',
    });
    expect(sim.debts.find((d) => d.key === 'cuota')!.freed).toBe('200000.00');
    // En el primer mes solo terminó el pago único: no hay plata libre al mes.
    expect(freedBy(sim, start, 1).toFixed(2)).toBe('0.00');
    // En un año terminó también el crédito: queda libre lo que le pagabas.
    expect(freedBy(sim, start, 12).toFixed(2)).toBe('200000.00');
  });

  it('lo que pide al mes una deuda con la próxima cuota abonada en parte es la cuota completa; un pago único, lo que falta (auditoría)', () => {
    const rows = [
      {
        date: '2027-03-05',
        interest: '0.00',
        charges: '0.00',
        required: '2000.00',
        payment: '2000.00',
      },
      {
        date: '2027-04-05',
        interest: '15000.00',
        charges: '0.00',
        required: '250000.00',
        payment: '250000.00',
      },
    ];
    const loan: StrategyDebt = {
      key: 'prestamo',
      name: 'Préstamo',
      balance: '1000000.00',
      monthlyRate: '0.02',
      rows,
      monthly: '250000.00',
      closes: true,
      nextPaid: '248000.00',
    };
    expect(debtObligation(loan, '2027-02-20').toFixed(2)).toBe('250000.00');
    // Sin abono, pide la próxima cuota.
    expect(
      debtObligation({ ...loan, nextPaid: undefined }, '2027-02-20').toFixed(2),
    ).toBe('2000.00');
    // Un pago único pide lo que falta, aunque ya le hayas dado una parte.
    expect(
      debtObligation(
        { ...loan, key: 'amigo', rows: [rows[0]], oneTime: true },
        '2027-02-20',
      ).toFixed(2),
    ).toBe('2000.00');
    // Si ya venció (antes de hoy), lo que falta de ella.
    expect(debtObligation(loan, '2027-05-01').toFixed(2)).toBe('2000.00');
  });
});

describe('simulación: cambio de tasa y refinanciación', () => {
  const installment = annuityPayment(
    dec(1200000),
    dec('0.02'),
    12,
  ).toDecimalPlaces(2);
  const loan: DebtSpec = {
    key: 'credit:x',
    name: 'Crédito X',
    balance: '1200000',
    monthlyRate: '0.02',
    dues: Array.from({ length: 12 }, (_, k) => ({
      date: addMonthsKey('2027-01-10', k),
      amount: installment.toFixed(2),
    })),
    duesCloseDebt: true,
    firstPaymentDate: '2027-01-10',
    paymentDay: 10,
    steps: [],
  };

  it('refinanciar: cuota nueva por el plazo nuevo y el último pago la cierra', () => {
    const p = projectDebt({
      ...loan,
      repricing: { from: '2027-04-01', monthlyRate: '0.01', termMonths: 24 },
    });
    expect(p.rows).toHaveLength(3 + 24);
    const owedAtChange = dec(p.rows[3].opening);
    const newInstallment = annuityPayment(
      owedAtChange,
      dec('0.01'),
      24,
    ).toDecimalPlaces(2);
    expect(p.rows[3].payment).toBe(newInstallment.toFixed(2));
    expect(p.rows[3].interest).toBe(
      owedAtChange.times('0.01').toDecimalPlaces(2).toFixed(2),
    );
    expect(p.rows[3].notes[0]).toContain('1,00% M.V.');
    expect(p.payoffDate).toBe(addMonthsKey('2027-01-10', 26));
    expect(p.rows.at(-1)!.closing).toBe('0.00');
    expect(p.freed?.monthly).toBe(newInstallment.toFixed(2));
    expect(p.assumptions.some((a) => a.startsWith('Simulación'))).toBe(true);
  });

  it('cambio de tasa sin plazo: la misma fecha final con la cuota recalculada', () => {
    const before = projectDebt(loan);
    const p = projectDebt({
      ...loan,
      repricing: { from: '2027-04-01', monthlyRate: '0.01' },
    });
    expect(p.rows).toHaveLength(12);
    expect(p.payoffDate).toBe(before.payoffDate);
    expect(dec(p.totalInterest).lt(before.totalInterest)).toBe(true);
    expect(p.rows[3].payment).toBe(
      annuityPayment(dec(p.rows[3].opening), dec('0.01'), 9)
        .toDecimalPlaces(2)
        .toFixed(2),
    );
  });

  it('valida la tasa y el plazo nuevos', () => {
    expect(
      engineCode(() =>
        projectDebt({
          ...loan,
          repricing: { from: '2027-04-01', monthlyRate: '0.3' },
        }),
      ),
    ).toBe('RATE_OUT_OF_RANGE');
    expect(
      engineCode(() =>
        projectDebt({
          ...loan,
          repricing: { from: '2027-04-01', monthlyRate: '0.01', termMonths: 0 },
        }),
      ),
    ).toBe('INVALID_INPUT');
    expect(
      engineCode(() =>
        projectDebt({
          ...loan,
          repricing: { from: 'abril', monthlyRate: '0.01' },
        }),
      ),
    ).toBe('INVALID_DATE');
  });
});

describe('proyección de la plata', () => {
  it('los variables de cada día suman exacto lo del mes', () => {
    for (const month of ['2027-01', '2027-02', '2028-02', '2027-04']) {
      const [y, m] = month.split('-').map(Number);
      const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
      let sum = dec(0);
      for (let d = 1; d <= days; d++)
        sum = sum.plus(
          variableShare('1000000', `${month}-${String(d).padStart(2, '0')}`),
        );
      expect(sum.toFixed(2)).toBe('1000000.00');
    }
  });

  const events = [0, 1, 2].flatMap((k) => [
    {
      date: addMonthsKey('2027-01-05', k),
      amount: '-1200000',
      line: 'FIXED' as const,
      label: 'Arriendo',
    },
    {
      date: addMonthsKey('2027-01-10', k),
      amount: '-600000',
      line: 'MIN_PAYMENT' as const,
      label: 'Cuota',
    },
    {
      date: addMonthsKey('2027-01-28', k),
      amount: '2000000',
      line: 'INCOME' as const,
      label: 'Salario',
    },
  ]);

  it('por mes: líneas, cierre y el día en rojo aunque el mes termine en positivo', () => {
    const p = buildProjection({
      from: '2027-01-01',
      to: '2027-03-31',
      opening: '500000',
      events,
      variableMonthly: '310000',
      view: 'MONTH',
    });
    expect(p.periods.map((x) => x.key)).toEqual([
      '2027-01',
      '2027-02',
      '2027-03',
    ]);
    const jan = p.periods[0];
    // Enero: 10.000 de variables cada día. El 5 sale el arriendo y queda en rojo hasta el 28 (el salario).
    expect(jan).toMatchObject({
      opening: '500000.00',
      income: '2000000.00',
      expense: '2110000.00',
      net: '-110000.00',
      closing: '390000.00',
      lowest: '-1570000.00',
      lowestDate: '2027-01-27',
      redDays: 23,
      hiddenRed: true,
    });
    expect(jan.lines).toMatchObject({
      INCOME: '2000000.00',
      FIXED: '1200000.00',
      MIN_PAYMENT: '600000.00',
      VARIABLE: '310000.00',
    });
    expect(jan.top[0]).toMatchObject({
      label: 'Salario',
      amount: '2000000.00',
      line: 'INCOME',
    });
    expect(p.firstRedDay).toBe('2027-01-05');
    expect(p.redStretches[0]).toEqual({
      from: '2027-01-05',
      to: '2027-01-27',
      lowest: '-1570000.00',
      lowestDate: '2027-01-27',
    });
    expect(p.lines.VARIABLE).toBe('930000.00');
    expect(p.lines.INCOME).toBe('6000000.00');
    // 500.000 + 3 × (2.000.000 − 1.200.000 − 600.000 − 310.000)
    expect(p.closing).toBe('170000.00');
  });

  it('por semana (desde el lunes), quincena y año', () => {
    expect(periodKey('2027-01-06', 'WEEK')).toBe('2027-01-04');
    expect(periodKey('2027-01-03', 'WEEK')).toBe('2026-12-28');
    expect(periodKey('2027-01-16', 'QUINCENA')).toBe('2027-01-Q2');
    expect(periodKey('2027-07-01', 'YEAR')).toBe('2027');
    const p = buildProjection({
      from: '2027-01-01',
      to: '2027-01-31',
      opening: '0',
      events: [],
      view: 'QUINCENA',
    });
    expect(p.periods.map((x) => [x.from, x.to])).toEqual([
      ['2027-01-01', '2027-01-15'],
      ['2027-01-16', '2027-01-31'],
    ]);
  });

  it('lo que se debe al final de cada periodo y el signo manda en las líneas', () => {
    const p = buildProjection({
      from: '2027-01-01',
      to: '2027-02-28',
      opening: '100000',
      events: [
        {
          date: '2027-01-20',
          amount: '50000',
          line: 'FIXED',
          label: 'Devolución',
        },
      ],
      debt: {
        start: '1000000',
        points: [
          { date: '2027-01-10', balance: '900000' },
          { date: '2027-02-10', balance: '800000' },
        ],
      },
      view: 'MONTH',
    });
    expect(p.periods.map((x) => x.debt)).toEqual(['900000.00', '800000.00']);
    expect(p.lines.OTHER_IN).toBe('50000.00');
    expect(p.lines.FIXED).toBe('0.00');
    expect(p.endDebt).toBe('800000.00');
  });

  it('día por día hasta 3 meses; en total hasta 36 meses', () => {
    const base = { opening: '0', events: [], from: '2027-01-01' };
    expect(
      engineCode(() =>
        buildProjection({ ...base, to: '2027-06-30', view: 'DAY' }),
      ),
    ).toBe('INVALID_INPUT');
    expect(
      engineCode(() =>
        buildProjection({ ...base, to: '2030-12-31', view: 'MONTH' }),
      ),
    ).toBe('INVALID_INPUT');
    expect(
      engineCode(() =>
        buildProjection({ ...base, to: '2026-12-31', view: 'MONTH' }),
      ),
    ).toBe('DATE_ORDER');
    expect(
      buildProjection({ ...base, to: '2029-12-31', view: 'YEAR' }).periods,
    ).toHaveLength(3);
  });
});

describe('salud financiera', () => {
  it('la carga y su nivel con los rangos', () => {
    const r = DEFAULT_LOAD_RANGES;
    expect(loadLevel(dec('19.99'), r)).toBe('LOW');
    expect(loadLevel(dec(20), r)).toBe('MODERATE');
    expect(loadLevel(dec(30), r)).toBe('ELEVATED');
    expect(loadLevel(dec(40), r)).toBe('ELEVATED');
    expect(loadLevel(dec('40.01'), r)).toBe('HIGH');
    expect(loadLevel(null, r)).toBeNull();
    expect(percentOf(600000, 3400000)?.toFixed(2)).toBe('17.65');
    expect(percentOf(600000, 0)).toBeNull();
    expect(loadText(600000, 3400000, percentOf(600000, 3400000))).toBe(
      '$ 600.000 ÷ $ 3.400.000 = 17,65 %',
    );
    expect(
      engineCode(() => checkLoadRanges({ low: 30, moderate: 20, high: 40 })),
    ).toBe('INVALID_INPUT');
    expect(
      engineCode(() => checkLoadRanges({ low: 20, moderate: 30, high: 120 })),
    ).toBe('INVALID_INPUT');
  });

  it('uso de las tarjetas: cerca del límite, pasada y sin cupo', () => {
    const u = cardUsage(
      [
        { key: 'a', name: 'A', owed: 850000, limit: 1000000 },
        { key: 'b', name: 'B', owed: 1200000, limit: 1000000 },
        { key: 'c', name: 'C', owed: 100000, limit: 2000000 },
        { key: 'd', name: 'D', owed: 50000, limit: null },
      ],
      80,
    );
    expect(u.cards.map((c) => [c.key, c.status, c.pct])).toEqual([
      ['a', 'NEAR', '85.00'],
      ['b', 'OVER', '120.00'],
      ['c', 'OK', '5.00'],
      ['d', 'NO_LIMIT', null],
    ]);
    expect(u.cards[1]).toMatchObject({ available: '0.00', over: '200000.00' });
    expect(u.total).toMatchObject({
      owed: '2150000.00',
      limit: '4000000.00',
      pct: '53.75',
      status: 'OK',
    });
    expect(u).toMatchObject({ near: 1, over: 1, withoutLimit: 1 });
  });

  it('lo de cada mes: quincenas, primas y la familia aparte', () => {
    const f = flowsByMonth(
      [
        {
          kind: 'INCOME',
          amount: 1700000,
          rule: {
            frequency: 'SEMIMONTHLY',
            startDate: '2027-01-15',
            dayOfMonth: 15,
            secondDay: 30,
          },
        },
        {
          kind: 'EXTRA_INCOME',
          amount: 850000,
          rule: { frequency: 'YEARLY', startDate: '2027-06-30' },
        },
        {
          kind: 'FAMILY',
          amount: 200000,
          rule: { frequency: 'MONTHLY', startDate: '2027-01-01' },
          skip: ['2027-02-01'],
        },
      ],
      ['2027-01', '2027-02', '2027-06'],
    );
    expect(f['2027-01']).toMatchObject({
      INCOME: '3400000.00',
      EXTRA_INCOME: '0.00',
      FAMILY: '200000.00',
    });
    expect(f['2027-02']).toMatchObject({
      INCOME: '3400000.00',
      FAMILY: '0.00',
    });
    expect(f['2027-06'].EXTRA_INCOME).toBe('850000.00');

    const d = debtByMonth(
      [
        { date: '2027-01-05', required: 400000, payment: 500000 },
        { date: '2027-01-15', required: 200000, payment: 200000 },
        { date: '2027-01-20', required: 300000, payment: 300000, family: true },
        { date: '2027-02-05', required: 400000, payment: 400000 },
      ],
      ['2027-01', '2027-02'],
    );
    expect(d['2027-01']).toEqual({
      required: '600000.00',
      planned: '700000.00',
      family: '300000.00',
    });
    const s = loadSeries(
      ['2027-01', '2027-02'],
      { '2027-01': 3400000, '2027-02': 3400000 },
      d,
      DEFAULT_LOAD_RANGES,
    );
    expect(s.map((p) => [p.load, p.budgeted, p.level])).toEqual([
      ['17.65', '20.59', 'LOW'],
      ['11.76', '11.76', 'LOW'],
    ]);
    expect(firstMonthAtLoad(s, 15)).toBe('2027-02');
    expect(firstMonthAtLoad(s, 5)).toBeNull();
  });
});

describe('capacidad de endeudamiento', () => {
  it('el ejemplo: 3.400.000 × 35 % − 600.000 = 590.000', () => {
    const c = debtCapacity({
      income: 3400000,
      payments: 600000,
      essential: 1500000,
      family: 200000,
      minSavings: 300000,
      reserve: 100000,
      limitPct: 35,
    });
    expect(c.byLoad).toEqual({ limit: '1190000.00', margin: '590000.00' });
    expect(c.byCashflow.margin).toBe('700000.00');
    expect(c.margin).toBe('590000.00');
    expect(c.binding).toBe('LOAD');
    expect(c.steps[0]).toBe(
      'Por carga: $ 3.400.000 × 35% − $ 600.000 de cuotas = $ 590.000.',
    );
    expect(c.warnings.at(-1)).toContain(
      'no es un puntaje ni una probabilidad de aprobación',
    );
  });

  it('el flujo de caja manda cuando es más estrecho; sin margen da cero', () => {
    const broke = {
      income: 2000000,
      payments: 900000,
      essential: 1500000,
      family: 0,
      minSavings: 0,
      reserve: 0,
      limitPct: 35,
    };
    const tight = debtCapacity({
      income: 3400000,
      payments: 600000,
      essential: 2300000,
      family: 200000,
      minSavings: 0,
      reserve: 100000,
      limitPct: 35,
    });
    expect(tight).toMatchObject({ margin: '200000.00', binding: 'CASHFLOW' });
    const none = debtCapacity(broke);
    expect(none.margin).toBe('0.00');
    expect(none.byCashflow.margin).toBe('-400000.00');
    expect(none.warnings[0]).toContain('te faltan $ 400.000 al mes');
    expect(engineCode(() => debtCapacity({ ...broke, limitPct: 0 }))).toBe(
      'INVALID_INPUT',
    );
    expect(engineCode(() => debtCapacity({ ...broke, family: -1 }))).toBe(
      'INVALID_INPUT',
    );
  });

  it('cuánto crédito se paga con una cuota', () => {
    expect(loanForPayment(590000, '0.02', 24)).toBe(
      annuityPrincipal(dec(590000), dec('0.02'), 24)
        .toDecimalPlaces(2)
        .toFixed(2),
    );
    expect(loanForPayment(600000, 0, 12)).toBe('7200000.00');
    expect(engineCode(() => loanForPayment(1, '0.02', 0))).toBe(
      'INVALID_INPUT',
    );
  });
});

describe('metas', () => {
  const today = '2027-01-01';
  const saving = {
    id: 'g1',
    name: 'Viaje',
    kind: 'SAVINGS' as const,
    priority: 1,
    target: 6000000,
    current: 1500000,
    start: 0,
    startedOn: '2026-07-01',
    targetDate: '2027-10-01',
  };

  it('ahorro: lo que falta, lo que hay que aportar y cuándo llegas', () => {
    const on = goalProgress({ ...saving, monthly: 500000 }, today);
    expect(on).toMatchObject({
      pct: '25.00',
      remaining: '4500000.00',
      monthsLeft: 9,
      neededMonthly: '500000.00',
      estimatedDate: '2027-10-01',
      status: 'ON_TRACK',
    });
    expect(on.texts[0]).toContain('$ 500.000 al mes');
    const behind = goalProgress({ ...saving, monthly: 400000 }, today);
    expect(behind).toMatchObject({
      estimatedDate: '2028-01-01',
      status: 'BEHIND',
    });
    const noPlan = goalProgress({ ...saving, targetDate: null }, today);
    expect(noPlan).toMatchObject({
      status: 'NO_PLAN',
      neededMonthly: null,
      estimatedDate: null,
    });
    expect(goalProgress({ ...saving, current: 6000000 }, today).status).toBe(
      'DONE',
    );
    expect(
      goalProgress({ ...saving, targetDate: '2026-12-01' }, today).status,
    ).toBe('LATE');
  });

  it('adelantado o atrasado frente a la línea recta desde que la creaste', () => {
    // Del 1 de julio de 2026 al 1 de octubre de 2027 son 457 días; al 1 de enero de 2027 van 184.
    const g = goalProgress({ ...saving, monthly: 500000 }, today);
    const expected = dec(6000000).times(184).div(457).toDecimalPlaces(2);
    expect(g.expectedNow).toBe(expected.toFixed(2));
    expect(g.deviation).toBe(dec(1500000).minus(expected).toFixed(2));
  });

  it('salir de deudas y bajar la carga', () => {
    const payoff = goalProgress(
      {
        id: 'g2',
        name: 'Sin deudas',
        kind: 'DEBT_PAYOFF',
        priority: 2,
        target: 10000000,
        current: 4000000,
        startedOn: '2026-07-01',
        targetDate: '2027-12-31',
        projectedDate: '2028-03-05',
      },
      today,
    );
    expect(payoff).toMatchObject({
      pct: '40.00',
      remaining: '6000000.00',
      status: 'BEHIND',
    });
    expect(payoff.texts[0]).toContain('5 de marzo de 2028');
    const load = goalProgress(
      {
        id: 'g3',
        name: 'Carga al 30 %',
        kind: 'DEBT_LOAD',
        priority: 3,
        target: 30,
        current: 35,
        start: 45,
        startedOn: '2026-07-01',
        projectedDate: '2027-08-01',
      },
      today,
    );
    expect(load).toMatchObject({
      pct: '66.67',
      status: 'ON_TRACK',
      estimatedDate: '2027-08-01',
    });
    expect(
      goalProgress(
        {
          id: 'g4',
          name: 'x',
          kind: 'DEBT_LOAD',
          priority: 3,
          target: 30,
          current: 25,
          startedOn: today,
        },
        today,
      ).status,
    ).toBe('DONE');
    expect(
      engineCode(() => goalProgress({ ...saving, target: 0 }, today)),
    ).toBe('MISSING_DATA');
  });

  it('conflictos: más de lo que sobra, la misma cuenta y fechas que no llegan', () => {
    const c = goalConflicts(
      [
        {
          id: 'a',
          name: 'Fondo',
          kind: 'EMERGENCY_FUND',
          priority: 1,
          monthly: 500000,
          status: 'ON_TRACK',
          accountId: 'x',
          usesAccount: true,
        },
        {
          id: 'b',
          name: 'Moto',
          kind: 'PURCHASE',
          priority: 2,
          neededMonthly: 300000,
          status: 'BEHIND',
          accountId: 'x',
          usesAccount: true,
        },
        {
          id: 'c',
          name: 'Listo',
          kind: 'SAVINGS',
          priority: 1,
          monthly: 900000,
          status: 'DONE',
        },
      ],
      600000,
    );
    expect(c.covered).toEqual(['a']);
    expect(c.uncovered).toEqual(['b']);
    expect(c.conflicts.map((x) => x.kind)).toEqual([
      'MONEY',
      'ACCOUNT',
      'DATE',
    ]);
    expect(c.conflicts[0].text).toBe(
      'Tus metas piden $ 800.000 al mes y te sobran $ 600.000: alcanza para «Fondo», no para «Moto».',
    );
    expect(goalConflicts([], null)).toEqual({
      conflicts: [],
      covered: [],
      uncovered: [],
    });
  });
});

describe('escenarios (nunca tocan lo real)', () => {
  const loan: DebtSpec = {
    key: 'credit:x',
    name: 'Crédito X',
    balance: '3000000',
    monthlyRate: '0.02',
    dues: [],
    firstPaymentDate: '2027-01-10',
    paymentDay: 10,
    steps: [
      { kind: 'RECURRING', amount: '300000', startDate: '2027-01-01' },
      {
        kind: 'RECURRING',
        amount: '50000',
        startDate: '2027-06-01',
        endDate: '2027-12-31',
      },
    ],
  };
  const ctx = { today: '2027-01-01', until: '2027-12-31' };

  it('abono, pago mensual y liquidar sobre copias', () => {
    const a = applyScenario(
      [loan],
      [
        {
          kind: 'EXTRA_PAYMENT',
          debtKey: 'credit:x',
          amount: 1000000,
          date: '2027-02-01',
        },
        {
          kind: 'MONTHLY_PAYMENT',
          debtKey: 'credit:x',
          amount: 400000,
          date: '2027-03-01',
        },
      ],
      ctx,
    );
    const steps = a.specs[0].steps;
    expect(steps).toEqual([
      {
        kind: 'RECURRING',
        amount: '300000',
        startDate: '2027-01-01',
        endDate: '2027-02-28',
      },
      {
        kind: 'ONE_TIME',
        amount: '1000000.00',
        startDate: '2027-02-01',
        label: 'Abono de $ 1.000.000 (simulado)',
      },
      {
        kind: 'RECURRING',
        amount: '400000.00',
        startDate: '2027-03-01',
        endDate: null,
        label: 'Pago mensual (simulado)',
      },
    ]);
    // Lo real no cambia.
    expect(loan.steps).toHaveLength(2);
    expect(loan.steps[0].endDate).toBeUndefined();
    const before = projectDebt(loan);
    const after = projectDebt(a.specs[0]);
    expect(dec(after.totalInterest).lt(before.totalInterest)).toBe(true);
    const payoff = applyScenario(
      [loan],
      [{ kind: 'PAYOFF', debtKey: 'credit:x', date: '2027-04-01' }],
      ctx,
    );
    expect(projectDebt(payoff.specs[0]).payoffDate).toBe('2027-04-10');
  });

  it('cambio de tasa y refinanciar con la tasa E.A.', () => {
    expect(monthlyFromEa('0.2925').toDecimalPlaces(6).toFixed(6)).toBe(
      '0.021612',
    );
    const a = applyScenario(
      [loan],
      [
        {
          kind: 'REFINANCE',
          debtKey: 'credit:x',
          date: '2027-03-01',
          eaRate: '0.12',
          termMonths: 36,
        },
      ],
      ctx,
    );
    expect(a.specs[0].repricing).toMatchObject({
      from: '2027-03-01',
      termMonths: 36,
    });
    expect(
      dec(a.specs[0].repricing!.monthlyRate).toDecimalPlaces(6).toFixed(6),
    ).toBe('0.009489');
    const r = applyScenario(
      [loan],
      [
        {
          kind: 'RATE_CHANGE',
          debtKey: 'credit:x',
          date: '2027-03-01',
          eaRate: '0.2',
        },
      ],
      ctx,
    );
    expect(r.specs[0].repricing?.termMonths).toBeNull();
  });

  it('una deuda nueva, ingresos y gastos', () => {
    const a = applyScenario(
      [loan],
      [
        {
          kind: 'NEW_DEBT',
          name: 'Moto',
          amount: 8000000,
          date: '2027-04-15',
          eaRate: '0.25',
          termMonths: 48,
        },
        {
          kind: 'INCOME_ONCE',
          name: 'Prima',
          amount: 1700000,
          date: '2027-06-30',
        },
        {
          kind: 'EXPENSE_MONTHLY',
          name: 'Gasolina',
          amount: 250000,
          date: '2027-05-01',
          endDate: '2027-08-31',
        },
      ],
      ctx,
    );
    expect(a.newDebts).toEqual(['new:0']);
    const moto = a.specs[1];
    expect(moto).toMatchObject({
      key: 'new:0',
      name: 'Moto',
      balance: '8000000.00',
      duesCloseDebt: true,
    });
    expect(moto.dues).toHaveLength(48);
    expect(projectDebt(moto).payoffDate).toBe(addMonthsKey('2027-04-15', 47));
    expect(a.cash.map((e) => [e.date, e.amount, e.line])).toEqual([
      ['2027-06-30', '1700000.00', 'EXTRA_INCOME'],
      ['2027-05-01', '-250000.00', 'FIXED'],
      ['2027-06-01', '-250000.00', 'FIXED'],
      ['2027-07-01', '-250000.00', 'FIXED'],
      ['2027-08-01', '-250000.00', 'FIXED'],
    ]);
  });

  it('una deuda que ya no está se ignora con una nota; lo inválido se rechaza', () => {
    const a = applyScenario(
      [loan],
      [
        {
          kind: 'EXTRA_PAYMENT',
          debtKey: 'credit:borrada',
          amount: 1000,
          date: '2027-02-01',
          name: 'Prima',
        },
      ],
      ctx,
    );
    expect(a.notes[0]).toContain('«Prima»');
    expect(a.specs[0].steps).toHaveLength(2);
    expect(
      engineCode(() =>
        applyScenario(
          [loan],
          [
            {
              kind: 'EXTRA_PAYMENT',
              debtKey: 'credit:x',
              amount: 0,
              date: '2027-02-01',
            },
          ],
          ctx,
        ),
      ),
    ).toBe('INVALID_INPUT');
    expect(
      engineCode(() =>
        applyScenario(
          [loan],
          [{ kind: 'EXTRA_PAYMENT', debtKey: 'credit:x', amount: 10 }],
          ctx,
        ),
      ),
    ).toBe('MISSING_DATA');
    expect(
      engineCode(() =>
        applyScenario(
          [loan],
          [
            {
              kind: 'REFINANCE',
              debtKey: 'credit:x',
              date: '2027-02-01',
              eaRate: '0.2',
            },
          ],
          ctx,
        ),
      ),
    ).toBe('INVALID_INPUT');
    expect(
      engineCode(() =>
        applyScenario(
          [loan],
          [
            {
              kind: 'NEW_DEBT',
              amount: 10,
              date: '2027-02-01',
              eaRate: '20',
              termMonths: 12,
            },
          ],
          ctx,
        ),
      ),
    ).toBe('RATE_OUT_OF_RANGE');
    expect(
      engineCode(() =>
        applyScenario(
          [loan],
          [
            {
              kind: 'INCOME_MONTHLY',
              amount: 10,
              date: '2027-02-01',
              endDate: '2027-01-01',
            },
          ],
          ctx,
        ),
      ),
    ).toBe('DATE_ORDER');
    expect(
      engineCode(() =>
        applyScenario([loan], [{ kind: 'PAYOFF', date: '2027-02-01' }], ctx),
      ),
    ).toBe('MISSING_DATA');
  });
});
