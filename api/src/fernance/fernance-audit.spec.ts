import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  CreditMode,
  CreditPaymentKind,
  CreditPaymentStatus,
  CreditStatus,
  InstallmentStatus,
  Prisma,
} from '@prisma/client';
import {
  buildSchedule,
  dec,
  MAX_MONEY,
  moneyStr,
  planPayment,
  projectDebt,
  type LoanSpec,
  type ScheduleResult,
} from './engine';
import { FernanceCreditFinanceService } from './fernance-credit-finance.service';
import { FernanceCreditPaymentsService } from './fernance-credit-payments.service';
import {
  coverageByInstallment,
  owedByPart,
  pendingByPart,
} from './fernance-credit-payments.utils';
import {
  FernanceCreditsService,
  principalOutstanding,
  requiredPaymentOf,
  serializeCredit,
} from './fernance-credits.service';
import { roundMoney } from './fernance.utils';
import { FernanceForecastService } from './fernance-forecast.service';
import { FernanceFxService } from './fernance-fx.service';
import { FernancePlansService } from './fernance-plans.service';

/**
 * Auditoría de créditos, fase 1: el capital pendiente, la mora en Planear, la deuda de hoy, «Cancelar todo», el
 * compromiso del mes y lo que se libera. Números genéricos: nada de los datos reales de nadie. Hoy es el 20 de
 * diciembre de 2026.
 */

const D = (key: string) => new Date(`${key}T00:00:00Z`);
const money = (n: number) => new Prisma.Decimal(n);
const TODAY = '2026-12-20';

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2026, 11, 20, 10, 0, 0) });
});
afterEach(() => {
  jest.useRealTimers();
});

// ---------------------------------------------------------------- datos de mentiras

type Parts = {
  principal: number;
  interest?: number;
  insurance?: number;
  fees?: number;
  late?: number;
  opening: number;
};

const inst = (
  k: number,
  due: string,
  status: InstallmentStatus,
  p: Parts | null,
  over: Record<string, unknown> = {},
) => {
  const amount = p
    ? p.principal +
      (p.interest ?? 0) +
      (p.insurance ?? 0) +
      (p.fees ?? 0) +
      (p.late ?? 0)
    : 100_000;
  return {
    id: `i${k}`,
    creditId: 'c1',
    dueDate: D(due),
    amount: money(amount),
    status,
    paidAt: null,
    paidDate: status === InstallmentStatus.PAID ? D(due) : null,
    paidAmount: null,
    paidAccountId: null,
    seq: k,
    termsId: p ? 't1' : null,
    principalPart: p ? money(p.principal) : null,
    interestPart: p ? money(p.interest ?? 0) : null,
    insurancePart: p ? money(p.insurance ?? 0) : null,
    feesPart: p ? money(p.fees ?? 0) : null,
    lateInterestPart: p ? money(p.late ?? 0) : null,
    openingBalance: p ? money(p.opening) : null,
    closingBalance: p ? money(p.opening - p.principal) : null,
    supersededAt: null,
    supersededReason: null,
    supersededCause: null,
    supersededPaymentId: null,
    paidByPayments: false,
    coveredAmount: money(0),
    ...over,
  };
};

/** Un pago activo repartido en las partes de una cuota. */
const payment = (
  id: string,
  date: string,
  parts: { installmentId: string; part: string; amount: number }[],
) => ({
  id,
  creditId: 'c1',
  termsId: 't1',
  kind: CreditPaymentKind.INSTALLMENT,
  status: CreditPaymentStatus.ACTIVE,
  date: D(date),
  amount: money(parts.reduce((s, p) => s + p.amount, 0)),
  extraAmount: money(0),
  extraDate: null,
  extraStrategy: null,
  accountId: 'ahorros',
  note: null,
  createdAt: D(date),
  reversedAt: null,
  reversalReason: null,
  allocations: parts.map((p, k) => ({
    id: `${id}-a${k}`,
    paymentId: id,
    installmentId: p.installmentId,
    part: p.part,
    amount: money(p.amount),
  })),
});

const terms = (over: Record<string, unknown> = {}) => ({
  id: 't1',
  creditId: 'c1',
  version: 1,
  reason: 'INITIAL',
  effectiveFrom: D('2026-10-20'),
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
  startDate: D('2026-10-20'),
  principal: money(1_000_000),
  accruedInterest: money(0),
  lateInterest: money(0),
  otherAccrued: money(0),
  declaredDebt: null,
  periods: 12,
  installment: null,
  firstDueDate: D('2026-11-20'),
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
  createdAt: D('2026-10-20'),
  ...over,
});

const creditRow = (over: Record<string, unknown> = {}) => ({
  id: 'c1',
  userId: 'u1',
  accountId: 'ahorros',
  name: 'Préstamo',
  totalAmount: money(0),
  installmentAmount: money(0),
  status: CreditStatus.ACTIVE,
  createdAt: D('2026-10-20'),
  updatedAt: D('2026-10-20'),
  mode: CreditMode.FINANCIAL,
  kind: 'PERSONAL_LOAN',
  lenderType: 'BANK',
  ownership: 'OWN',
  ownSharePct: null,
  institution: null,
  reference: null,
  description: null,
  holderName: null,
  currency: 'COP',
  originalPrincipal: money(1_000_000),
  disbursementDate: null,
  originalTermPeriods: null,
  installmentsPaidDeclared: null,
  minimumPayment: null,
  plannedPayment: null,
  paymentDay: 20,
  legacyTotalMeaning: null,
  financialSince: null,
  account: {
    id: 'ahorros',
    name: 'Ahorros',
    color: null,
    archivedAt: null,
    currency: 'COP',
  },
  terms: [terms()],
  charges: [],
  installments: [],
  payments: [],
  ...over,
});

function plansService(credits: unknown[]) {
  const prisma = {
    credit: { findMany: jest.fn(() => Promise.resolve(credits)) },
    financeAccount: { findMany: jest.fn(() => Promise.resolve([])) },
    financePaymentPlan: { findMany: jest.fn(() => Promise.resolve([])) },
  };
  const cards = { build: jest.fn(() => Promise.resolve([])) };
  return new FernancePlansService(
    prisma as never,
    cards as never,
    {} as never,
    {
      converter: () => Promise.resolve({ reference: () => null }),
    } as never,
  );
}

// ---------------------------------------------------------------- 1. capital pendiente

