import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { DebtSpec } from './engine';
import {
  buildCreditsOverview,
  type OverviewCredit,
} from './fernance-credit-overview.utils';
import { FernanceForecastService } from './fernance-forecast.service';
import { FernanceFxService } from './fernance-fx.service';
import { FernanceGoalsService } from './fernance-goals.service';
import type { DebtMeta } from './fernance-plans.service';
import { FernanceRecurringService } from './fernance-recurring.service';
import { importForecast } from './finance-backup-forecast';

/**
 * Fase 4 (API): proyección, salud financiera, capacidad, estrategias, escenarios, metas y el respaldo v6. Números
 * genéricos: nada de los datos reales de nadie. Hoy es el 5 de enero de 2027.
 */

const D = (key: string) => new Date(`${key}T00:00:00Z`);
const money = (n: number) => new Prisma.Decimal(n);

const account = (
  id: string,
  name: string,
  kind: string,
  over: Record<string, unknown> = {},
) => ({
  id,
  userId: 'u1',
  name,
  kind,
  type: 'PERSONAL',
  currency: 'COP',
  archivedAt: null,
  createdAt: D('2026-01-01'),
  ...over,
});

const ACCOUNTS = [
  account('ahorros', 'Ahorros', 'SAVINGS'),
  account('cdt', 'CDT', 'INVESTMENT'),
  account('visa', 'Visa', 'CREDIT_CARD'),
];
const BALANCES: Record<string, number> = {
  ahorros: 2_000_000,
  cdt: 5_000_000,
  visa: -800_000,
};

const recurring = (over: Record<string, unknown>) => {
  const acc = ACCOUNTS.find((a) => a.id === (over.accountId ?? 'ahorros'));
  const to = over.toAccountId
    ? ACCOUNTS.find((a) => a.id === over.toAccountId)
    : null;
  return {
    id: String(over.name),
    userId: 'u1',
    type: 'EXPENSE',
    amount: money(100_000),
    estimated: false,
    family: false,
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
    occurrences: [] as { dueDate: Date; status: string }[],
    ...over,
    account: acc,
    toAccount: to,
  };
};

const RECURRINGS = [
  recurring({
    name: 'Salario',
    type: 'INCOME',
    amount: money(1_500_000),
    frequency: 'SEMIMONTHLY',
    dayOfMonth: 15,
    secondDay: 30,
  }),
  recurring({
    name: 'Arriendo',
    amount: money(1_200_000),
    dayOfMonth: 1,
    occurrences: [{ dueDate: D('2027-01-01'), status: 'CONFIRMED' }],
  }),
  // Sin confirmar desde el 3 de enero: se cuenta hoy.
  recurring({ name: 'Internet', amount: money(100_000), dayOfMonth: 3 }),
  recurring({
    name: 'Pago Visa',
    type: 'TRANSFER',
    amount: money(400_000),
    dayOfMonth: 10,
    toAccountId: 'visa',
  }),
  recurring({
    name: 'Ahorro CDT',
    type: 'TRANSFER',
    amount: money(200_000),
    dayOfMonth: 16,
    toAccountId: 'cdt',
  }),
  recurring({
    name: 'Mamá',
    amount: money(300_000),
    dayOfMonth: 20,
    family: true,
  }),
  recurring({
    name: 'Prima',
    type: 'INCOME',
    amount: money(1_500_000),
    frequency: 'YEARLY',
    month: 6,
    dayOfMonth: 30,
    startDate: D('2026-06-30'),
    occurrences: [{ dueDate: D('2026-06-30'), status: 'CONFIRMED' }],
  }),
];

const SPECS: DebtSpec[] = [
  {
    key: 'credit:c1',
    name: 'Libre inversión',
    balance: '2900000',
    monthlyRate: '0.01',
    dues: [
      { date: '2027-01-25', amount: '1000000' },
      { date: '2027-02-25', amount: '1000000' },
      { date: '2027-03-25', amount: '1000000' },
    ],
    duesCloseDebt: true,
    firstPaymentDate: '2027-01-25',
    paymentDay: 25,
    steps: [],
    today: '2027-01-05',
  },
  {
    key: 'card:visa',
    name: 'Visa',
    balance: '800000',
    monthlyRate: '0.025',
    dues: [],
    firstPaymentDate: '2027-01-10',
    paymentDay: 10,
    defaultPayment: '400000',
    steps: [],
    today: '2027-01-05',
  },
  {
    key: 'credit:c2',
    name: 'Crédito de mi hermana',
    balance: '250000',
    monthlyRate: null,
    noRateInfo: true,
    dues: [{ date: '2027-01-28', amount: '250000' }],
    duesCloseDebt: true,
    firstPaymentDate: '2027-01-28',
    paymentDay: 28,
    steps: [],
    today: '2027-01-05',
  },
];

