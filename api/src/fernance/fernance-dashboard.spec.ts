import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { Prisma } from '@prisma/client';
import { EvolutionDto } from './dto/forecast.dto';
import { dec, type DebtSpec } from './engine';
import { FernanceDashboardService } from './fernance-dashboard.service';
import { FernanceForecastService } from './fernance-forecast.service';
import { FernanceFxService } from './fernance-fx.service';
import type { DebtMeta } from './fernance-plans.service';

/**
 * Tablero de créditos (API). Números genéricos: nada de los datos reales de nadie. Hoy es el 16 de enero de 2027.
 */
const D = (key: string) => new Date(`${key}T00:00:00Z`);
const money = (n: number) => new Prisma.Decimal(n);
type Row = Record<string, unknown>;

const ACCOUNT = {
  id: 'ahorros',
  name: 'Ahorros',
  kind: 'SAVINGS',
  userId: 'u1',
  type: 'PERSONAL',
  currency: 'COP',
  archivedAt: null,
  createdAt: D('2026-01-01'),
};
const salary = {
  id: 'salario',
  name: 'Salario',
  userId: 'u1',
  type: 'INCOME',
  amount: money(4_000_000),
  estimated: false,
  family: false,
  extraordinary: null,
  accountId: 'ahorros',
  toAccountId: null,
  categoryId: null,
  category: null,
  frequency: 'MONTHLY',
  intervalCount: 1,
  dayOfMonth: 5,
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
  account: ACCOUNT,
  toAccount: null,
};
const rent = {
  ...salary,
  id: 'arriendo',
  name: 'Arriendo',
  type: 'EXPENSE',
  amount: money(900_000),
  dayOfMonth: 25,
};

const debt = (over: Partial<DebtSpec> & { key: string }): DebtSpec => ({
  name: over.key,
  balance: '1200000',
  monthlyRate: '0',
  dues: ['2027-01-25', '2027-02-25', '2027-03-25'].map((date) => ({
    date,
    amount: '400000',
  })),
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
  balance: 1_200_000,
  rateLabel: null,
  plannedPayment: null,
  plan: null,
  ...over,
});
const ZERO_PARTS = {
  income: 0,
  extraIncome: 0,
  fromSavings: 0,
  personal: 0,
  responsibilities: 0,
  installments: 0,
  extraPayments: 0,
  savings: 0,
};

function setup(
  o: {
    recurrings?: unknown[];
    specs?: DebtSpec[];
    metas?: DebtMeta[];
    settings?: Row;
  } = {},
) {
  const writes = jest.fn();
  const users: unknown[] = [];
  const find = (rows: unknown[]) =>
    jest.fn((a: { where: Row }) => {
      const w = a.where;
      users.push(w.userId ?? (w.credit as Row | undefined)?.userId);
      return Promise.resolve(rows);
    });
  const model = (rows: unknown[]) => ({
    findMany: find(rows),
    findFirst: jest.fn(() => Promise.resolve(null)),
    create: writes,
    update: writes,
    upsert: writes,
    updateMany: writes,
    delete: writes,
  });
  const prisma = {
    financeAccount: model([ACCOUNT]),
    financePlanningSettings: {
      ...model([]),
      findUnique: jest.fn(() =>
        Promise.resolve({
          userId: 'u1',
          variableMonthly: money(620_000),
          updatedAt: D('2027-01-01'),
          ...o.settings,
        }),
      ),
    },
    creditPayment: model([]),
    creditInstallment: model([]),
    financeTransaction: model([]),
  };
  const ledger = {
    scope: jest.fn(() =>
      Promise.resolve({
        accounts: [ACCOUNT],
        ids: new Set(['ahorros']),
        account: null,
      }),
    ),
    balances: jest.fn(() => Promise.resolve(new Map([['ahorros', 5_000_000]]))),
  };
  const fx = new FernanceFxService({} as never);
  jest.spyOn(fx, 'rows').mockResolvedValue([]);
  const debts = jest.fn((userId: string) => {
    users.push(userId);
    return Promise.resolve({
      specs: o.specs ?? [],
      meta: new Map((o.metas ?? []).map((m) => [m.key, m])),
      notes: [],
      cards: [],
      contract: new Map(),
    });
  });
  const forecast = new FernanceForecastService(
    prisma as never,
    ledger as never,
    fx,
    {
      activeRows: jest.fn(() => Promise.resolve(o.recurrings ?? [])),
    } as never,
    { debts } as never,
    {} as never,
  );
  const view = jest.fn((userId: string) => {
    users.push(userId);
    return Promise.resolve({
      cashflow: {
        months: [
          { month: '2026-12', count: 0, ...ZERO_PARTS },
          {
            month: '2027-01',
            count: 2,
            ...ZERO_PARTS,
            income: 4_000_000,
            personal: 100_000,
          },
        ],
        expected: ZERO_PARTS,
      },
      missingRates: [],
    });
  });
  return {
    service: new FernanceDashboardService(forecast, { view } as never),
    writes,
    users,
    view,
  };
}

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2027, 0, 16, 10, 0, 0) });
});
afterEach(() => jest.useRealTimers());

const two = {
  specs: [
    debt({ key: 'credit:a' }),
    debt({
      key: 'credit:b',
      balance: '2400000',
      dues: [1, 2, 3, 4, 5, 6].map((m) => ({
        date: `2027-0${m}-25`,
        amount: '400000',
      })),
    }),
  ],
  metas: [meta('credit:a'), meta('credit:b')],
};

