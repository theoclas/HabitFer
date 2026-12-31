import type { RecurrenceRule } from './engine';
import {
  balanceWindow,
  bucketsOf,
  buildBalance,
  granularityOf,
  pendingParts,
  previousRange,
  type BalanceCategory,
  type BalanceDebtPayment,
  type BalanceInput,
  type BalancePendingInstallment,
  type BalanceRecurring,
  type BalanceTx,
} from './fernance-balance.utils';

/** Datos de ejemplo (genéricos): tres cuentas en pesos, un mes con sueldo, prima, arriendo, mercado y créditos. */

const TODAY = '2026-12-19';
const DEC = { from: '2026-12-01', to: '2026-12-31' };

const cat = (
  id: string,
  name: string,
  systemKey: string | null,
  parentId: string | null = null,
): BalanceCategory => ({ id, name, icon: null, parentId, systemKey });

const CATEGORIES = new Map(
  [
    cat('c-salario', 'Salario', 'salario'),
    cat('c-prima', 'Prima', 'prima'),
    cat('c-mercado', 'Mercado', 'mercado'),
    cat('c-super', 'Supermercado', 'mercado-super', 'c-mercado'),
    cat('c-comida', 'Comida afuera', 'comida'),
    cat('c-vivienda', 'Arriendo y administración', 'vivienda'),
    cat('c-arriendo', 'Arriendo', 'vivienda-arriendo', 'c-vivienda'),
    cat('c-serv', 'Servicios', 'servicios'),
    cat('c-internet', 'Internet y TV', 'servicios-internet', 'c-serv'),
    cat('c-bancos', '4x1000 y comisiones', 'bancos'),
    cat('c-intereses', 'Intereses y mora', 'bancos-intereses', 'c-bancos'),
    cat('c-deudas', 'Créditos y deudas', 'deudas'),
    cat('c-gym', 'Gimnasio y deporte', 'deporte'),
  ].map((c) => [c.id, c]),
);

const ACCOUNTS = new Map([
  ['aho', { id: 'aho', name: 'Ahorros', currency: 'COP' }],
  ['nequi', { id: 'nequi', name: 'Nequi', currency: 'COP' }],
  ['tc', { id: 'tc', name: 'Tarjeta', currency: 'COP' }],
]);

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

const monthly = (day: number, start = '2026-01-01'): RecurrenceRule => ({
  frequency: 'MONTHLY',
  startDate: start,
  dayOfMonth: day,
  intervalCount: 1,
  weekendShift: 'NONE',
});

const rec = (
  id: string,
  name: string,
  type: BalanceRecurring['type'],
  amount: number,
  accountId: string,
  categoryId: string | null,
  rule: RecurrenceRule,
  done: string[],
  extra: Partial<BalanceRecurring> = {},
): BalanceRecurring => ({
  id,
  name,
  type,
  accountId,
  toAccountId: null,
  amount,
  categoryId,
  estimated: false,
  paused: false,
  rule,
  done: new Set(done),
  ...extra,
});

const RECURRINGS: BalanceRecurring[] = [
  rec(
    'r-arriendo',
    'Arriendo',
    'EXPENSE',
    1_100_000,
    'aho',
    'c-arriendo',
    monthly(5),
    ['2026-10-05', '2026-11-05', '2026-12-05'],
  ),
  // El de diciembre no se ha pagado: ya pasó su fecha (se cuenta hoy).
  rec(
    'r-internet',
    'Internet',
    'EXPENSE',
    120_000,
    'aho',
    'c-internet',
    monthly(10),
    ['2026-10-10', '2026-11-10'],
  ),
  // Se paga con la tarjeta.
  rec('r-gym', 'Gimnasio', 'EXPENSE', 95_000, 'tc', 'c-gym', monthly(26), [
    '2026-10-26',
    '2026-11-26',
  ]),
  rec(
    'r-sueldo',
    'Sueldo',
    'INCOME',
    2_600_000,
    'aho',
    'c-salario',
    {
      frequency: 'SEMIMONTHLY',
      startDate: '2026-01-15',
      dayOfMonth: 15,
      secondDay: 30,
      intervalCount: 1,
      weekendShift: 'NONE',
    },
    ['2026-12-15'],
  ),
  // Pausado: no proyecta ni marca su categoría como fija.
  rec(
    'r-revista',
    'Revista',
    'EXPENSE',
    50_000,
    'nequi',
    'c-comida',
    monthly(20),
    [],
    { paused: true },
  ),
];

