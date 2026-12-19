import { Prisma } from '@prisma/client';
import { buildAlerts, type AlertDue, type AlertFacts } from './engine';
import {
  FernanceRecurringService,
  pausedOccurrences,
  ruleOf,
} from './fernance-recurring.service';
import { FernanceResponsibilitiesService } from './fernance-responsibilities.service';
import {
  groupOfCategory,
  monthOccurrences,
  occurrenceStatus,
  responsibilityDues,
  RESPONSIBILITY_PRESETS,
  type DoneOccurrence,
} from './fernance-responsibilities.utils';

/**
 * Responsabilidades (arriendo, servicios, suscripciones, pasajes): los totales del mes, los estados, los grupos, los
 * avisos y «reanudar» sin cobrar lo de la pausa. Números genéricos: nada de los datos reales de nadie.
 */

const TODAY = '2026-12-19';
const D = (key: string) => new Date(`${key}T00:00:00.000Z`);
const money = (v: number) => new Prisma.Decimal(v);

const account = (over: Record<string, unknown> = {}) => ({
  id: 'ahorros',
  userId: 'u1',
  name: 'Ahorros',
  kind: 'SAVINGS',
  type: 'PERSONAL',
  currency: 'COP',
  archivedAt: null as Date | null,
  ...over,
});

let seq = 0;
const row = (over: Record<string, unknown> = {}) => ({
  id: `r${++seq}`,
  userId: 'u1',
  type: 'EXPENSE',
  name: 'Fijo',
  amount: money(100_000),
  estimated: false,
  family: false,
  accountId: 'ahorros',
  toAccountId: null,
  categoryId: null,
  frequency: 'MONTHLY',
  intervalCount: 1,
  dayOfMonth: 5,
  secondDay: null,
  month: null,
  startDate: D('2026-01-01'),
  endDate: null,
  weekendShift: 'NONE',
  note: null,
  archivedAt: null as Date | null,
  createdAt: D('2026-01-01'),
  updatedAt: D('2026-01-01'),
  account: account(),
  toAccount: null,
  category: null as null | {
    id: string;
    name: string;
    icon: string | null;
    systemKey: string | null;
    parent: { systemKey: string | null } | null;
  },
  occurrences: [] as {
    dueDate: Date;
    status: 'CONFIRMED' | 'SKIPPED';
    transactionId: string | null;
  }[],
  ...over,
});

const cat = (systemKey: string | null, parent: string | null = null) => ({
  id: `cat-${systemKey ?? parent ?? 'x'}`,
  name: systemKey ?? 'Mía',
  icon: null,
  systemKey,
  parent: parent ? { systemKey: parent } : null,
});

describe('Grupos y sugerencias', () => {
  it('cada categoría cae en su grupo (por la categoría de arriba); sin categoría, «Otras»', () => {
    expect(groupOfCategory(cat('vivienda-arriendo', 'vivienda'))).toBe(
      'vivienda',
    );
    expect(groupOfCategory(cat('hogar'))).toBe('vivienda');
    expect(groupOfCategory(cat('servicios-luz', 'servicios'))).toBe(
      'servicios',
    );
    // Una categoría propia debajo de «Servicios» (sin llave) va con su categoría de arriba.
    expect(groupOfCategory(cat(null, 'servicios'))).toBe('servicios');
    expect(groupOfCategory(cat('deporte'))).toBe('suscripciones');
    expect(groupOfCategory(cat('transporte-publico'))).toBe('transporte');
    expect(groupOfCategory(cat('salud-prepagada', 'salud'))).toBe('salud');
    expect(groupOfCategory(cat('bancos-manejo', 'bancos'))).toBe('otras');
    expect(groupOfCategory(cat(null))).toBe('otras');
    expect(groupOfCategory(null)).toBe('otras');
  });

  it('las sugerencias usan categorías que existen por defecto y no se repiten', () => {
    const keys = RESPONSIBILITY_PRESETS.map((p) => p.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const p of RESPONSIBILITY_PRESETS)
      expect(groupOfCategory(cat(p.systemKey))).toBe(p.group);
    expect(
      RESPONSIBILITY_PRESETS.find((p) => p.key === 'pasajes'),
    ).toMatchObject({
      helper: 'fare',
      estimated: true,
    });
    expect(
      RESPONSIBILITY_PRESETS.find((p) => p.key === 'soat')?.frequency,
    ).toBe('YEARLY');
  });
});

