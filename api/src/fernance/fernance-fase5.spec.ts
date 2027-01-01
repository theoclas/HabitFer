import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  CreditMode,
  CreditStatus,
  InstallmentStatus,
  Prisma,
  type FinancePlanningSettings,
} from '@prisma/client';
import {
  addMonthsKey,
  buildSchedule,
  dec,
  type DebtSpec,
  type FinanceAlert,
} from './engine';
import {
  alertSettingsOut,
  FernanceAlertsService,
  fortnightOf,
} from './fernance-alerts.service';
import { FernanceCreditFinanceService } from './fernance-credit-finance.service';
import { FernanceForecastService } from './fernance-forecast.service';
import { FernanceFxService } from './fernance-fx.service';
import type { DebtMeta } from './fernance-plans.service';
import {
  FernancePurchasesService,
  MAX_PURCHASES,
  parseInputs,
} from './fernance-purchases.service';
import { fileSlug, FernanceXlsxService } from './fernance-xlsx.service';
import { exportForecast, importForecast } from './finance-backup-forecast';

/**
 * Fase 5 (API): avisos, «¿Puedo permitirme esta compra?», las gráficas de un crédito y Excel. Números genéricos: nada
 * de los datos reales de nadie. Hoy es el 5 de enero de 2027.
 */

const D = (key: string) => new Date(`${key}T00:00:00Z`);
const money = (n: number) => new Prisma.Decimal(n);
const TODAY = '2027-01-05';

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2027, 0, 5, 10, 0, 0) });
});
afterEach(() => {
  jest.useRealTimers();
});

// ---------------------------------------------------------------- datos de mentiras (planeación real)

const account = (id: string, name: string, kind: string) => ({
  id,
  userId: 'u1',
  name,
  kind,
  type: 'PERSONAL',
  currency: 'COP',
  archivedAt: null,
  createdAt: D('2026-01-01'),
});
const ACCOUNTS = [
  account('ahorros', 'Ahorros', 'SAVINGS'),
  account('visa', 'Visa', 'CREDIT_CARD'),
];
const BALANCES: Record<string, number> = {
  ahorros: 3_000_000,
  visa: -500_000,
};

const recurring = (over: Record<string, unknown>) => ({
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
  account: ACCOUNTS[0],
  toAccount: null,
  ...over,
});
const RECURRINGS = [
  recurring({
    name: 'Salario',
    type: 'INCOME',
    amount: money(2_000_000),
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
    today: TODAY,
  },
  {
    key: 'card:visa',
    name: 'Visa',
    balance: '500000',
    monthlyRate: '0.025',
    dues: [],
    firstPaymentDate: '2027-01-10',
    paymentDay: 10,
    defaultPayment: '250000',
    steps: [],
    today: TODAY,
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
      balance: 500_000,
    }),
  ],
]);