const TXS: BalanceTx[] = [
  // Noviembre (para comparar y para «Mes a mes»).
  tx('n1', 'INCOME', '2026-11-15', 2_600_000, 'aho', {
    categoryId: 'c-salario',
  }),
  tx('n2', 'EXPENSE', '2026-11-05', 1_100_000, 'aho', {
    categoryId: 'c-arriendo',
    recurringId: 'r-arriendo',
  }),
  tx('n3', 'EXPENSE', '2026-11-10', 200_000, 'nequi', {
    categoryId: 'c-super',
  }),
  // Diciembre.
  tx('t1', 'INCOME', '2026-12-15', 2_600_000, 'aho', {
    categoryId: 'c-salario',
    recurringId: 'r-sueldo',
  }),
  tx('t2', 'INCOME', '2026-12-18', 1_300_000, 'aho', { categoryId: 'c-prima' }),
  tx('t3', 'EXPENSE', '2026-12-05', 1_100_000, 'aho', {
    categoryId: 'c-arriendo',
    recurringId: 'r-arriendo',
  }),
  tx('t4', 'EXPENSE', '2026-12-03', 180_000, 'nequi', {
    categoryId: 'c-super',
  }),
  // Compra con tarjeta: cuenta el día de la compra.
  tx('t5', 'EXPENSE', '2026-12-12', 45_000, 'tc', { categoryId: 'c-comida' }),
  // Intereses de la tarjeta anotados como gasto.
  tx('t6', 'EXPENSE', '2026-12-13', 30_000, 'tc', {
    categoryId: 'c-intereses',
  }),
  // Pagar la tarjeta: pasar plata entre tus cuentas (no se cuenta otra vez).
  tx('t7', 'TRANSFER', '2026-12-16', 300_000, 'aho', { toAccountId: 'tc' }),
  tx('t8', 'ADJUSTMENT', '2026-12-17', -5_000, 'nequi'),
  // Una deuda anotada como gasto: no se sabe cuánto fue capital.
  tx('t10', 'EXPENSE', '2026-12-08', 40_000, 'nequi', {
    categoryId: 'c-deudas',
  }),
];

const PAYMENTS: BalanceDebtPayment[] = [
  {
    id: 'p-oct',
    kind: 'payment',
    creditId: 'cr-moto',
    creditName: 'Moto',
    dateKey: '2026-10-14',
    amount: 640_000,
    accountId: 'aho',
    parts: { capital: 510_000, costs: 130_000 },
    createdAt: null,
  },
  {
    id: 'p-nov',
    kind: 'payment',
    creditId: 'cr-moto',
    creditName: 'Moto',
    dateKey: '2026-11-14',
    amount: 640_000,
    accountId: 'aho',
    parts: { capital: 520_000, costs: 120_000 },
    createdAt: null,
  },
  {
    id: 'p1',
    kind: 'payment',
    creditId: 'cr-moto',
    creditName: 'Moto',
    dateKey: '2026-12-14',
    amount: 640_000,
    accountId: 'aho',
    parts: { capital: 530_000, costs: 110_000 },
    createdAt: null,
  },
  // Cuota de un crédito sin tasa: sin desglose.
  {
    id: 'i1',
    kind: 'installment',
    creditId: 'cr-tv',
    creditName: 'Televisor',
    dateKey: '2026-12-16',
    amount: 485_000,
    accountId: 'aho',
    parts: null,
    createdAt: null,
  },
];

const PENDING: BalancePendingInstallment[] = [
  {
    id: 'pi1',
    creditId: 'cr-cel',
    creditName: 'Celular',
    dueKey: '2026-12-24',
    amount: 210_000,
    covered: 0,
    accountId: 'aho',
    parts: { capital: 188_000, costs: 22_000 },
  },
  // Vencida y pagada en parte: falta lo demás (hoy).
  {
    id: 'pi3',
    creditId: 'cr-tv',
    creditName: 'Televisor',
    dueKey: '2026-12-01',
    amount: 485_000,
    covered: 100_000,
    accountId: 'aho',
    parts: null,
  },
  // Después del periodo: no cuenta.
  {
    id: 'pi2',
    creditId: 'cr-moto',
    creditName: 'Moto',
    dueKey: '2027-01-14',
    amount: 640_000,
    covered: 0,
    accountId: 'aho',
    parts: { capital: 540_000, costs: 100_000 },
  },
];