describe('Estado de cada vez en el mes', () => {
  const rule = ruleOf(row({ dayOfMonth: 10 }));
  const range = { from: '2026-12-01', to: '2026-12-31' };

  it('pagada, saltada, se pasó la fecha, vence hoy o por pagar', () => {
    const o = { dueDate: '2026-12-10', date: '2026-12-10' };
    const paid: DoneOccurrence = {
      status: 'CONFIRMED',
      paidAmount: 1,
      paidDate: '2026-12-10',
    };
    expect(occurrenceStatus(o, paid, TODAY)).toBe('PAID');
    expect(
      occurrenceStatus(
        o,
        { status: 'SKIPPED', paidAmount: null, paidDate: null },
        TODAY,
      ),
    ).toBe('SKIPPED');
    expect(occurrenceStatus(o, undefined, TODAY)).toBe('OVERDUE');
    expect(
      occurrenceStatus({ dueDate: TODAY, date: TODAY }, undefined, TODAY),
    ).toBe('TODAY');
    expect(
      occurrenceStatus(
        { dueDate: '2026-12-28', date: '2026-12-28' },
        undefined,
        TODAY,
      ),
    ).toBe('PENDING');
  });

  it('lo pagado guarda lo que se pagó de verdad (no lo planeado)', () => {
    const done = new Map<string, DoneOccurrence>([
      [
        '2026-12-10',
        { status: 'CONFIRMED', paidAmount: 98_500, paidDate: '2026-12-11' },
      ],
    ]);
    const { thisMonth } = monthOccurrences(rule, range, done, TODAY, 100_000);
    expect(thisMonth).toEqual([
      {
        dueDate: '2026-12-10',
        date: '2026-12-10',
        status: 'PAID',
        amount: 100_000,
        paidAmount: 98_500,
        paidDate: '2026-12-11',
      },
    ]);
  });

  it('en el mes de hoy salen también las de antes sin pagar (de los últimos dos meses); en otro mes no', () => {
    const now = monthOccurrences(rule, range, new Map(), TODAY, 100_000);
    expect(now.thisMonth.map((o) => o.status)).toEqual(['OVERDUE']);
    // El 10 de octubre ya está fuera de los dos meses; el 10 de noviembre no.
    expect(now.earlier.map((o) => [o.dueDate, o.status])).toEqual([
      ['2026-11-10', 'OVERDUE'],
    ]);

    const next = monthOccurrences(
      rule,
      { from: '2027-01-01', to: '2027-01-31' },
      new Map(),
      TODAY,
      100_000,
    );
    expect(next.thisMonth.map((o) => [o.dueDate, o.status])).toEqual([
      ['2027-01-10', 'PENDING'],
    ]);
    expect(next.earlier).toEqual([]);
  });

  it('si cae en fin de semana se mira la fecha real (el sábado 5 pasa al lunes 7)', () => {
    const shifted = ruleOf(row({ dayOfMonth: 5, weekendShift: 'AFTER' }));
    const { thisMonth } = monthOccurrences(shifted, range, new Map(), TODAY, 1);
    expect(thisMonth[0]).toMatchObject({
      dueDate: '2026-12-05',
      date: '2026-12-07',
    });
  });
});