const meta = (over: Partial<DebtMeta> & { key: string }): DebtMeta => ({
  kind: 'credit',
  id: over.key.split(':')[1],
  name: over.key,
  currency: 'COP',
  accountId: 'ahorros',
  fromAccountId: 'ahorros',
  ownership: 'OWN',
  sharePct: null,
  balance: 0,
  rateLabel: null,
  plannedPayment: null,
  plan: null,
  ...over,
});

const META = new Map<string, DebtMeta>([
  [
    'credit:c1',
    meta({ key: 'credit:c1', name: 'Libre inversión', balance: 2_900_000 }),
  ],
  [
    'card:visa',
    meta({
      key: 'card:visa',
      kind: 'card',
      name: 'Visa',
      accountId: 'visa',
      balance: 800_000,
    }),
  ],
  [
    'credit:c2',
    meta({
      key: 'credit:c2',
      name: 'Crédito de mi hermana',
      ownership: 'THIRD_PARTY',
      balance: 250_000,
    }),
  ],
]);

function setup(
  opts: {
    settings?: Record<string, unknown> | null;
    scenarios?: number;
    goals?: unknown[];
    /** Los otros saldos de las tarjetas y las tasas para pasarlos a pesos. */
    cards?: object[];
    rates?: object[];
  } = {},
) {
  const writes: { model: string; op: string; args: unknown }[] = [];
  const write = (model: string, op: string, result: (args: never) => unknown) =>
    jest.fn(async (args: never) => {
      writes.push({ model, op, args });
      return result(args);
    });
  const settingsRow =
    opts.settings === null
      ? null
      : {
          id: 's1',
          userId: 'u1',
          loadLow: money(20),
          loadModerate: money(30),
          loadHigh: money(40),
          cardAlertPct: money(80),
          capacityLimitPct: money(35),
          variableMonthly: money(620_000),
          essentialMonthly: null,
          familyMonthly: null,
          minSavingsMonthly: null,
          reserveMonthly: null,
          strategy: null,
          updatedAt: D('2027-01-01'),
          ...opts.settings,
        };
  const goalRows = (opts.goals ?? []) as Record<string, unknown>[];
  const prisma = {
    financeAccount: {
      findMany: jest.fn(async () => ACCOUNTS),
      findFirst: jest.fn(
        async (args: { where: { id: string } }) =>
          ACCOUNTS.find((a) => a.id === args.where.id) ?? null,
      ),
    },
    financePlanningSettings: {
      findUnique: jest.fn(async () => settingsRow),
      upsert: write('settings', 'upsert', (a: { create: object }) => ({
        ...settingsRow,
        ...a.create,
        updatedAt: D('2027-01-05'),
      })),
    },
    creditPayment: { findMany: jest.fn(async () => []) },
    creditInstallment: { findMany: jest.fn(async () => []) },
    financeTransaction: {
      findFirst: jest.fn(async () => null),
      findMany: jest.fn(async () => []),
    },
    financeScenario: {
      count: jest.fn(async () => opts.scenarios ?? 0),
      findFirst: jest.fn(async () => null),
      create: write('scenario', 'create', (a: { data: object }) => ({
        id: 'sc1',
        createdAt: D('2027-01-05'),
        updatedAt: D('2027-01-05'),
        ...a.data,
      })),
    },
    financeGoal: {
      count: jest.fn(async () => goalRows.length),
      findMany: jest.fn(async () => goalRows),
      create: write('goal', 'create', (a: { data: object }) => ({
        id: 'g1',
        achievedAt: null,
        archivedAt: null,
        createdAt: D('2027-01-05'),
        updatedAt: D('2027-01-05'),
        account: null,
        ...a.data,
      })),
      update: write('goal', 'update', (a: { data: object }) => ({
        id: 'g1',
        ...a.data,
      })),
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
        new Map(ids.map((id) => [id, BALANCES[id] ?? 0])),
    ),
  };
  const fx = new FernanceFxService({} as never);
  jest.spyOn(fx, 'rows').mockResolvedValue((opts.rates ?? []) as never);
  const recurringService = { activeRows: jest.fn(async () => RECURRINGS) };
  const plans = {
    // Sin «Tu camino» (sin la proyección del resumen): el deslizador usa sus propias cifras.
    pathInputs: jest.fn(() => Promise.resolve(null)),
    debts: jest.fn(async () => ({
      specs: SPECS,
      meta: META,
      notes: [],
      cards: [
        {
          id: 'visa',
          name: 'Visa',
          currency: 'COP',
          debt: 800_000,
          limit: 1_000_000,
        },
        ...(opts.cards ?? []),
      ],
    })),
  };
  const service = new FernanceForecastService(
    prisma as never,
    ledger as never,
    fx,
    recurringService as never,
    plans as never,
    { overview: jest.fn() } as never,
  );
  const goals = new FernanceGoalsService(prisma as never, service);
  return { service, goals, prisma, writes };
}

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2027, 0, 5, 10, 0, 0) });
});
afterEach(() => {
  jest.useRealTimers();
});