const input = (extra: Partial<BalanceInput> = {}): BalanceInput => ({
  range: DEC,
  today: TODAY,
  scope: new Set(['aho', 'nequi', 'tc']),
  currency: 'COP',
  mixed: false,
  accounts: ACCOUNTS,
  categories: CATEGORIES,
  opening: new Map([
    ['aho', 1_000_000],
    ['nequi', 200_000],
    ['tc', -300_000],
  ]),
  toView: (amount) => amount,
  balanceToView: (amount) => amount,
  transactions: TXS,
  debtPayments: PAYMENTS,
  pendingInstallments: PENDING,
  recurrings: RECURRINGS,
  ...extra,
});

describe('buildBalance: el mes en curso', () => {
  const b = buildBalance(input());

  it('suma lo que entró y lo que salió, por grupo, una sola vez', () => {
    expect(b.totals.income).toBe(3_900_000);
    expect(b.totals.groups).toEqual({
      fixed: 1_100_000,
      capital: 530_000,
      costs: 140_000, // 110.000 del pago + 30.000 anotados como gasto
      unsplit: 525_000, // 485.000 de la cuota sin tasa + 40.000 anotados como deuda
      daily: 225_000,
    });
    expect(b.totals.outflow).toBe(2_520_000);
    expect(b.totals.left).toBe(1_380_000);
    expect(b.totals.leftPct).toBe(35.4);
    // Pagar la tarjeta no es una salida (la compra ya contó); el cuadre va aparte.
    expect(b.totals.transfersIn).toBe(0);
    expect(b.totals.transfersOut).toBe(0);
    expect(b.totals.adjustments).toBe(-5_000);
  });

  it('el saldo de hoy es el inicial más lo real; lo proyectado no lo toca', () => {
    expect(b.totals.opening).toBe(900_000);
    expect(b.totals.today).toBe(2_275_000);
    expect(b.totals.closing).toBeNull();
    const withoutPlans = buildBalance(
      input({ recurrings: [], pendingInstallments: [] }),
    );
    expect(withoutPlans.totals.today).toBe(2_275_000);
    expect(withoutPlans.totals.income).toBe(b.totals.income);
    expect(withoutPlans.totals.outflow).toBe(b.totals.outflow);
  });

  it('lo extraordinario va en su propia fila y el total no cambia', () => {
    const marked = buildBalance(
      input({
        transactions: TXS.map((t) =>
          t.id === 't2' ? { ...t, extraordinary: true } : t,
        ),
      }),
    );
    expect(marked.totals.income).toBe(b.totals.income);
    expect(marked.totals.left).toBe(b.totals.left);
    expect(marked.totals.extraIncome).toBe(1_300_000);
    expect(marked.totals.leftRecurring).toBe(b.totals.left - 1_300_000);
    expect(b.totals.extraIncome).toBe(0);
    expect(b.totals.leftRecurring).toBe(b.totals.left);
    expect(
      marked.incomes.filter((r) => r.extra).map((r) => [r.label, r.amount]),
    ).toEqual([['Prima', 1_300_000]]);
    expect(marked.incomes.reduce((s, r) => s + r.amount, 0)).toBe(
      marked.totals.income,
    );
  });

  it('proyecta los fijos, el sueldo y las cuotas que faltan (lo vencido, hoy)', () => {
    expect(b.totals.projected).toEqual({
      income: 2_600_000,
      extraIncome: 0,
      outflow: 810_000,
      groups: {
        fixed: 215_000,
        capital: 188_000,
        costs: 22_000,
        unsplit: 385_000,
        daily: 0,
      },
      transfers: 0,
      count: 5,
      late: 2,
      estimated: false,
      closing: 4_065_000,
    });
    const today = b.buckets.find((x) => x.key === TODAY);
    expect(today?.balance).toBe(2_275_000);
    expect(today?.projectedBalance).toBe(1_770_000);
    expect(
      b.buckets.find((x) => x.key === '2026-12-30')?.projectedBalance,
    ).toBe(4_065_000);
    // Antes de hoy no hay proyección; después de hoy no hay saldo real.
    expect(
      b.buckets.find((x) => x.key === '2026-12-18')?.projectedBalance,
    ).toBe(null);
    expect(b.buckets.find((x) => x.key === '2026-12-20')?.balance).toBeNull();
  });

  it('va día por día, con el punto más bajo', () => {
    expect(b.granularity).toBe('day');
    expect(b.buckets).toHaveLength(31);
    expect(b.buckets.find((x) => x.key === '2026-12-14')?.balance).toBe(
      -1_135_000,
    );
    expect(b.lowest).toEqual({ date: '2026-12-14', balance: -1_135_000 });
    expect(b.lowestProjected).toEqual({
      date: '2026-12-26',
      balance: 1_465_000,
    });
    const day14 = b.buckets.find((x) => x.key === '2026-12-14');
    expect(day14?.groups).toMatchObject({ capital: 530_000, costs: 110_000 });
  });

  it('reparte cada $ 100 que entraron', () => {
    expect(b.share?.base).toBe('income');
    expect(b.share?.total).toBe(3_900_000);
    expect(b.share?.parts.map((p) => [p.key, p.amount, p.pct])).toEqual([
      ['fixed', 1_100_000, 28.2],
      ['capital', 530_000, 13.6],
      ['costs', 140_000, 3.6],
      ['unsplit', 525_000, 13.5],
      ['daily', 225_000, 5.8],
      ['left', 1_380_000, 35.4],
    ]);
    expect(b.share?.shortfall).toBe(0);
  });

  it('junta de dónde entra (lo recibido y lo que falta por llegar)', () => {
    expect(
      b.incomes.map((r) => [
        r.label,
        r.amount,
        r.projected,
        r.dates,
        r.projectedDates,
      ]),
    ).toEqual([
      ['Salario', 2_600_000, 2_600_000, ['2026-12-15'], ['2026-12-30']],
      ['Prima', 1_300_000, 0, ['2026-12-18'], []],
    ]);
  });

  it('muestra en qué se va: fijos, deudas (capital e intereses) y el día a día', () => {
    expect(
      b.outflows.fixed.items.map((r) => [r.label, r.amount, r.projected]),
    ).toEqual([
      ['Arriendo', 1_100_000, 0],
      ['Internet', 0, 120_000],
      ['Gimnasio', 0, 95_000],
    ]);
    expect(b.outflows.debts).toMatchObject({
      total: 1_195_000,
      capital: 530_000,
      costs: 140_000,
      unsplit: 525_000,
      projected: 595_000,
    });
    const moto = b.outflows.debts.items.find((r) => r.key === 'credit:cr-moto');
    expect(moto).toMatchObject({
      amount: 640_000,
      capital: 530_000,
      costs: 110_000,
    });
    const tv = b.outflows.debts.items.find((r) => r.key === 'credit:cr-tv');
    expect(tv).toMatchObject({
      amount: 485_000,
      unsplit: 485_000,
      projected: 385_000,
    });
    expect(
      b.outflows.daily.items.map((r) => [r.label, r.amount, r.pct]),
    ).toEqual([
      ['Mercado', 180_000, 80],
      ['Comida afuera', 45_000, 20],
    ]);
  });

  it('compara con el mes pasado a esta misma altura', () => {
    expect(b.previous).toMatchObject({
      from: '2026-11-01',
      to: '2026-11-19',
      partial: true,
      income: 2_600_000,
      outflow: 1_940_000,
      left: 660_000,
      leftPct: 25.4,
      incomeChange: 50,
      outflowChange: 29.9,
    });
  });

  it('arma «Mes a mes» con los últimos 6 meses', () => {
    expect(b.months.map((m) => m.month)).toEqual([
      '2026-07',
      '2026-08',
      '2026-09',
      '2026-10',
      '2026-11',
      '2026-12',
    ]);
    expect(b.months[3]).toMatchObject({ outflow: 640_000, partial: false });
    expect(b.months[4]).toMatchObject({ income: 2_600_000, left: 660_000 });
    expect(b.months[5]).toMatchObject({ partial: true, income: 3_900_000 });
  });

  it('dice lo que importa, sin inventar', () => {
    const keys = b.insights.map((i) => i.key);
    expect(keys).toEqual([
      'unsplit',
      'daily-top',
      'lowest',
      'left-vs-previous',
      'costs-trend',
    ]);
    expect(b.insights[0].text).toContain('(Televisor)');
    expect(b.insights[0].action).toEqual({
      kind: 'credit',
      id: 'cr-tv',
      label: 'Completar ese crédito',
    });
    expect(b.insights[1].text).toBe(
      'En el día a día, lo que más pesó fue Mercado: $ 180.000 (80 % de tu día a día).',
    );
    expect(b.insights[2].text).toBe(
      'Tu punto más bajo fue el 14 de diciembre: -$ 1.135.000 en tus cuentas.',
    );
    expect(b.insights[2].tone).toBe('warn');
    expect(b.insights[3]).toMatchObject({
      tone: 'good',
      text: 'Te quedó el 35,4 % de lo que entró; a esta altura de noviembre, el 25,4 %.',
    });
    expect(b.insights[4].text).toBe(
      'Lo que pagas en intereses y seguros viene bajando: de $ 130.000 en octubre a $ 120.000 en noviembre.',
    );
    expect(b.notes.join(' ')).toContain('no cuenta el día a día');
  });

  it('lista los movimientos de cada día (lo real primero; lo vencido, del más viejo al más nuevo)', () => {
    const today = b.movements.filter((m) => m.date === TODAY);
    expect(today.map((m) => [m.title, m.effect, m.projected, m.late])).toEqual([
      ['Cuota vencida: Televisor', -385_000, true, true],
      ['Pendiente: Internet', -120_000, true, true],
    ]);
    const card = b.movements.find((m) => m.id === 't7');
    expect(card).toMatchObject({
      section: 'transfer',
      effect: 0,
      amount: 300_000,
    });
  });
});

