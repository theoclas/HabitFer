import {
  buildBalance,
  type BalanceInput,
  type BalanceTx,
  type CashParts,
} from './fernance-balance.utils';
import {
  buildCashflow,
  cashFree,
  plannedParts,
  restParts,
  type PlannedMonth,
} from './fernance-cashflow.utils';
import { percentShares } from './fernance-credit-overview.utils';
import { dec } from './engine';

/** Flujo de caja del tablero de créditos. Números genéricos: nada de los datos reales de nadie. */

const TODAY = '2026-12-19';
const tx = (
  id: string,
  type: BalanceTx['type'],
  dateKey: string,
  amount: number,
  accountId: string,
  extra: Partial<BalanceTx> = {},
): BalanceTx => ({
  id,
  type,
  dateKey,
  amount,
  accountId,
  toAccountId: null,
  toAmount: null,
  categoryId: null,
  merchant: null,
  note: null,
  recurringId: null,
  createdAt: `${dateKey}T12:00:00.000Z`,
  ...extra,
});
const account = (id: string, kind: 'CASH' | 'CARD' | 'SAVINGS') =>
  [id, { id, name: id, currency: 'COP', kind }] as const;

const monthly = (day: number) => ({
  frequency: 'MONTHLY' as const,
  startDate: '2026-12-01',
  dayOfMonth: day,
  intervalCount: 1,
});

function input(over: Partial<BalanceInput> = {}): BalanceInput {
  return {
    range: { from: '2026-12-01', to: '2026-12-31' },
    today: TODAY,
    scope: new Set(['aho', 'nequi']),
    currency: 'COP',
    mixed: false,
    accounts: new Map([
      account('aho', 'CASH'),
      account('nequi', 'CASH'),
      account('tc', 'CARD'),
      account('cdt', 'SAVINGS'),
    ]),
    categories: new Map([
      [
        'c-int',
        {
          id: 'c-int',
          name: 'Intereses y mora',
          icon: null,
          parentId: null,
          systemKey: 'bancos-intereses',
        },
      ],
    ]),
    opening: new Map(),
    toView: (v) => v,
    balanceToView: (v) => v,
    transactions: [
      tx('nov', 'INCOME', '2026-11-05', 3_000_000, 'aho'),
      tx('nov-g', 'EXPENSE', '2026-11-08', 700_000, 'aho'),
      tx('s', 'INCOME', '2026-12-05', 4_000_000, 'aho'),
      tx('prima', 'INCOME', '2026-12-10', 1_000_000, 'aho', {
        extraordinary: true,
      }),
      tx('mercado', 'EXPENSE', '2026-12-06', 300_000, 'nequi'),
      // Comprar con la tarjeta no saca plata; pagarla, sí.
      tx('compra', 'EXPENSE', '2026-12-07', 250_000, 'tc'),
      tx('pago-tc', 'TRANSFER', '2026-12-12', 200_000, 'aho', {
        toAccountId: 'tc',
      }),
      tx('entre', 'TRANSFER', '2026-12-13', 90_000, 'aho', {
        toAccountId: 'nequi',
      }),
      tx('cdt', 'TRANSFER', '2026-12-14', 500_000, 'aho', {
        toAccountId: 'cdt',
      }),
      tx('mora', 'EXPENSE', '2026-12-15', 10_000, 'aho', {
        categoryId: 'c-int',
      }),
      tx('luz', 'EXPENSE', '2026-12-16', 120_000, 'aho', {
        recurringId: 'r-luz',
      }),
    ],
    debtPayments: [
      {
        id: 'p1',
        kind: 'payment',
        creditId: 'c1',
        creditName: 'Préstamo',
        dateKey: '2026-12-15',
        amount: 600_000,
        accountId: 'aho',
        parts: { capital: 520_000, costs: 80_000 },
        extra: 150_000,
        createdAt: null,
      },
      {
        id: 'p2',
        kind: 'installment',
        creditId: 'c2',
        creditName: 'De mamá',
        dateKey: '2026-12-15',
        amount: 100_000,
        accountId: 'aho',
        parts: null,
        helping: true,
        createdAt: null,
      },
    ],
    pendingInstallments: [
      {
        id: 'i1',
        creditId: 'c1',
        creditName: 'Préstamo',
        dueKey: '2026-12-28',
        amount: 450_000,
        covered: 0,
        accountId: 'aho',
        parts: null,
      },
    ],
    recurrings: [
      {
        id: 'r-luz',
        name: 'Luz',
        type: 'EXPENSE',
        accountId: 'aho',
        toAccountId: null,
        amount: 120_000,
        categoryId: null,
        estimated: true,
        paused: false,
        rule: monthly(16),
        done: new Set(['2026-12-16']),
      },
      {
        id: 'r-quincena',
        name: 'Quincena',
        type: 'INCOME',
        accountId: 'aho',
        toAccountId: null,
        amount: 900_000,
        categoryId: null,
        estimated: false,
        paused: false,
        rule: monthly(30),
        done: new Set(),
      },
      {
        id: 'r-ahorro',
        name: 'Ahorro',
        type: 'TRANSFER',
        accountId: 'aho',
        toAccountId: 'cdt',
        amount: 50_000,
        categoryId: null,
        estimated: false,
        paused: false,
        rule: monthly(30),
        done: new Set(),
      },
    ],
    cashflow: true,
    ...over,
  };
}

const outOf = (p: CashParts) =>
  p.personal + p.responsibilities + p.installments + p.extraPayments;