function planning() {
  const writes: string[] = [];
  const prisma = {
    financeAccount: {
      findMany: jest.fn(() => Promise.resolve(ACCOUNTS)),
      findFirst: jest.fn((args: { where: { id: string } }) =>
        Promise.resolve(ACCOUNTS.find((a) => a.id === args.where.id) ?? null),
      ),
    },
    financePlanningSettings: {
      findUnique: jest.fn(() =>
        Promise.resolve({
          id: 's1',
          userId: 'u1',
          loadLow: money(20),
          loadModerate: money(30),
          loadHigh: money(40),
          cardAlertPct: money(80),
          capacityLimitPct: money(35),
          variableMonthly: money(600_000),
          essentialMonthly: null,
          familyMonthly: null,
          minSavingsMonthly: null,
          reserveMonthly: null,
          strategy: null,
          updatedAt: D('2027-01-01'),
        }),
      ),
    },
    creditPayment: { findMany: jest.fn(async () => []) },
    creditInstallment: { findMany: jest.fn(async () => []) },
    financeTransaction: {
      findFirst: jest.fn(() => Promise.resolve(null)),
      findMany: jest.fn(() => Promise.resolve([])),
    },
    financeGoal: { findMany: jest.fn(() => Promise.resolve([])) },
    financePurchase: {
      count: jest.fn(() => Promise.resolve(0)),
      findFirst: jest.fn(() => Promise.resolve(null)),
      findMany: jest.fn(() => Promise.resolve([])),
      create: jest.fn((a: { data: Record<string, unknown> }) => {
        writes.push('purchase.create');
        return Promise.resolve({
          id: 'p1',
          createdAt: D(TODAY),
          updatedAt: D(TODAY),
          ...a.data,
        });
      }),
      update: jest.fn(() => Promise.resolve(writes.push('purchase.update'))),
      delete: jest.fn(() => Promise.resolve(writes.push('purchase.delete'))),
    },
  };
  const ledger = {
    scope: jest.fn(() =>
      Promise.resolve({
        accounts: ACCOUNTS,
        ids: new Set(ACCOUNTS.map((a) => a.id)),
        account: null,
      }),
    ),
    balances: jest.fn((_u: string, _d: string, ids: string[]) =>
      Promise.resolve(new Map(ids.map((id) => [id, BALANCES[id] ?? 0]))),
    ),
  };
  const fx = new FernanceFxService({} as never);
  jest.spyOn(fx, 'rows').mockResolvedValue([]);
  const plans = {
    // Sin «Tu camino» (sin la proyección del resumen): el deslizador usa sus propias cifras.
    pathInputs: jest.fn(() => Promise.resolve(null)),
    debts: jest.fn(() =>
      Promise.resolve({
        specs: SPECS,
        meta: META,
        notes: [],
        cards: [
          {
            id: 'visa',
            name: 'Visa',
            currency: 'COP',
            debt: 500_000,
            limit: 600_000,
            next: {
              date: '2027-01-10',
              amount: 50_000,
              overdue: false,
              estimated: false,
            },
          },
        ],
      }),
    ),
  };
  const forecast = new FernanceForecastService(
    prisma as never,
    ledger as never,
    fx,
    { activeRows: jest.fn(() => Promise.resolve(RECURRINGS)) } as never,
    plans as never,
    { overview: jest.fn() } as never,
  );
  return { prisma, forecast, plans, writes };
}

// ---------------------------------------------------------------- compras

const MOTO = {
  name: 'Moto',
  price: 10_000_000,
  downPayment: 2_000_000,
  eaPercent: 24,
  termMonths: 24,
  insurance: 80_000,
  fuel: 120_000,
  soat: 600_000,
  replacedMonthly: 150_000,
  horizonMonths: 24,
};