describe('Capital pendiente', () => {
  // Cuota 1 pagada; la 2 (saldo antes: 900.000, capital 100.000) pagada en parte: 60.000 de capital.
  const installments = [
    inst(1, '2026-11-20', InstallmentStatus.PAID, {
      principal: 100_000,
      interest: 20_000,
      opening: 1_000_000,
    }),
    inst(
      2,
      '2026-12-20',
      InstallmentStatus.PENDING,
      { principal: 100_000, interest: 18_000, opening: 900_000 },
      { coveredAmount: money(78_000) },
    ),
    inst(3, '2027-01-20', InstallmentStatus.PENDING, {
      principal: 102_000,
      interest: 16_000,
      opening: 800_000,
    }),
  ];
  const partial = payment('p1', '2026-12-18', [
    { installmentId: 'i2', part: 'INTEREST', amount: 18_000 },
    { installmentId: 'i2', part: 'PRINCIPAL', amount: 60_000 },
  ]);

  it('descuenta el capital que ya se abonó a una cuota pagada en parte', () => {
    const cov = coverageByInstallment([partial as never]);
    expect(principalOutstanding(installments, cov)).toBe(840_000);
    // Sin pagos, es el saldo antes de la primera cuota pendiente.
    expect(principalOutstanding(installments, new Map())).toBe(900_000);
    expect(principalOutstanding(installments)).toBe(900_000);
  });

  it('suma lo abonado a todas las cuotas pendientes y nunca da negativo', () => {
    const both = payment('p2', '2026-12-18', [
      { installmentId: 'i2', part: 'PRINCIPAL', amount: 100_000 },
      { installmentId: 'i3', part: 'PRINCIPAL', amount: 30_000 },
    ]);
    expect(
      principalOutstanding(
        installments,
        coverageByInstallment([both as never]),
      ),
    ).toBe(770_000);
    const tooMuch = payment('p3', '2026-12-18', [
      { installmentId: 'i2', part: 'PRINCIPAL', amount: 950_000 },
    ]);
    expect(
      principalOutstanding(
        installments,
        coverageByInstallment([tooMuch as never]),
      ),
    ).toBe(0);
  });

  it('un pago reversado no cuenta', () => {
    const reversed = {
      ...partial,
      status: CreditPaymentStatus.REVERSED,
    };
    expect(
      principalOutstanding(
        installments,
        coverageByInstallment([reversed as never]),
      ),
    ).toBe(900_000);
  });

  it('sin cuotas pendientes es 0 y un crédito sin tabla no tiene capital', () => {
    const paid = installments.map((i) => ({
      ...i,
      status: InstallmentStatus.PAID,
    }));
    expect(principalOutstanding(paid)).toBe(0);
    const simple = [
      inst(1, '2026-12-20', InstallmentStatus.PENDING, null),
      inst(2, '2027-01-20', InstallmentStatus.PENDING, null),
    ];
    expect(principalOutstanding(simple)).toBeNull();
  });

  it('la lista de créditos y el resumen usan la misma cuenta', () => {
    const row = creditRow({ installments, payments: [partial] });
    const c = serializeCredit(row as never, TODAY);
    expect(c.principalOutstanding).toBe(840_000);
  });

  it('una deuda de un solo pago abonada en parte debe solo lo que falta', () => {
    const row = creditRow({
      name: 'Préstamo de un amigo',
      terms: [
        terms({
          hasInterest: false,
          eaRate: null,
          rateSource: 'NONE',
          periods: 1,
        }),
      ],
      installments: [
        inst(
          1,
          '2026-12-30',
          InstallmentStatus.PENDING,
          { principal: 500_000, opening: 500_000 },
          { coveredAmount: money(300_000) },
        ),
      ],
      payments: [
        payment('p1', '2026-12-10', [
          { installmentId: 'i1', part: 'PRINCIPAL', amount: 300_000 },
        ]),
      ],
    });
    const c = serializeCredit(row as never, TODAY);
    expect(c.principalOutstanding).toBe(200_000);
  });
});

// ---------------------------------------------------------------- 2. Planear: cuotas pagadas en parte y mora

describe('Planear con cuotas pagadas en parte y con mora', () => {
  it('lo que falta de cada cuota sale de lo que cubrieron los pagos, en su orden', () => {
    const i = inst(2, '2026-12-20', InstallmentStatus.PENDING, {
      principal: 100_000,
      interest: 18_000,
      insurance: 2_000,
      late: 3_000,
      opening: 900_000,
    });
    // El pago cubrió la mora y parte de los intereses.
    const cov = coverageByInstallment([
      payment('p1', '2026-12-18', [
        { installmentId: 'i2', part: 'LATE_INTEREST', amount: 3_000 },
        { installmentId: 'i2', part: 'INTEREST', amount: 10_000 },
      ]) as never,
    ]);
    const owed = owedByPart(i, cov.get('i2'));
    expect(owed.LATE_INTEREST.toFixed(2)).toBe('0.00');
    expect(owed.INTEREST.toFixed(2)).toBe('8000.00');
    expect(owed.INSURANCE.toFixed(2)).toBe('2000.00');
    expect(owed.PRINCIPAL.toFixed(2)).toBe('100000.00');
  });

  it('una cuota pagada en parte: la proyección arranca del capital real y cierra con la tabla', async () => {
    const service = plansService([
      creditRow({
        installments: [
          inst(
            1,
            '2026-12-20',
            InstallmentStatus.PENDING,
            { principal: 100_000, interest: 20_000, opening: 1_000_000 },
            { coveredAmount: money(50_000) },
          ),
          inst(2, '2027-01-20', InstallmentStatus.PENDING, {
            principal: 102_000,
            interest: 18_000,
            opening: 900_000,
          }),
        ],
        payments: [
          payment('p1', '2026-12-10', [
            { installmentId: 'i1', part: 'INTEREST', amount: 20_000 },
            { installmentId: 'i1', part: 'PRINCIPAL', amount: 30_000 },
          ]),
        ],
      }),
    ]);
    const { specs, meta } = await service.debts('u1', TODAY);
    expect(specs).toHaveLength(1);
    expect(dec(specs[0].balance).toNumber()).toBe(970_000);
    expect(meta.get('credit:c1')?.balance).toBe(970_000);
    const dues = specs[0].dues;
    expect(dues[0]).toEqual({
      date: '2026-12-20',
      amount: 70_000,
      interest: '0.00',
      charges: '0.00',
      // Lo ya pagado de la cuota cuenta dentro de lo presupuestado ese mes (no se planea dos veces).
      paid: '50000.00',
    });
    const p = projectDebt(specs[0]);
    // Lo que falta de la cuota de diciembre es capital: el saldo queda en el de la tabla para enero.
    expect(p.rows[0].closing).toBe('900000.00');
    expect(p.rows[p.rows.length - 1].closing).toBe('0.00');
  });

  it('la mora de una cuota es un costo, no capital', async () => {
    const service = plansService([
      creditRow({
        installments: [
          inst(1, '2026-12-20', InstallmentStatus.PENDING, {
            principal: 100_000,
            interest: 20_000,
            late: 3_000,
            insurance: 2_000,
            opening: 1_000_000,
          }),
          inst(2, '2027-01-20', InstallmentStatus.PENDING, {
            principal: 900_000,
            interest: 18_000,
            opening: 900_000,
          }),
        ],
      }),
    ]);
    const { specs } = await service.debts('u1', TODAY);
    expect(specs[0].dues[0]).toEqual({
      date: '2026-12-20',
      amount: 125_000,
      interest: '20000.00',
      charges: '5000.00',
      paid: '0.00',
    });
    const p = projectDebt(specs[0]);
    expect(p.rows[0].closing).toBe('900000.00');
    expect(p.rows[1].closing).toBe('0.00');
  });
});