describe('Avisos de las responsabilidades', () => {
  it('lo que se pasó sin marcar y lo que viene (no lo pagado, ni lo pausado, ni los ingresos)', () => {
    const rows = [
      row({
        id: 'arriendo',
        name: 'Arriendo',
        dayOfMonth: 5,
        occurrences: [
          {
            dueDate: D('2026-11-05'),
            status: 'CONFIRMED',
            transactionId: 't1',
          },
        ],
      }),
      row({
        id: 'luz',
        name: 'Luz',
        dayOfMonth: 22,
        estimated: true,
        startDate: D('2026-11-01'),
      }),
      row({ id: 'gym', name: 'Gimnasio', archivedAt: D('2026-12-01') }),
      row({ id: 'sueldo', type: 'INCOME', name: 'Sueldo' }),
      row({
        id: 'vieja',
        name: 'De una cuenta archivada',
        account: account({ archivedAt: D('2026-12-01') }),
      }),
    ];
    const dues = responsibilityDues(rows, TODAY, '2027-01-02');
    expect(dues.map((d) => [d.ref, d.dueDate])).toEqual([
      ['bill:arriendo', '2026-12-05'],
      ['bill:luz', '2026-11-22'],
      ['bill:luz', '2026-12-22'],
    ]);
    expect(dues[0]).toMatchObject({
      kind: 'bill',
      name: 'Arriendo',
      amount: 100_000,
      currency: 'COP',
    });
    expect(dues[2].estimated).toBe(true);
  });

  const facts = (dues: AlertDue[]): AlertFacts => ({
    today: TODAY,
    daysBefore: 5,
    dues,
    fortnight: null,
    cash: null,
    cashWithoutExtra: null,
    extraTips: [],
    ending: [],
    cards: [],
    cardAlertPct: 80,
    capitalReduced: null,
    plannedBelow: [],
    goals: [],
  });
  const bill = (over: Partial<AlertDue>): AlertDue => ({
    ref: 'bill:r1',
    id: 'r1',
    kind: 'bill',
    name: 'Arriendo',
    dueDate: '2026-12-20',
    amount: 1_200_000,
    currency: 'COP',
    ...over,
  });

  it('«vence mañana» con el botón para pagarla', () => {
    const [a] = buildAlerts(facts([bill({})]));
    expect(a).toMatchObject({
      code: 'DUE_SOON',
      level: 'warning',
      title: 'Arriendo: vence mañana',
      link: '/responsibilities?pagar=r1',
    });
    expect(a.text).toMatch(
      /^Mañana vence el pago de Arriendo: \$\s?1\.200\.000 \(20 de diciembre de 2026\)\.$/,
    );
  });

  it('un valor que cambia sale como aproximado', () => {
    const [a] = buildAlerts(
      facts([
        bill({
          name: 'Luz',
          amount: 150_000,
          estimated: true,
          dueDate: '2026-12-22',
        }),
      ]),
    );
    expect(a.text).toMatch(
      /^En 3 días \(22 de diciembre de 2026\) vence el pago de Luz: \$\s?150\.000 \(aproximado\)\.$/,
    );
    expect(a.text).not.toContain('estimado');
  });

  it('se pasó la fecha: una o varias sin marcar', () => {
    const [one] = buildAlerts(facts([bill({ dueDate: '2026-12-05' })]));
    expect(one).toMatchObject({
      code: 'OVERDUE',
      level: 'critical',
      title: 'Arriendo: se pasó la fecha',
      link: '/responsibilities?pagar=r1',
    });
    expect(one.text).toContain(
      'Se pasó la fecha de Arriendo: era el 5 de diciembre de 2026 (hace 14 días)',
    );
    expect(one.text).toContain('Si ya lo pagaste, márcalo como pagado.');

    const [two] = buildAlerts(
      facts([bill({ dueDate: '2026-11-05' }), bill({ dueDate: '2026-12-05' })]),
    );
    expect(two.title).toBe('Arriendo: 2 pagos sin marcar');
    expect(two.text).toContain('Tienes 2 pagos de Arriendo sin marcar');
  });

  it('los créditos siguen con sus textos de siempre', () => {
    const [a] = buildAlerts(
      facts([
        {
          ref: 'credit:c1',
          id: 'c1',
          kind: 'credit',
          name: 'Moto',
          dueDate: '2026-12-20',
          amount: 300_000,
        },
      ]),
    );
    expect(a.text).toMatch(/^Mañana vence tu crédito Moto/);
    expect(a.link).toBe('/credits/c1?pagar=cuota');
  });
});

