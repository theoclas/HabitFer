import {
  buildCashflow,
  cashRows,
  fortnightTable,
  payDayFor,
  projectDebt,
  type CashEvent,
  type DebtSpec,
} from '.';

/** El día en que se paga una tarjeta, lo que ya se le pagó y el mes por quincenas. Números genéricos: nada de los datos
 * reales de nadie. */

const card = (over: Partial<DebtSpec> = {}): DebtSpec => ({
  key: 'card:a',
  name: 'Tarjeta',
  balance: 1_000_000,
  monthlyRate: '0.02',
  dues: [],
  duesCloseDebt: false,
  firstPaymentDate: '2027-04-04',
  paymentDay: 4,
  defaultPayment: 200_000,
  revolving: true,
  steps: [],
  today: '2027-03-06',
  ...over,
});
const big = {
  kind: 'RECURRING' as const,
  amount: 600_000,
  startDate: '2027-03-17',
  repetitions: 1,
  dayOfMonth: 17,
};
const paid = (amount: number, early = 0) => ({
  amount,
  early,
  since: '2027-03-15',
});

describe('payDayFor', () => {
  it('es el último día así antes de la fecha límite, también en meses cortos y al cambiar de año', () => {
    expect(payDayFor('2027-04-04', 17)).toBe('2027-03-17');
    expect(payDayFor('2027-04-20', 17)).toBe('2027-04-17');
    expect(payDayFor('2027-01-04', 17)).toBe('2026-12-17');
    expect(payDayFor('2027-03-04', 31)).toBe('2027-02-28');
    expect(payDayFor('2027-04-04', 4)).toBe('2027-04-04');
  });
});

describe('El día en que se paga', () => {
  it('la plata sale ese día, una sola vez, y el resto sigue como siempre', () => {
    const p = projectDebt(card({ steps: [big] }));
    expect(p.rows[0]).toMatchObject({
      date: '2027-04-04',
      payment: '600000.00',
      cash: [{ date: '2027-03-17', amount: '600000.00', oneTime: '0.00' }],
    });
    expect(p.rows[1]).toMatchObject({
      date: '2027-05-04',
      payment: '200000.00',
    });
    expect(p.rows[1].cash).toBeUndefined();
  });

  it('no cambia lo que cuesta la deuda: solo el día', () => {
    const own = projectDebt(card({ steps: [big] }));
    const due = projectDebt(
      card({
        steps: [{ ...big, dayOfMonth: null, startDate: '2027-04-01' }],
      }),
    );
    expect(own.rows.map((r) => [r.payment, r.interest, r.closing])).toEqual(
      due.rows.map((r) => [r.payment, r.interest, r.closing]),
    );
  });

  it('un día que ya pasó y no se ha pagado cuenta hoy', () => {
    const p = projectDebt(card({ steps: [big], today: '2027-03-20' }));
    expect(p.rows[0].cash?.[0].date).toBe('2027-03-20');
  });

  it('un abono único sale en su día y lo de siempre en la fecha límite', () => {
    const p = projectDebt(
      card({
        steps: [{ kind: 'ONE_TIME', amount: 300_000, startDate: '2027-03-25' }],
      }),
    );
    expect(p.rows[0].payment).toBe('500000.00');
    expect(p.rows[0].cash).toEqual([
      { date: '2027-03-25', amount: '300000.00', oneTime: '300000.00' },
      { date: '2027-04-04', amount: '200000.00', oneTime: '0.00' },
    ]);
  });

  it('las partes suman siempre el pago', () => {
    for (const steps of [
      [big],
      [
        big,
        { kind: 'ONE_TIME' as const, amount: 50_000, startDate: '2027-03-25' },
      ],
      [{ ...big, amount: 5_000_000 }],
      [{ kind: 'PAYOFF' as const, startDate: '2027-03-20' }],
    ])
      for (const r of projectDebt(card({ steps })).rows) {
        const parts = cashRows([r]);
        const sum = (k: 'payment' | 'required' | 'planned') =>
          parts.reduce((s, c) => s + Number(c[k]), 0);
        expect(sum('payment')).toBeCloseTo(Number(r.payment), 2);
        expect(sum('required')).toBeCloseTo(Number(r.required), 2);
        expect(sum('planned')).toBeCloseTo(Number(r.planned), 2);
      }
  });

  it('un día fuera de 1 a 31 no se acepta', () => {
    expect(() =>
      projectDebt(card({ steps: [{ ...big, dayOfMonth: 32 }] })),
    ).toThrow('El día en que pagas va de 1 a 31.');
  });
});