// ---------------------------------------------------------------- 3. la deuda de hoy en el resumen

/** Las cuotas guardadas de una tabla del motor: las de antes de `paidBefore` pagadas con «Pagar». */
function installmentsFrom(s: ScheduleResult, paidBefore: string) {
  return s.rows
    .filter((r) => r.kind === 'INSTALLMENT')
    .map((r) =>
      inst(
        r.seq!,
        r.date,
        r.date < paidBefore
          ? InstallmentStatus.PAID
          : InstallmentStatus.PENDING,
        {
          principal: Number(r.principal),
          interest: Number(r.interest),
          insurance: Number(r.insurance),
          fees: Number(r.fees),
          late: Number(r.lateInterest),
          opening: Number(r.openingBalance),
        },
      ),
    );
}

function financeService(credits: unknown[]) {
  const prisma = {
    credit: { findMany: jest.fn(() => Promise.resolve(credits)) },
    financeAccount: { findMany: jest.fn(() => Promise.resolve([])) },
  };
  return new FernanceCreditFinanceService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
  );
}

describe('La deuda de hoy en el resumen de Créditos', () => {
  // 1.200.000 al 24 % E.A. en 12 cuotas desde el 28 de octubre: la de noviembre pagada, hoy va a mitad de diciembre.
  const spec: LoanSpec = {
    system: 'FRENCH',
    principal: 1_200_000,
    rate: { percent: '24', kind: 'EA' },
    startDate: '2026-10-28',
    firstDueDate: '2026-11-28',
    periods: 12,
  };
  const s = buildSchedule(spec);
  const loanRow = (over: Record<string, unknown> = {}) =>
    creditRow({
      terms: [
        terms({
          effectiveFrom: D('2026-10-28'),
          startDate: D('2026-10-28'),
          firstDueDate: D('2026-11-28'),
          principal: money(1_200_000),
        }),
      ],
      installments: installmentsFrom(s, '2026-12-01'),
      ...over,
    });

  it('la deuda actual es lo que pide «Cancelar todo» hoy y cuadra con lo que falta de las cuotas', async () => {
    const ov = await financeService([loanRow()]).overview('u1');
    const pos = ov.debt!.credits[0].position!;
    const row2 = s.rows.find((r) => r.seq === 2)!;
    expect(pos.kind).toBe('FINANCIAL');
    expect(pos.principal).toBe(Number(row2.openingBalance));
    // Van 22 de los 30 días de diciembre: menos que los intereses de toda la cuota.
    expect(pos.interest!).toBeGreaterThan(0);
    expect(pos.interest!).toBeLessThan(Number(row2.interest));
    const open = s.rows
      .filter((r) => r.kind === 'INSTALLMENT' && r.seq! >= 2)
      .map((r) => ({
        id: `i${r.seq}`,
        seq: r.seq,
        dueDate: r.date,
        amount: r.payment,
        owed: { INTEREST: r.interest, PRINCIPAL: r.principal },
        partial: false,
      }));
    const payoff = planPayment({
      kind: 'PAYOFF',
      date: TODAY,
      amount: MAX_MONEY,
      open,
      loan: spec,
      notBefore: '2026-11-28',
    });
    expect(pos.currentDebt).toBe(Number(payoff.needed));
    expect(dec(pos.currentDebt).plus(pos.pendingCost!).toFixed(2)).toBe(
      dec(pos.projectedTotal).toFixed(2),
    );
    // El total del contrato es lo que falta de las cuotas: lo mismo que «Debes» de siempre.
    expect(pos.projectedTotal).toBe(ov.pendingTotal);
    expect(pos.estimated).toBe(true);
    expect(ov.debt!.all!.currentDebt).toBe(pos.currentDebt);
    expect(ov.debt!.all!.accruedInterest).toBe(pos.interest);
    expect(ov.debt!.all!.estimated).toBe(true);
    // «Tu camino»: lo que debes hoy, no la suma de las cuotas con intereses futuros.
    expect(ov.path.currentDebt).toBe(pos.currentDebt);
    expect(ov.path.projectedTotal).toBe(ov.pendingTotal);
  });

  it('las cuotas del mes: lo ya abonado a una cuota cuenta como pagado y falta solo el resto', async () => {
    // Vencía hace dos días: le diste 300.000 de 700.000.
    const friend = creditRow({
      id: 'c2',
      name: 'Préstamo de un amigo',
      mode: CreditMode.SIMPLE,
      terms: [],
      installments: [
        {
          ...inst(1, '2026-12-18', InstallmentStatus.PENDING, null),
          id: 'j1',
          creditId: 'c2',
          amount: money(700_000),
          coveredAmount: money(300_000),
        },
      ],
    });
    const ov = await financeService([friend]).overview('u1');
    expect(ov.month).toMatchObject({
      total: 700_000,
      paid: 300_000,
      pending: 400_000,
    });
    // Lo mismo que lo vencido: lo que falta, no la cuota completa.
    expect(ov.overdue).toEqual({ count: 1, total: 400_000 });
  });

  it('una deuda compartida cuenta tu parte; una sin tabla cuenta lo que falta de sus cuotas', async () => {
    const simple = creditRow({
      id: 'c2',
      name: 'Celular',
      mode: CreditMode.SIMPLE,
      terms: [],
      installments: [
        {
          ...inst(1, '2026-12-28', InstallmentStatus.PENDING, null),
          id: 'j1',
          creditId: 'c2',
        },
        {
          ...inst(2, '2027-01-28', InstallmentStatus.PENDING, null),
          id: 'j2',
          creditId: 'c2',
        },
      ],
    });
    const ov = await financeService([
      loanRow({ ownership: 'SHARED', ownSharePct: money(50) }),
      simple,
    ]).overview('u1');
    const [shared, phone] = ov.debt!.credits;
    expect(phone.position!.kind).toBe('SIMPLE');
    expect(phone.position!.currentDebt).toBe(200_000);
    expect(phone.position!.principal).toBeNull();
    const all = ov.debt!.all!;
    const own = ov.debt!.own!;
    expect(all.currentDebt).toBe(
      Number(dec(shared.position!.currentDebt).plus(200_000).toFixed(2)),
    );
    expect(own.currentDebt).toBe(
      Number(
        dec(shared.position!.currentDebt)
          .times(0.5)
          .toDecimalPlaces(2)
          .plus(200_000)
          .toFixed(2),
      ),
    );
    expect(all.withoutInfo).toBe(1);
    // El capital y los intereses solo salen de los créditos con tabla.
    expect(all.principal).toBe(shared.position!.principal);
  });

  it('un crédito que el motor no puede calcular dice por qué y cuenta lo que falta de sus cuotas', async () => {
    const broken = loanRow({
      terms: [terms({ principal: money(-5), firstDueDate: D('2026-11-28') })],
    });
    const ov = await financeService([broken]).overview('u1');
    const pos = ov.debt!.credits[0].position!;
    expect(pos.kind).toBe('SIMPLE');
    expect(pos.notes[0]).toMatch(/No pude calcular la deuda de hoy/);
    expect(pos.currentDebt).toBe(ov.pendingTotal);
  });
});

