import {
  budgetVsActual,
  buildCashflow,
  buildSchedule,
  checkFxRate,
  currentCycles,
  cutoffOnOrAfter,
  cutoffOnOrBefore,
  cyclesFrom,
  dec,
  dueDateForCutoff,
  EngineError,
  fxScenarios,
  isOccurrenceDue,
  monthBudget,
  monthRange,
  nextOccurrence,
  occurrencesBetween,
  pickRate,
  projectDebt,
  projectPlans,
  purchaseSchedule,
  purchaseStateAt,
  quincenaKey,
  shiftWeekend,
  timesPerMonth,
  toBase,
  transferFxRate,
  type DebtSpec,
  type FxRateRow,
  type RecurrenceRule,
} from './index';

const dues = (rule: RecurrenceRule, from: string, to: string) =>
  occurrencesBetween(rule, from, to).map((o) => o.dueDate);

function engineCode(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (e) {
    return e instanceof EngineError ? e.code : 'OTHER';
  }
}

describe('fijos: fechas que se repiten', () => {
  it('mensual el 31: en los meses cortos cae el último día', () => {
    const rule: RecurrenceRule = {
      frequency: 'MONTHLY',
      startDate: '2027-01-31',
      dayOfMonth: 31,
    };
    expect(dues(rule, '2027-01-01', '2027-04-30')).toEqual([
      '2027-01-31',
      '2027-02-28',
      '2027-03-31',
      '2027-04-30',
    ]);
  });

  it('la quincena: el 15 y el 30 (en febrero, el 28)', () => {
    const rule: RecurrenceRule = {
      frequency: 'SEMIMONTHLY',
      startDate: '2027-01-01',
      dayOfMonth: 15,
      secondDay: 30,
    };
    expect(dues(rule, '2027-02-01', '2027-03-31')).toEqual([
      '2027-02-15',
      '2027-02-28',
      '2027-03-15',
      '2027-03-30',
    ]);
    expect(
      dues({ ...rule, startDate: '2027-01-20' }, '2027-01-01', '2027-01-31'),
    ).toEqual(['2027-01-30']);
    expect(isOccurrenceDue(rule, '2027-02-28')).toBe(true);
    expect(isOccurrenceDue(rule, '2027-02-27')).toBe(false);
  });

  it('semanal, cada 14 días, anual (la prima) y una sola vez', () => {
    expect(
      dues(
        { frequency: 'WEEKLY', startDate: '2027-01-04' },
        '2027-01-01',
        '2027-01-31',
      ),
    ).toEqual(['2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25']);
    expect(
      dues(
        { frequency: 'BIWEEKLY', startDate: '2027-01-08' },
        '2027-01-01',
        '2027-02-28',
      ),
    ).toEqual(['2027-01-08', '2027-01-22', '2027-02-05', '2027-02-19']);
    expect(
      dues(
        {
          frequency: 'YEARLY',
          startDate: '2027-01-01',
          month: 6,
          dayOfMonth: 30,
        },
        '2027-01-01',
        '2028-12-31',
      ),
    ).toEqual(['2027-06-30', '2028-06-30']);
    expect(
      dues(
        { frequency: 'ONCE', startDate: '2027-02-10' },
        '2027-01-01',
        '2027-12-31',
      ),
    ).toEqual(['2027-02-10']);
  });

  it('respeta la fecha final y cada cuántos meses', () => {
    const rule: RecurrenceRule = {
      frequency: 'MONTHLY',
      startDate: '2027-01-05',
      endDate: '2027-03-05',
    };
    expect(dues(rule, '2027-01-01', '2027-12-31')).toEqual([
      '2027-01-05',
      '2027-02-05',
      '2027-03-05',
    ]);
    expect(
      dues(
        { frequency: 'MONTHLY', startDate: '2027-01-10', intervalCount: 3 },
        '2027-01-01',
        '2027-12-31',
      ),
    ).toEqual(['2027-01-10', '2027-04-10', '2027-07-10', '2027-10-10']);
  });

  it('cada cierto número de días se cuenta desde el inicio, aunque cambien los meses y el año', () => {
    const rule: RecurrenceRule = {
      frequency: 'DAYS',
      startDate: '2027-01-10',
      intervalCount: 40,
    };
    expect(dues(rule, '2027-01-01', '2027-06-30')).toEqual([
      '2027-01-10',
      '2027-02-19',
      '2027-03-31',
      '2027-05-10',
      '2027-06-19',
    ]);
    // Un mes entero sin que toque, y mirando desde lejos del inicio.
    expect(dues(rule, '2027-04-01', '2027-04-30')).toEqual([]);
    expect(nextOccurrence(rule, '2027-04-01')?.dueDate).toBe('2027-05-10');
    expect(isOccurrenceDue(rule, '2027-05-10')).toBe(true);
    expect(isOccurrenceDue(rule, '2027-05-11')).toBe(false);
    // Todos los días, muchos años después: no se corta.
    expect(
      dues(
        { frequency: 'DAYS', startDate: '2020-01-01' },
        '2030-03-01',
        '2030-03-03',
      ),
    ).toEqual(['2030-03-01', '2030-03-02', '2030-03-03']);
    expect(
      dues({ ...rule, endDate: '2027-03-01' }, '2027-01-01', '2027-12-31'),
    ).toEqual(['2027-01-10', '2027-02-19']);
  });

  it('el tope de «cada cuánto» es 365 en días y 24 en meses o años', () => {
    const en = (frequency: 'DAYS' | 'MONTHLY', intervalCount: number) => () =>
      dues(
        { frequency, startDate: '2027-01-10', intervalCount },
        '2027-01-01',
        '2027-01-31',
      );
    expect(en('DAYS', 365)).not.toThrow();
    expect(en('DAYS', 366)).toThrow('El número de días va de 1 a 365.');
    expect(en('DAYS', 0)).toThrow();
    expect(en('MONTHLY', 24)).not.toThrow();
    expect(en('MONTHLY', 25)).toThrow('Cada cuánto se repite va de 1 a 24.');
  });

  it('si cae en fin de semana se corre al viernes o al lunes, y la llave sigue siendo el día que le tocaba', () => {
    // El 30 de enero de 2027 es sábado.
    expect(shiftWeekend('2027-01-30', 'BEFORE')).toBe('2027-01-29');
    expect(shiftWeekend('2027-01-30', 'AFTER')).toBe('2027-02-01');
    expect(shiftWeekend('2027-01-31', 'BEFORE')).toBe('2027-01-29');
    expect(shiftWeekend('2027-01-27', 'AFTER')).toBe('2027-01-27');
    const rule: RecurrenceRule = {
      frequency: 'MONTHLY',
      startDate: '2027-01-30',
      dayOfMonth: 30,
      weekendShift: 'AFTER',
    };
    expect(occurrencesBetween(rule, '2027-02-01', '2027-02-28')).toEqual([
      { dueDate: '2027-01-30', date: '2027-02-01' },
    ]);
    expect(occurrencesBetween(rule, '2027-03-01', '2027-03-31')).toEqual([
      { dueDate: '2027-02-28', date: '2027-03-01' },
      { dueDate: '2027-03-30', date: '2027-03-30' },
    ]);
    expect(nextOccurrence(rule, '2027-03-02')).toEqual({
      dueDate: '2027-03-30',
      date: '2027-03-30',
    });
  });

  it('veces por mes para el presupuesto', () => {
    expect(timesPerMonth({ frequency: 'SEMIMONTHLY' })).toBe(2);
    expect(timesPerMonth({ frequency: 'WEEKLY' })).toBeCloseTo(4.3333, 3);
    expect(timesPerMonth({ frequency: 'YEARLY' })).toBeCloseTo(1 / 12, 6);
    expect(timesPerMonth({ frequency: 'MONTHLY', intervalCount: 2 })).toBe(0.5);
    expect(timesPerMonth({ frequency: 'ONCE' })).toBe(0);
    expect(timesPerMonth({ frequency: 'DAYS', intervalCount: 40 })).toBeCloseTo(
      0.7604,
      4,
    );
  });

  it('rechaza datos que no tienen sentido', () => {
    expect(
      engineCode(() =>
        occurrencesBetween(
          {
            frequency: 'MONTHLY',
            startDate: '2027-02-01',
            endDate: '2027-01-01',
          },
          '2027-01-01',
          '2027-12-31',
        ),
      ),
    ).toBe('DATE_ORDER');
    expect(
      engineCode(() =>
        occurrencesBetween(
          { frequency: 'MONTHLY', startDate: '2027-02-01', dayOfMonth: 32 },
          '2027-01-01',
          '2027-12-31',
        ),
      ),
    ).toBe('INVALID_INPUT');
  });
});

