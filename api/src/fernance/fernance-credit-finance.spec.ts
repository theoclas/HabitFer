import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  CreditMode,
  CreditStatus,
  InstallmentStatus,
  InstallmentSupersededReason,
  Prisma,
} from '@prisma/client';
import { localTodayKey } from '../common/date.utils';
import type { PrismaService } from '../prisma/prisma.service';
import type { LoanTermsDto } from './dto/credit-finance.dto';
import { looksLikeCardNumber } from './dto/validators';
import { addDaysKey, addMonthsKey, dec, EngineError } from './engine';
import {
  buildCreditsOverview,
  ownShare,
  type OverviewCredit,
} from './fernance-credit-overview.utils';
import {
  chargesFromDto,
  debtCheck,
  engineErrorToHttp,
  installmentDrafts,
  pastRowsNotice,
  solveTerms,
  termsDataFrom,
  termsToSpec,
} from './fernance-credit-finance.utils';
import {
  asSaved,
  FernanceCreditFinanceService,
} from './fernance-credit-finance.service';
import { FernanceCreditsService } from './fernance-credits.service';
import {
  importedCreditFields,
  importedFinancial,
} from './finance-import-credit.utils';
import { buildSchedule } from './engine';

/** Números genéricos: nunca los de una persona real. */
const today = localTodayKey();
const in30 = addDaysKey(today, 30);

describe('Créditos con tasa: del formulario a lo que se guarda', () => {
  const french: LoanTermsDto = {
    system: 'FRENCH',
    principal: 10_000_000,
    rate: { percent: 29.25, kind: 'EA' },
    periods: 60,
    firstDueDate: in30,
  };

  it('lo guardado arma exactamente la misma tabla de la vista previa', () => {
    const result = solveTerms(french);
    const data = termsDataFrom(result, french);
    const again = buildSchedule(termsToSpec(data, [], null));
    expect(again.rows).toEqual(result.schedule!.rows);
    expect(data.rateInput).toBe('29.25');
    expect(data.rateSource).toBe('CONTRACT');
    expect(data.eaRate).toBe('0.2925');
  });

  it('la tasa implícita se guarda con 6 decimales y la tabla vuelve a cerrar en cero', () => {
    const dto: LoanTermsDto = {
      system: 'FRENCH',
      principal: 5_000_000,
      installment: 200_000,
      periods: 36,
      firstDueDate: in30,
    };
    const result = solveTerms(dto);
    expect(result.rateSource).toBe('IMPLIED');
    const data = termsDataFrom(result, dto);
    expect(data.rateInput).toMatch(/^\d+\.\d{1,6}$/);
    const rebuilt = buildSchedule(termsToSpec(data, [], null));
    const last = rebuilt.rows[rebuilt.rows.length - 1];
    expect(last.closingBalance).toBe('0.00');
    expect(rebuilt.rows[0].payment).toBe('200000.00');
    expect(dec(last.payment).minus(200_000).abs().lt(1)).toBe(true);
  });

  it('«Revisar» muestra los mismos centavos que se guardan (tasa implícita)', () => {
    const dto: LoanTermsDto = {
      system: 'FRENCH',
      principal: 10_000_000,
      installment: 320_000,
      periods: 60,
      firstDueDate: in30,
    };
    const raw = solveTerms(dto);
    const preview = asSaved(raw, dto);
    const saved = buildSchedule(termsToSpec(termsDataFrom(raw, dto), [], null));
    expect(preview.rateSource).toBe('IMPLIED');
    expect(preview.schedule!.rows).toEqual(saved.rows);
    expect(preview.values.lastPayment).toBe(saved.summary.lastPayment);
    expect(preview.schedule!.summary.totalPaid).toBe(saved.summary.totalPaid);
  });

  it('no guarda si faltan datos o no cuadran', () => {
    const missing = solveTerms({
      system: 'FRENCH',
      principal: 1_000_000,
      firstDueDate: in30,
    });
    expect(missing.status).toBe('MISSING');
    expect(() =>
      termsDataFrom(missing, { system: 'FRENCH', firstDueDate: in30 }),
    ).toThrow(BadRequestException);
    const custom = solveTerms({
      system: 'CUSTOM',
      principal: 1_000_000,
      firstDueDate: in30,
      customDefault: 100_000,
    });
    expect(custom.status).toBe('MISSING');
    expect(custom.missing).toEqual(['rate']);
  });

  it('el cronograma del banco sin tasa sale con tasa implícita', () => {
    const rows = Array.from({ length: 6 }, (_, k) => ({
      dueDate: addMonthsKey(in30, k),
      amount: 180_000,
    }));
    const result = solveTerms({
      system: 'MANUAL',
      principal: 1_000_000,
      manualRows: rows,
    });
    expect(result.status).toBe('OK');
    expect(result.rateSource).toBe('IMPLIED');
  });

  it('las cuotas a guardar empiezan hoy, conservan su número y omiten las de $ 0', () => {
    const result = solveTerms({
      ...french,
      firstDueDate: addMonthsKey(today, -3),
      periods: 12,
    });
    const drafts = installmentDrafts(result.schedule!, today);
    expect(drafts.every((d) => d.dueDate >= today)).toBe(true);
    expect(drafts[0].seq).toBeGreaterThan(1);
    const notice = pastRowsNotice(result.schedule!, today);
    expect(notice.count).toBe(12 - drafts.length);
    expect(notice.message?.text).toContain('no se anotan como pagos');
  });

  it('cuadra la deuda del banco con un peso de tolerancia', () => {
    const dto: LoanTermsDto = {
      ...french,
      startDate: addDaysKey(today, -5),
      accrued: { interest: 50_000 },
      declaredDebt: 10_050_000.6,
      charges: [
        {
          name: 'Seguro',
          type: 'LIFE_INSURANCE',
          calc: 'FIXED',
          value: 10_000,
          frequency: 'EVERY_PERIOD',
          included: false,
        },
      ],
    };
    const result = solveTerms(dto);
    const check = debtCheck(
      termsDataFrom(result, dto),
      chargesFromDto(dto.charges),
    );
    expect(check.matches).toBe(true);
  });

  it('un error del motor sale como 400 con su código y el campo', () => {
    try {
      engineErrorToHttp(
        new EngineError('NEVER_AMORTIZES', 'texto', 'installment'),
      );
    } catch (e) {
      expect(e).toBeInstanceOf(BadRequestException);
      expect((e as BadRequestException).getResponse()).toMatchObject({
        code: 'NEVER_AMORTIZES',
        field: 'installment',
      });
    }
  });

  it('reconoce números de tarjeta aunque tengan espacios o guiones', () => {
    expect(looksLikeCardNumber('4111 1111 1111 1111')).toBe(true);
    expect(looksLikeCardNumber('4111-1111-1111-1111')).toBe(true);
    expect(looksLikeCardNumber('OBL-0042')).toBe(false);
    expect(looksLikeCardNumber('123456789012')).toBe(false);
  });
});