// ---------------------------------------------------------------- 4. el compromiso del mes

/** Planear con tasas de cambio (sin ninguna: todo en pesos). */
function plansServiceFx(credits: unknown[]) {
  const prisma = {
    credit: { findMany: jest.fn(() => Promise.resolve(credits)) },
    financeAccount: { findMany: jest.fn(() => Promise.resolve([])) },
    financePaymentPlan: { findMany: jest.fn(() => Promise.resolve([])) },
  };
  const cards = { build: jest.fn(() => Promise.resolve([])) };
  const fx = {
    converter: jest.fn(() =>
      Promise.resolve({ reference: () => null, latestToBase: () => null }),
    ),
  };
  return new FernancePlansService(
    prisma as never,
    cards as never,
    {} as never,
    fx as never,
  );
}

describe('El compromiso del mes en la API y en «Tu camino»', () => {
  // 1.200.000 al 24 % E.A. en 12 cuotas: la de noviembre pagada; a la de diciembre ya le abonaron 50.000.
  const spec: LoanSpec = {
    system: 'FRENCH',
    principal: 1_200_000,
    rate: { percent: '24', kind: 'EA' },
    startDate: '2026-10-28',
    firstDueDate: '2026-11-28',
    periods: 12,
  };
  const s = buildSchedule(spec);
  const row2 = s.rows.find((r) => r.seq === 2)!;
  const row3 = s.rows.find((r) => r.seq === 3)!;
  const interest2 = Number(row2.interest);
  const loanRow = () =>
    creditRow({
      plannedPayment: money(150_000),
      terms: [
        terms({
          effectiveFrom: D('2026-10-28'),
          startDate: D('2026-10-28'),
          firstDueDate: D('2026-11-28'),
          principal: money(1_200_000),
        }),
      ],
      installments: installmentsFrom(s, '2026-12-01').map((i) =>
        i.seq === 2 ? { ...i, coveredAmount: money(50_000) } : i,
      ),
      payments: [
        payment('p1', '2026-12-15', [
          { installmentId: 'i2', part: 'INTEREST', amount: interest2 },
          {
            installmentId: 'i2',
            part: 'PRINCIPAL',
            amount: Number(dec(50_000).minus(interest2).toFixed(2)),
          },
        ]),
      ],
    });
  // Un préstamo de un amigo de un solo pago: 700.000 el 20 de diciembre, ya le diste 300.000.
  const friend = () =>
    creditRow({
      id: 'c2',
      name: 'Préstamo de un amigo',
      mode: CreditMode.SIMPLE,
      terms: [],
      installments: [
        {
          ...inst(1, '2026-12-20', InstallmentStatus.PENDING, null),
          id: 'j1',
          creditId: 'c2',
          amount: money(700_000),
          coveredAmount: money(300_000),
        },
      ],
    });

  it('el mes de hoy: lo ya pagado, lo que falta, lo planeado de más y el pago único van aparte', async () => {
    const m = await plansServiceFx([loanRow(), friend()]).commitment(
      'u1',
      '2026-12',
    );
    const loan = m.lines.find((l) => l.key === 'credit:c1')!;
    expect(loan).toMatchObject({
      minimum: dec(row2.payment).toFixed(2),
      alreadyPaid: '50000.00',
      pending: dec(row2.payment).minus(50_000).toFixed(2),
      // Planeas 150.000 al mes: ya van 50.000, faltan 100.000 (no otros 150.000).
      planned: '150000.00',
      payment: '150000.00',
      additional: dec(150_000).minus(row2.payment).toFixed(2),
      shortfall: '0.00',
    });
    expect(loan.installments).toEqual([
      {
        seq: 2,
        dueDate: '2026-12-28',
        amount: dec(row2.payment).toFixed(2),
        covered: '50000.00',
      },
    ]);
    const amigo = m.lines.find((l) => l.key === 'credit:c2')!;
    expect(amigo).toMatchObject({
      minimum: '700000.00',
      alreadyPaid: '300000.00',
      pending: '400000.00',
      payment: '700000.00',
      frequency: 'ONE_TIME',
    });
    expect(m.totals).toMatchObject({
      singlePayments: '700000.00',
      // Lo de cada mes: el préstamo (lo planeado), sin el pago único.
      recurring: '150000.00',
    });
  });

  it('una deuda que terminaste este mes sigue contando en lo ya pagado de este mes, y solo de este', async () => {
    const done = () =>
      creditRow({
        id: 'c3',
        name: 'Deuda terminada',
        status: 'PAID_OFF',
        mode: CreditMode.SIMPLE,
        terms: [],
        installments: [
          ['2026-11-20', 90_000],
          ['2026-12-20', 120_000],
          ['2027-01-20', 130_000],
        ].map(([due, amount], k) => ({
          ...inst(k + 1, due as string, InstallmentStatus.PAID, null),
          id: `t${k}`,
          creditId: 'c3',
          amount: money(amount as number),
        })),
      });
    const service = plansServiceFx([loanRow(), done()]);
    const dic = await service.commitment('u1', '2026-12');
    expect(dic.lines.find((l) => l.key === 'credit:c3')).toMatchObject({
      minimum: '120000.00',
      alreadyPaid: '120000.00',
      pending: '0.00',
    });
    const jan = await service.commitment('u1', '2027-01');
    expect(jan.lines.map((l) => l.key)).toEqual(['credit:c1']);
  });

  it('el mes que viene: la cuota completa y lo planeado; un mes mal escrito se rechaza', async () => {
    const service = plansServiceFx([loanRow()]);
    const jan = await service.commitment('u1', '2027-01');
    expect(jan.lines[0]).toMatchObject({
      minimum: dec(row3.payment).toFixed(2),
      alreadyPaid: '0.00',
      planned: '150000.00',
      payment: '150000.00',
    });
    await expect(service.commitment('u1', '2027-13')).rejects.toThrow(
      'AAAA-MM',
    );
  });

  it('«Tu camino»: lo que pagas cada mes desde el próximo mes sale del compromiso', async () => {
    const path = await plansServiceFx([loanRow(), friend()]).pathInputs('u1');
    expect(path?.commitment?.current.month).toBe('2026-12');
    expect(path?.commitment?.next.month).toBe('2027-01');
    const ov = await financeService([loanRow(), friend()]).overview(
      'u1',
      path ?? undefined,
    );
    expect(ov.path.monthlyCommitted).toBe(150_000);
    expect(ov.path.commitment?.current).toMatchObject({
      alreadyPaid: 350_000,
      singlePayments: 700_000,
      recurring: 150_000,
    });
    // El préstamo de un solo pago no libera nada al mes; el otro libera lo que presupuestas.
    const byName = new Map(ov.path.timeline.map((t) => [t.name, t]));
    expect(byName.get('Préstamo de un amigo')).toMatchObject({
      freedMonthly: 0,
      freedKind: 'ONE_TIME',
    });
    expect(byName.get('Préstamo')).toMatchObject({
      freedMonthly: 150_000,
      freedKind: 'BUDGET',
    });
  });

  it('el deslizador «¿qué pasa si pagas más?» dice lo mismo que «Tu camino»', async () => {
    // Otro crédito con tasa: 2.400.000 al 18 % E.A. en 24 cuotas, la de diciembre ya pagada.
    const spec3: LoanSpec = {
      system: 'FRENCH',
      principal: 2_400_000,
      rate: { percent: '18', kind: 'EA' },
      startDate: '2026-11-10',
      firstDueDate: '2026-12-10',
      periods: 24,
    };
    const third = creditRow({
      id: 'c3',
      name: 'Crédito de consumo',
      paymentDay: 10,
      originalPrincipal: money(2_400_000),
      terms: [
        terms({
          id: 't3',
          creditId: 'c3',
          effectiveFrom: D('2026-11-10'),
          startDate: D('2026-11-10'),
          firstDueDate: D('2026-12-10'),
          principal: money(2_400_000),
          eaRate: new Prisma.Decimal('0.18'),
          rateInput: money(18),
          periods: 24,
        }),
      ],
      installments: installmentsFrom(buildSchedule(spec3), '2026-12-15').map(
        (i) => ({ ...i, id: `k${i.seq}`, creditId: 'c3', termsId: 't3' }),
      ),
    });
    const credits = [loanRow(), third];
    const plans = plansServiceFx(credits);
    const finance = financeService(credits);
    const ov = await finance.overview('u1', (await plans.pathInputs('u1'))!);
    const fx = new FernanceFxService({} as never);
    jest.spyOn(fx, 'rows').mockResolvedValue([]);
    const forecast = new FernanceForecastService(
      {
        financePlanningSettings: {
          findUnique: jest.fn(() => Promise.resolve(null)),
        },
      } as never,
      {} as never,
      fx,
      {} as never,
      plans,
      finance,
    );
    const p = await forecast.path('u1');
    // La misma deuda de hoy y el mismo compromiso de cada mes.
    expect(p.currentDebt).toBe(moneyStr(ov.path.currentDebt));
    expect(p.monthlyCommitted).toBe(moneyStr(ov.path.monthlyCommitted));
    // Sin plata adicional, la misma fecha sin deudas.
    expect(ov.path.debtFreeDate).not.toBeNull();
    expect(p.points[0].extra).toBe('0.00');
    expect(p.points[0].debtFreeDate).toBe(ov.path.debtFreeDate);
    // Y pagar más nunca termina después.
    expect(
      (p.points.at(-1)!.debtFreeDate as string) <= ov.path.debtFreeDate!,
    ).toBe(true);
  });

  it('el deslizador: un pago único dice «pago único» y una tarjeta anotada como crédito cuenta para «sin tarjetas el»', async () => {
    // El préstamo con plan pasa a ser una tarjeta anotada como crédito; el amigo es de un solo pago.
    const credits = [{ ...loanRow(), kind: 'CREDIT_CARD' }, friend()];
    const plans = plansServiceFx(credits);
    const fx = new FernanceFxService({} as never);
    jest.spyOn(fx, 'rows').mockResolvedValue([]);
    const forecast = new FernanceForecastService(
      {
        financePlanningSettings: {
          findUnique: jest.fn(() => Promise.resolve(null)),
        },
      } as never,
      {} as never,
      fx,
      {} as never,
      plans,
      financeService(credits),
    );
    const p = await forecast.path('u1');
    const p0 = p.points[0];
    // El amigo termina primero y era de un solo pago: no deja plata libre «al mes».
    expect(p0.firstFreed).toMatchObject({
      key: 'credit:c2',
      monthly: '0.00',
      oneTime: true,
    });
    expect(p.debts.find((d) => d.key === 'credit:c2')).toMatchObject({
      oneTime: true,
    });
    // La tarjeta anotada como crédito cuenta: sin tarjetas el día de su último pago (el último de todos).
    expect(p0.cardsFreeDate).not.toBeNull();
    expect(p0.cardsFreeDate).toBe(p0.debtFreeDate);
    // A su cuota de diciembre ya le abonaron 50.000: lo que pide al mes es esa cuota completa, no lo que falta.
    expect(p.debts.find((d) => d.key === 'credit:c1')).toMatchObject({
      obligation: row2.payment,
    });
  });
});