describe('tarjetas: corte y fecha límite', () => {
  it('una compra del día del corte entra en ese extracto; la del día siguiente, en el próximo', () => {
    expect(cutoffOnOrAfter('2026-12-10', 15)).toBe('2026-12-15');
    expect(cutoffOnOrAfter('2026-12-15', 15)).toBe('2026-12-15');
    expect(cutoffOnOrAfter('2026-12-16', 15)).toBe('2027-01-15');
    expect(cutoffOnOrBefore('2027-02-10', 30)).toBe('2027-01-30');
  });

  it('la fecha límite es el primer día de pago después del corte', () => {
    expect(dueDateForCutoff('2026-12-15', 2)).toBe('2027-01-02');
    expect(dueDateForCutoff('2027-01-05', 25)).toBe('2027-01-25');
    expect(dueDateForCutoff('2027-01-25', 25)).toBe('2027-02-25');
    expect(cutoffOnOrAfter('2027-02-10', 30)).toBe('2027-02-28');
    expect(dueDateForCutoff('2027-02-28', 15)).toBe('2027-03-15');
  });

  it('los ciclos siguen el día de corte aunque un mes sea corto', () => {
    expect(cyclesFrom('2026-12-01', 31, 20, 3)).toEqual([
      { cutoff: '2026-12-31', due: '2027-01-20' },
      { cutoff: '2027-01-31', due: '2027-02-20' },
      { cutoff: '2027-02-28', due: '2027-03-20' },
    ]);
    expect(currentCycles('2026-12-19', 15, 2)).toEqual({
      last: { cutoff: '2026-12-15', due: '2027-01-02' },
      next: { cutoff: '2027-01-15', due: '2027-02-02' },
    });
  });
});