describe('buildBalance: día a día y la hoja', () => {
  const b = buildBalance(input());
  const day = (date: string) => b.days.find((d) => d.date === date);

  it('cuenta cada día: con cuánto empezaste, qué entró, qué salió y con cuánto quedaste', () => {
    expect(day('2026-12-05')).toMatchObject({
      opening: 720_000,
      income: 0,
      outflow: 1_100_000,
      closing: -380_000,
      projectedClosing: null,
      out: [{ section: 'fixed', amount: 1_100_000, projected: 0, pct: 100 }],
    });
    // Solo salen los días con movimientos.
    expect(day('2026-12-06')).toBeUndefined();
  });

  it('los días encadenan: cada uno empieza con lo que dejó el anterior', () => {
    let last = b.totals.opening;
    for (const d of b.days) {
      expect(d.opening).toBe(last);
      const moved =
        d.income + d.projectedIncome - d.outflow - d.projectedOutflow + d.other;
      last = d.projectedClosing ?? d.closing ?? NaN;
      expect(last).toBe(d.opening + moved);
    }
    expect(last).toBe(b.totals.projected?.closing);
  });

  it('lo proyectado de hoy va aparte de lo que ya pasó', () => {
    expect(day(TODAY)).toMatchObject({
      outflow: 0,
      projectedOutflow: 505_000,
      closing: b.totals.today,
      projectedClosing: (b.totals.today ?? 0) - 505_000,
      out: [
        { section: 'fixed', amount: 0, projected: 120_000, pct: 23.8 },
        { section: 'debts', amount: 0, projected: 385_000, pct: 76.2 },
      ],
    });
  });

  it('cada movimiento trae su nombre corto, su categoría y cuánto pesó ese día', () => {
    expect(b.movements.find((m) => m.id === 'p1')).toMatchObject({
      title: 'Pago: Moto',
      name: 'Moto',
      dayPct: 100,
    });
    expect(b.movements.find((m) => m.id === 't4')).toMatchObject({
      name: 'Supermercado',
      category: 'Supermercado',
      detail: null,
    });
    const late = b.movements.find((m) => m.title === 'Pendiente: Internet');
    expect(late).toMatchObject({ name: 'Internet', dayPct: 23.8 });
    // Pasar plata entre tus cuentas no es parte de lo que salió.
    expect(b.movements.find((m) => m.id === 't7')?.dayPct).toBeNull();
  });

  it('la hoja suma lo mismo que el balance, por sección y por fecha', () => {
    const of = (key: string) => b.sheet.sections.find((s) => s.key === key);
    expect(of('income')?.total).toBe(b.totals.income);
    expect(of('income')?.projected).toBe(b.totals.projected?.income);
    expect(of('fixed')?.total).toBe(b.outflows.fixed.total);
    expect(of('debts')?.total).toBe(b.outflows.debts.total);
    expect(of('debts')?.projected).toBe(b.outflows.debts.projected);
    expect(of('daily')?.total).toBe(b.outflows.daily.total);
    expect(of('other')?.total).toBe(b.totals.adjustments);
    b.sheet.columns.forEach((key, i) => {
      const bucket = b.buckets.find((x) => x.key === key);
      const cell = (k: string) =>
        of(k)?.cells[i] ?? { amount: 0, projected: 0 };
      expect(cell('income')).toEqual({
        amount: bucket?.income,
        projected: bucket?.projectedIncome,
      });
      const out = ['fixed', 'debts', 'daily'].map(cell);
      expect(out.reduce((s, c) => s + c.amount, 0)).toBe(bucket?.outflow);
      expect(out.reduce((s, c) => s + c.projected, 0)).toBe(
        bucket?.projectedOutflow,
      );
    });
    // El pago de la tarjeta (entre tus cuentas) no abre fila ni columna de más.
    expect(of('other')?.rows.map((r) => r.label)).toEqual([
      'Cuadre con el banco',
    ]);
  });

  it('junta en una fila el mismo concepto, aunque esté escrito distinto', () => {
    const sheet = buildBalance(
      input({
        transactions: [
          tx('a', 'EXPENSE', '2026-12-02', 10_000, 'nequi', { note: 'Café' }),
          tx('b', 'EXPENSE', '2026-12-04', 15_000, 'nequi', { note: 'cafe ' }),
          tx('c', 'INCOME', '2026-12-04', 90_000, 'nequi', { note: 'Rifa' }),
          tx('d', 'INCOME', '2026-12-05', 80_000, 'nequi', { note: 'Venta' }),
        ],
        debtPayments: [],
        pendingInstallments: [],
        recurrings: [],
      }),
    ).sheet;
    expect(sheet.columns).toEqual(['2026-12-02', '2026-12-04', '2026-12-05']);
    expect(sheet.sections.map((s) => s.key)).toEqual(['income', 'daily']);
    // Sin categoría, cada ingreso va con su nombre.
    expect(sheet.sections[0].rows.map((r) => r.label)).toEqual([
      'Rifa',
      'Venta',
    ]);
    expect(sheet.sections[1].rows).toMatchObject([
      {
        label: 'Café',
        total: 25_000,
        cells: [{ amount: 10_000 }, { amount: 15_000 }, { amount: 0 }],
      },
    ]);
  });

  it('en periodos largos la hoja va por semanas o meses y el día a día por categoría', () => {
    const long = buildBalance(
      input({ range: { from: '2026-10-01', to: '2026-12-31' } }),
    );
    expect(long.granularity).toBe('week');
    expect(long.days).toEqual([]);
    const daily = long.sheet.sections.find((s) => s.key === 'daily');
    expect(daily?.rows.map((r) => r.label)).toEqual([
      'Mercado',
      'Comida afuera',
    ]);
    expect(daily?.total).toBe(long.outflows.daily.total);
  });
});

