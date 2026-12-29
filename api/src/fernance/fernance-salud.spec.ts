import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { DebtSpec } from './engine';
import { FernanceForecastService } from './fernance-forecast.service';
import { FernanceFxService } from './fernance-fx.service';
import { isExtraMovement, isExtraRecurring } from './fernance-income.utils';
import type { DebtMeta } from './fernance-plans.service';
import { splitVariable } from './fernance-variable.utils';

/**
 * Salud financiera (API): el mes de hoy y los que siguen, ingresos extraordinarios, deudas compartidas, gastos del día a
 * día y umbrales. Números genéricos: nada de los datos reales de nadie. Hoy es el 16 de enero de 2027.
 */
const D = (key: string) => new Date(`${key}T00:00:00Z`);
const money = (n: number) => new Prisma.Decimal(n);

type Row = Record<string, unknown>;
const ACCOUNTS = [
  { id: 'ahorros', name: 'Ahorros', kind: 'SAVINGS' },
  { id: 'cdt', name: 'CDT', kind: 'INVESTMENT' },
  { id: 'visa', name: 'Visa', kind: 'CREDIT_CARD' },
].map((a) => ({
  ...a,
  userId: 'u1',
  type: 'PERSONAL',
  currency: 'COP',
  archivedAt: null,
  createdAt: D('2026-01-01'),
}));

const recurring = (over: Row) => ({
  id: String(over.name),
  userId: 'u1',
  type: 'EXPENSE',
  amount: money(100_000),
  estimated: false,
  family: false,
  extraordinary: null,
  accountId: 'ahorros',
  toAccountId: null,
  categoryId: null,
  category: null,
  frequency: 'MONTHLY',
  intervalCount: 1,
  dayOfMonth: 1,
  secondDay: null,
  month: null,
  startDate: D('2027-01-01'),
  endDate: null,
  weekendShift: 'NONE',
  note: null,
  archivedAt: null,
  createdAt: D('2027-01-01'),
  updatedAt: D('2027-01-01'),
  occurrences: [],
  ...over,
  account: ACCOUNTS[0],
  toAccount: null,
});

const tx = (over: Row) => ({
  id: 't',
  userId: 'u1',
  type: 'EXPENSE',
  amount: money(50_000),
  date: D('2027-01-10'),
  accountId: 'ahorros',
  categoryId: null,
  category: null,
  extraordinary: null,
  ...over,
});

const debt = (over: Partial<DebtSpec> & { key: string }): DebtSpec => ({
  name: over.key,
  balance: '3000000',
  monthlyRate: '0',
  dues: [
    { date: '2027-01-25', amount: '400000' },
    { date: '2027-02-25', amount: '400000' },
    { date: '2027-03-25', amount: '2200000' },
  ],
  duesCloseDebt: true,
  firstPaymentDate: '2027-01-25',
  paymentDay: 25,
  steps: [],
  today: '2027-01-16',
  ...over,
});
const meta = (key: string, over: Partial<DebtMeta> = {}): DebtMeta => ({
  key,
  kind: 'credit',
  id: key.split(':')[1],
  name: key,
  currency: 'COP',
  accountId: 'ahorros',
  fromAccountId: 'ahorros',
  ownership: 'OWN',
  sharePct: null,
  balance: 3_000_000,
  rateLabel: null,
  plannedPayment: null,
  plan: null,
  ...over,
});