describe('tarjetas: compras diferidas', () => {
  const base = {
    amount: '1200000',
    date: '2026-12-10',
    installments: 12,
    hasInterest: true,
    monthlyRate: '0.02',
    statementDay: 15,
    dueDay: 2,
  };

  it('capital fijo a 12 cuotas: la misma parte de capital y los intereses del saldo', () => {
    const plan = purchaseSchedule(base);
    expect(plan.rows).toHaveLength(12);
    expect(plan.rows[0]).toMatchObject({
      seq: 1,
      cutoff: '2026-12-15',
      due: '2027-01-02',
    });
    expect(plan.rows.every((r) => r.principal === '100000.00')).toBe(true);
    expect(plan.rows[0].interest).toBe('24000.00');
    expect(plan.rows[11].interest).toBe('2000.00');
    expect(plan.rows[11].closingBalance).toBe('0.00');
    expect(plan.totalInterest).toBe('156000.00');
    expect(plan.rateUnknown).toBe(false);
  });

  it('cuota fija: todas iguales y el saldo cierra en cero', () => {
    const plan = purchaseSchedule({ ...base, system: 'FRENCH' });
    const payments = new Set(plan.rows.slice(0, -1).map((r) => r.payment));
    expect(payments.size).toBe(1);
    expect(plan.rows[11].closingBalance).toBe('0.00');
    const paid = plan.rows.reduce((s, r) => s.plus(r.payment), dec(0));
    expect(paid.minus(1200000).toFixed(2)).toBe(plan.totalInterest);
  });

  it('a una cuota o sin intereses no se cobran intereses', () => {
    const one = purchaseSchedule({ ...base, installments: 1 });
    expect(one.rows).toHaveLength(1);
    expect(one.rows[0]).toMatchObject({
      interest: '0.00',
      payment: '1200000.00',
      due: '2027-01-02',
    });
    const free = purchaseSchedule({
      ...base,
      installments: 3,
      hasInterest: false,
    });
    expect(free.rows.map((r) => r.payment)).toEqual([
      '400000.00',
      '400000.00',
      '400000.00',
    ]);
  });

  it('sin tasa conocida: solo capital y un aviso, nunca una tasa inventada', () => {
    const plan = purchaseSchedule({
      ...base,
      installments: 6,
      monthlyRate: null,
    });
    expect(plan.rateUnknown).toBe(true);
    expect(plan.messages.some((m) => m.code === 'RATE_UNKNOWN')).toBe(true);
    expect(plan.rows.every((r) => r.interest === '0.00')).toBe(true);
  });

  it('anotada a mitad de camino: sigue desde el capital del extracto', () => {
    const plan = purchaseSchedule({
      ...base,
      paidInstallmentsDeclared: 4,
      balanceDate: '2027-04-20',
      balanceDeclared: '800000',
    });
    expect(plan.firstSeq).toBe(5);
    expect(plan.rows).toHaveLength(8);
    expect(plan.rows[0]).toMatchObject({
      seq: 5,
      cutoff: '2027-05-15',
      due: '2027-06-02',
      principal: '100000.00',
    });
    expect(plan.rows[0].interest).toBe('16000.00');
  });

  it('cómo va: las cuotas con fecha límite pasada se dan por pagadas', () => {
    const state = purchaseStateAt(purchaseSchedule(base), '2027-03-10');
    expect(state).toMatchObject({
      paidCount: 3,
      billedCount: 3,
      outstanding: '900000.00',
      remaining: 9,
      done: false,
    });
    expect(state.next?.due).toBe('2027-04-02');
  });

  it('sin días de la tarjeta usa la primera fecha de la compra; sin ninguna, pide el dato', () => {
    const plan = purchaseSchedule({
      ...base,
      installments: 3,
      statementDay: null,
      dueDay: null,
      firstDueDate: '2027-01-05',
    });
    expect(plan.rows.map((r) => [r.cutoff, r.due])).toEqual([
      [null, '2027-01-05'],
      [null, '2027-02-05'],
      [null, '2027-03-05'],
    ]);
    expect(
      engineCode(() =>
        purchaseSchedule({ ...base, statementDay: null, dueDay: null }),
      ),
    ).toBe('MISSING_DATA');
    expect(
      engineCode(() =>
        purchaseSchedule({
          ...base,
          paidInstallmentsDeclared: 2,
          balanceDate: '2027-02-20',
          balanceDeclared: '1300000',
        }),
      ),
    ).toBe('INCONSISTENT');
  });
});