// ---------------------------------------------------------------- 5. borrar, redondear y «Seguros y cargos»

describe('Borrar un crédito con pagos', () => {
  const setup = (row: unknown) => {
    const queries: unknown[] = [];
    const prisma = {
      credit: {
        findFirst: jest.fn((q: unknown) => {
          queries.push(q);
          return Promise.resolve(row);
        }),
        delete: jest.fn(() => Promise.resolve({})),
      },
    };
    const service = new FernanceCreditsService(prisma as never, {} as never);
    return { prisma, queries, service };
  };

  it('con pagos que movieron plata se bloquea y propone «Cancelar crédito»', async () => {
    const { prisma, queries, service } = setup({
      id: 'c1',
      _count: { payments: 2, installments: 1 },
    });
    const err = await service.remove('u1', 'c1').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as Error).message).toContain('3 pagos anotados');
    expect((err as Error).message).toContain('«Cancelar crédito»');
    expect(prisma.credit.delete).not.toHaveBeenCalled();
    // Solo cuentan los pagos activos y las cuotas pagadas desde una cuenta, siempre del mismo usuario.
    const q = queries[0] as {
      where: unknown;
      select: {
        _count: {
          select: {
            payments: { where: unknown };
            installments: { where: unknown };
          };
        };
      };
    };
    expect(q.where).toEqual({ id: 'c1', userId: 'u1' });
    expect(q.select._count.select.payments.where).toEqual({
      status: CreditPaymentStatus.ACTIVE,
    });
    expect(q.select._count.select.installments.where).toEqual({
      status: InstallmentStatus.PAID,
      paidAccountId: { not: null },
    });
  });

  it('un solo pago lo dice en singular', async () => {
    const { service } = setup({
      id: 'c1',
      _count: { payments: 0, installments: 1 },
    });
    await expect(service.remove('u1', 'c1')).rejects.toThrow(
      /un pago anotado: si lo borras, se pierde y/,
    );
  });

  it('sin pagos (o con todos reversados) se borra', async () => {
    const { prisma, service } = setup({
      id: 'c1',
      _count: { payments: 0, installments: 0 },
    });
    await expect(service.remove('u1', 'c1')).resolves.toEqual({ ok: true });
    expect(prisma.credit.delete).toHaveBeenCalledWith({ where: { id: 'c1' } });
  });

  it('el de otro usuario no existe', async () => {
    const { prisma, service } = setup(null);
    await expect(service.remove('u2', 'c1')).rejects.toThrow(NotFoundException);
    expect(prisma.credit.delete).not.toHaveBeenCalled();
  });
});