function setup(o: {
  recurrings?: unknown[];
  month?: unknown[];
  history?: unknown[];
  confirmed?: unknown[];
  specs?: DebtSpec[];
  metas?: DebtMeta[];
  settings?: Row;
  payments?: unknown[];
  direct?: unknown[];
  contract?: Map<string, unknown>;
}) {
  const wheres: { userId?: string }[] = [];
  const upserts: Row[] = [];
  const prisma = {
    financeAccount: { findMany: jest.fn(async () => ACCOUNTS) },
    financePlanningSettings: {
      findUnique: jest.fn(async () => ({
        userId: 'u1',
        variableMonthly: money(620_000),
        updatedAt: D('2027-01-01'),
        ...o.settings,
      })),
      upsert: jest.fn(async (a: { create: Row }) => {
        upserts.push(a.create);
        return { ...a.create, updatedAt: D('2027-01-16') };
      }),
    },
    creditPayment: {
      findMany: jest.fn(async (a: { where: { userId?: string } }) => {
        wheres.push(a.where);
        return o.payments ?? [];
      }),
    },
    creditInstallment: {
      findMany: jest.fn(
        async (a: { where: { credit: { userId?: string } } }) => {
          wheres.push(a.where.credit);
          return o.direct ?? [];
        },
      ),
    },
    financeTransaction: {
      findFirst: jest.fn(async () => ({ date: D('2026-10-01') })),
      findMany: jest.fn(
        async (a: {
          where: { userId?: string; id?: unknown; OR?: unknown };
        }) => {
          wheres.push(a.where);
          if (a.where.id) return o.confirmed ?? [];
          return a.where.OR ? (o.month ?? []) : (o.history ?? []);
        },
      ),
    },
  };
  const ledger = {
    scope: jest.fn(async () => ({
      accounts: ACCOUNTS,
      ids: new Set(ACCOUNTS.map((a) => a.id)),
      account: null,
    })),
    balances: jest.fn(
      async (_u: string, _d: string, ids: string[]) =>
        new Map(
          ids.map((id) => [id, id === 'ahorros' ? 6_000_000 : 9_000_000]),
        ),
    ),
  };
  const fx = new FernanceFxService({} as never);
  jest.spyOn(fx, 'rows').mockResolvedValue([]);
  const service = new FernanceForecastService(
    prisma as never,
    ledger as never,
    fx,
    { activeRows: jest.fn(async () => o.recurrings ?? []) } as never,
    {
      pathInputs: jest.fn(async () => null),
      debts: jest.fn(async () => ({
        specs: o.specs ?? [],
        meta: new Map((o.metas ?? []).map((m) => [m.key, m])),
        notes: [],
        cards: [],
        contract: o.contract ?? new Map(),
      })),
    } as never,
    { overview: jest.fn() } as never,
  );
  return { service, wheres, upserts };
}

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2027, 0, 16, 10, 0, 0) });
});
afterEach(() => jest.useRealTimers());

const salary = recurring({
  name: 'Salario',
  type: 'INCOME',
  amount: money(4_000_000),
  dayOfMonth: 5,
});

describe('ingresos extraordinarios', () => {
  it('la marca de la persona manda; sin marca, la regla automática', () => {
    const income = { type: 'INCOME', frequency: 'MONTHLY' };
    expect(isExtraRecurring(income)).toBe(false);
    expect(isExtraRecurring({ ...income, extraordinary: true })).toBe(true);
    expect(isExtraRecurring({ ...income, frequency: 'YEARLY' })).toBe(true);
    expect(
      isExtraRecurring({
        ...income,
        frequency: 'YEARLY',
        extraordinary: false,
      }),
    ).toBe(false);
    expect(
      isExtraRecurring({ ...income, category: { systemKey: 'cesantias' } }),
    ).toBe(true);
    // Lo que llega una sola vez nunca es de cada mes.
    expect(
      isExtraRecurring({ ...income, frequency: 'ONCE', extraordinary: false }),
    ).toBe(true);
    expect(isExtraRecurring({ type: 'EXPENSE', frequency: 'YEARLY' })).toBe(
      false,
    );

    const refund = { systemKey: 'reembolsos' };
    expect(isExtraMovement({ type: 'INCOME' }, refund)).toBe(true);
    expect(
      isExtraMovement({ type: 'INCOME', extraordinary: false }, refund),
    ).toBe(false);
    expect(isExtraMovement({ type: 'INCOME' }, { systemKey: 'salario' })).toBe(
      false,
    );
    expect(isExtraMovement({ type: 'TRANSFER' }, refund)).toBe(false);
  });

  it('una prima marcada no sube tu ingreso de cada mes ni baja tu endeudamiento', async () => {
    const prima = recurring({
      name: 'Bono',
      type: 'INCOME',
      amount: money(1_000_000),
      dayOfMonth: 20,
      extraordinary: true,
    });
    const own = {
      specs: [debt({ key: 'credit:a' })],
      metas: [meta('credit:a')],
    };
    const without = await setup({
      recurrings: [salary],
      ...own,
    }).service.health('u1');
    const h = await setup({
      recurrings: [salary, prima],
      ...own,
    }).service.health('u1');
    expect(h.months[0].income).toBe('4000000.00');
    expect(h.months[0].load).toBe('10.00');
    expect(h.months[0].freeMoney).toBe(without.months[0].freeMoney);
    expect(h.months[0].extraIncome).toBe('1000000.00');
    expect(Number(h.months[0].withExtra)).toBe(
      Number(without.months[0].withExtra) + 1_000_000,
    );
  });
});