describe('«Tu camino hacia una vida sin deudas»', () => {
  const credit = (over: Partial<OverviewCredit>): OverviewCredit =>
    ({
      id: 'c',
      name: 'Crédito',
      status: 'ACTIVE',
      mode: 'FINANCIAL',
      ownership: 'OWN',
      ownSharePct: null,
      installmentAmount: 100_000,
      pendingTotal: 600_000,
      overdueCount: 0,
      overdueTotal: 0,
      principalOutstanding: 550_000,
      nextDue: null,
      installments: [
        {
          status: 'PENDING',
          dueDate: '2027-06-10',
          amount: 100_000,
          interestPart: 5_000,
          paidAmount: null,
        },
      ],
      carriedInstallments: [],
      ...over,
    }) as unknown as OverviewCredit;

  it('cuenta solo tu parte: propia, compartida o de un tercero', () => {
    expect(ownShare({ ownership: 'OWN', ownSharePct: null })).toBe(1);
    expect(ownShare({ ownership: 'SHARED', ownSharePct: 40 })).toBe(0.4);
    expect(ownShare({ ownership: 'THIRD_PARTY', ownSharePct: null })).toBe(0);
    const ov = buildCreditsOverview(
      [
        credit({ id: 'a', name: 'Propio' }),
        credit({ id: 'b', name: 'De mamá', ownership: 'THIRD_PARTY' }),
      ],
      '2026-12-01',
      [],
    );
    expect(ov.ownPending).toBe(600_000);
    expect(ov.othersPending).toBe(600_000);
    expect(ov.path.timeline.map((t) => t.name)).toEqual(['Propio']);
  });

  it('solo da la fecha sin deudas cuando no falta información', () => {
    const complete = buildCreditsOverview(
      [
        credit({
          id: 'a',
          name: 'Corto',
          installments: [
            {
              status: 'PENDING',
              dueDate: '2027-02-10',
              amount: 1,
              interestPart: 0,
              paidAmount: null,
            },
          ] as never,
        }),
        credit({ id: 'b', name: 'Largo' }),
      ],
      '2026-12-01',
      [],
    );
    expect(complete.path.debtFreeDate).toBe('2027-06-10');
    expect(complete.path.nextToFinish?.name).toBe('Corto');
    const missing = buildCreditsOverview(
      [credit({ mode: 'SIMPLE', name: 'Sin datos' })],
      '2026-12-01',
      [{ id: 't', name: 'Tarjeta', balance: -300_000 }],
    );
    expect(missing.path.debtFreeDate).toBeNull();
    expect(missing.path.scheduledEndDate).toBe('2027-06-10');
    expect(missing.path.pendingReasons).toHaveLength(2);
  });
});