describe('«¿Puedo permitirme esta compra?»', () => {
  it('compara las seis opciones con una sola lectura de tus datos y no guarda nada', async () => {
    const { prisma, forecast, plans, writes } = planning();
    const service = new FernancePurchasesService(prisma as never, forecast);
    const r = await service.preview('u1', MOTO);
    expect(r.options.map((o) => o.variant)).toEqual([
      'NOW',
      'IN_3',
      'IN_6',
      'MORE_DOWN',
      'CASH',
      'KEEP',
    ]);
    expect(plans.debts).toHaveBeenCalledTimes(1);
    expect(writes).toEqual([]);
    // La cuota sale del motor: 8 M a 24 % E.A. en 24 meses.
    expect(Number(r.costs?.financed)).toBe(8_000_000);
    expect(Number(r.costs?.installment)).toBeGreaterThan(400_000);
    expect(Number(r.costs?.installment)).toBeLessThan(430_000);
    const cash = r.options.find((o) => o.variant === 'CASH');
    expect(Number(cash?.costs?.installment ?? 0)).toBe(0);
    expect(r.options.find((o) => o.variant === 'KEEP')?.costs).toBeNull();
    expect(r.options[0].months.length).toBeGreaterThan(0);
    expect(r.conclusion.headline.length).toBeGreaterThan(0);
    expect(r.estimated).toBe(true);
    // La carga del mes que viene con la cuota es mayor que sin ella.
    expect(Number(r.load.after)).toBeGreaterThan(Number(r.load.before));
  });

  it('si hay que financiar, pide la tasa (nunca la inventa)', async () => {
    const { prisma, forecast } = planning();
    const service = new FernancePurchasesService(prisma as never, forecast);
    await expect(
      service.preview('u1', { ...MOTO, eaPercent: null }),
    ).rejects.toThrow(BadRequestException);
  });

  it('guarda hasta el máximo y solo encuentra las compras de quien las pide', async () => {
    const { prisma, forecast } = planning();
    const service = new FernancePurchasesService(prisma as never, forecast);
    const saved = await service.create('u1', { ...MOTO, name: '  Moto  ' });
    expect(saved.name).toBe('Moto');
    expect(saved.inputs.price).toBe(10_000_000);
    expect(saved.inputs.maintenance).toBeNull();
    prisma.financePurchase.count.mockResolvedValue(MAX_PURCHASES);
    await expect(service.create('u1', MOTO)).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.remove('u2', 'p1')).rejects.toThrow(NotFoundException);
    expect(prisma.financePurchase.findFirst).toHaveBeenLastCalledWith({
      where: { id: 'p1', userId: 'u2' },
    });
    expect(prisma.financePurchase.delete).not.toHaveBeenCalled();
  });

  it('lo guardado se lee sin confiar en su forma', () => {
    expect(parseInputs('nada')).toMatchObject({
      price: 0,
      downPayment: 0,
      eaPercent: null,
      horizonMonths: 24,
    });
    expect(
      parseInputs({ price: 5, horizonMonths: 36, fuel: 'x' }),
    ).toMatchObject({ price: 5, horizonMonths: 36, fuel: null });
  });
});

// ---------------------------------------------------------------- avisos

const alert = (over: Partial<FinanceAlert>): FinanceAlert => ({
  key: 'DUE_SOON:card:visa:2027-01-10',
  code: 'DUE_SOON',
  level: 'warning',
  title: 'Vence un pago',
  text: 'En 5 días vence tu tarjeta Visa: $ 50.000 (10 de enero de 2027).',
  privateText: 'Pronto vence un pago.',
  link: '/cards/visa',
  date: '2027-01-10',
  fingerprint: 'aaaaaaaa',
  data: {},
  ...over,
});
const GOOD = alert({
  key: 'CAPITAL_REDUCED:2027-01',
  code: 'CAPITAL_REDUCED',
  level: 'good',
  text: 'Este mes has reducido tu capital pendiente en $ 800.000.',
  privateText: 'Este mes bajó lo que debes.',
  fingerprint: 'bbbbbbbb',
});

const settingsRow = (
  over: Partial<FinancePlanningSettings> = {},
): FinancePlanningSettings =>
  ({
    id: 's1',
    userId: 'u1',
    alertsPush: true,
    alertsEmail: false,
    alertsWhatsapp: true,
    alertsDetail: false,
    alertsInsist: false,
    alertsDaysBefore: 5,
    alertsTime: '08:00',
    alertsSentOn: null,
    ...over,
  }) as unknown as FinancePlanningSettings;

function alertsSetup(
  opts: {
    states?: {
      key: string;
      dismissedPrint: string | null;
      notifiedPrint: string | null;
    }[];
    settings?: FinancePlanningSettings | null;
    pushSent?: number;
  } = {},
) {
  const calls: string[] = [];
  const prisma = {
    financePlanningSettings: {
      findUnique: jest.fn(() =>
        Promise.resolve(
          opts.settings === undefined ? settingsRow() : opts.settings,
        ),
      ),
      findMany: jest.fn(() => Promise.resolve([settingsRow()])),
      update: jest.fn(() => Promise.resolve(calls.push('sentOn'))),
      upsert: jest.fn(() => Promise.resolve({})),
    },
    financeAlertState: {
      findMany: jest.fn(() => Promise.resolve(opts.states ?? [])),
      upsert: jest.fn(() => Promise.resolve(calls.push('notified'))),
      updateMany: jest.fn(() => Promise.resolve({ count: 1 })),
    },
    pushSubscription: { count: jest.fn(() => Promise.resolve(1)) },
    user: {
      findUnique: jest.fn(() =>
        Promise.resolve({ _count: { whatsappNumbers: 1 } }),
      ),
    },
  };
  const push = {
    enabled: true,
    sendToUser: jest.fn(() =>
      Promise.resolve({
        sent: opts.pushSent ?? 1,
        removed: 0,
      }),
    ),
  };
  const email = {
    enabled: true,
    financeAlerts: jest.fn(() => Promise.resolve(true)),
  };
  const whatsapp = {
    enabled: true,
    financeAlerts: jest.fn(() => Promise.resolve(1)),
  };
  const service = new FernanceAlertsService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    push as never,
    email as never,
    whatsapp as never,
  );
  const compute = jest.spyOn(service, 'compute').mockImplementation(() => {
    calls.push('compute');
    return Promise.resolve([alert({}), GOOD]);
  });
  return { service, prisma, push, email, whatsapp, compute, calls };
}