describe('monedas', () => {
  const rows: FxRateRow[] = [
    { currency: 'USD', date: '2026-12-01', rate: '4000', source: 'TRM' },
    { currency: 'USD', date: '2026-12-10', rate: '3960', source: 'TRM' },
    { currency: 'USD', date: '2026-12-10', rate: '3950', source: 'MANUAL' },
    { currency: 'USD', date: '2026-11-01', rate: '4100', source: 'BUDGET' },
  ];

  it('la tasa vigente en una fecha: la más reciente en esa fecha o antes; el mismo día gana la tuya', () => {
    expect(pickRate(rows, 'USD', 'REFERENCE', '2026-12-05')).toMatchObject({
      rate: '4000',
      approximate: false,
    });
    expect(pickRate(rows, 'USD', 'REFERENCE', '2026-12-10')).toMatchObject({
      rate: '3950',
      source: 'MANUAL',
    });
    expect(pickRate(rows, 'USD', 'REFERENCE')).toMatchObject({ rate: '3950' });
    expect(pickRate(rows, 'USD', 'REFERENCE', '2026-11-15')).toMatchObject({
      rate: '4000',
      approximate: true,
    });
    expect(pickRate(rows, 'USD', 'BUDGET')).toMatchObject({
      rate: '4100',
      source: 'BUDGET',
    });
    expect(pickRate(rows.slice(0, 3), 'USD', 'BUDGET')).toMatchObject({
      rate: '3950',
    });
    expect(pickRate(rows, 'EUR', 'REFERENCE')).toBeNull();
    expect(pickRate(rows, 'COP', 'REFERENCE')).toMatchObject({ rate: '1' });
  });

  it('el mismo día manda la última guardada, sea la escrita o la TRM', () => {
    const at = (manual: number, trm: number): FxRateRow[] => [
      {
        currency: 'USD',
        date: '2026-12-10',
        rate: '3950',
        source: 'MANUAL',
        updatedAt: manual,
      },
      {
        currency: 'USD',
        date: '2026-12-10',
        rate: '3960',
        source: 'TRM',
        updatedAt: trm,
      },
    ];
    expect(pickRate(at(1, 2), 'USD', 'REFERENCE')).toMatchObject({
      source: 'TRM',
    });
    expect(pickRate(at(2, 1), 'USD', 'REFERENCE')).toMatchObject({
      source: 'MANUAL',
    });
    expect(pickRate(at(1, 1), 'USD', 'REFERENCE')).toMatchObject({
      source: 'MANUAL',
    });
  });

  it('convierte a pesos y saca la tasa real de una transferencia', () => {
    expect(toBase('870', 'USD', '3476')?.toFixed(2)).toBe('3024120.00');
    expect(toBase('5000', 'COP', null)?.toFixed(2)).toBe('5000.00');
    expect(toBase('1', 'USD', null)).toBeNull();
    expect(transferFxRate('COP', '3476000', 'USD', '1000')?.toFixed()).toBe(
      '3476',
    );
    expect(transferFxRate('USD', '100', 'COP', '400000')?.toFixed()).toBe(
      '4000',
    );
    expect(transferFxRate('USD', '100', 'EUR', '92')).toBeNull();
  });

  it('escenarios: el primero es la base de comparación', () => {
    const s = fxScenarios({
      amount: '870',
      currency: 'USD',
      reference: '4000',
      budget: '4100',
    });
    expect(s[0]).toMatchObject({
      label: 'Tu presupuesto',
      base: '3567000.00',
      difference: '0.00',
    });
    expect(s[1]).toMatchObject({
      rate: '4000',
      base: '3480000.00',
      difference: '-87000.00',
    });
    expect(s.map((x) => x.rate)).toEqual([
      '4100',
      '4000',
      '3600',
      '3800',
      '4200',
      '4400',
    ]);
    expect(
      engineCode(() => fxScenarios({ amount: '870', currency: 'USD' })),
    ).toBe('MISSING_DATA');
    expect(
      engineCode(() =>
        fxScenarios({ amount: '870', currency: 'COP', reference: '4000' }),
      ),
    ).toBe('INVALID_INPUT');
  });

  it('una tasa con un cero de menos o de más se rechaza', () => {
    expect(engineCode(() => checkFxRate('4'))).toBe('RATE_OUT_OF_RANGE');
    expect(engineCode(() => checkFxRate('4000000'))).toBe('RATE_OUT_OF_RANGE');
    expect(engineCode(() => checkFxRate('4000'))).toBeNull();
  });

  it('presupuesto contra realidad de los pagos en dólares', () => {
    expect(
      budgetVsActual(
        [
          { date: '2026-11-02', foreignAmount: '100', baseAmount: '410000' },
          { date: '2026-12-02', foreignAmount: '100', baseAmount: '395000' },
        ],
        '4000',
      ),
    ).toEqual({
      foreign: '200.00',
      budgeted: '800000.00',
      actual: '805000.00',
      difference: '5000.00',
      averageRate: '4025.00',
    });
  });
});