describe('buildBalance: un libro o una cuenta', () => {
  it('una transferencia que sale de lo que se mira va aparte (no es un gasto)', () => {
    const b = buildBalance(
      input({
        scope: new Set(['aho']),
        opening: new Map([['aho', 1_000_000]]),
      }),
    );
    expect(b.totals.transfersOut).toBe(300_000);
    expect(b.totals.groups.daily).toBe(0);
    expect(b.totals.outflow).toBe(1_100_000 + 640_000 + 485_000);
    // Ahorros: 1.000.000 + 3.900.000 − 1.100.000 − 300.000 − 640.000 − 485.000.
    expect(b.totals.today).toBe(2_375_000);
    // El gimnasio se paga con la tarjeta, que no se mira.
    expect(b.totals.projected?.groups.fixed).toBe(120_000);
  });
});

describe('buildBalance: un mes que ya terminó', () => {
  const b = buildBalance(
    input({
      range: { from: '2026-11-01', to: '2026-11-30' },
      opening: new Map([
        ['aho', 500_000],
        ['nequi', 100_000],
        ['tc', 0],
      ]),
    }),
  );
  it('no proyecta y cierra con el saldo real del último día', () => {
    expect(b.hasFuture).toBe(false);
    expect(b.totals.projected).toBeNull();
    expect(b.totals.closing).toBe(600_000 + 2_600_000 - 1_940_000);
    expect(b.buckets.every((x) => x.projectedBalance === null)).toBe(true);
    expect(b.previous).toMatchObject({
      from: '2026-10-01',
      to: '2026-10-31',
      partial: false,
    });
    expect(
      b.insights.find((i) => i.key === 'left-vs-previous'),
    ).toBeUndefined();
  });
});