describe('las deudas compartidas cuentan igual en todo', () => {
  it('tu parte va en la carga, los pagos, el capital y la cobertura; la de otro va en familia', async () => {
    const h = await setup({
      recurrings: [salary],
      specs: [
        debt({ key: 'credit:mitad' }),
        debt({ key: 'credit:treinta' }),
        debt({ key: 'credit:otro' }),
      ],
      metas: [
        meta('credit:mitad', { ownership: 'SHARED' }),
        meta('credit:treinta', { ownership: 'SHARED', sharePct: 30 }),
        meta('credit:otro', { ownership: 'THIRD_PARTY' }),
      ],
    }).service.health('u1');
    const feb = h.months[0];
    // 400.000 × 50 % + 400.000 × 30 %.
    expect(feb.required).toBe('320000.00');
    expect(feb.planned).toBe('320000.00');
    expect(feb.family).toBe('400000.00');
    expect(h.position.principal).toBe('2400000.00');
    // 4.000.000 − 620.000 − 400.000 − 320.000
    expect(feb.freeMoney).toBe('2660000.00');
    // Obligaciones de febrero: 620.000 + 320.000 + 400.000.
    expect(h.coverage.steps[0]).toEqual({
      month: '2027-02',
      amount: '1340000.00',
      covered: '1340000.00',
    });
    expect(h.notes.join(' ')).toMatch(/compartidas cuenta tu parte/);
  });
});

describe('el mes de hoy', () => {
  it('lo pagado va con su valor real, lo que falta con lo planeado y el día a día se completa', async () => {
    const h = await setup({
      recurrings: [
        salary,
        recurring({
          name: 'Luz',
          categoryId: 'servicios',
          amount: money(100_000),
          dayOfMonth: 8,
          occurrences: [
            {
              dueDate: D('2027-01-08'),
              status: 'CONFIRMED',
              transactionId: 'luz1',
            },
          ],
        }),
        recurring({ name: 'Arriendo', amount: money(900_000), dayOfMonth: 28 }),
        recurring({
          name: 'Gimnasio',
          amount: money(80_000),
          dayOfMonth: 2,
          occurrences: [{ dueDate: D('2027-01-02'), status: 'SKIPPED' }],
        }),
      ],
      confirmed: [{ id: 'luz1', amount: money(130_000), accountId: 'ahorros' }],
      month: [
        tx({ id: 'a', amount: money(200_000) }),
        tx({
          id: 'b',
          type: 'INCOME',
          amount: money(700_000),
          category: { systemKey: 'cesantias' },
        }),
        tx({ id: 'c', type: 'INCOME', amount: money(90_000) }),
        tx({ id: 'd', type: 'TRANSFER', amount: money(60_000) }),
      ],
    }).service.health('u1');
    const m = h.current;
    expect(m).toMatchObject({
      month: '2027-01',
      current: true,
      income: '4000000.00',
      extraIncome: '700000.00',
      otherIncome: '90000.00',
      fixed: '1030000.00',
      // 200.000 anotados + 620.000 × 15 días que faltan de 31.
      variable: '500000.00',
      variableReal: '200000.00',
      cardPaid: '60000.00',
      planned: '60000.00',
    });
    // Falta pagar: el arriendo y el día a día de los días que quedan (la luz ya se pagó).
    expect(h.coverage.pendingNow).toBe('1200000.00');
    // Lo líquido no cuenta la inversión.
    expect(h.coverage.liquid).toBe('6000000.00');
    expect(h.months[0].month).toBe('2027-02');
    expect(h.months).toHaveLength(12);
  });
});