describe('Avisos', () => {
  it('la quincena va del 1 al 15 o del 16 al último día', () => {
    expect(fortnightOf('2027-01-05')).toEqual({
      from: '2027-01-01',
      to: '2027-01-15',
    });
    expect(fortnightOf('2027-02-20')).toEqual({
      from: '2027-02-16',
      to: '2027-02-28',
    });
  });

  it('por defecto ninguna vía está encendida y no van cifras por fuera', () => {
    expect(alertSettingsOut(null)).toEqual({
      push: false,
      email: false,
      whatsapp: false,
      detail: false,
      insist: false,
      daysBefore: 5,
      time: '08:00',
      sentOn: null,
    });
  });

  it('uno oculto no se ve mientras siga igual; si cambia, vuelve', async () => {
    const same = alertsSetup({
      states: [
        {
          key: 'DUE_SOON:card:visa:2027-01-10',
          dismissedPrint: 'aaaaaaaa',
          notifiedPrint: null,
        },
      ],
    });
    const a = await same.service.list('u1');
    expect(a.alerts.map((x) => x.code)).toEqual(['CAPITAL_REDUCED']);
    expect(a.hidden.map((x) => x.code)).toEqual(['DUE_SOON']);
    const changed = alertsSetup({
      states: [
        {
          key: 'DUE_SOON:card:visa:2027-01-10',
          dismissedPrint: 'cccccccc',
          notifiedPrint: null,
        },
      ],
    });
    const b = await changed.service.list('u1');
    expect(b.alerts.map((x) => x.code)).toEqual([
      'DUE_SOON',
      'CAPITAL_REDUCED',
    ]);
  });

  it('el resumen del día: se marca primero, sale por las vías encendidas y sin cifras si no pediste el detalle', async () => {
    const { service, push, email, whatsapp, prisma, calls } = alertsSetup();
    const r = await service.sendDigest(settingsRow(), TODAY);
    expect(r).toEqual({ sent: true, count: 1 });
    expect(calls[0]).toBe('sentOn');
    expect(push.sendToUser).toHaveBeenCalledTimes(1);
    expect(email.financeAlerts).not.toHaveBeenCalled();
    expect(whatsapp.financeAlerts).toHaveBeenCalledTimes(1);
    const payload = (push.sendToUser.mock.calls[0] as unknown[])[1] as {
      body: string;
      url: string;
    };
    // Ni montos ni nombres (el número de avisos sí).
    expect(payload.body).not.toMatch(/\$|Visa|50\.000/);
    expect(payload.url).toBe('/app/fernance');
    // Lo bueno (capital que bajó) no va en el resumen: solo el aviso que pide algo.
    expect(prisma.financeAlertState.upsert).toHaveBeenCalledTimes(1);
  });

  it('no repite lo ya enviado mientras siga igual', async () => {
    const { service, push, whatsapp } = alertsSetup({
      states: [
        {
          key: 'DUE_SOON:card:visa:2027-01-10',
          dismissedPrint: null,
          notifiedPrint: 'aaaaaaaa',
        },
      ],
    });
    await expect(service.sendDigest(settingsRow(), TODAY)).resolves.toEqual({
      sent: false,
      count: 0,
    });
    expect(push.sendToUser).not.toHaveBeenCalled();
    expect(whatsapp.financeAlerts).not.toHaveBeenCalled();
  });

  it('si no salió por ninguna vía, no se marca como enviado', async () => {
    const { service, prisma, whatsapp } = alertsSetup({ pushSent: 0 });
    whatsapp.financeAlerts.mockResolvedValue(0);
    const r = await service.sendDigest(settingsRow(), TODAY);
    expect(r.sent).toBe(false);
    expect(prisma.financeAlertState.upsert).not.toHaveBeenCalled();
  });

  it('el reloj busca a quien ya le llegó la hora y hoy no se ha revisado (solo cuentas activas)', async () => {
    const { service, prisma } = alertsSetup();
    const r = await service.sendDue(new Date(2027, 0, 5, 8, 10, 0));
    expect(r).toEqual({ checked: 1, sent: 1 });
    const where = JSON.stringify(
      (prisma.financePlanningSettings.findMany.mock.calls[0] as unknown[])[0],
    );
    expect(where).toContain('"alertsTime":{"lte":"08:10"}');
    expect(where).toContain('"status":"ACTIVE"');
  });

  it('la prueba pide al menos una vía encendida', async () => {
    const { service, push } = alertsSetup({
      settings: settingsRow({ alertsPush: false, alertsWhatsapp: false }),
    });
    const r = await service.test('u1');
    expect(r.ok).toBe(false);
    expect(push.sendToUser).not.toHaveBeenCalled();
  });

  it('salen de los cálculos de verdad: el pago de la tarjeta que vence, la quincena y el capital que bajó', async () => {
    const { prisma, forecast } = planning();
    const calendar = jest.fn(() =>
      Promise.resolve({
        quincenas: [
          {
            key: '2027-01-Q1',
            from: '2027-01-01',
            to: '2027-01-15',
            income: '2000000.00',
            expense: '2600000.00',
            net: '-600000.00',
            closing: '2400000.00',
            lowest: '1800000.00',
          },
        ],
      }),
    );
    const service = new FernanceAlertsService(
      {
        ...prisma,
        creditPaymentAllocation: {
          aggregate: jest.fn(() =>
            Promise.resolve({
              _sum: { amount: money(800_000) },
            }),
          ),
        },
      } as never,
      forecast,
      { calendar } as never,
      { activeWith: jest.fn(() => Promise.resolve([])) } as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const facts = await service.facts('u1', 5);
    expect(facts.dues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          ref: 'card:visa',
          dueDate: '2027-01-10',
          amount: 50_000,
        }),
        expect.objectContaining({ ref: 'credit:c1', dueDate: '2027-01-25' }),
      ]),
    );
    expect(facts.capitalReduced).toEqual({
      month: '2027-01',
      amount: '800000.00',
    });
    const codes = (await service.compute('u1', 5)).map((a) => a.code);
    expect(codes).toEqual(
      expect.arrayContaining(['DUE_SOON', 'FORTNIGHT_DEFICIT', 'CARD_USAGE']),
    );
    expect(codes).toContain('CAPITAL_REDUCED');
  });
});

