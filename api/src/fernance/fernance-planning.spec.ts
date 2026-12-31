import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  cardRateData,
  cardState,
  statementStatus,
  statementsWithStatus,
  type CardProfileLike,
  type StatementLike,
} from './fernance-cards.utils';
import {
  buildCreditsOverview,
  type OverviewCredit,
} from './fernance-credit-overview.utils';
import {
  effectOn,
  movementTotals,
  txToItem,
  type MovementLookups,
  type MovementTx,
} from './fernance-movements.utils';
import { FernanceRecurringService } from './fernance-recurring.service';
import { crossCurrency } from './fernance-transactions.service';
import { referencedTxIds } from './finance-backup-planning';
import { rateText } from './finance-backup.utils';

/**
 * Fase 3 (API): tarjetas, monedas, lo que se repite, «Tu camino» con planes y el respaldo v5. Números genéricos: nada de
 * los datos reales de nadie.
 */

const profile = (over: Partial<CardProfileLike> = {}): CardProfileLike => ({
  detailMode: 'SIMPLE',
  detailSince: null,
  creditLimit: 5_000_000,
  availableReported: null,
  availableReportedAt: null,
  statementDay: 15,
  dueDay: 2,
  monthlyRate: null,
  rateSource: 'NONE',
  handlingFee: null,
  plannedPayment: null,
  payFromAccountId: null,
  ...over,
});

const statement = (over: Partial<StatementLike> = {}): StatementLike => ({
  id: 's1',
  statementDate: '2026-11-15',
  dueDate: '2026-12-02',
  totalDue: 800_000,
  minimumDue: 120_000,
  interestCharged: null,
  feesCharged: null,
  note: null,
  ...over,
});

describe('Extractos de tarjeta', () => {
  it('pagar el mínimo nunca deja el extracto vencido (sección 14)', () => {
    const s = statement();
    expect(statementStatus(s, 120_000, '2026-12-20')).toBe('MINIMUM_PAID');
    expect(statementStatus(s, 800_000, '2026-12-20')).toBe('PAID');
    expect(statementStatus(s, 50_000, '2026-12-20')).toBe('OVERDUE');
    expect(statementStatus(s, 50_000, '2026-11-20')).toBe('PENDING');
    expect(statementStatus(statement({ totalDue: 0 }), 0, '2026-12-20')).toBe(
      'NOTHING_DUE',
    );
    // Sin mínimo anotado no se supone ninguno: lo que falta del total sigue pendiente o vencido.
    expect(
      statementStatus(statement({ minimumDue: null }), 300_000, '2026-12-20'),
    ).toBe('OVERDUE');
  });

  it('lo pagado a cada extracto es lo que entró entre su corte y el siguiente', () => {
    const list = statementsWithStatus(
      [
        statement({
          id: 'oct',
          statementDate: '2026-10-15',
          dueDate: '2026-11-02',
        }),
        statement({ id: 'nov' }),
      ],
      [
        { date: '2026-10-20', amount: 800_000 }, // paga el de octubre
        { date: '2026-11-15', amount: 1 }, // el día del corte de noviembre todavía es del de octubre
        { date: '2026-11-25', amount: 120_000 }, // el mínimo de noviembre
      ],
      '2026-12-10',
    );
    expect(list.map((s) => s.id)).toEqual(['nov', 'oct']);
    expect(list[0].paid).toBe(120_000);
    expect(list[0].status).toBe('MINIMUM_PAID');
    expect(list[1].paid).toBe(800_001);
    expect(list[1].status).toBe('PAID');
  });
});