describe('Respaldo v3: créditos con tabla', () => {
  it('nunca guarda un número de tarjeta y «tu parte» solo en compartidas', () => {
    const f = importedCreditFields({
      reference: '4111111111111111',
      ownership: 'OWN',
      ownSharePct: 50,
    });
    expect(f.reference).toBeNull();
    expect(f.ownSharePct).toBeNull();
    expect(
      importedCreditFields({ ownership: 'SHARED', ownSharePct: 50 })
        .ownSharePct,
    ).toBe(50);
  });

  it('deja vigente solo la última versión y conserva las cuotas reemplazadas', () => {
    const terms = (version: number, id: string) => ({
      id,
      version,
      effectiveFrom: '2026-01-01',
      system: 'FRENCH',
      principal: 1_000_000,
      firstDueDate: '2026-02-01',
      rateInput: '2',
      rateKind: 'EM',
      supersededAt: null,
    });
    const f = importedFinancial(
      {
        mode: 'FINANCIAL',
        terms: [terms(2, 't2'), terms(1, 't1')],
        installments: [
          {
            dueDate: '2026-02-01',
            amount: 100_000,
            status: 'SKIPPED',
            termsId: 't1',
            supersededReason: 'INCLUDED_IN_BALANCE',
          },
          {
            dueDate: '2026-03-01',
            amount: 100_000,
            status: 'PENDING',
            termsId: 't2',
            seq: 1,
          },
        ],
      },
      new Map(),
    );
    expect(f?.terms.map((t) => [t.version, t.supersededAt === null])).toEqual([
      [1, false],
      [2, true],
    ]);
    expect(f?.installments[0]).toMatchObject({
      status: 'SKIPPED',
      supersededReason: 'INCLUDED_IN_BALANCE',
      backupTermsId: 't1',
    });
    expect(
      importedFinancial(
        { mode: 'FINANCIAL', terms: [{ version: 1 }], installments: [] },
        new Map(),
      ),
    ).toBeNull();
  });
});

/** El argumento de una llamada espiada (`where`, `data`…), con tipo. */
type CallArg = { where?: unknown; data?: unknown };
const arg = (fn: jest.Mock, call = 0): CallArg =>
  (fn.mock.calls as CallArg[][])[call][0];

/** Prisma de mentiras: cada modelo con sus métodos espiados; la transacción usa el mismo objeto. */
function fakePrisma() {
  const model = () => ({
    findFirst: jest.fn(),
    findMany: jest.fn().mockResolvedValue([]),
    findUniqueOrThrow: jest.fn(),
    create: jest.fn(),
    createMany: jest.fn().mockResolvedValue({ count: 0 }),
    update: jest.fn(),
    updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    deleteMany: jest.fn(),
    count: jest.fn(),
    aggregate: jest.fn().mockResolvedValue({ _max: { version: 0 } }),
  });
  const prisma = {
    credit: model(),
    creditInstallment: model(),
    creditTerms: model(),
    creditCharge: model(),
    financeAccount: model(),
    financeAudit: model(),
    // El bloqueo del crédito (SELECT … FOR UPDATE): el crédito existe.
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'c1' }]),
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) =>
    fn(prisma),
  );
  return prisma;
}

const D = (v: number) => new Prisma.Decimal(v);