// ---------------------------------------------------------------- gráficas de un crédito

const inst = (
  k: number,
  due: string,
  status: InstallmentStatus,
  over: Record<string, unknown> = {},
) => ({
  id: `i${k}`,
  creditId: 'c1',
  dueDate: D(due),
  amount: money(200_000),
  status,
  paidAt: null,
  paidDate: status === InstallmentStatus.PAID ? D(due) : null,
  paidAmount: null,
  paidAccountId: null,
  seq: k,
  termsId: null,
  principalPart: null,
  interestPart: null,
  insurancePart: null,
  feesPart: null,
  lateInterestPart: null,
  openingBalance: null,
  closingBalance: null,
  supersededAt: null,
  supersededReason: null,
  supersededCause: null,
  supersededPaymentId: null,
  paidByPayments: false,
  coveredAmount: money(0),
  ...over,
});

function chartsService(credit: unknown, firstTerms: unknown = null) {
  const prisma = {
    credit: { findFirst: jest.fn(() => Promise.resolve(credit)) },
    creditTerms: { findFirst: jest.fn(() => Promise.resolve(firstTerms)) },
  };
  return new FernanceCreditFinanceService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
  );
}

const baseCredit = {
  id: 'c1',
  userId: 'u1',
  accountId: 'ahorros',
  name: 'Moto',
  currency: 'COP',
  totalAmount: money(800_000),
  installmentAmount: money(200_000),
  status: CreditStatus.ACTIVE,
  originalPrincipal: null,
  account: { id: 'ahorros', name: 'Ahorros', color: null, archivedAt: null },
  charges: [],
  payments: [],
};