describe('Estado de una tarjeta', () => {
  it('el pago que sigue sale del extracto; sin extracto, una tarjeta simple no inventa un mínimo', () => {
    const open = statementsWithStatus([statement()], [], '2026-11-20');
    const withStatement = cardState({
      balance: -800_000,
      currency: 'COP',
      profile: profile(),
      statements: open,
      purchases: [],
      today: '2026-11-20',
    });
    expect(withStatement.next?.source).toBe('STATEMENT');
    expect(withStatement.next?.minimum).toBe(120_000);
    expect(withStatement.next?.estimated).toBe(false);

    const simple = cardState({
      balance: -800_000,
      currency: 'COP',
      profile: profile(),
      statements: [],
      purchases: [],
      today: '2026-11-20',
    });
    expect(simple.next).toBeNull();

    const planned = cardState({
      balance: -800_000,
      currency: 'COP',
      profile: profile({ plannedPayment: 300_000 }),
      statements: [],
      purchases: [],
      today: '2026-11-20',
    });
    expect(planned.next?.source).toBe('PLANNED');
    expect(planned.next?.minimum).toBeNull();
    expect(planned.next?.planned).toBe(300_000);

    // Si queda menos de lo que planeas pagar, se paga lo que queda.
    const last = cardState({
      balance: -120_000,
      currency: 'COP',
      profile: profile({ plannedPayment: 300_000 }),
      statements: [],
      purchases: [],
      today: '2026-11-20',
    });
    expect(last.next?.planned).toBe(120_000);
  });

  it('una tarjeta detallada estima el extracto y lo marca como estimado', () => {
    const s = cardState({
      balance: -500_000,
      currency: 'COP',
      profile: profile({ detailMode: 'DETAILED', handlingFee: 20_000 }),
      statements: [],
      purchases: [],
      today: '2026-11-20',
    });
    expect(s.next?.source).toBe('ESTIMATE');
    expect(s.next?.estimated).toBe(true);
    expect(s.next?.total).toBe(20_000);
    expect(s.assumptions.join(' ')).toMatch(/estimado/);
    // Lo que no está detallado se dice aparte (no se mete al estimado).
    expect(s.purchases.undetailed).toBe(500_000);
  });

  it('cupo, uso y saldo a favor salen del saldo de la cuenta', () => {
    const s = cardState({
      balance: -1_250_000,
      currency: 'COP',
      profile: profile(),
      statements: [],
      purchases: [],
      today: '2026-11-20',
    });
    expect(s.debt).toBe(1_250_000);
    expect(s.availableEstimated).toBe(3_750_000);
    expect(s.utilization).toBe(0.25);
    const inFavor = cardState({
      balance: 40_000,
      currency: 'COP',
      profile: null,
      statements: [],
      purchases: [],
      today: '2026-11-20',
    });
    expect(inFavor.debt).toBe(0);
    expect(inFavor.inFavor).toBe(40_000);
    expect(inFavor.messages.map((m) => m.code)).toContain('MISSING_DATA');
  });

  it('la tasa de una tarjeta es vencida y mensual hasta 20 %', () => {
    const r = cardRateData({ percent: 2.15, kind: 'EM' } as never);
    expect(r?.rateKind).toBe('EM');
    expect(Number(r?.monthlyRate)).toBeCloseTo(0.0215, 10);
    expect(() => cardRateData({ percent: 30, kind: 'EM' } as never)).toThrow(
      BadRequestException,
    );
    expect(() =>
      cardRateData({
        percent: 24,
        kind: 'NOMINAL',
        compoundingPerYear: 4,
      } as never),
    ).toThrow(BadRequestException);
    expect(cardRateData(null)).toBeNull();
  });
});

describe('Monedas', () => {
  it('una transferencia entre monedas pide lo que llegó y guarda su tasa real', () => {
    expect(() =>
      crossCurrency({ currency: 'COP' }, { currency: 'USD' }, 4_000_000, null),
    ).toThrow(/cuánto llegó en USD/);
    expect(
      crossCurrency({ currency: 'COP' }, { currency: 'USD' }, 4_000_000, 1000),
    ).toEqual({ toAmount: 1000, fxRate: 4000 });
    expect(
      crossCurrency({ currency: 'COP' }, { currency: 'COP' }, 50_000, 999),
    ).toEqual({ toAmount: null, fxRate: null });
  });

  const lookups: MovementLookups = {
    accounts: new Map([
      ['pesos', { name: 'Ahorros', color: null, currency: 'COP' }],
      ['dolares', { name: 'Dólares', color: null, currency: 'USD' }],
    ]),
    categories: new Map(),
  };
  const tx = (extra: Partial<MovementTx>): MovementTx => ({
    id: 'x',
    type: 'TRANSFER',
    dateKey: '2026-11-10',
    amount: 4_000_000,
    accountId: 'pesos',
    toAccountId: 'dolares',
    categoryId: null,
    merchant: null,
    note: null,
    source: 'MANUAL',
    needsReview: false,
    createdAt: null,
    toAmount: 1000,
    fxRate: 4000,
    ...extra,
  });

  it('a la cuenta destino entra lo que llegó, no lo que salió', () => {
    expect(
      effectOn(
        'TRANSFER',
        'pesos',
        'dolares',
        4_000_000,
        new Set(['dolares']),
        1000,
      ),
    ).toBe(1000);
    expect(
      effectOn(
        'TRANSFER',
        'pesos',
        'dolares',
        4_000_000,
        new Set(['pesos']),
        1000,
      ),
    ).toBe(-4_000_000);
    const item = txToItem(tx({}), lookups, new Set(['dolares']));
    expect(item.effect).toBe(1000);
    expect(item.toAmount).toBe(1000);
    expect(item.toCurrency).toBe('USD');
  });

  it('mezclando monedas, todo se ve en pesos y la transferencia vale lo que costó (sin contarse dos veces)', () => {
    const mixed: MovementLookups = {
      ...lookups,
      toBase: (amount, currency) =>
        currency === 'USD' ? amount * 3900 : amount,
    };
    const both = new Set(['pesos', 'dolares']);
    const item = txToItem(tx({}), mixed, both);
    // Entre las dos cuentas que se miran, la transferencia no cambia el total.
    expect(item.effect).toBe(0);
    const onlyUsd = txToItem(tx({}), mixed, new Set(['dolares']));
    // Lo que llegó vale en pesos lo que se pagó por ello (la tasa real), no la tasa de referencia.
    expect(onlyUsd.effect).toBe(4_000_000);
    const expense = txToItem(
      tx({
        type: 'EXPENSE',
        accountId: 'dolares',
        toAccountId: null,
        amount: 10,
        toAmount: null,
        fxRate: null,
      }),
      mixed,
      both,
    );
    expect(expense.baseAmount).toBe(39_000);
    expect(movementTotals([expense]).expense).toBe(39_000);
  });
});