describe('Redondeo de la plata en los servicios', () => {
  it('con decimales y mitad hacia arriba, igual que el motor', () => {
    // Con flotantes, Math.round(1.005 * 100) / 100 daba 1.
    expect(roundMoney(1.005)).toBe(1.01);
    expect(roundMoney(2.675)).toBe(2.68);
    expect(roundMoney(1234567.885)).toBe(1234567.89);
    expect(roundMoney(0.1 + 0.2)).toBe(0.3);
    expect(Object.is(roundMoney(-0.001), 0)).toBe(true);
    expect(roundMoney(999_999_999_999.99)).toBe(999_999_999_999.99);
  });
});

describe('«Seguros y cargos»: una sola cuenta', () => {
  // 1.200.000 al 24 % E.A. en 12 cuotas; a la de diciembre y a la de enero se les anotan seguro, cargos y mora.
  const spec: LoanSpec = {
    system: 'FRENCH',
    principal: 1_200_000,
    rate: { percent: '24', kind: 'EA' },
    startDate: '2026-10-28',
    firstDueDate: '2026-11-28',
    periods: 12,
  };
  const s = buildSchedule(spec);
  const extra = (
    i: ReturnType<typeof inst>,
    ins: number,
    fees: number,
    late: number,
  ) => ({
    ...i,
    amount: money(Number(i.amount) + ins + fees + late),
    insurancePart: money(ins),
    feesPart: money(fees),
    lateInterestPart: money(late),
  });
  const rows = installmentsFrom(s, '2026-12-01').map((i) =>
    i.seq === 2
      ? extra(i, 3_000, 1_000, 500)
      : i.seq === 3
        ? extra(i, 3_000, 0, 0)
        : i,
  );
  const i2 = rows.find((i) => i.seq === 2)!;
  const interest2 = Number(i2.interestPart);
  const futureInterest = rows
    .filter((i) => i.status === InstallmentStatus.PENDING && i.seq !== 2)
    .reduce((t, i) => t.plus(dec(i.interestPart!.toString())), dec(0));
  const schedule = (credit: unknown) => {
    const prisma = {
      credit: { findFirst: jest.fn(() => Promise.resolve(credit)) },
    };
    return new FernanceCreditFinanceService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
    );
  };
  const loan = (over: Record<string, unknown> = {}) =>
    creditRow({
      terms: [
        terms({
          effectiveFrom: D('2026-10-28'),
          startDate: D('2026-10-28'),
          firstDueDate: D('2026-11-28'),
          principal: money(1_200_000),
        }),
      ],
      installments: rows,
      ...over,
    });

  it('la tabla descuenta lo cubierto y deja la mora aparte', async () => {
    // Un pago de hoy cubrió la mora, los intereses y 1.000 del seguro de la cuota de diciembre.
    const covered = 500 + interest2 + 1_000;
    const credit = loan({
      installments: rows.map((i) =>
        i.seq === 2 ? { ...i, coveredAmount: money(covered) } : i,
      ),
      payments: [
        payment('p1', TODAY, [
          { installmentId: 'i2', part: 'LATE_INTEREST', amount: 500 },
          { installmentId: 'i2', part: 'INTEREST', amount: interest2 },
          { installmentId: 'i2', part: 'INSURANCE', amount: 1_000 },
        ]),
      ],
    });
    const t = await schedule(credit).creditSchedule('u1', 'c1');
    // Seguros y cargos = seguros + cargos: 2.000 + 1.000 de diciembre y 3.000 de enero.
    expect(t.stats.pendingCharges).toBe(6_000);
    expect(t.stats.pendingLateInterest).toBe(0);
    expect(t.stats.pendingInterest).toBe(Number(futureInterest.toFixed(2)));
    // La misma cuenta que la de la API para registrar un pago.
    const left = pendingByPart(
      rows.filter((i) => i.status === InstallmentStatus.PENDING),
      coverageByInstallment(credit.payments),
    );
    expect(left.INSURANCE.plus(left.FEES).toFixed(2)).toBe('6000.00');
  });

  it('la vista previa de cambiar condiciones da lo mismo que la tabla', async () => {
    const credit = loan();
    const svc = schedule(credit);
    const t = await svc.creditSchedule('u1', 'c1');
    const p = await svc.preview('u1', 'c1', {
      expectedVersion: 1,
      terms: {
        system: 'FRENCH',
        principal: 1_000_000,
        rate: { percent: 24, kind: 'EA' },
        periods: 10,
        firstDueDate: '2027-01-28',
      },
    });
    expect(t.stats.pendingCharges).toBe(7_000);
    expect(t.stats.pendingLateInterest).toBe(500);
    expect(p.before.pendingCharges).toBe(t.stats.pendingCharges);
    expect(p.before.pendingLateInterest).toBe(t.stats.pendingLateInterest);
    expect(p.before.pendingInterest).toBe(t.stats.pendingInterest);
  });
});

// ---------------------------------------------------------------- 6. la «Cuota» de cada crédito