describe('los pagos a créditos en el mes en que salen', () => {
  const cuota = (dueDate: string, amount: number, status = 'PAID') => ({
    amount: money(amount),
    installment: { dueDate: D(dueDate), status },
  });
  const pago = (over: Row) => ({
    date: D('2027-01-10'),
    amount: money(400_000),
    fxRate: null,
    credit: { currency: 'COP', ownership: 'OWN', ownSharePct: null },
    allocations: [],
    ...over,
  });

  it('una cuota adelantada no se descuenta otra vez en su mes; sale en el mes en que se pagó', async () => {
    const h = await setup({
      recurrings: [salary],
      specs: [
        debt({
          key: 'credit:c1',
          balance: '2200000',
          dues: [{ date: '2027-03-25', amount: '2200000' }],
          firstPaymentDate: '2027-03-25',
        }),
      ],
      metas: [meta('credit:c1', { balance: 2_200_000 })],
      contract: new Map([
        [
          'credit:c1',
          {
            name: 'c1',
            currency: 'COP',
            share: 1,
            installments: [
              {
                seq: 1,
                dueDate: '2027-01-25',
                amount: '400000',
                covered: '400000',
              },
              {
                seq: 2,
                dueDate: '2027-02-25',
                amount: '400000',
                covered: '400000',
              },
            ],
          },
        ],
      ]),
      payments: [
        // La de enero, en enero; la de febrero, adelantada con un abono; y una parte de enero pagada en diciembre.
        pago({
          amount: money(300_000),
          allocations: [cuota('2027-01-25', 300_000)],
        }),
        pago({
          amount: money(650_000),
          allocations: [cuota('2027-02-25', 400_000)],
        }),
        pago({
          date: D('2026-12-28'),
          amount: money(100_000),
          allocations: [cuota('2027-01-25', 100_000)],
        }),
      ],
    }).service.health('u1');
    const [feb] = h.months;
    // Enero: la cuota es de 400.000, pero 100.000 ya habían salido en diciembre.
    expect(h.current).toMatchObject({
      required: '400000.00',
      prepaid: '100000.00',
      planned: '300000.00',
      paidApart: '650000.00',
    });
    expect(Number(h.current.withExtra)).toBe(
      Number(h.current.liquidity) - 650_000,
    );
    // Febrero: sigue siendo una cuota del mes, pero ya está pagada.
    expect(feb).toMatchObject({
      required: '400000.00',
      prepaid: '400000.00',
      planned: '0.00',
      paidApart: '0.00',
    });
    expect(h.coverage.steps[0].amount).toBe(feb.variable);
  });

  it('los intereses anotados como gasto también salieron, sin ser día a día', async () => {
    const h = await setup({
      recurrings: [salary],
      month: [
        tx({
          id: 'i',
          amount: money(30_000),
          category: { systemKey: 'bancos-intereses', parent: null },
        }),
      ],
    }).service.health('u1');
    expect(h.current.variableReal).toBe('0.00');
    expect(h.current.paidApart).toBe('30000.00');
  });

  it('compartida: tu parte; con «Pagar» también; en dólares, con la tasa del pago', async () => {
    const h = await setup({
      recurrings: [salary],
      payments: [
        pago({
          credit: {
            currency: 'COP',
            ownership: 'SHARED',
            ownSharePct: money(40),
          },
        }),
        pago({
          amount: money(10),
          fxRate: money(4_000),
          credit: { currency: 'USD', ownership: 'OWN', ownSharePct: null },
        }),
      ],
      direct: [
        {
          status: 'PAID',
          dueDate: D('2027-02-05'),
          paidDate: D('2027-01-12'),
          paidAt: null,
          amount: money(70_000),
          paidAmount: money(75_000),
          paidFxRate: null,
          credit: { currency: 'COP', ownership: 'OWN', ownSharePct: null },
        },
      ],
    }).service.health('u1');
    // 160.000 + 40.000 + 75.000
    expect(h.current.paidApart).toBe('275000.00');
  });
});

describe('un fijo pagado a mano este mes', () => {
  it('cuenta una vez, con lo que se pagó, y no queda pendiente; lo viejo sin marcar se dice', async () => {
    const h = await setup({
      recurrings: [
        salary,
        recurring({
          name: 'Arriendo',
          categoryId: 'vivienda',
          amount: money(900_000),
          dayOfMonth: 5,
          startDate: D('2026-11-05'),
          occurrences: [{ dueDate: D('2026-11-05'), status: 'CONFIRMED' }],
        }),
      ],
      month: [
        tx({
          id: 'a',
          categoryId: 'vivienda',
          amount: money(920_000),
          date: D('2027-01-06'),
        }),
      ],
    }).service.health('u1');
    expect(h.current.fixed).toBe('920000.00');
    expect(h.current.variableReal).toBe('0.00');
    // El de diciembre sigue sin marcar (900.000) y quedan 15 días del día a día (300.000).
    expect(h.coverage.overdueFixed).toBe('900000.00');
    expect(h.coverage.pendingNow).toBe('1200000.00');
  });
});