describe('buildBalance: sin gastos del día a día', () => {
  it('invita a anotarlos', () => {
    const b = buildBalance(
      input({
        transactions: TXS.filter((t) => t.type !== 'EXPENSE'),
      }),
    );
    const tip = b.insights.find((i) => i.key === 'no-daily');
    expect(tip?.action).toEqual({ kind: 'add', label: 'Anotar un gasto' });
    expect(tip?.text).toContain('diciembre');
  });

  it('si sale más de lo que entra, lo dice y reparte sobre lo que salió', () => {
    const b = buildBalance(
      input({
        transactions: TXS.filter((t) => t.type !== 'INCOME'),
        recurrings: [],
      }),
    );
    expect(b.share?.base).toBe('outflow');
    expect(b.share?.shortfall).toBe(2_520_000);
    expect(b.insights[0]).toMatchObject({
      key: 'shortfall',
      tone: 'warn',
      text: 'En diciembre todavía no ha entrado plata y ya salieron $ 2.520.000.',
    });
  });
});

describe('buildBalance: un gasto anotado a mano con la categoría de una responsabilidad', () => {
  it('cuenta como fijo (y lo dice en las notas)', () => {
    const b = buildBalance(
      input({
        transactions: [
          tx('m1', 'EXPENSE', '2026-12-11', 120_000, 'aho', {
            categoryId: 'c-internet',
          }),
        ],
      }),
    );
    expect(b.totals.groups.fixed).toBe(120_000);
    expect(b.outflows.fixed.items[0]).toMatchObject({
      key: 'rec:r-internet',
      label: 'Internet',
      amount: 120_000,
    });
    expect(b.notes.join(' ')).toContain('categoría de una responsabilidad');
  });

  it('un fijo pausado no marca su categoría', () => {
    const b = buildBalance(
      input({
        transactions: [
          tx('m2', 'EXPENSE', '2026-12-11', 20_000, 'nequi', {
            categoryId: 'c-comida',
          }),
        ],
      }),
    );
    expect(b.totals.groups.daily).toBe(20_000);
    expect(b.totals.groups.fixed).toBe(0);
  });
});