describe('La «Cuota» de cada crédito la calcula la API', () => {
  const row = (over: Record<string, unknown> = {}) =>
    ({
      minimumPayment: null,
      status: CreditStatus.ACTIVE,
      installmentAmount: money(0),
      ...over,
    }) as never;

  it('el mínimo anotado manda; si no, la próxima cuota; si no, la de las condiciones o la guardada', () => {
    expect(
      requiredPaymentOf(row({ minimumPayment: money(80_000) }), 95_000, {
        amount: 90_000,
      }),
    ).toBe(80_000);
    expect(requiredPaymentOf(row(), 95_000, { amount: 90_000 })).toBe(90_000);
    // Un crédito terminado no tiene próxima cuota que pagar: queda la cuota de sus condiciones.
    expect(
      requiredPaymentOf(row({ status: CreditStatus.PAID_OFF }), 95_000, {
        amount: 90_000,
      }),
    ).toBe(95_000);
    expect(
      requiredPaymentOf(row({ installmentAmount: money(70_000) }), null, null),
    ).toBe(70_000);
    expect(requiredPaymentOf(row(), null, null)).toBeNull();
  });

  it('un mínimo mayor que lo que falta pide solo lo que falta', () => {
    // El extracto pedía 400.000, pero después de unos abonos solo quedan 120.000.
    const card = row({ minimumPayment: money(400_000) });
    expect(requiredPaymentOf(card, null, { amount: 120_000 }, 120_000)).toBe(
      120_000,
    );
    expect(requiredPaymentOf(card, null, null, 900_000)).toBe(400_000);
    // Sin nada pendiente (o sin saberlo) queda el mínimo anotado.
    expect(requiredPaymentOf(card, null, null, 0)).toBe(400_000);
    expect(requiredPaymentOf(card, null, null)).toBe(400_000);
  });

  it('cada crédito llega con su cuota: la próxima sin pagar, completa', () => {
    const rows = [
      inst(1, '2026-11-20', InstallmentStatus.PAID, {
        principal: 80_000,
        interest: 15_000,
        opening: 1_000_000,
      }),
      inst(2, '2026-12-20', InstallmentStatus.PENDING, {
        principal: 82_000,
        interest: 13_000,
        insurance: 2_000,
        opening: 920_000,
      }),
    ];
    const c = serializeCredit(
      creditRow({ installments: rows }) as never,
      TODAY,
    );
    expect(c.requiredPayment).toBe(97_000);
    const withMinimum = serializeCredit(
      creditRow({ installments: rows, minimumPayment: money(60_000) }) as never,
      TODAY,
    );
    expect(withMinimum.requiredPayment).toBe(60_000);
  });
});

// ---------------------------------------------------------------- 7. registrar, repetir y reversar un pago

type MemAlloc = {
  id: string;
  paymentId: string;
  installmentId: string | null;
  part: string;
  amount: Prisma.Decimal;
};
type MemPayment = {
  id: string;
  userId: string;
  creditId: string;
  status: CreditPaymentStatus;
  idempotencyKey: string;
  createdAt: Date;
  reversalReason: string | null;
  allocations: MemAlloc[];
  [field: string]: unknown;
};
type MemInstallment = ReturnType<typeof inst> & { [field: string]: unknown };
type Money = { toString(): string };
type NewPayment = {
  userId: string;
  creditId: string;
  idempotencyKey: string;
  amount: Money;
  extraAmount: Money;
  allocations: {
    create: { installmentId: string | null; part: string; amount: Money }[];
  };
  [field: string]: unknown;
};

/**
 * Una base de mentiras en memoria con lo que usan registrar y reversar un pago: el crédito con sus cuotas y pagos, el
 * bloqueo (FOR UPDATE) y el historial. Sirve para ver el recorrido completo sin una base de datos.
 */
function memoryDb(credit: ReturnType<typeof creditRow>) {
  const installments: MemInstallment[] = (
    credit.installments as MemInstallment[]
  ).map((i) => ({ ...i }));
  const payments: MemPayment[] = [];
  const audits: { action: string }[] = [];
  let made = 0;
  const copy = (p: MemPayment): MemPayment => ({
    ...p,
    allocations: p.allocations.map((a) => ({ ...a })),
  });
  const view = () => ({
    ...credit,
    installments: installments
      .filter((i) => i.supersededCause === null || i.status !== 'SKIPPED')
      .sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime()),
    payments: payments
      .filter((p) => p.status === CreditPaymentStatus.ACTIVE)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map(copy),
  });
  const mine = (where: { id: string; userId: string }) =>
    where.id === credit.id && where.userId === credit.userId;
  const paymentBy = (where: { id: string; userId?: string }) => {
    const p = payments.find(
      (x) =>
        x.id === where.id &&
        (where.userId === undefined || x.userId === where.userId),
    );
    return p ? copy(p) : null;
  };
  const orThrow = (p: MemPayment | null) =>
    p ? Promise.resolve(p) : Promise.reject(new Error('no está'));
  const db = {
    $transaction: (fn: (tx: unknown) => unknown) => fn(db),
    // lockCredit: SELECT ... WHERE id = ${creditId} AND userId = ${userId} FOR UPDATE
    $queryRaw: (_sql: TemplateStringsArray, id: string, userId: string) =>
      Promise.resolve(mine({ id, userId }) ? [{ id: credit.id }] : []),
    credit: {
      findFirst: ({ where }: { where: { id: string; userId: string } }) =>
        Promise.resolve(mine(where) ? view() : null),
    },
    creditPayment: {
      findUnique: ({
        where,
      }: {
        where: {
          userId_idempotencyKey: { userId: string; idempotencyKey: string };
        };
      }) => {
        const { userId, idempotencyKey } = where.userId_idempotencyKey;
        const p = payments.find(
          (x) => x.userId === userId && x.idempotencyKey === idempotencyKey,
        );
        return Promise.resolve(p ? copy(p) : null);
      },
      findFirst: ({ where }: { where: { id: string; userId?: string } }) =>
        Promise.resolve(paymentBy(where)),
      findFirstOrThrow: ({
        where,
      }: {
        where: { id: string; userId?: string };
      }) => orThrow(paymentBy(where)),
      findUniqueOrThrow: ({ where }: { where: { id: string } }) =>
        orThrow(paymentBy(where)),
      findMany: ({
        where,
      }: {
        where: {
          creditId: string;
          status?: CreditPaymentStatus;
          allocations?: { some?: { installmentId?: { in?: string[] } } };
        };
      }) => {
        const ids = where.allocations?.some?.installmentId?.in ?? [];
        return Promise.resolve(
          payments
            .filter(
              (p) =>
                p.creditId === where.creditId &&
                (!where.status || p.status === where.status) &&
                (!ids.length ||
                  p.allocations.some(
                    (a) => !!a.installmentId && ids.includes(a.installmentId),
                  )),
            )
            .map(copy),
        );
      },
      create: ({ data }: { data: NewPayment }) => {
        made++;
        const id = `p${made}`;
        const at = new Date(Date.now() + made * 1000);
        const row: MemPayment = {
          ...data,
          id,
          status: CreditPaymentStatus.ACTIVE,
          amount: new Prisma.Decimal(data.amount.toString()),
          extraAmount: new Prisma.Decimal(data.extraAmount.toString()),
          createdAt: at,
          updatedAt: at,
          reversedAt: null,
          reversalReason: null,
          allocations: data.allocations.create.map((a, k) => ({
            id: `${id}-a${k}`,
            paymentId: id,
            installmentId: a.installmentId,
            part: a.part,
            amount: new Prisma.Decimal(a.amount.toString()),
          })),
        };
        payments.push(row);
        return Promise.resolve(copy(row));
      },
      update: ({
        where,
        data,
      }: {
        where: { id: string };
        data: Record<string, unknown>;
      }) => {
        const p = payments.find((x) => x.id === where.id)!;
        Object.assign(p, data);
        return Promise.resolve(copy(p));
      },
    },
    creditInstallment: {
      findMany: ({
        where,
      }: {
        where: { creditId: string; id?: { in: string[] } };
      }) =>
        Promise.resolve(
          installments
            .filter(
              (i) =>
                i.creditId === where.creditId &&
                (!where.id || where.id.in.includes(i.id)),
            )
            .map((i) => ({ ...i })),
        ),
      update: ({
        where,
        data,
      }: {
        where: { id: string };
        data: Record<string, unknown>;
      }) => {
        const i = installments.find((x) => x.id === where.id)!;
        Object.assign(i, data);
        return Promise.resolve({ ...i });
      },
    },
    financeAudit: {
      create: ({ data }: { data: { action: string } }) => {
        audits.push(data);
        return Promise.resolve(data);
      },
    },
  };
  return { db, installments, payments, audits };
}