describe('Reanudar sin cobrar lo de la pausa', () => {
  it('las veces de mientras estuvo pausado (hasta ayer) quedan para saltar; las hechas no', () => {
    const rule = ruleOf(row({ dayOfMonth: 5 }));
    const list = pausedOccurrences(
      rule,
      new Set(['2026-11-05']),
      '2026-10-20',
      TODAY,
    );
    expect(list.map((o) => o.dueDate)).toEqual(['2026-12-05']);
    expect(pausedOccurrences(rule, new Set(), TODAY, TODAY)).toEqual([]);
  });

  const setup = (r: ReturnType<typeof row>) => {
    const prisma = {
      financeRecurring: {
        findFirst: jest.fn(() => Promise.resolve(r)),
        update: jest.fn(() => ({ op: 'update' })),
      },
      financeRecurringOccurrence: {
        createMany: jest.fn((args: unknown) => ({ op: 'createMany', args })),
      },
      $transaction: jest.fn((ops: unknown[]) => Promise.resolve(ops)),
    };
    const service = new FernanceRecurringService(
      prisma as never,
      {} as never,
      {} as never,
    );
    return { service, prisma };
  };

  beforeAll(() =>
    jest.useFakeTimers({ now: new Date(2026, 11, 19, 10, 0, 0) }),
  );
  afterAll(() => jest.useRealTimers());

  it('con «skipPaused» lo de la pausa queda saltado en la misma transacción', async () => {
    const r = row({
      id: 'net',
      dayOfMonth: 5,
      archivedAt: new Date(2026, 9, 20, 9, 0, 0),
    });
    const { service, prisma } = setup(r);
    await service.restore('u1', 'net', { skipPaused: true });
    expect(prisma.financeRecurringOccurrence.createMany).toHaveBeenCalledWith({
      data: [
        {
          userId: 'u1',
          recurringId: 'net',
          dueDate: D('2026-11-05'),
          status: 'SKIPPED',
        },
        {
          userId: 'u1',
          recurringId: 'net',
          dueDate: D('2026-12-05'),
          status: 'SKIPPED',
        },
      ],
      skipDuplicates: true,
    });
    expect(prisma.financeRecurring.update).toHaveBeenCalledWith({
      where: { id: 'net' },
      data: { archivedAt: null },
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('sin la opción, reanudar es como siempre (no salta nada)', async () => {
    const r = row({ id: 'net', archivedAt: new Date(2026, 9, 20, 9, 0, 0) });
    const { service, prisma } = setup(r);
    await service.restore('u1', 'net');
    expect(prisma.financeRecurringOccurrence.createMany).not.toHaveBeenCalled();
    expect(prisma.financeRecurring.update).toHaveBeenCalled();
  });
});

describe('La vista del mes', () => {
  beforeAll(() =>
    jest.useFakeTimers({ now: new Date(2026, 11, 19, 10, 0, 0) }),
  );
  afterAll(() => jest.useRealTimers());

  const visa = account({ id: 'visa', name: 'Visa', kind: 'CREDIT_CARD' });
  const ROWS = [
    row({
      id: 'arriendo',
      name: 'Arriendo',
      amount: money(1_200_000),
      dayOfMonth: 5,
      category: cat('vivienda-arriendo', 'vivienda'),
    }),
    row({
      id: 'luz',
      name: 'Luz',
      amount: money(150_000),
      estimated: true,
      dayOfMonth: 25,
      startDate: D('2026-11-01'),
      category: cat('servicios-luz', 'servicios'),
    }),
    row({
      id: 'internet',
      name: 'Internet',
      amount: money(90_000),
      dayOfMonth: 10,
      category: cat('servicios-internet', 'servicios'),
    }),
    row({
      id: 'soat',
      name: 'SOAT',
      amount: money(1_200_000),
      frequency: 'YEARLY',
      month: 3,
      dayOfMonth: 15,
      category: cat('transporte-vehiculo', 'transporte'),
    }),
    row({
      id: 'netflix',
      name: 'Netflix',
      amount: money(40_000),
      dayOfMonth: 12,
      accountId: 'visa',
      account: visa,
      category: cat('suscripciones'),
    }),
    row({
      id: 'gym',
      name: 'Gimnasio',
      amount: money(80_000),
      archivedAt: D('2026-12-01'),
      category: cat('deporte'),
    }),
  ];
  const DONE = [
    {
      recurringId: 'arriendo',
      dueDate: D('2026-12-05'),
      status: 'CONFIRMED',
      transaction: { amount: money(1_250_000), date: D('2026-12-04') },
    },
    {
      recurringId: 'arriendo',
      dueDate: D('2026-11-05'),
      status: 'CONFIRMED',
      transaction: { amount: money(1_200_000), date: D('2026-11-05') },
    },
    {
      recurringId: 'luz',
      dueDate: D('2026-11-25'),
      status: 'CONFIRMED',
      transaction: { amount: money(140_000), date: D('2026-11-25') },
    },
    {
      recurringId: 'netflix',
      dueDate: D('2026-12-12'),
      status: 'CONFIRMED',
      transaction: { amount: money(40_000), date: D('2026-12-12') },
    },
    {
      recurringId: 'netflix',
      dueDate: D('2026-11-12'),
      status: 'CONFIRMED',
      transaction: { amount: money(40_000), date: D('2026-11-12') },
    },
  ];

  const setup = (
    opts: { rows?: unknown[]; rates?: unknown[]; debt?: string } = {},
  ) => {
    const prisma = {
      financeRecurring: {
        findMany: jest.fn(() => Promise.resolve(opts.rows ?? ROWS)),
      },
      financeRecurringOccurrence: {
        findMany: jest.fn(() => Promise.resolve(DONE)),
      },
      financeCategory: {
        findMany: jest.fn(() =>
          Promise.resolve([
            { id: 'mi-arriendo', systemKey: 'vivienda-arriendo' },
          ]),
        ),
      },
    };
    const accounts = [account(), visa];
    const ledger = {
      scope: jest.fn(() =>
        Promise.resolve({
          accounts,
          ids: new Set(accounts.map((a) => a.id)),
          account: null,
        }),
      ),
    };
    const fx = { rows: jest.fn(() => Promise.resolve(opts.rates ?? [])) };
    const planning = {
      budget: jest.fn(() =>
        Promise.resolve({
          currency: 'COP',
          debt: opts.debt ?? '500000.00',
          lines: [],
          missingRates: [],
        }),
      ),
    };
    const recurring = new FernanceRecurringService(
      {} as never,
      {} as never,
      {} as never,
    );
    const service = new FernanceResponsibilitiesService(
      prisma as never,
      ledger as never,
      fx as never,
      recurring,
      planning as never,
    );
    return { service, prisma, planning };
  };

  it('los totales: lo pagado de verdad, lo que falta, lo que se pasó (también de antes) y lo de cada mes', async () => {
    const { service } = setup();
    const v = await service.view('u1');
    expect(v.month).toBe('2026-12');
    expect(v.totals).toMatchObject({
      // 1.200.000 + 150.000 + 90.000 + 1.200.000/12 + 40.000 (el gimnasio está pausado)
      monthly: 1_580_000,
      paid: 1_290_000, // 1.250.000 del arriendo (lo pagado de verdad) + 40.000 de Netflix
      pending: 240_000, // luz 150.000 + internet de diciembre 90.000
      month: 1_530_000,
      overdue: 180_000, // internet de diciembre y de noviembre
      carried: 90_000,
      cardCharged: 40_000,
      estimated: true,
      counts: { active: 5, paused: 1, paid: 2, pending: 2, overdue: 2 },
    });
  });

  it('tus compromisos del mes: lo que pagas de tus cuentas más créditos y tarjetas (lo de la tarjeta no se suma dos veces)', async () => {
    const { service } = setup();
    const v = await service.view('u1');
    expect(v.commitments).toEqual({
      responsibilities: 1_490_000, // 1.530.000 − 40.000 que van con la tarjeta
      debts: 500_000,
      total: 1_990_000,
      estimated: true,
    });
  });

  it('grupos en orden, lo que falta primero; las pausadas aparte', async () => {
    const { service } = setup();
    const v = await service.view('u1');
    expect(
      v.groups.map((g) => [g.key, g.items.map((i) => i.name), g.monthly]),
    ).toEqual([
      ['vivienda', ['Arriendo'], 1_200_000],
      ['servicios', ['Internet', 'Luz'], 240_000],
      ['suscripciones', ['Netflix'], 40_000],
      ['transporte', ['SOAT'], 100_000],
    ]);
    expect(v.paused.map((i) => i.name)).toEqual(['Gimnasio']);
    const internet = v.groups[1].items[0];
    expect(internet.earlier.map((o) => o.dueDate)).toEqual(['2026-11-10']);
    expect(internet.thisMonth.map((o) => o.status)).toEqual(['OVERDUE']);
    expect(v.groups[2].items[0].card).toBe(true);
  });

  it('lo que falta, en orden de fecha (para la tarjeta del Resumen)', async () => {
    const { service } = setup();
    const v = await service.view('u1');
    expect(v.due.map((d) => [d.name, d.date, d.status])).toEqual([
      ['Internet', '2026-11-10', 'OVERDUE'],
      ['Internet', '2026-12-10', 'OVERDUE'],
      ['Luz', '2026-12-25', 'PENDING'],
    ]);
  });

  it('las sugerencias traen la categoría de la persona (o ninguna si no la tiene)', async () => {
    const { service } = setup();
    const v = await service.view('u1');
    expect(v.presets.find((p) => p.key === 'arriendo')?.categoryId).toBe(
      'mi-arriendo',
    );
    expect(v.presets.find((p) => p.key === 'luz')?.categoryId).toBeNull();
  });

  it('la vista breve (Resumen) no pide el presupuesto ni las sugerencias', async () => {
    const { service, planning, prisma } = setup();
    const v = await service.view('u1', { brief: true });
    expect(planning.budget).not.toHaveBeenCalled();
    expect(prisma.financeCategory.findMany).not.toHaveBeenCalled();
    expect(v.presets).toEqual([]);
    expect(v.commitments).toBeNull();
    expect(v.totals.month).toBe(1_530_000);
  });

  it('un libro filtra por el tipo de la cuenta', async () => {
    const { service, prisma } = setup();
    await service.view('u1', { book: 'PERSONAL' as never });
    expect(prisma.financeRecurring.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'u1', type: 'EXPENSE', account: { type: 'PERSONAL' } },
      }),
    );
  });

  it('otro mes: lo de ese mes, sin lo de antes', async () => {
    const { service } = setup();
    const v = await service.view('u1', { month: '2027-03' });
    expect(v.totals.carried).toBe(0);
    // En marzo también toca el SOAT.
    expect(v.totals.pending).toBe(
      1_200_000 + 150_000 + 90_000 + 1_200_000 + 40_000,
    );
    expect(v.totals.paid).toBe(0);
  });

  it('en otra moneda sin tasa: no se suma y se avisa', async () => {
    const usd = account({ id: 'usd', name: 'Dólares', currency: 'USD' });
    const { service } = setup({
      rows: [
        row({
          id: 'icloud',
          name: 'iCloud',
          amount: money(3),
          dayOfMonth: 28,
          accountId: 'usd',
          account: usd,
        }),
      ],
    });
    const v = await service.view('u1', { brief: true });
    expect(v.missingRates).toEqual(['USD']);
    expect(v.totals.pending).toBe(0);
    expect(v.groups[0].items[0]).toMatchObject({
      missingRate: true,
      monthlyInView: null,
    });
  });

  it('sin responsabilidades: todo en cero y sin consultar las veces', async () => {
    const { service, prisma } = setup({ rows: [] });
    const v = await service.view('u1');
    expect(v.groups).toEqual([]);
    expect(v.totals.month).toBe(0);
    expect(prisma.financeRecurringOccurrence.findMany).not.toHaveBeenCalled();
    expect(v.commitments?.total).toBe(500_000);
  });
});