describe('buildBalance: monedas', () => {
  it('suma en pesos: movimientos con la tasa de su fecha, saldos con la más reciente', () => {
    const b = buildBalance(
      input({
        scope: new Set(['aho', 'usd']),
        mixed: true,
        accounts: new Map([
          ...ACCOUNTS,
          ['usd', { id: 'usd', name: 'Dólares', currency: 'USD' }],
        ]),
        opening: new Map([
          ['aho', 1_000_000],
          ['usd', 100],
        ]),
        transactions: [
          tx('u1', 'INCOME', '2026-12-02', 50, 'usd'),
          tx('u2', 'EXPENSE', '2026-12-03', 100_000, 'aho', {
            categoryId: 'c-comida',
          }),
        ],
        debtPayments: [],
        pendingInstallments: [],
        recurrings: [],
        toView: (amount, currency) =>
          currency === 'USD' ? amount * 4_000 : amount,
        balanceToView: (amount, currency) =>
          currency === 'USD' ? amount * 4_100 : amount,
      }),
    );
    expect(b.totals.income).toBe(200_000);
    expect(b.totals.opening).toBe(1_000_000 + 410_000);
    // Hoy: 1.000.000 − 100.000 en pesos y 150 dólares a 4.100.
    expect(b.totals.today).toBe(900_000 + 615_000);
    expect(b.notes.join(' ')).toContain('otra moneda');
  });
});

describe('pendingParts', () => {
  it('lo ya pagado de una cuota cubrió primero los intereses y cargos', () => {
    const parts = { capital: 188_000, costs: 22_000 };
    const a = pendingParts({ amount: 210_000, covered: 10_000, parts });
    expect([a.remaining, a.costs, a.capital, a.unsplit].map(Number)).toEqual([
      200_000, 12_000, 188_000, 0,
    ]);
    const b = pendingParts({ amount: 210_000, covered: 30_000, parts });
    expect([b.remaining, b.costs, b.capital, b.unsplit].map(Number)).toEqual([
      180_000, 0, 180_000, 0,
    ]);
    const c = pendingParts({ amount: 485_000, covered: 100_000, parts: null });
    expect([c.remaining, c.unsplit].map(Number)).toEqual([385_000, 385_000]);
  });
});