describe('Gráficas de un crédito', () => {
  it('sin tasa: el saldo con sus cuotas, lo pagado frente a lo que tocaba, y dice por qué faltan las demás', async () => {
    const service = chartsService({
      ...baseCredit,
      mode: CreditMode.SIMPLE,
      terms: [],
      installments: [
        inst(1, '2026-11-20', InstallmentStatus.PAID),
        inst(2, '2026-12-20', InstallmentStatus.PENDING),
        inst(3, '2027-01-20', InstallmentStatus.PENDING),
        inst(4, '2027-02-20', InstallmentStatus.PENDING),
      ],
    });
    const r = await service.creditCharts('u1', 'c1');
    expect(r.balance.points[0]).toEqual({
      date: '2026-11-20',
      real: '600000.00',
      projected: null,
    });
    const today = r.balance.points.find((p) => p.date === TODAY);
    expect(today).toEqual({
      date: TODAY,
      real: '600000.00',
      projected: '600000.00',
    });
    // La vencida de diciembre sigue debiéndose: la línea no llega a cero.
    expect(r.balance.points[r.balance.points.length - 1]).toEqual({
      date: '2027-02-20',
      real: null,
      projected: '200000.00',
    });
    expect(r.balance.message).toContain('1 cuota vencida');
    expect(r.paidVsExpected.points[r.paidVsExpected.points.length - 1]).toEqual(
      { month: '2027-01', expected: '400000.00', paid: '200000.00' },
    );
    expect(r.years.rows).toBeNull();
    expect(r.years.message).toContain('completa su información financiera');
  });

  it('con tasa: capital e intereses que cuadran con la tabla y el plan igual al del principio', async () => {
    const start = addMonthsKey(TODAY, -2);
    const first = addMonthsKey(start, 1);
    const schedule = buildSchedule({
      system: 'FRENCH',
      principal: '1200000',
      rate: { percent: '24', kind: 'EA' },
      startDate: start,
      firstDueDate: first,
      periods: 12,
    });
    const terms = {
      id: 't1',
      creditId: 'c1',
      version: 1,
      reason: 'INITIAL',
      effectiveFrom: D(start),
      system: 'FRENCH',
      periodMonths: 1,
      dayCount: 'MONTHLY_UNIFORM',
      hasInterest: true,
      rateType: 'FIXED',
      rateInput: money(24),
      rateKind: 'EA',
      compoundingPerYear: null,
      rateTiming: null,
      eaRate: new Prisma.Decimal('0.24'),
      periodicRate: null,
      rateSource: 'CONTRACT',
      startDate: D(start),
      principal: money(1_200_000),
      accruedInterest: money(0),
      lateInterest: money(0),
      otherAccrued: money(0),
      declaredDebt: null,
      periods: 12,
      installment: null,
      firstDueDate: D(first),
      customPlan: null,
      manualRows: null,
      dueDay: null,
      principalPart: null,
      firstInstallment: null,
      referencePrincipal: null,
      accruedSince: null,
      balanceDate: null,
      arrears: null,
      undoneAt: null,
      note: null,
      supersededAt: null,
      createdAt: D(start),
    };
    const installments = schedule.rows.map((row, k) =>
      inst(
        k + 1,
        row.date,
        row.date < TODAY ? InstallmentStatus.PAID : InstallmentStatus.PENDING,
        {
          amount: money(Number(row.payment)),
          termsId: 't1',
          principalPart: money(Number(row.principal)),
          interestPart: money(Number(row.interest)),
          insurancePart: money(0),
          feesPart: money(0),
          lateInterestPart: money(0),
          openingBalance: money(Number(row.openingBalance)),
          closingBalance: money(Number(row.closingBalance)),
        },
      ),
    );
    const service = chartsService(
      {
        ...baseCredit,
        mode: CreditMode.FINANCIAL,
        terms: [terms],
        installments,
      },
      terms,
    );
    const r = await service.creditCharts('u1', 'c1');
    const years = r.years.rows ?? [];
    const principal = years.reduce((s, y) => s.plus(y.principal), dec(0));
    expect(principal.toFixed(2)).toBe('1200000.00');
    expect(r.installments.rows).toHaveLength(12);
    // Hoy, lo real y lo proyectado se unen en el capital que falta.
    const today = r.balance.points.find((p) => p.date === TODAY);
    expect(today?.real).toBe(today?.projected);
    // La cuota de hoy todavía no se paga: falta lo que dejó la primera.
    expect(today?.real).toBe(schedule.rows[0].closingBalance);
    expect(r.balance.points[r.balance.points.length - 1].projected).toBe(
      '0.00',
    );
    expect(r.extras.points).toBeNull();
    expect(r.plans.points).toBeNull();
    expect(r.plans.message).toContain('mismo del principio');
    expect(r.estimated).toBe(true);
  });
});