describe('Lo que se repite', () => {
  const row = {
    id: 'r1',
    userId: 'u1',
    type: 'INCOME',
    name: 'Quincena',
    amount: new Prisma.Decimal(1_500_000),
    estimated: false,
    accountId: 'pesos',
    toAccountId: null,
    categoryId: null,
    category: null,
    account: {
      id: 'pesos',
      name: 'Ahorros',
      currency: 'COP',
      kind: 'SAVINGS',
      color: null,
    },
    toAccount: null,
    frequency: 'SEMIMONTHLY',
    intervalCount: 1,
    dayOfMonth: 15,
    secondDay: 30,
    month: null,
    startDate: new Date('2026-11-01T00:00:00Z'),
    endDate: null,
    weekendShift: 'NONE',
    note: null,
    archivedAt: null,
    createdAt: new Date('2026-11-01T00:00:00Z'),
    updatedAt: new Date('2026-11-01T00:00:00Z'),
    occurrences: [] as unknown[],
  };
  const setup = (opts: { existing?: unknown; txError?: unknown }) => {
    const created: unknown[] = [];
    const tx = {
      financeRecurringOccurrence: {
        deleteMany: jest.fn(),
        create: jest.fn(async () => {
          if (opts.txError) throw opts.txError;
          return { id: 'o1' };
        }),
        update: jest.fn(),
      },
      financeTransaction: {
        create: jest.fn(async (args: { data: unknown }) => {
          created.push(args.data);
          return { id: 't1' };
        }),
      },
    };
    const prisma = {
      financeRecurring: { findFirst: jest.fn(async () => row) },
      financeRecurringOccurrence: {
        findUnique: jest.fn(async () => opts.existing ?? null),
      },
      financeCategory: { findFirst: jest.fn() },
      $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    const accounts = {
      assertActiveAccount: jest.fn(async () => row.account),
    };
    const service = new FernanceRecurringService(
      prisma as never,
      accounts as never,
      {} as never,
    );
    return { service, prisma, tx, created };
  };

  it('confirmar crea un solo movimiento; confirmar otra vez no crea otro', async () => {
    const first = setup({});
    const r1 = await first.service.confirm('u1', 'r1', {
      dueDate: '2026-11-15',
    });
    expect(r1.alreadyConfirmed).toBe(false);
    expect(first.created).toHaveLength(1);
    expect(first.created[0]).toMatchObject({
      type: 'INCOME',
      amount: 1_500_000,
      accountId: 'pesos',
      // Una quincena es un ingreso de cada mes, y así queda en el movimiento.
      extraordinary: false,
    });

    const again = setup({ existing: { id: 'o1', status: 'CONFIRMED' } });
    const r2 = await again.service.confirm('u1', 'r1', {
      dueDate: '2026-11-15',
    });
    expect(r2.alreadyConfirmed).toBe(true);
    expect(again.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('dos clics a la vez: la llave única frena el segundo y no queda doble', async () => {
    const race = setup({
      txError: new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    });
    const r = await race.service.confirm('u1', 'r1', { dueDate: '2026-11-15' });
    expect(r.alreadyConfirmed).toBe(true);
    expect(race.created).toHaveLength(0);
  });

  it('una fecha que no le toca no se puede confirmar', async () => {
    const s = setup({});
    await expect(
      s.service.confirm('u1', 'r1', { dueDate: '2026-11-16' }),
    ).rejects.toThrow(BadRequestException);
  });
});

describe('Tu camino con tarjetas y planes', () => {
  const credit = (over: Record<string, unknown> = {}) =>
    ({
      id: 'c1',
      name: 'Libre inversión',
      status: 'ACTIVE',
      mode: 'FINANCIAL',
      ownership: 'OWN',
      ownSharePct: null,
      pendingTotal: 600_000,
      installmentAmount: 100_000,
      principalOutstanding: 550_000,
      overdueCount: 0,
      overdueTotal: 0,
      nextDue: null,
      installments: [
        {
          status: 'PENDING',
          dueDate: '2027-06-10',
          amount: 100_000,
          interestPart: 0,
          paidAmount: null,
        },
      ],
      carriedInstallments: [],
      ...over,
    }) as unknown as OverviewCredit;

  it('una tarjeta con pago planeado cuenta; sin él, la fecha queda pendiente y dice qué falta', () => {
    const counted = buildCreditsOverview(
      [credit()],
      '2026-12-01',
      [
        {
          id: 't1',
          name: 'Visa',
          balance: -900_000,
          currency: 'COP',
          baseDebt: 900_000,
        },
      ],
      [
        {
          key: 'credit:c1',
          payoffDate: '2027-03-10',
          freedMonthly: 200_000,
          hasPlan: true,
        },
        {
          key: 'card:t1',
          payoffDate: '2027-04-02',
          freedMonthly: 300_000,
          hasPlan: false,
        },
      ],
    );
    // El plan del crédito lo termina antes que su tabla.
    expect(counted.path.timeline.map((t) => [t.name, t.endDate])).toEqual([
      ['Libre inversión', '2027-03-10'],
      ['Visa', '2027-04-02'],
    ]);
    expect(counted.path.debtFreeDate).toBe('2027-04-02');
    expect(counted.path.currentDebt).toBe(1_500_000);
    expect(counted.path.monthlyCommitted).toBe(500_000);

    const pending = buildCreditsOverview(
      [credit()],
      '2026-12-01',
      [
        {
          id: 't1',
          name: 'Visa',
          balance: -900_000,
          currency: 'COP',
          baseDebt: 900_000,
        },
      ],
      [
        {
          key: 'credit:c1',
          payoffDate: '2027-03-10',
          freedMonthly: 200_000,
          hasPlan: true,
        },
      ],
    );
    expect(pending.path.debtFreeDate).toBeNull();
    expect(pending.path.pendingReasons.join(' ')).toMatch(
      /cuánto le pagas a «Visa»/,
    );
  });

  it('una tarjeta en otra moneda sin tasa no se suma a ciegas', () => {
    const ov = buildCreditsOverview(
      [],
      '2026-12-01',
      [
        {
          id: 't2',
          name: 'Tarjeta USD',
          balance: -300,
          currency: 'USD',
          baseDebt: null,
        },
      ],
      [
        {
          key: 'card:t2',
          payoffDate: '2027-02-02',
          freedMonthly: 100,
          hasPlan: false,
        },
      ],
    );
    expect(ov.path.currentDebt).toBe(0);
    expect(ov.path.pendingReasons.join(' ')).toMatch(/tasa de cambio de USD/);
  });
});

describe('Respaldo v5', () => {
  it('sabe qué movimientos enlazan compras y fijos, y nunca acepta una tasa rara', () => {
    const ids = referencedTxIds({
      cardPurchases: [{ transactionId: 'a' }, { transactionId: null }],
      recurrings: [
        { occurrences: [{ transactionId: 'b' }, { status: 'SKIPPED' }] },
      ],
    });
    expect([...ids].sort()).toEqual(['a', 'b']);
    expect(rateText('0.0215', 0.2)).toBe('0.0215');
    expect(rateText(0.5, 0.2)).toBeNull();
    expect(rateText('1e-3', 0.2)).toBeNull();
    expect(rateText('-0.01', 0.2)).toBeNull();
  });
});