describe('evolución', () => {
  it('tres escenarios; no guarda nada y solo lee lo de la persona', async () => {
    const { service, writes, users } = setup(two);
    const r = await service.evolution('u1', { extraMonthly: 200_000 });
    const [contract, plan, extra] = r.evolution!.scenarios;
    expect(r.evolution!.principal).toBe('3600000.00');
    expect(contract.debtFreeDate).toBe('2027-06-25');
    expect(plan.debtFreeDate).toBe('2027-06-25');
    // 1.000.000 al mes: 3.600.000 en cuatro meses.
    expect(extra.debtFreeDate).toBe('2027-04-25');
    expect(extra.monthsEarlier).toBe(2);
    expect(writes).not.toHaveBeenCalled();
    expect(new Set(users.filter(Boolean))).toEqual(new Set(['u1']));
  });

  it('de una deuda compartida cuenta tu parte y las de otra persona no entran', async () => {
    const { service } = setup({
      specs: [...two.specs, debt({ key: 'credit:mama' })],
      metas: [
        meta('credit:a', { ownership: 'SHARED', sharePct: 25 }),
        meta('credit:b'),
        meta('credit:mama', { ownership: 'THIRD_PARTY' }),
      ],
    });
    const r = await service.evolution('u1', {});
    expect(r.evolution!.debts.map((d) => [d.key, d.principal])).toEqual([
      ['credit:a', '300000.00'],
      ['credit:b', '2400000.00'],
    ]);
    expect(r.notes.join(' ')).toContain('cuenta tu parte');
    expect(r.notes.join(' ')).toContain('credit:mama');
  });

  it('usa tu estrategia guardada si no escoges otra', async () => {
    const { service } = setup({
      ...two,
      settings: {
        strategy: { method: 'SNOWBALL', extraMonthly: 50_000, rollover: false },
      },
    });
    const saved = await service.evolution('u1', {});
    expect(saved).toMatchObject({
      extraMonthly: 50_000,
      savedMethod: 'SNOWBALL',
    });
    expect(saved.evolution!.method).toBe('SNOWBALL');
    expect(saved.evolution!.strategies[1].first?.key).toBe('credit:a');
    const other = await service.evolution('u1', {
      method: 'AVALANCHE',
      extraMonthly: 0,
    });
    expect(other).toMatchObject({ extraMonthly: 0 });
    expect(other.evolution!.method).toBe('AVALANCHE');
  });

  it('sin deudas lo dice sin fallar', async () => {
    const r = await setup().service.evolution('u1', {});
    expect(r.evolution).toBeNull();
  });

  it('revisa lo que llega de la pantalla', async () => {
    const errors = async (body: object) =>
      (await validate(plainToInstance(EvolutionDto, body))).length;
    expect(await errors({ extraMonthly: 0 })).toBe(0);
    expect(
      await errors({ lumpSums: [{ date: '2027-02-01', amount: 100 }] }),
    ).toBe(0);
    expect(await errors({ extraMonthly: -1 })).toBe(1);
    expect(await errors({ extraMonthly: '5' })).toBe(1);
    expect(await errors({ method: 'OTRA' })).toBe(1);
    expect(await errors({ lumpSums: [{ date: 'x', amount: 1 }] })).toBe(1);
    expect(
      await errors({ lumpSums: [{ date: '2027-02-01', amount: 0 }] }),
    ).toBe(1);
  });
});

describe('compromiso y flujo de caja', () => {
  it('el mes frente a tus ingresos, con la fórmula de Salud', async () => {
    const { service, writes, view } = setup({
      ...two,
      recurrings: [salary, rent],
    });
    const r = await service.view('u1');
    expect(view).toHaveBeenCalledWith(
      'u1',
      { from: '2027-01-01', to: '2027-01-31' },
      true,
    );
    expect(r.commitment[0]).toMatchObject({
      month: '2027-01',
      payment: '800000.00',
      left: '800000.00',
      income: '4000000.00',
      paymentPct: '20.00',
    });
    const months = r.cashflow.months;
    expect(months.map((m) => m.kind)).toEqual([
      'CURRENT',
      ...Array(6).fill('PROJECTED'),
    ]);
    // Enero: 4.000.000 − 100.000 − 300.000 (15 de 31 días de 620.000) − 900.000 − 800.000.
    expect(months[0].free).toBe(1_900_000);
    // Febrero: 4.000.000 − 620.000 − 900.000 − 800.000, lo mismo que dice Salud.
    expect(months[1].free).toBe(1_680_000);
    expect(r.commitment[1].freeMoney).toBe('1680000.00');
    // Al terminar la deuda A, en abril, solo queda la cuota de B.
    expect(months[3].total.installments).toBe(400_000);
    expect(r.cashflow.missingIncome).toBe(false);
    expect(writes).not.toHaveBeenCalled();
  });

  it('sin el ingreso de cada mes no calcula porcentajes ni dinero libre', async () => {
    const r = await setup(two).service.view('u1');
    expect(r.commitment[1]).toMatchObject({
      income: null,
      requiredPct: null,
      paymentPct: null,
      freeMoney: null,
    });
    expect(r.cashflow.missingIncome).toBe(true);
    expect(r.cashflow.months[1].free).toBeNull();
  });

  it('lo que ayudas a pagar va con las responsabilidades', async () => {
    const r = await setup({
      specs: [debt({ key: 'credit:mama' })],
      metas: [meta('credit:mama', { ownership: 'THIRD_PARTY' })],
      recurrings: [salary],
    }).service.view('u1');
    const [now, feb] = r.cashflow.months;
    expect(now.projected).toMatchObject({
      responsibilities: 400_000,
      installments: 0,
    });
    expect(feb.total).toMatchObject({
      responsibilities: 400_000,
      installments: 0,
    });
    expect(dec(r.commitment[0].payment).toNumber()).toBe(0);
  });
});