describe('Lo que ya se le pagó a la tarjeta', () => {
  it('no se planea dos veces', () => {
    const p = projectDebt(card({ alreadyPaid: paid(200_000) }));
    expect(p.rows[0].payment).toBe('0.00');
    expect(p.rows[1].payment).toBe('200000.00');
  });

  it('si pagaste una parte, queda el resto', () => {
    const p = projectDebt(card({ alreadyPaid: paid(150_000) }));
    expect(p.rows[0].payment).toBe('50000.00');
  });

  it('con día propio también cuenta lo pagado antes del corte', () => {
    const own = { ...big, dayOfMonth: 10, startDate: '2027-03-10' };
    const p = projectDebt(
      card({
        steps: [own],
        alreadyPaid: paid(0, 600_000),
        today: '2027-03-12',
      }),
    );
    expect(p.rows[0].payment).toBe('0.00');
    // Sin día propio, lo de antes del corte no es de este pago.
    expect(
      projectDebt(card({ alreadyPaid: paid(0, 600_000) })).rows[0].payment,
    ).toBe('200000.00');
  });

  it('un abono único que ya hiciste no se come el pago de siempre', () => {
    const p = projectDebt(
      card({
        steps: [{ kind: 'ONE_TIME', amount: 300_000, startDate: '2027-03-20' }],
        alreadyPaid: paid(300_000),
        today: '2027-03-22',
      }),
    );
    expect(p.rows[0].payment).toBe('200000.00');
  });
});

describe('El mes por quincenas', () => {
  const line = (key: string, group: 'INCOME' | 'DEBT' | 'FIXED' | 'OTHER') => ({
    key,
    name: key,
    group,
  });
  const events: CashEvent[] = [
    {
      date: '2027-03-02',
      amount: -100_000,
      kind: 'INSTALLMENT',
      label: 'Pago',
      projected: false,
      line: line('credit:a', 'DEBT'),
    },
    {
      date: '2027-03-15',
      amount: 1_000_000,
      kind: 'INCOME',
      label: 'Salario',
      projected: true,
      line: line('sueldo', 'INCOME'),
    },
    {
      date: '2027-03-18',
      amount: -100_000,
      kind: 'INSTALLMENT',
      label: 'Cuota',
      projected: true,
      line: line('credit:a', 'DEBT'),
    },
    {
      date: '2027-03-20',
      amount: -50_000,
      kind: 'EXPENSE',
      label: 'Luz',
      projected: true,
      line: line('luz', 'FIXED'),
    },
    {
      date: '2027-03-30',
      amount: 1_000_000,
      kind: 'INCOME',
      label: 'Salario',
      projected: true,
      line: line('sueldo', 'INCOME'),
    },
    {
      date: '2027-03-15',
      amount: 0,
      kind: 'CARD_CUTOFF',
      label: 'Corte',
      projected: true,
    },
    {
      date: '2027-03-06',
      amount: 0,
      kind: 'INCOME',
      label: 'Extra',
      projected: true,
      expected: '70000.00',
      line: line('extra', 'INCOME'),
    },
  ];
  const flow = buildCashflow({
    from: '2027-03-01',
    to: '2027-03-31',
    today: '2027-03-06',
    opening: 500_000,
    events,
  });
  const t = fortnightTable(flow, '2027-03-06');

  it('una fila por cosa y una columna por quincena', () => {
    expect(t.rows.map((r) => r.key)).toEqual([
      'extra',
      'sueldo',
      'credit:a',
      'luz',
    ]);
    const debt = t.rows[2];
    expect(debt.cells.map((c) => c?.status)).toEqual(['PAID', 'PENDING']);
    expect(debt.total).toBe('200000.00');
    expect(t.rows[3].cells[0]).toBeNull();
    // Un ingreso sin confirmar se ve, pero no suma.
    expect(t.rows[0].cells[0]).toMatchObject({
      status: 'UNCONFIRMED',
      amount: '0.00',
      expected: '70000.00',
    });
  });

  it('los totales son los del calendario y las filas los suman', () => {
    expect(
      t.columns.map((c) => [c.opening, c.income, c.expense, c.closing]),
    ).toEqual([
      ['500000.00', '1000000.00', '100000.00', '1400000.00'],
      ['1400000.00', '1000000.00', '150000.00', '2250000.00'],
    ]);
    t.columns.forEach((c, i) => {
      const sum = (income: boolean) =>
        t.rows
          .filter((r) => (r.group === 'INCOME') === income)
          .reduce((s, r) => s + Number(r.cells[i]?.amount ?? 0), 0);
      expect(sum(true)).toBe(Number(c.income));
      expect(sum(false)).toBe(Number(c.expense));
      expect(Number(c.expenseDone) + Number(c.expensePending)).toBe(
        Number(c.expense),
      );
    });
    expect(t.columns[0]).toMatchObject({
      current: true,
      past: false,
      expenseDone: '100000.00',
      lowest: { date: '2027-03-02', balance: '400000.00' },
    });
  });
});