describe('tramos y periodos', () => {
  it('por día hasta dos meses, por semana hasta medio año y si no por mes', () => {
    expect(granularityOf('2026-12-01', '2026-12-31')).toBe('day');
    expect(granularityOf('2026-01-01', '2026-03-31')).toBe('week');
    expect(granularityOf('2026-01-01', '2026-07-31')).toBe('month');
  });

  it('las semanas van de lunes a domingo, recortadas al periodo', () => {
    const weeks = bucketsOf('2026-01-01', '2026-01-20', 'week');
    expect(weeks.map((w) => [w.from, w.to])).toEqual([
      ['2026-01-01', '2026-01-04'],
      ['2026-01-05', '2026-01-11'],
      ['2026-01-12', '2026-01-18'],
      ['2026-01-19', '2026-01-20'],
    ]);
    const months = bucketsOf('2026-01-15', '2026-03-10', 'month');
    expect(months.map((m) => [m.key, m.from, m.to])).toEqual([
      ['2026-01', '2026-01-15', '2026-01-31'],
      ['2026-02', '2026-02-01', '2026-02-28'],
      ['2026-03', '2026-03-01', '2026-03-10'],
    ]);
  });

  it('compara con el mes anterior (o hasta el mismo día, si el mes va en curso)', () => {
    const march = { from: '2027-03-01', to: '2027-03-31' };
    expect(previousRange(march, '2027-03-30')).toEqual({
      from: '2027-02-01',
      to: '2027-02-28',
      partial: true,
      month: '2027-02',
    });
    expect(previousRange(march, '2027-03-12')).toMatchObject({
      to: '2027-02-12',
      partial: true,
    });
    expect(previousRange(march, '2027-04-02')).toMatchObject({
      to: '2027-02-28',
      partial: false,
    });
    expect(
      previousRange({ from: '2026-12-10', to: '2026-12-19' }, '2027-01-05'),
    ).toEqual({
      from: '2026-11-30',
      to: '2026-12-09',
      partial: false,
      month: null,
    });
    expect(
      previousRange({ from: '2026-01-01', to: '2026-12-31' }, '2027-01-05'),
    ).toBeNull();
  });

  it('lee desde el primero de los 6 meses (o desde el periodo anterior, si es antes)', () => {
    expect(balanceWindow(DEC, TODAY)).toMatchObject({
      from: '2026-07-01',
      to: '2026-12-31',
    });
  });
});

describe('buildBalance: mensajes con cuidado', () => {
  it('si lo que más pesa no tiene categoría, invita a ponérsela', () => {
    const b = buildBalance(
      input({
        transactions: [tx('x1', 'EXPENSE', '2026-12-02', 90_000, 'nequi')],
      }),
    );
    expect(b.insights.find((i) => i.key === 'daily-top')?.text).toBe(
      '$ 90.000 de tu día a día no tiene categoría (100 %): ponles una y verás en qué se va tu plata.',
    );
  });

  it('en pesos, las frases van sin centavos (como el resto del Balance)', () => {
    const b = buildBalance(
      input({
        transactions: [tx('x1', 'EXPENSE', '2026-12-02', 90_000.6, 'nequi')],
      }),
    );
    expect(b.insights.find((i) => i.key === 'daily-top')?.text).toBe(
      '$ 90.001 de tu día a día no tiene categoría (100 %): ponles una y verás en qué se va tu plata.',
    );
  });

  it('no compara un «te quedó» negativo (ya lo dice «salió más de lo que entró»)', () => {
    const b = buildBalance(
      input({
        transactions: [
          ...TXS.filter((t) => t.id !== 't2'),
          tx('x2', 'EXPENSE', '2026-12-04', 1_500_000, 'nequi', {
            categoryId: 'c-super',
          }),
        ],
      }),
    );
    expect(b.totals.left).toBeLessThan(0);
    const keys = b.insights.map((i) => i.key);
    expect(keys[0]).toBe('shortfall');
    expect(keys).not.toContain('left-vs-previous');
  });
});