describe('flujo de caja día por día', () => {
  it('suma lo real y lo proyectado, agrupa por quincena y encuentra el punto más bajo', () => {
    const flow = buildCashflow({
      from: '2027-01-14',
      to: '2027-01-17',
      today: '2027-01-15',
      opening: '100000',
      events: [
        {
          date: '2027-01-14',
          amount: '50000',
          kind: 'INCOME',
          label: 'Venta',
          projected: false,
        },
        {
          date: '2027-01-15',
          amount: '-200000',
          kind: 'EXPENSE',
          label: 'Arriendo',
          projected: true,
        },
        {
          date: '2027-01-16',
          amount: '0',
          kind: 'CARD_CUTOFF',
          label: 'Corte',
          projected: true,
        },
        {
          date: '2027-01-17',
          amount: '300000',
          kind: 'INCOME',
          label: 'Quincena',
          projected: true,
        },
        {
          date: '2027-02-01',
          amount: '999999',
          kind: 'INCOME',
          label: 'Fuera',
          projected: true,
        },
      ],
    });
    expect(flow.days.map((d) => d.closing)).toEqual([
      '150000.00',
      '-50000.00',
      '-50000.00',
      '250000.00',
    ]);
    expect(flow.days.map((d) => d.projected)).toEqual([
      false,
      true,
      true,
      true,
    ]);
    expect(flow.negativeDays).toEqual(['2027-01-15', '2027-01-16']);
    expect(flow.lowest).toEqual({ date: '2027-01-15', balance: '-50000.00' });
    expect(flow).toMatchObject({
      income: '350000.00',
      expense: '200000.00',
      closing: '250000.00',
    });
    expect(flow.quincenas).toEqual([
      {
        key: '2027-01-Q1',
        from: '2027-01-14',
        to: '2027-01-15',
        income: '50000.00',
        expense: '200000.00',
        net: '-150000.00',
        closing: '-50000.00',
        lowest: '-50000.00',
      },
      {
        key: '2027-01-Q2',
        from: '2027-01-16',
        to: '2027-01-17',
        income: '300000.00',
        expense: '0.00',
        net: '300000.00',
        closing: '250000.00',
        lowest: '-50000.00',
      },
    ]);
    expect(flow.days[2].events[0]).toMatchObject({
      kind: 'CARD_CUTOFF',
      amount: '0.00',
    });
    expect(quincenaKey('2027-02-28')).toBe('2027-02-Q2');
  });

  it('muestra hasta 93 días de una vez', () => {
    expect(
      engineCode(() =>
        buildCashflow({
          from: '2027-01-01',
          to: '2027-04-05',
          today: '2027-01-01',
          opening: 0,
          events: [],
        }),
      ),
    ).toBe('INVALID_INPUT');
  });
});