function legacyCredit(over: Record<string, unknown> = {}) {
  const inst = (k: number, status: InstallmentStatus, due: string) => ({
    id: `i${k}`,
    creditId: 'c1',
    dueDate: new Date(`${due}T00:00:00Z`),
    amount: D(200_000),
    status,
    paidAt: status === InstallmentStatus.PAID ? new Date() : null,
    paidDate: null,
    paidAmount: null,
    paidAccountId: null,
    seq: null,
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
    coveredAmount: D(0),
  });
  return {
    id: 'c1',
    userId: 'u1',
    accountId: 'a1',
    name: 'Viejo',
    totalAmount: D(800_000),
    installmentAmount: D(200_000),
    status: CreditStatus.ACTIVE,
    mode: CreditMode.SIMPLE,
    originalPrincipal: null,
    financialSince: null,
    account: { id: 'a1', name: 'Cuenta', color: null, archivedAt: null },
    terms: [],
    charges: [],
    payments: [],
    installments: [
      inst(1, InstallmentStatus.PAID, addMonthsKey(today, -2)),
      inst(2, InstallmentStatus.PENDING, addMonthsKey(today, -1)),
      inst(3, InstallmentStatus.PENDING, addMonthsKey(today, 1)),
      inst(4, InstallmentStatus.PENDING, addMonthsKey(today, 2)),
    ],
    ...over,
  };
}