describe('Proyección de la plata', () => {
  it('suma cada línea del mes sin contar dos veces la tarjeta que se paga con un fijo', async () => {
    const { service, writes } = setup();
    const p = await service.projection('u1', { months: '1', view: 'MONTH' });
    expect(p.today).toBe('2027-01-05');
    expect(p.to).toBe('2027-02-04');
    // Solo la cuenta de ahorros: ni la inversión ni la tarjeta son plata disponible.
    expect(p.accounts.map((a) => a.id)).toEqual(['ahorros']);
    const jan = p.periods[0];
    expect(jan.key).toBe('2027-01');
    expect(jan.opening).toBe('2000000.00');
    expect(jan.lines).toMatchObject({
      INCOME: '3000000.00',
      FIXED: '100000.00', // Internet, pendiente desde el 3: cuenta hoy
      // 400.000 del fijo que paga la Visa + 1.000.000 de la cuota; la proyección de la Visa no se suma otra vez.
      MIN_PAYMENT: '1400000.00',
      SAVINGS: '200000.00',
      // Mamá (fijo familiar) y la cuota del crédito de la hermana.
      FAMILY: '550000.00',
      VARIABLE: '540000.00', // 620.000 al mes = 20.000 al día × 27 días
      EXTRA_INCOME: '0.00',
    });
    expect(jan.closing).toBe('2210000.00');
    expect(jan.lowest).toBe('750000.00');
    expect(jan.lowestDate).toBe('2027-01-29');
    expect(p.variable.source).toBe('SETTING');
    // Nada de esto escribe en la base.
    expect(writes).toHaveLength(0);
  });

  it('la deuda que queda solo cuenta las tuyas', async () => {
    const { service } = setup();
    const p = await service.projection('u1', { months: '3', view: 'MONTH' });
    // Crédito propio (2.900.000) + Visa (800.000); el de la hermana no es tuyo.
    expect(Number(p.periods[0].debt)).toBeLessThan(3_700_000);
    expect(p.endDebt).toBe('0.00');
  });

  it('una tarjeta no se proyecta como cuenta de plata y el horizonte llega a 36 meses', async () => {
    const { service } = setup();
    await expect(
      service.projection('u1', { to: '2030-02-01' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.projection('u1', { to: '2026-12-31' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('Salud financiera y capacidad', () => {
  it('la carga es cuotas ÷ ingresos, y la capacidad usa el margen más prudente', async () => {
    const { service } = setup();
    const h = await service.health('u1');
    const next = h.months[0];
    expect(next.month).toBe('2027-02');
    expect(next.income).toBe('3000000.00');
    expect(next.required).toBe('1000000.00');
    // La Visa no pide un mínimo fijo: lo que le pagas (400.000) es pago planeado.
    expect(next.planned).toBe('1400000.00');
    expect(next.load).toBe('33.33');
    expect(next.budgeted).toBe('46.67');
    expect(next.level).toBe('ELEVATED');
    expect(next.texts.load).toBe('$ 1.000.000 ÷ $ 3.000.000 = 33,33 %');
    // Lo que tienes (ahorros + CDT) menos lo que debes (crédito + Visa; el de la hermana no es tuyo).
    expect(h.position.assets).toBe('7000000.00');
    expect(h.position.principal).toBe('3700000.00');
    expect(h.position.netWorth).toBe('3300000.00');
    expect(h.position.helping).toBe('250000.00');
    expect(h.disclaimer).toMatch(/no son las políticas/);
    // Uso del cupo de la Visa: 800.000 de 1.000.000 = 80 % (el aviso es desde 80 %).
    expect(h.cards.cards[0]).toMatchObject({ status: 'NEAR', pct: '80.00' });
    // 3.000.000 × 35 % − 1.000.000 = 50.000; por flujo no alcanza: margen 0.
    expect(h.capacity.byLoad.margin).toBe('50000.00');
    expect(Number(h.capacity.byCashflow.margin)).toBeLessThan(0);
    expect(h.capacity.margin).toBe('0.00');
    expect(h.capacity.binding).toBe('CASHFLOW');
    expect(h.capacity.warnings.join(' ')).toMatch(/no es un puntaje/);
  });

  it('una tarjeta en pesos y en dólares gasta un solo cupo', async () => {
    const dollars = {
      id: 'visa-usd',
      name: 'Visa (dólares)',
      currency: 'USD',
      debt: 25,
      limit: null,
      partOfId: 'visa',
    };
    const { service } = setup({
      cards: [dollars],
      rates: [
        {
          id: 'r1',
          currency: 'USD',
          date: D('2027-01-04'),
          rate: 4_000,
          source: 'MANUAL',
        },
      ],
    });
    const h = await service.health('u1');
    expect(h.cards.cards).toHaveLength(1);
    expect(h.cards.cards[0]).toMatchObject({
      name: 'Visa',
      owed: '900000.00',
      available: '100000.00',
      pct: '90.00',
    });

    // Sin tasa no se inventa: queda dicho que faltan los dólares.
    const without = await setup({ cards: [dollars] }).service.health('u1');
    expect(without.cards.cards[0].owed).toBe('800000.00');
    expect(without.notes.join(' ')).toMatch(/Falta la tasa de USD/);
  });

  it('con otros valores recalcula sin guardar, y con tasa y plazo dice de cuánto sería el crédito', async () => {
    const { service, writes } = setup();
    const c = await service.capacity('u1', {
      income: 6_000_000,
      essential: 1_000_000,
      family: 0,
      minSavings: 0,
      eaRate: 0,
      termMonths: 10,
    });
    // 6.000.000 × 35 % − 1.000.000 = 1.100.000; por flujo 6.000.000 − 1.000.000 − 1.000.000 = 4.000.000.
    expect(c.margin).toBe('1100000.00');
    expect(c.binding).toBe('LOAD');
    expect(c.loan?.amount).toBe('11000000.00');
    expect(writes).toHaveLength(0);
  });
});

describe('Estrategias y «Tu camino»', () => {
  it('compara las cinco con el mismo presupuesto y deja fuera las deudas de otros', async () => {
    const { service } = setup();
    const s = await service.strategies('u1', { extraMonthly: 200_000 });
    expect(s.debts.map((d) => d.key).sort()).toEqual([
      'card:visa',
      'credit:c1',
    ]);
    expect(s.strategies).toHaveLength(5);
    expect(s.recommended).not.toBeNull();
    expect(s.notes.join(' ')).toMatch(/Crédito de mi hermana/);
  });

  it('el deslizador trae todos los puntos calculados; pagar más nunca termina después', async () => {
    const { service } = setup();
    const p = await service.path('u1');
    expect(p.points.length).toBeGreaterThan(2);
    expect(p.points[0].extra).toBe('0.00');
    const first = p.points[0].debtFreeDate as string;
    const last = p.points.at(-1)?.debtFreeDate as string;
    expect(last <= first).toBe(true);
    expect(Number(p.points.at(-1)?.interestSaved)).toBeGreaterThanOrEqual(0);
  });
});

describe('Ajustes', () => {
  it('los rangos de la carga deben ir en orden', async () => {
    const { service, writes } = setup();
    await expect(
      service.saveSettings('u1', { loadLow: 30, loadModerate: 25 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(writes).toHaveLength(0);
    const ok = await service.saveSettings('u1', {
      loadLow: 15,
      strategy: { method: 'SNOWBALL', extraMonthly: 100_000 },
    });
    expect(ok.loadLow).toBe(15);
    expect(ok.strategy).toMatchObject({
      method: 'SNOWBALL',
      extraMonthly: 100_000,
      rollover: false,
    });
  });
});

describe('Escenarios', () => {
  it('ver uno antes de guardarlo no escribe nada y compara antes y después', async () => {
    const { service, writes } = setup();
    const r = await service.previewScenario('u1', {
      horizonMonths: 6,
      changes: [
        {
          kind: 'EXTRA_PAYMENT',
          debtKey: 'credit:c1',
          amount: 1_000_000,
          date: '2027-02-01',
        },
      ],
    });
    expect(writes).toHaveLength(0);
    expect(
      (r.after.debtFreeDate as string) <= (r.before.debtFreeDate as string),
    ).toBe(true);
    expect(Number(r.diff.interestSaved)).toBeGreaterThan(0);
    // En febrero sale la plata del abono; al final, la diferencia es justo lo que te ahorras en intereses.
    const feb = (x: typeof r.before) =>
      Number(x.cash.periods.find((p) => p.key === '2027-02')?.closing);
    expect(feb(r.after)).toBeLessThan(feb(r.before));
    expect(r.diff.closing).toBe(r.diff.interestSaved);
    expect(r.assumptions[0]).toMatch(/nada de esto cambia/);
  });

  it('un cambio de una deuda que no existe no se guarda; hay un máximo de escenarios', async () => {
    const { service, writes } = setup();
    await expect(
      service.createScenario('u1', {
        name: 'Prueba',
        changes: [
          {
            kind: 'PAYOFF',
            debtKey: 'credit:otro',
            date: '2027-03-01',
          },
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    const full = setup({ scenarios: 30 });
    await expect(
      full.service.createScenario('u1', {
        name: 'Uno más',
        changes: [{ kind: 'INCOME_ONCE', amount: 500_000, date: '2027-06-30' }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect([...writes, ...full.writes]).toHaveLength(0);
  });

  it('uno sin guardar mira de hoy en adelante; uno guardado con un cambio vencido solo lo avisa', async () => {
    const { service, prisma } = setup();
    await expect(
      service.previewScenario('u1', {
        changes: [{ kind: 'EXPENSE_ONCE', amount: 1000, date: '2027-01-04' }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.previewScenario('u1', {
        changes: [
          { kind: 'PAYOFF', debtKey: 'credit:otro', date: '2027-03-01' },
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    prisma.financeScenario.findFirst.mockResolvedValueOnce({
      id: 'sc1',
      userId: 'u1',
      name: 'Viejo',
      note: null,
      horizonMonths: 6,
      changes: [
        {
          kind: 'EXPENSE_ONCE',
          amount: 500_000,
          date: '2026-12-20',
          name: 'Regalos',
        },
        {
          kind: 'EXPENSE_ONCE',
          amount: 200_000,
          date: '2027-02-10',
          name: 'Matrícula',
        },
      ],
      strategy: null,
      createdAt: new Date('2026-12-01T12:00:00Z'),
      updatedAt: new Date('2026-12-01T12:00:00Z'),
    } as never);
    const r = await service.previewSaved('u1', 'sc1');
    expect(r.notes.some((n) => /Regalos.*ya pasó/.test(n))).toBe(true);
    // Solo cuenta la matrícula (la de diciembre ya pasó).
    expect(Number(r.diff.closing)).toBe(-200_000);
  });
});

describe('Metas', () => {
  it('salir de deudas arranca con lo que debes hoy (solo lo tuyo)', async () => {
    const { goals, writes } = setup();
    const g = await goals.create('u1', {
      name: 'Sin deudas',
      kind: 'DEBT_PAYOFF',
      targetDate: '2027-12-31',
    });
    const data = writes.find((w) => w.op === 'create')?.args as {
      data: { startAmount: number };
    };
    expect(data.data.startAmount).toBe(3_700_000);
    expect(g.progress.pct).toBe('0.00');
    expect(g.progress.status).toBe('ON_TRACK');
  });

  it('la fecha de una meta es después de hoy (una vieja se puede cambiar sin tocar su fecha)', async () => {
    const { goals, writes } = setup();
    await expect(
      goals.create('u1', {
        name: 'Viaje',
        kind: 'SAVINGS',
        targetAmount: 1_000_000,
        targetDate: '2027-01-05',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(writes).toHaveLength(0);
  });

  it('una meta de ahorro pide su valor y no va en una tarjeta', async () => {
    const { goals, writes } = setup();
    await expect(
      goals.create('u1', { name: 'Viaje', kind: 'SAVINGS' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      goals.create('u1', {
        name: 'Viaje',
        kind: 'SAVINGS',
        targetAmount: 3_000_000,
        accountId: 'visa',
        useAccountBalance: true,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(writes).toHaveLength(0);
  });

  it('si lo que te sobra al mes no alcanza para lo que piden las metas, lo dice', async () => {
    const goal = {
      id: 'g1',
      userId: 'u1',
      name: 'Fondo de emergencia',
      kind: 'EMERGENCY_FUND',
      targetAmount: money(6_000_000),
      savedAmount: money(0),
      startAmount: money(0),
      startPct: null,
      targetPct: null,
      targetDate: D('2027-12-31'),
      priority: 1,
      monthlyContribution: money(500_000),
      accountId: 'cdt',
      account: { name: 'CDT' },
      useAccountBalance: true,
      debtKeys: null,
      note: null,
      achievedAt: null,
      archivedAt: null,
      createdAt: D('2027-01-01'),
      updatedAt: D('2027-01-01'),
    };
    const { goals } = setup({ goals: [goal] });
    const l = await goals.list('u1');
    // Sigue el saldo del CDT: 5.000.000 de 6.000.000.
    expect(l.goals[0].current).toBe(5_000_000);
    expect(l.goals[0].progress.pct).toBe('83.33');
    // En febrero sale más de lo que entra: no hay con qué aportar.
    expect(Number(l.available)).toBeLessThan(0);
    expect(l.conflicts.map((c) => c.kind)).toContain('MONEY');
  });
});

describe('«Tu camino» y los créditos en otra moneda', () => {
  const credit = (over: Record<string, unknown> = {}) =>
    ({
      id: 'c1',
      name: 'Crédito',
      status: 'ACTIVE',
      mode: 'FINANCIAL',
      ownership: 'OWN',
      ownSharePct: null,
      currency: 'COP',
      pendingTotal: 1_000_000,
      installmentAmount: 100_000,
      principalOutstanding: 900_000,
      overdueCount: 0,
      overdueTotal: 0,
      nextDue: null,
      installments: [],
      carriedInstallments: [],
      ...over,
    }) as unknown as OverviewCredit;

  it('un crédito en dólares se suma en pesos con la tasa; sin tasa no se suma a ciegas', () => {
    const usd = credit({
      id: 'c2',
      name: 'Préstamo USD',
      currency: 'USD',
      pendingTotal: 100,
      principalOutstanding: 90,
      installmentAmount: 10,
    });
    const withRate = buildCreditsOverview(
      [credit(), usd],
      '2027-01-05',
      [],
      [],
      (cur) => (cur === 'USD' ? 4_000 : null),
    );
    expect(withRate.pendingTotal).toBe(1_400_000);
    expect(withRate.principalOutstanding).toBe(1_260_000);
    expect(withRate.converted).toBe(true);
    expect(withRate.withoutRate).toHaveLength(0);

    const noRate = buildCreditsOverview(
      [credit(), usd],
      '2027-01-05',
      [],
      [],
      () => null,
    );
    expect(noRate.pendingTotal).toBe(1_000_000);
    expect(noRate.withoutRate.map((c) => c.id)).toEqual(['c2']);
    expect(noRate.path.debtFreeDate).toBeNull();
    expect(noRate.path.pendingReasons.join(' ')).toMatch(/USD/);
  });
});

describe('Fijos de la familia', () => {
  it('crear un fijo guarda si es responsabilidad familiar', async () => {
    const created: { data: Record<string, unknown> }[] = [];
    const prisma = {
      financeRecurring: {
        create: jest.fn(async (args: { data: Record<string, unknown> }) => {
          created.push(args);
          return { id: 'r9' };
        }),
      },
    };
    const accounts = {
      assertActiveAccount: jest.fn(async () => ACCOUNTS[0]),
    };
    const service = new FernanceRecurringService(
      prisma as never,
      accounts as never,
      {} as never,
    );
    jest.spyOn(service, 'getOne').mockResolvedValue({} as never);
    await service.create('u1', {
      type: 'EXPENSE',
      name: 'Mercado de mi mamá',
      amount: 300_000,
      family: true,
      accountId: 'ahorros',
      frequency: 'MONTHLY',
      dayOfMonth: 20,
      startDate: '2027-01-01',
    });
    expect(created[0].data.family).toBe(true);
    // Un ingreso nunca es responsabilidad familiar.
    await service.create('u1', {
      type: 'INCOME',
      name: 'Quincena',
      amount: 2_000_000,
      family: true,
      accountId: 'ahorros',
      frequency: 'MONTHLY',
      dayOfMonth: 15,
      startDate: '2027-01-01',
    });
    expect(created[1].data.family).toBe(false);
  });
});

describe('Respaldo v6', () => {
  it('suma escenarios y metas con los ids nuevos y nunca cambia tus ajustes', async () => {
    const created: { model: string; data: Record<string, unknown> }[] = [];
    const make =
      (model: string) => async (args: { data: Record<string, unknown> }) => {
        created.push({ model, data: args.data });
        return { id: `${model}-new` };
      };
    const prisma = {
      financePlanningSettings: {
        findUnique: jest.fn(async () => ({ id: 'mine' })),
        create: jest.fn(make('settings')),
      },
      financeScenario: {
        findMany: jest.fn(async () => [{ name: 'Pago agresivo' }]),
        create: jest.fn(make('scenario')),
      },
      financeGoal: {
        findMany: jest.fn(async () => []),
        create: jest.fn(make('goal')),
      },
      financeAccount: {
        findMany: jest.fn(async () => [
          { id: 'new-ahorros', kind: 'SAVINGS' },
          { id: 'new-visa', kind: 'CREDIT_CARD' },
        ]),
      },
    };
    const report = {
      planningSettings: 0,
      scenarios: 0,
      goals: 0,
      purchases: 0,
    };
    await importForecast(
      prisma as never,
      'u1',
      {
        planningSettings: { loadLow: 10, loadModerate: 20, loadHigh: 30 },
        scenarios: [
          {
            name: 'Pago agresivo', // ya existe: no se repite
            changes: [{ kind: 'INCOME_ONCE', amount: 1, date: '2027-06-30' }],
          },
          {
            name: 'Prima a la tarjeta',
            horizonMonths: 6,
            changes: [
              {
                kind: 'EXTRA_PAYMENT',
                debtKey: 'card:old-visa',
                amount: 1_000_000,
                date: '2027-06-30',
              },
              // Una deuda que no llegó: ese cambio se salta.
              {
                kind: 'PAYOFF',
                debtKey: 'credit:no-llego',
                date: '2027-07-01',
              },
            ],
          },
        ],
        goals: [
          {
            name: 'Viaje',
            kind: 'SAVINGS',
            targetAmount: 3_000_000,
            accountId: 'old-visa', // una tarjeta no es cuenta de una meta
            useAccountBalance: true,
          },
          { name: 'Sin valor', kind: 'PURCHASE' }, // sin valor: se salta
        ],
      },
      {
        accountMap: new Map([
          ['old-ahorros', 'new-ahorros'],
          ['old-visa', 'new-visa'],
        ]),
        creditMap: new Map(),
      },
      report,
    );
    expect(report).toEqual({
      planningSettings: 0,
      scenarios: 1,
      goals: 1,
      purchases: 0,
    });
    const scenario = created.find((c) => c.model === 'scenario')?.data;
    expect(scenario?.changes).toEqual([
      expect.objectContaining({
        kind: 'EXTRA_PAYMENT',
        debtKey: 'card:new-visa',
      }),
    ]);
    const goal = created.find((c) => c.model === 'goal')?.data;
    expect(goal).toMatchObject({
      accountId: null,
      useAccountBalance: false,
    });
  });
});