describe('Registrar, repetir y reversar un pago (el servicio, con una base en memoria)', () => {
  // 1.200.000 al 24 % E.A. en 12 cuotas desde noviembre; la de noviembre ya se pagó.
  const spec: LoanSpec = {
    system: 'FRENCH',
    principal: 1_200_000,
    rate: { percent: '24', kind: 'EA' },
    startDate: '2026-10-28',
    firstDueDate: '2026-11-28',
    periods: 12,
  };
  // En la base cada cuota se guarda con centavos: la suma de sus partes se redondea igual.
  const rows = installmentsFrom(buildSchedule(spec), '2026-12-01').map((i) => ({
    ...i,
    amount: new Prisma.Decimal(dec(i.amount.toString()).toFixed(2)),
  }));
  const due = rows.find((i) => i.seq === 2)!;
  const setup = () => {
    const credit = creditRow({
      terms: [
        terms({
          effectiveFrom: D('2026-10-28'),
          startDate: D('2026-10-28'),
          firstDueDate: D('2026-11-28'),
          principal: money(1_200_000),
        }),
      ],
      installments: rows,
    });
    const mem = memoryDb(credit);
    const credits = {
      refresh: jest.fn(() => Promise.resolve()),
      getOne: jest.fn((_u: string, id: string) => Promise.resolve({ id })),
    };
    const accounts = {
      assertActiveAccount: jest.fn(() => Promise.resolve({ currency: 'COP' })),
    };
    const svc = new FernanceCreditPaymentsService(
      mem.db as never,
      credits as never,
      accounts as never,
    );
    return { svc, mem, credits };
  };
  const dto = (over: Record<string, unknown> = {}) =>
    ({
      kind: CreditPaymentKind.INSTALLMENT,
      date: TODAY,
      amount: Number(due.amount),
      accountId: 'ahorros',
      idempotencyKey: 'pago-1',
      ...over,
    }) as never;
  const installment2 = (mem: ReturnType<typeof memoryDb>) =>
    mem.installments.find((i) => i.id === due.id)!;

  it('registrar la cuota la deja pagada, reparte el pago completo y deja rastro', async () => {
    const { svc, mem, credits } = setup();
    const r = await svc.create('u1', 'c1', dto());
    expect(r.duplicate).toBe(false);
    expect(mem.payments).toHaveLength(1);
    const p = mem.payments[0];
    const allocated = (p.allocations as { amount: Prisma.Decimal }[]).reduce(
      (t, a) => t.plus(dec(a.amount.toString())),
      dec(0),
    );
    expect(allocated.toFixed(2)).toBe(dec(due.amount.toString()).toFixed(2));
    expect(installment2(mem).status).toBe(InstallmentStatus.PAID);
    expect(installment2(mem).coveredAmount).toBe(
      dec(due.amount.toString()).toFixed(2),
    );
    expect(mem.audits.map((a) => a.action)).toEqual(['PAYMENT_CREATED']);
    expect(credits.refresh).toHaveBeenCalledTimes(1);
  });

  it('el mismo pago enviado dos veces se guarda una sola vez; la misma clave con otro valor se rechaza', async () => {
    const { svc, mem, credits } = setup();
    await svc.create('u1', 'c1', dto());
    const again = await svc.create('u1', 'c1', dto());
    expect(again.duplicate).toBe(true);
    expect(mem.payments).toHaveLength(1);
    expect(credits.refresh).toHaveBeenCalledTimes(1);
    await expect(
      svc.create('u1', 'c1', dto({ amount: Number(due.amount) - 1_000 })),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(mem.payments).toHaveLength(1);
  });

  it('si el crédito cambió desde la vista previa, no guarda nada', async () => {
    const { svc, mem } = setup();
    await expect(
      svc.create('u1', 'c1', dto({ stateToken: 'de-otra-vista' })),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(mem.payments).toHaveLength(0);
    expect(installment2(mem).status).toBe(InstallmentStatus.PENDING);
  });

  it('reversar devuelve la cuota a como estaba, guarda el pago como reversado y no se reversa dos veces', async () => {
    const { svc, mem } = setup();
    await svc.create('u1', 'c1', dto());
    await svc.reverse('u1', 'p1', { reason: 'Lo anoté dos veces' });
    expect(mem.payments[0].status).toBe(CreditPaymentStatus.REVERSED);
    expect(mem.payments[0].reversalReason).toBe('Lo anoté dos veces');
    expect(installment2(mem).status).toBe(InstallmentStatus.PENDING);
    expect(installment2(mem).coveredAmount).toBe('0.00');
    expect(installment2(mem).paidDate).toBeNull();
    expect(mem.audits.map((a) => a.action)).toEqual([
      'PAYMENT_CREATED',
      'PAYMENT_REVERSED',
    ]);
    await expect(svc.reverse('u1', 'p1', {})).rejects.toBeInstanceOf(
      BadRequestException,
    );
    // Después de reversar, el mismo pago se puede registrar otra vez (con otra clave).
    const r = await svc.create('u1', 'c1', dto({ idempotencyKey: 'pago-2' }));
    expect(r.duplicate).toBe(false);
    expect(installment2(mem).status).toBe(InstallmentStatus.PAID);
  });

  it('otro usuario no ve, no paga ni reversa los pagos de este crédito', async () => {
    const { svc, mem } = setup();
    await expect(svc.preview('u2', 'c1', dto())).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(svc.create('u2', 'c1', dto())).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await svc.create('u1', 'c1', dto());
    await expect(svc.reverse('u2', 'p1', {})).rejects.toBeInstanceOf(
      NotFoundException,
    );
    // La misma clave de otro usuario es otro pago: no responde con el pago de este.
    await expect(svc.create('u2', 'c1', dto())).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(mem.payments).toHaveLength(1);
    expect(mem.payments[0].status).toBe(CreditPaymentStatus.ACTIVE);
  });
});