describe('el promedio del día a día', () => {
  const rent = recurring({
    name: 'Arriendo',
    categoryId: 'vivienda',
    amount: money(900_000),
    dayOfMonth: 5,
    startDate: D('2026-10-05'),
  });

  it('un fijo pagado a mano no cuenta otra vez, ni lo que va a deudas o intereses', () => {
    const rows = [
      tx({
        id: 'r1',
        categoryId: 'vivienda',
        amount: money(900_000),
        date: D('2026-11-06'),
      }),
      // Misma categoría y mes, pero el pago ya se emparejó con el de valor más cercano.
      tx({
        id: 'r2',
        categoryId: 'vivienda',
        amount: money(700_000),
        date: D('2026-11-07'),
      }),
      // De otro valor: no es el arriendo.
      tx({
        id: 'r3',
        categoryId: 'vivienda',
        amount: money(50_000),
        date: D('2026-12-05'),
      }),
      tx({ id: 'i', category: { systemKey: 'bancos-intereses' } }),
      tx({
        id: 'j',
        category: { systemKey: null, parent: { systemKey: 'deudas' } },
      }),
      tx({ id: 'm', categoryId: 'mercado' }),
    ];
    const s = splitVariable(
      rows as never[],
      [rent] as never[],
    ) as unknown as Record<'daily' | 'fixed' | 'debts', { id: string }[]>;
    expect(s.fixed.map((t) => t.id)).toEqual(['r1']);
    expect(s.debts.map((t) => t.id)).toEqual(['i', 'j']);
    expect(s.daily.map((t) => t.id)).toEqual(['r2', 'r3', 'm']);
  });

  it('si ya se marcó como pagado, el gasto suelto sí es del día a día', () => {
    const paid = {
      ...rent,
      occurrences: ['2026-10-05', '2026-11-05', '2026-12-05'].map((k) => ({
        dueDate: D(k),
      })),
    };
    const s = splitVariable(
      [
        tx({
          id: 'r',
          categoryId: 'vivienda',
          amount: money(900_000),
          date: D('2026-11-06'),
        }),
      ] as never[],
      [paid] as never[],
    );
    expect(s.fixed).toHaveLength(0);
    expect(s.daily).toHaveLength(1);
  });

  it('el servicio lo usa y dice cuántos dejó fuera', async () => {
    const h = await setup({
      settings: { variableMonthly: null },
      recurrings: [rent],
      history: [
        tx({
          id: 'r',
          categoryId: 'vivienda',
          amount: money(900_000),
          date: D('2026-11-05'),
        }),
        tx({ id: 'm', amount: money(300_000), date: D('2026-12-10') }),
      ],
    }).service.health('u1');
    expect(h.variable).toMatchObject({
      monthly: 100_000,
      source: 'AVERAGE',
      skipped: { fixed: 1, debts: 0 },
    });
  });
});

describe('umbrales y datos de cada persona', () => {
  it('los umbrales nuevos se guardan, se validan y mueven los avisos', async () => {
    const { service, upserts } = setup({});
    await service.saveSettings('u1', {
      effortAlertPct: 45,
      minFreePct: 0,
      minCoverageMonths: 1.5,
    } as never);
    expect(upserts[0]).toMatchObject({
      effortAlertPct: 45,
      minFreePct: 0,
      minCoverageMonths: 1.5,
    });
    await expect(
      service.saveSettings('u1', { effortAlertPct: 0 } as never),
    ).rejects.toBeInstanceOf(BadRequestException);

    const own = {
      recurrings: [salary],
      specs: [debt({ key: 'credit:a' })],
      metas: [meta('credit:a')],
    };
    expect((await setup(own).service.health('u1')).flags).toEqual([]);
    const strict = await setup({
      ...own,
      settings: { effortAlertPct: money(5), minFreePct: money(90) },
    }).service.health('u1');
    expect(strict.flags).toEqual(['EFFORT', 'FREE']);
  });

  it('todo lo que lee va con el usuario', async () => {
    const { service, wheres } = setup({ recurrings: [salary] });
    await service.health('u1');
    expect(wheres.length).toBeGreaterThan(0);
    for (const w of wheres) expect(w.userId).toBe('u1');
  });

  it('sin nada anotado no inventa indicadores ni avisos', async () => {
    const h = await setup({
      settings: { variableMonthly: null },
    }).service.health('u1');
    expect(h.current.load).toBeNull();
    expect(h.months[0].freeMoney).toBe('0.00');
    expect(h.coverage.months).toBeNull();
    expect(h.flags).toEqual([]);
  });
});