describe('planes de pago (solo proyección)', () => {
  const debt = (over: Partial<DebtSpec>): DebtSpec => ({
    key: 'card:a',
    name: 'Tarjeta A',
    balance: '1000000',
    monthlyRate: '0',
    dues: [],
    firstPaymentDate: '2027-01-05',
    paymentDay: 5,
    steps: [],
    ...over,
  });

  it('un valor fijo cada mes, sin intereses', () => {
    const p = projectDebt(
      debt({
        steps: [
          { kind: 'RECURRING', amount: '250000', startDate: '2027-01-05' },
        ],
      }),
    );
    expect(p.rows).toHaveLength(4);
    expect(p.payoffDate).toBe('2027-04-05');
    expect(p.totalInterest).toBe('0.00');
    expect(p.freed).toEqual({
      from: '2027-05-05',
      monthly: '250000.00',
      kind: 'BUDGET',
      redirectedTo: null,
    });
  });

  it('con intereses: saldo × tasa cada mes y el último pago es lo que falte', () => {
    const p = projectDebt(
      debt({
        monthlyRate: '0.02',
        steps: [
          { kind: 'RECURRING', amount: '300000', startDate: '2027-01-01' },
        ],
      }),
    );
    expect(p.rows.map((r) => [r.interest, r.payment, r.closing])).toEqual([
      ['20000.00', '300000.00', '720000.00'],
      ['14400.00', '300000.00', '434400.00'],
      ['8688.00', '300000.00', '143088.00'],
      ['2861.76', '145949.76', '0.00'],
    ]);
    expect(p).toMatchObject({
      payoffDate: '2027-04-05',
      totalInterest: '45949.76',
      lastPayment: '145949.76',
    });
    expect(p.rows[3].leftover).toBe('154050.24');
  });

  it('pagar 400.000 por 6 meses y después nada: avisa que el plan se queda corto', () => {
    const p = projectDebt(
      debt({
        balance: '3000000',
        monthlyRate: '0.02',
        steps: [
          {
            kind: 'RECURRING',
            amount: '400000',
            startDate: '2027-01-05',
            repetitions: 6,
          },
        ],
      }),
    );
    // A mano: b = b + redondeo(b × 2 %) − 400.000, seis veces.
    let b = dec(3000000);
    for (let k = 0; k < 6; k++)
      b = b.plus(b.times('0.02').toDecimalPlaces(2)).minus(400000);
    expect(p.rows).toHaveLength(6);
    expect(p.rows[5].closing).toBe(b.toFixed(2));
    expect(p.rows[5].closing).toBe('855238.88');
    expect(p.payoffDate).toBeNull();
    expect(p.messages.some((m) => m.code === 'PLAN_SHORT')).toBe(true);
  });

  it('sin plan, un crédito se proyecta igual que su tabla (intereses de cada cuota)', () => {
    const sched = buildSchedule({
      system: 'GERMAN',
      principal: '1000000',
      rate: { percent: 2, kind: 'EM' },
      firstDueDate: '2027-01-10',
      periods: 4,
    });
    const contract = sched.rows.map((r) => ({
      date: r.date,
      amount: r.payment,
      interest: r.interest,
    }));
    const spec = debt({
      key: 'credit:x',
      monthlyRate: '0.02',
      dues: contract,
      duesCloseDebt: true,
      firstPaymentDate: '2027-01-10',
      paymentDay: 10,
    });
    const p = projectDebt(spec);
    expect(p.rows.map((r) => r.payment)).toEqual([
      '270000.00',
      '265000.00',
      '260000.00',
      '255000.00',
    ]);
    expect(p).toMatchObject({
      payoffDate: '2027-04-10',
      totalInterest: '50000.00',
    });

    // Pagando 400.000: desde el primer pago de más, los intereses salen del saldo.
    const q = projectDebt({
      ...spec,
      steps: [{ kind: 'RECURRING', amount: '400000', startDate: '2027-01-01' }],
    });
    expect(
      q.rows.map((r) => [r.interest, r.required, r.payment, r.closing]),
    ).toEqual([
      ['20000.00', '270000.00', '400000.00', '620000.00'],
      ['12400.00', '265000.00', '400000.00', '232400.00'],
      ['4648.00', '237048.00', '237048.00', '0.00'],
    ]);
    expect(q).toMatchObject({
      payoffDate: '2027-03-10',
      totalInterest: '37048.00',
    });
  });

  it('nunca paga menos que el contrato: lo avisa y cuenta la cuota', () => {
    const p = projectDebt(
      debt({
        key: 'credit:s',
        monthlyRate: null,
        noRateInfo: true,
        balance: '300000',
        dues: [
          { date: '2027-01-10', amount: '100000' },
          { date: '2027-02-10', amount: '100000' },
          { date: '2027-03-10', amount: '100000' },
        ],
        duesCloseDebt: true,
        firstPaymentDate: '2027-01-10',
        paymentDay: 10,
        steps: [
          { kind: 'RECURRING', amount: '50000', startDate: '2027-01-01' },
        ],
      }),
    );
    expect(p.rows.map((r) => r.payment)).toEqual([
      '100000.00',
      '100000.00',
      '100000.00',
    ]);
    expect(p.messages.some((m) => m.code === 'PLAN_BELOW_CONTRACT')).toBe(true);
    expect(p.messages.some((m) => m.code === 'RATE_UNKNOWN')).toBe(false);
  });

  it('un plan con solo un abono paga la cuota del contrato los demás meses, sin aviso', () => {
    const p = projectDebt(
      debt({
        key: 'credit:a',
        monthlyRate: null,
        noRateInfo: true,
        balance: '300000',
        dues: [
          { date: '2027-01-10', amount: '100000' },
          { date: '2027-02-10', amount: '100000' },
          { date: '2027-03-10', amount: '100000' },
        ],
        duesCloseDebt: true,
        firstPaymentDate: '2027-01-10',
        paymentDay: 10,
        steps: [{ kind: 'ONE_TIME', amount: '50000', startDate: '2027-02-01' }],
      }),
    );
    expect(p.rows.map((r) => r.payment)).toEqual([
      '100000.00',
      '150000.00',
      '50000.00',
    ]);
    expect(p.messages.some((m) => m.code === 'PLAN_BELOW_CONTRACT')).toBe(
      false,
    );
  });

  it('en una tarjeta sin pago planeado, el pago del plan es el pago del mes (cubre el mínimo)', () => {
    const p = projectDebt(
      debt({
        key: 'card:usd',
        monthlyRate: null,
        noRateInfo: true,
        balance: '870',
        dues: [{ date: '2027-01-05', amount: '50' }],
        firstPaymentDate: '2027-01-05',
        paymentDay: 5,
        steps: [{ kind: 'ONE_TIME', amount: '500', startDate: '2027-01-01' }],
      }),
    );
    expect(p.rows[0].payment).toBe('500.00');
    expect(p.rows[0].closing).toBe('370.00');
    expect(p.payoffDate).toBeNull();
    expect(p.messages.some((m) => m.code === 'PLAN_SHORT')).toBe(true);
    expect(p.messages.some((m) => m.code === 'PLAN_BELOW_CONTRACT')).toBe(
      false,
    );
  });

  it('un abono en una fecha cuenta en el pago siguiente; liquidar paga todo lo que falte', () => {
    const steps = [
      { kind: 'RECURRING' as const, amount: '100000', startDate: '2027-01-05' },
    ];
    const p = projectDebt(
      debt({
        steps: [
          ...steps,
          {
            kind: 'ONE_TIME',
            amount: '500000',
            startDate: '2027-02-20',
            label: 'Prima',
          },
        ],
      }),
    );
    expect(p.rows.map((r) => r.payment)).toEqual([
      '100000.00',
      '100000.00',
      '600000.00',
      '100000.00',
      '100000.00',
    ]);
    expect(p.rows[2].notes).toEqual(['Prima']);
    expect(p.payoffDate).toBe('2027-05-05');

    const q = projectDebt(
      debt({ steps: [...steps, { kind: 'PAYOFF', startDate: '2027-03-01' }] }),
    );
    expect(q.rows.map((r) => r.payment)).toEqual([
      '100000.00',
      '100000.00',
      '800000.00',
    ]);
    expect(q.rows[2].notes).toEqual(['Liquidar', 'Queda en cero']);
  });

  it('al terminar una deuda, lo que pagaba pasa a la otra', () => {
    const a = debt({
      key: 'credit:a',
      name: 'Crédito A',
      balance: '300000',
      steps: [{ kind: 'RECURRING', amount: '100000', startDate: '2027-01-05' }],
    });
    const b = debt({
      key: 'card:b',
      name: 'Tarjeta B',
      firstPaymentDate: '2027-01-10',
      paymentDay: 10,
      steps: [
        { kind: 'RECURRING', amount: '50000', startDate: '2027-01-01' },
        { kind: 'ROLLOVER', afterDebt: 'credit:a' },
      ],
    });
    const all = projectPlans([a, b]);
    const pb = all.debts[1];
    expect(pb.rows.map((r) => r.payment)).toEqual([
      '50000.00',
      '50000.00',
      '150000.00',
      '150000.00',
      '150000.00',
      '150000.00',
      '150000.00',
      '150000.00',
    ]);
    expect(pb.rows[2].notes).toEqual(['Llega lo de «Crédito A»: $ 100.000']);
    expect(all.debtFreeDate).toBe('2027-08-10');
    expect(all.timeline.map((t) => [t.key, t.payoffDate])).toEqual([
      ['credit:a', '2027-03-05'],
      ['card:b', '2027-08-10'],
    ]);
  });

  it('si la otra deuda no termina, la plata no llega y lo dice', () => {
    const a = debt({ key: 'credit:a', name: 'Crédito A' });
    const b = debt({
      key: 'card:b',
      steps: [{ kind: 'ROLLOVER', afterDebt: 'credit:a' }],
    });
    const all = projectPlans([a, b]);
    expect(all.debtFreeDate).toBeNull();
    expect(all.debts[0].messages.some((m) => m.code === 'PLAN_SHORT')).toBe(
      true,
    );
    expect(
      all.debts[1].messages.some((m) => m.code === 'ROLLOVER_UNRESOLVED'),
    ).toBe(true);
  });

  it('avisa si la deuda no baja o si no se sabe la tasa', () => {
    const grow = projectDebt(
      debt({
        monthlyRate: '0.05',
        steps: [
          { kind: 'RECURRING', amount: '40000', startDate: '2027-01-01' },
        ],
      }),
    );
    expect(grow.messages.some((m) => m.code === 'NEVER_AMORTIZES')).toBe(true);
    expect(grow.payoffDate).toBeNull();
    const unknown = projectDebt(
      debt({
        monthlyRate: null,
        steps: [
          { kind: 'RECURRING', amount: '100000', startDate: '2027-01-01' },
        ],
      }),
    );
    expect(unknown.rateUnknown).toBe(true);
    expect(unknown.messages.some((m) => m.code === 'RATE_UNKNOWN')).toBe(true);
  });

  it('«N veces» cuenta un pago por mes desde la fecha; los abonos que ya pasaron no se cuentan', () => {
    const p = projectDebt(
      debt({
        firstPaymentDate: '2027-02-05',
        steps: [
          {
            kind: 'RECURRING',
            amount: '100000',
            startDate: '2027-01-20',
            repetitions: 3,
          },
        ],
      }),
    );
    expect(p.rows.map((r) => r.date)).toEqual([
      '2027-02-05',
      '2027-03-05',
      '2027-04-05',
    ]);
    expect(p.totalPaid).toBe('300000.00');
    expect(p.messages.some((m) => m.code === 'PLAN_SHORT')).toBe(true);

    const q = projectDebt(
      debt({
        today: '2026-12-19',
        steps: [
          { kind: 'RECURRING', amount: '500000', startDate: '2027-01-01' },
          { kind: 'ONE_TIME', amount: '300000', startDate: '2026-12-01' },
        ],
      }),
    );
    expect(q.rows[0].payment).toBe('500000.00');
    expect(q.messages.some((m) => m.code === 'DERIVED_VALUE')).toBe(true);
  });

  it('sin plan ni pago mensual no inventa un pago', () => {
    const p = projectDebt(debt({}));
    expect(p.rows).toHaveLength(0);
    expect(p.messages.map((m) => m.code)).toContain('PLAN_SHORT');
  });
});

