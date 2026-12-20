import {
  CreditMode,
  CreditPaymentKind,
  CreditPaymentStatus,
  CreditStatus,
  InstallmentStatus,
  Prisma,
} from '@prisma/client';
import { dec, projectDebt } from './engine';
import {
  coverageByInstallment,
  owedByPart,
} from './fernance-credit-payments.utils';
import {
  principalOutstanding,
  serializeCredit,
} from './fernance-credits.service';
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
    {} as never,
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
    });
    const p = projectDebt(specs[0]);
    expect(p.rows[0].closing).toBe('900000.00');
    expect(p.rows[1].closing).toBe('0.00');
  });
});