describe('lo real del flujo de caja', () => {
  const b = buildBalance(input());
  const dec26 = b.cashflow!.months.at(-1)!;

  it('separa cada cosa una sola vez', () => {
    expect(dec26).toEqual({
      month: '2026-12',
      count: 10,
      income: 4_000_000,
      extraIncome: 1_000_000,
      fromSavings: 0,
      personal: 300_000,
      // La luz y lo que ayudaste a pagar.
      responsibilities: 220_000,
      // 450.000 de la cuota, 200.000 a la tarjeta y 10.000 de mora.
      installments: 660_000,
      extraPayments: 150_000,
      savings: 500_000,
    });
    expect(cashFree(dec26)).toBe(3_170_000);
  });

  it('cuadra con el Balance: lo mismo que salió, más lo pagado a la tarjeta', () => {
    const month = b.months.at(-1)!;
    expect(dec26.income + dec26.extraIncome).toBe(month.income);
    expect(outOf(dec26)).toBe(month.outflow + 200_000);
    // Con todas las cuentas, el Balance cuenta la compra el día que se hizo, no el pago.
    const all = buildBalance(
      input({ scope: new Set(['aho', 'nequi', 'tc', 'cdt']), cashflow: false }),
    );
    expect(all.months.at(-1)!.outflow).toBe(outOf(dec26) - 200_000 + 250_000);
  });

  it('lo que falta del mes no trae las cuotas (salen de tus planes)', () => {
    expect(b.cashflow!.expected).toMatchObject({
      income: 900_000,
      savings: 50_000,
      installments: 0,
      extraPayments: 0,
    });
  });

  it('sacar de un CDT no es un ingreso', () => {
    const r = buildBalance(
      input({
        debtPayments: [],
        transactions: [
          tx('vuelve', 'TRANSFER', '2026-12-03', 800_000, 'cdt', {
            toAccountId: 'aho',
          }),
        ],
      }),
    ).cashflow!.months.at(-1)!;
    expect(r).toMatchObject({ income: 0, savings: 0, fromSavings: 800_000 });
  });

  it('el Balance de siempre no cambia', () => {
    expect(buildBalance(input({ cashflow: false }))).not.toHaveProperty(
      'cashflow',
    );
  });
});

const plan = (over: Partial<PlannedMonth> = {}): PlannedMonth => ({
  month: '2027-01',
  income: '4000000.00',
  extraIncome: '0.00',
  fixed: '900000.00',
  family: '100000.00',
  variable: '600000.00',
  savings: '200000.00',
  planned: '1000000.00',
  additional: '250000.00',
  oneTime: '300000.00',
  cardAdditional: '0',
  cardOneTime: '0',
  ...over,
});

describe('los meses juntos', () => {
  const b = buildBalance(input());
  const rest = {
    expected: b.cashflow!.expected,
    pendingFixed: '80000.00',
    variableLeft: '240000.00',
    debtLeft: '500000.00',
    debtRequiredLeft: '450000.00',
    helpingLeft: '0',
  };
  const months = buildCashflow({
    thisMonth: '2026-12',
    real: b.cashflow!.months,
    rest,
    next: [plan(), plan({ month: '2027-02', income: '0.00' })],
  });

  it('reales, el de hoy y los que siguen, sin meses vacíos al principio', () => {
    expect(months.map((m) => [m.month, m.kind])).toEqual([
      ['2026-11', 'REAL'],
      ['2026-12', 'CURRENT'],
      ['2027-01', 'PROJECTED'],
      ['2027-02', 'PROJECTED'],
    ]);
    expect(months[0].free).toBe(2_300_000);
  });

  it('el mes de hoy es lo real más lo que falta, parte por parte', () => {
    const m = months[1];
    for (const k of Object.keys(m.total) as (keyof CashParts)[])
      expect(m.total[k]).toBe(m.real![k] + m.projected![k]);
    expect(m.projected).toMatchObject({
      income: 900_000,
      personal: 240_000,
      responsibilities: 80_000,
      installments: 450_000,
      extraPayments: 50_000,
      savings: 50_000,
    });
    expect(m.free).toBe(3_170_000 + 900_000 - 870_000);
  });

  it('un mes que viene suma lo de Planear', () => {
    expect(months[2].total).toMatchObject({
      personal: 600_000,
      responsibilities: 1_000_000,
      installments: 750_000,
      extraPayments: 550_000,
      savings: 200_000,
    });
    // 4.000.000 − 600.000 − 1.000.000 − 1.000.000 − 300.000 − 200.000
    expect(months[2].free).toBe(900_000);
  });

  it('lo de las tarjetas va con las cuotas, igual que en los meses reales', () => {
    expect(
      plannedParts(plan({ cardAdditional: '150000', cardOneTime: '100000' })),
    ).toMatchObject({ installments: 1_000_000, extraPayments: 300_000 });
  });

  it('sin tu ingreso no inventa el dinero libre', () => {
    expect(months[3].free).toBeNull();
  });

  it('nunca saca valores negativos de una parte', () => {
    expect(
      plannedParts(plan({ planned: '100000.00', additional: '250000.00' })),
    ).toMatchObject({ installments: 0, extraPayments: 400_000 });
    expect(
      restParts({ ...rest, variableLeft: '-5', debtLeft: '100' }),
    ).toMatchObject({ personal: 0, installments: 100, extraPayments: 0 });
  });
});

describe('los porcentajes de la dona', () => {
  it('siempre suman 100', () => {
    const cases = [[1, 1, 1], [5_000_000, 3, 1], [7], [333, 333, 334, 1000]];
    for (const c of cases) {
      const s = percentShares(c.map((v) => dec(v)));
      expect(s.reduce((a, v) => a.plus(v), dec(0)).toNumber()).toBe(100);
    }
    expect(percentShares([dec(1), dec(1), dec(1)])).toEqual([33.4, 33.3, 33.3]);
    expect(percentShares([dec(0)])).toEqual([0]);
    expect(percentShares([])).toEqual([]);
  });
});