// ---------------------------------------------------------------- Excel

describe('Excel', () => {
  it('nombres de archivo sin tildes ni símbolos', () => {
    expect(fileSlug('Crédito Moto  #2')).toBe('credito-moto-2');
    expect(fileSlug('¡¡¡')).toBe('credito');
  });

  it('la lista de créditos sale como un libro de Excel con su nombre de archivo', async () => {
    const credits = {
      list: jest.fn(() =>
        Promise.resolve([
          {
            name: 'Moto',
            institution: 'Banco',
            kind: 'MOTORCYCLE',
            status: 'ACTIVE',
            currency: 'COP',
            originalPrincipal: 1_200_000,
            totalAmount: 1_400_000,
            principalOutstanding: 1_000_000,
            pendingTotal: 1_100_000,
            terms: {
              eaRate: '0.24',
              principal: 1_200_000,
              installment: 113_000,
            },
            installmentAmount: 113_000,
            plannedPayment: null,
            paidCount: 2,
            pendingCount: 10,
            overdueCount: 0,
            nextDue: { dueDate: '2027-01-20' },
            capitalProgress: { percent: '16.7' },
            installments: [{ status: 'PENDING', dueDate: '2027-11-20' }],
          },
        ]),
      ),
    };
    const xlsx = new FernanceXlsxService(
      credits as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const file = await xlsx.creditsList('u1');
    expect(file.filename).toBe(`ferfinance-creditos-${TODAY}.xlsx`);
    expect(file.buffer.subarray(0, 2).toString()).toBe('PK');
  });
});

describe('Respaldo v7', () => {
  it('lleva las compras guardadas y los días y la hora de los avisos', async () => {
    const prisma = {
      financePlanningSettings: {
        findUnique: jest.fn(async () => ({
          loadLow: 20,
          loadModerate: 30,
          loadHigh: 40,
          cardAlertPct: 80,
          capacityLimitPct: 35,
          variableMonthly: 0,
          essentialMonthly: 0,
          familyMonthly: 0,
          minSavingsMonthly: 0,
          reserveMonthly: 0,
          strategy: null,
          alertsPush: true,
          alertsEmail: false,
          alertsWhatsapp: true,
          alertsDetail: false,
          alertsInsist: true,
          alertsDaysBefore: 7,
          alertsTime: '06:30',
        })),
      },
      financeScenario: { findMany: jest.fn(async () => []) },
      financeGoal: { findMany: jest.fn(async () => []) },
      financePurchase: {
        findMany: jest.fn(async () => [
          {
            name: 'Moto',
            inputs: {
              price: 9_000_000,
              downPayment: 1_000_000,
              eaPercent: 26,
              termMonths: 36,
              horizonMonths: 24,
            },
            createdAt: new Date('2026-12-01T15:00:00Z'),
          },
        ]),
      },
    };
    const out = await exportForecast(prisma as never, 'u1');
    expect(out.planningSettings?.alerts).toEqual({
      push: true,
      email: false,
      whatsapp: true,
      detail: false,
      insist: true,
      daysBefore: 7,
      time: '06:30',
    });
    expect(out.purchases).toEqual([
      expect.objectContaining({
        name: 'Moto',
        inputs: expect.objectContaining({
          price: 9_000_000,
          eaPercent: 26,
          termMonths: 36,
          insurance: null,
        }),
      }),
    ]);
  });

  it('al importar, los avisos quedan apagados y solo entran las compras que cuadran', async () => {
    const created: { model: string; data: Record<string, unknown> }[] = [];
    const make =
      (model: string) => async (args: { data: Record<string, unknown> }) => {
        created.push({ model, data: args.data });
        return { id: `${model}-new` };
      };
    const prisma = {
      financePlanningSettings: {
        findUnique: jest.fn(async () => null),
        create: jest.fn(make('settings')),
      },
      financeScenario: {
        findMany: jest.fn(async () => []),
        create: jest.fn(make('scenario')),
      },
      financeGoal: {
        findMany: jest.fn(async () => []),
        create: jest.fn(make('goal')),
      },
      financeAccount: { findMany: jest.fn(async () => []) },
      financePurchase: {
        findMany: jest.fn(async () => [{ name: 'Computador' }]),
        create: jest.fn(make('purchase')),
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
        planningSettings: {
          loadLow: 20,
          loadModerate: 30,
          loadHigh: 40,
          alerts: {
            push: true,
            email: true,
            whatsapp: true,
            detail: true,
            insist: true,
            daysBefore: 9,
            time: '07:30',
          },
        },
        purchases: [
          {
            name: 'computador',
            inputs: { price: 4_500_000, downPayment: 4_500_000 },
          }, // ya existe
          {
            name: 'Moto',
            inputs: {
              price: 9_000_000,
              downPayment: 1_000_000,
              eaPercent: 26,
              termMonths: 36,
            },
          },
          {
            name: 'Sin tasa',
            inputs: {
              price: 9_000_000,
              downPayment: 1_000_000,
              termMonths: 36,
            },
          }, // falta la tasa
          {
            name: 'Inicial alta',
            inputs: { price: 1_000_000, downPayment: 2_000_000 },
          }, // no cuadra
          {
            name: 'Gigante',
            inputs: {
              price: 5e15,
              downPayment: 0,
              eaPercent: 10,
              termMonths: 12,
            },
          }, // se pasa
          {
            name: 'Plazo raro',
            inputs: {
              price: 1_000_000,
              downPayment: 0,
              eaPercent: 10,
              termMonths: 2.5,
            },
          },
        ],
      },
      { accountMap: new Map(), creditMap: new Map() },
      report,
    );
    expect(report).toEqual({
      planningSettings: 1,
      scenarios: 0,
      goals: 0,
      purchases: 1,
    });
    const settings = created.find((c) => c.model === 'settings')?.data;
    expect(settings).toMatchObject({
      alertsInsist: true,
      alertsDaysBefore: 9,
      alertsTime: '07:30',
    });
    for (const k of [
      'alertsPush',
      'alertsEmail',
      'alertsWhatsapp',
      'alertsDetail',
    ])
      expect(settings?.[k]).toBeUndefined();
    const purchase = created.find((c) => c.model === 'purchase')?.data;
    expect(purchase).toMatchObject({
      name: 'Moto',
      inputs: expect.objectContaining({
        price: 9_000_000,
        downPayment: 1_000_000,
        eaPercent: 26,
        termMonths: 36,
        horizonMonths: 24,
      }),
    });
  });
});