describe('presupuesto del mes', () => {
  const month = { frequency: 'MONTHLY' as const, startDate: '2027-01-01' };
  const lines = [
    {
      name: 'Quincena',
      kind: 'INCOME' as const,
      amount: '1000000',
      rule: {
        frequency: 'SEMIMONTHLY' as const,
        startDate: '2027-01-01',
        dayOfMonth: 15,
        secondDay: 30,
      },
    },
    {
      name: 'Prima',
      kind: 'INCOME' as const,
      amount: '900000',
      rule: {
        frequency: 'YEARLY' as const,
        startDate: '2027-01-01',
        month: 6,
        dayOfMonth: 30,
      },
    },
    {
      name: 'Arriendo',
      kind: 'EXPENSE' as const,
      amount: '600000',
      rule: month,
    },
    { name: 'Ahorro', kind: 'SAVINGS' as const, amount: '200000', rule: month },
    {
      name: 'Crédito',
      kind: 'DEBT' as const,
      amount: '250000',
      dates: [{ date: '2027-01-10' }, { date: '2027-02-10', amount: '260000' }],
    },
    {
      name: 'Tarjeta',
      kind: 'DEBT' as const,
      amount: '300000',
      rule: month,
      card: true,
    },
  ];

  it('lo que entra menos fijos, ahorro y deudas; y cuánto quedaría sin las tarjetas', () => {
    const jan = monthBudget(lines, '2027-01');
    expect(jan).toMatchObject({
      income: '2000000.00',
      expense: '600000.00',
      savings: '200000.00',
      debt: '550000.00',
      debtCards: '300000.00',
      available: '650000.00',
      availableWithoutCards: '950000.00',
    });
    expect(jan.lines.find((l) => l.name === 'Quincena')).toMatchObject({
      times: 2,
      total: '2000000.00',
      dates: ['2027-01-15', '2027-01-30'],
    });
    expect(jan.lines.some((l) => l.name === 'Prima')).toBe(false);
    expect(monthBudget(lines, '2027-02').debt).toBe('560000.00');
    // En junio llega la prima y el crédito ya no tiene cuotas.
    expect(monthBudget(lines, '2027-06').available).toBe('1800000.00');
  });

  it('el mes debe ser AAAA-MM', () => {
    expect(monthRange('2027-02')).toEqual({
      from: '2027-02-01',
      to: '2027-02-28',
    });
    expect(engineCode(() => monthRange('2027-13'))).toBe('INVALID_DATE');
  });
});