describe('Servicio de créditos con tasa (Prisma simulado)', () => {
  const terms: LoanTermsDto = {
    system: 'FRENCH',
    principal: 500_000,
    rate: { percent: 24, kind: 'EA' },
    periods: 3,
    firstDueDate: in30,
  };
  const setup = () => {
    const prisma = fakePrisma();
    const credits = {
      refresh: jest.fn(),
      getOne: jest.fn().mockResolvedValue({ ok: true }),
    };
    const service = new FernanceCreditFinanceService(
      prisma as unknown as PrismaService,
      credits as unknown as FernanceCreditsService,
      { assertActiveAccount: jest.fn() } as never,
      { balances: jest.fn().mockResolvedValue(new Map()) } as never,
    );
    return { prisma, credits, service };
  };

  it('otro usuario no encuentra el crédito', async () => {
    const { prisma, service } = setup();
    prisma.credit.findFirst.mockResolvedValue(null);
    await expect(service.creditSchedule('u2', 'c1')).rejects.toThrow(
      NotFoundException,
    );
    expect(arg(prisma.credit.findFirst).where).toEqual({
      id: 'c1',
      userId: 'u2',
    });
  });

  it('pide decir qué pasó con las cuotas vencidas', async () => {
    const { prisma, service } = setup();
    prisma.credit.findFirst.mockResolvedValue(legacyCredit());
    await expect(
      service.apply('u1', 'c1', { expectedVersion: 0, terms }),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('«antes» trae la próxima cuota y, en uno de siempre, sin dato de cargos', async () => {
    const { prisma, service } = setup();
    prisma.credit.findFirst.mockResolvedValue(legacyCredit());
    const p = await service.preview('u1', 'c1', { expectedVersion: 0, terms });
    expect(p.before.nextDueDate).toBe(addMonthsKey(today, -1));
    expect(p.before.pendingCharges).toBeNull();
    expect(p.needsOverdueAction).toBe(true);
  });

  it('versión vieja → 409 y no toca nada', async () => {
    const { prisma, service } = setup();
    prisma.credit.findFirst.mockResolvedValue(legacyCredit());
    await expect(
      service.apply('u1', 'c1', {
        expectedVersion: 3,
        overdueAction: 'PAID',
        terms,
      }),
    ).rejects.toThrow(ConflictException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('aplica sin borrar nada: las pendientes quedan reemplazadas y llega la versión nueva', async () => {
    const { prisma, credits, service } = setup();
    prisma.credit.findFirst.mockResolvedValue(legacyCredit());
    prisma.creditTerms.findFirst.mockResolvedValue(null);
    prisma.creditTerms.create.mockResolvedValue({ id: 't1' });
    await service.apply('u1', 'c1', {
      expectedVersion: 0,
      overdueAction: 'INCLUDED_IN_BALANCE',
      terms,
    });
    for (const m of Object.values(prisma))
      if (typeof m === 'object' && 'deleteMany' in m)
        expect(m.deleteMany).not.toHaveBeenCalled();
    const updates = [0, 1].map((k) =>
      arg(prisma.creditInstallment.updateMany, k),
    );
    expect(updates[0]).toMatchObject({
      where: { id: 'i2', status: InstallmentStatus.PENDING },
      data: {
        status: InstallmentStatus.SKIPPED,
        supersededReason: InstallmentSupersededReason.INCLUDED_IN_BALANCE,
      },
    });
    expect(updates[1]).toMatchObject({
      where: { creditId: 'c1', status: InstallmentStatus.PENDING },
      data: {
        status: InstallmentStatus.SKIPPED,
        supersededReason: InstallmentSupersededReason.REPLACED_BY_TERMS,
      },
    });
    expect(arg(prisma.creditTerms.create).data).toMatchObject({
      creditId: 'c1',
      version: 1,
    });
    expect(arg(prisma.creditInstallment.createMany).data).toHaveLength(3);
    expect(arg(prisma.credit.update).data).toMatchObject({
      mode: CreditMode.FINANCIAL,
    });
    expect(credits.refresh).toHaveBeenCalledWith(prisma, 'c1');
  });

  it('«las pagué» marca las vencidas como pagadas en su fecha', async () => {
    const { prisma, service } = setup();
    const credit = legacyCredit();
    prisma.credit.findFirst.mockResolvedValue(credit);
    prisma.creditTerms.findFirst.mockResolvedValue(null);
    prisma.creditTerms.create.mockResolvedValue({ id: 't1' });
    await service.apply('u1', 'c1', {
      expectedVersion: 0,
      overdueAction: 'PAID',
      terms,
    });
    expect(arg(prisma.creditInstallment.updateMany)).toMatchObject({
      where: { id: 'i2', status: InstallmentStatus.PENDING },
      data: {
        status: InstallmentStatus.PAID,
        paidDate: credit.installments[1].dueDate,
      },
    });
  });
});

describe('Servicio de créditos de siempre (Prisma simulado)', () => {
  const setup = () => {
    const prisma = fakePrisma();
    const service = new FernanceCreditsService(
      prisma as unknown as PrismaService,
      { assertActiveAccount: jest.fn(), assertAccount: jest.fn() } as never,
    );
    jest.spyOn(service, 'getOne').mockResolvedValue({} as never);
    return { prisma, service };
  };

  it('al cambiar de cuenta, los pagos viejos se quedan en la cuenta de antes', async () => {
    const { prisma, service } = setup();
    prisma.credit.findFirst.mockResolvedValue({
      ...legacyCredit(),
      installments: [],
    });
    await service.update('u1', 'c1', { accountId: 'a2' });
    const pin = arg(prisma.creditInstallment.updateMany);
    expect(pin).toEqual({
      where: {
        creditId: 'c1',
        status: InstallmentStatus.PAID,
        paidAccountId: null,
      },
      data: { paidAccountId: 'a1' },
    });
    const order = [
      prisma.creditInstallment.updateMany.mock.invocationCallOrder[0],
      prisma.credit.update.mock.invocationCallOrder[0],
    ];
    expect(order[0]).toBeLessThan(order[1]);
  });

  it('«rehacer cuotas» borra solo pendientes y no aplica a créditos con tabla', async () => {
    const { prisma, service } = setup();
    const dto = { count: 2, amount: 100_000, firstDueDate: in30 };
    prisma.credit.findFirst.mockResolvedValue({
      ...legacyCredit(),
      mode: CreditMode.FINANCIAL,
    });
    await expect(service.replan('u1', 'c1', dto)).rejects.toThrow(
      BadRequestException,
    );
    prisma.credit.findFirst.mockResolvedValue(legacyCredit());
    prisma.credit.findUniqueOrThrow.mockResolvedValue({
      status: CreditStatus.ACTIVE,
    });
    await service.replan('u1', 'c1', dto);
    expect(prisma.creditInstallment.deleteMany).toHaveBeenCalledWith({
      where: { creditId: 'c1', status: InstallmentStatus.PENDING },
    });
  });

  it('el total no suma las cuotas reemplazadas, solo lo que ya se había pagado de ellas', async () => {
    const { prisma, service } = setup();
    prisma.credit.findUniqueOrThrow.mockResolvedValue({
      status: CreditStatus.ACTIVE,
    });
    prisma.creditInstallment.findMany.mockResolvedValue([
      { amount: D(100_000.5), status: InstallmentStatus.PAID },
      { amount: D(100_000.5), status: InstallmentStatus.PENDING },
      {
        amount: D(90_000),
        status: InstallmentStatus.SKIPPED,
        coveredAmount: D(20_000),
      },
    ]);
    await service.refresh(prisma as never, 'c1');
    expect(arg(prisma.creditInstallment.findMany).where).toEqual({
      creditId: 'c1',
      OR: [
        { status: { not: InstallmentStatus.SKIPPED } },
        { coveredAmount: { gt: 0 } },
      ],
    });
    expect(arg(prisma.credit.update).data).toEqual({
      totalAmount: 220_001,
      status: CreditStatus.ACTIVE,
    });
  });
});
