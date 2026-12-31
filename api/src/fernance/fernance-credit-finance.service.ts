import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CreditMode,
  CreditStatus,
  CreditTermsReason,
  FinanceAccountKind,
  FinanceAuditAction,
  InstallmentStatus,
  InstallmentSupersededReason,
  Prisma,
  type CreditCharge,
  type CreditTerms,
} from '@prisma/client';
import { localTodayKey, parseDateKey, toDateKey } from '../common/date.utils';
import { PrismaService } from '../prisma/prisma.service';
import {
  isOpenCredit,
  openOwed,
  openReductions,
  openSinceKey,
} from './fernance-open-credit.utils';
import type {
  CompleteFinancialDto,
  CreateFinancialCreditDto,
  EngineRatesDto,
  EngineScheduleDto,
  LoanTermsDto,
  SimulateExtraDto,
} from './dto/credit-finance.dto';
import {
  balancesOf,
  balanceTimeline,
  buildSchedule,
  compareExtraPayment,
  creditFxPosition,
  debtPosition,
  dec,
  fmtMoney,
  info,
  installmentSplit,
  longDateEs,
  maxDec,
  mergeSeries,
  moneyStr,
  normalizeRate,
  paidVsExpected,
  pickRate,
  plural,
  rateOut,
  sumDec,
  warning,
  withContractPeriods,
  yearSplit,
  type AllocationBucket,
  type DateKey,
  type Dec,
  type EngineMessage,
  type LoanSpec,
  type ScheduleResult,
  type SolveResult,
} from './engine';
import {
  chargesFromDto,
  debtCheck,
  draftTotals,
  effectiveFrom,
  installmentDrafts,
  pastRowsNotice,
  runEngine,
  solveTerms,
  termsDataFrom,
  termsToSpec,
  typicalAmount,
  type ChargeData,
  type InstallmentDraft,
  type TermsData,
} from './fernance-credit-finance.utils';
import {
  buildCreditsOverview,
  type CreditPositionOut,
  type OverviewCard,
  type OverviewCommitment,
  type OverviewPlan,
} from './fernance-credit-overview.utils';
import {
  activeExtras,
  coverageByInstallment,
  creditPaymentStats,
  notBeforeOf,
  openInstallments,
  paymentsFromOf,
  pendingByPart,
} from './fernance-credit-payments.utils';
import {
  CREDIT_INCLUDE,
  FernanceCreditsService,
  generalInfoData,
  OPEN_NO_PLAN,
  principalOutstanding,
  currentInstallments,
  paidBeforeCorrection,
  serializeCharge,
  serializeCredit,
  serializeTerms,
} from './fernance-credits.service';
import {
  creditCurrencyOf,
  fxRateRows,
  newCreditCurrency,
} from './fernance-credit-currency.utils';
import { paidWithPagar, paymentOutflow } from './fernance-credit-outflows';
import { FernanceAccountsService } from './fernance-accounts.service';
import { FernanceLedgerService } from './fernance-ledger.service';
import { decimalToNumber, roundMoney } from './fernance.utils';

type CreditRow = Prisma.CreditGetPayload<{ include: typeof CREDIT_INCLUDE }>;

export const NOT_FINANCIAL =
  'Este crédito todavía no tiene tasa ni tabla: completa su información financiera.';
export const VERSION_CHANGED =
  'Las condiciones de este crédito cambiaron mientras tanto (quizá en otra pestaña). Vuelve a abrirlo para ver lo último.';

/** Filas de muestra para la vista previa mientras se escribe: las tres primeras y la última. */
function previewRows(schedule: ScheduleResult) {
  const rows = schedule.rows;
  return rows.length <= 4 ? rows : [...rows.slice(0, 3), rows[rows.length - 1]];
}

export function termsDataFromRow(t: CreditTerms): TermsData {
  const money = (v: Prisma.Decimal | null) =>
    v === null ? null : moneyStr(v.toString());
  return {
    system: t.system,
    periodMonths: t.periodMonths,
    dayCount: t.dayCount,
    hasInterest: t.hasInterest,
    rateType: t.rateType,
    rateInput: t.rateInput === null ? null : t.rateInput.toString(),
    rateKind: t.rateKind,
    compoundingPerYear: t.compoundingPerYear,
    rateTiming: t.rateTiming,
    eaRate: t.eaRate === null ? null : t.eaRate.toString(),
    periodicRate: t.periodicRate === null ? null : t.periodicRate.toString(),
    rateSource: t.rateSource,
    startDate: t.startDate ? toDateKey(t.startDate) : null,
    principal: moneyStr(t.principal.toString()),
    accruedInterest: moneyStr(t.accruedInterest.toString()),
    lateInterest: moneyStr(t.lateInterest.toString()),
    otherAccrued: moneyStr(t.otherAccrued.toString()),
    declaredDebt: money(t.declaredDebt),
    periods: t.periods,
    installment: money(t.installment),
    firstDueDate: toDateKey(t.firstDueDate),
    customPlan: (t.customPlan ?? null) as TermsData['customPlan'],
    manualRows: (t.manualRows ?? null) as TermsData['manualRows'],
    note: t.note,
    dueDay: t.dueDay,
    principalPart: money(t.principalPart),
    firstInstallment: money(t.firstInstallment),
    referencePrincipal: money(t.referencePrincipal),
    accruedSince: t.accruedSince ? toDateKey(t.accruedSince) : null,
    balanceDate: t.balanceDate ? toDateKey(t.balanceDate) : null,
    arrears: (t.arrears ?? null) as TermsData['arrears'],
  };
}

export function chargeDataFromRow(c: CreditCharge): ChargeData {
  return {
    name: c.name,
    type: c.type,
    calc: c.calc,
    value: c.value.toString(),
    frequency: c.frequency,
    startDate: c.startDate ? toDateKey(c.startDate) : null,
    endDate: c.endDate ? toDateKey(c.endDate) : null,
    included: c.includedInInstallment,
    accrued:
      c.accruedAtBalance === null
        ? null
        : moneyStr(c.accruedAtBalance.toString()),
  };
}

export function termsCreateData(
  creditId: string,
  version: number,
  t: TermsData,
): Prisma.CreditTermsUncheckedCreateInput {
  return {
    creditId,
    version,
    effectiveFrom: parseDateKey(effectiveFrom(t)),
    system: t.system,
    periodMonths: t.periodMonths,
    dayCount: t.dayCount,
    hasInterest: t.hasInterest,
    rateType: t.rateType,
    rateInput: t.rateInput,
    rateKind: t.rateKind,
    compoundingPerYear: t.compoundingPerYear,
    rateTiming: t.rateTiming,
    eaRate: t.eaRate,
    periodicRate: t.periodicRate,
    rateSource: t.rateSource,
    startDate: t.startDate ? parseDateKey(t.startDate) : null,
    principal: t.principal,
    accruedInterest: t.accruedInterest,
    lateInterest: t.lateInterest,
    otherAccrued: t.otherAccrued,
    declaredDebt: t.declaredDebt,
    periods: t.periods,
    installment: t.installment,
    firstDueDate: parseDateKey(t.firstDueDate),
    customPlan: t.customPlan ?? Prisma.JsonNull,
    manualRows: t.manualRows ?? Prisma.JsonNull,
    note: t.note,
    dueDay: t.dueDay,
    principalPart: t.principalPart,
    firstInstallment: t.firstInstallment,
    referencePrincipal: t.referencePrincipal,
    accruedSince: t.accruedSince ? parseDateKey(t.accruedSince) : null,
    balanceDate: t.balanceDate ? parseDateKey(t.balanceDate) : null,
    arrears: t.arrears
      ? (t.arrears as unknown as Prisma.InputJsonValue)
      : Prisma.JsonNull,
  };
}

export function chargeCreateData(
  creditId: string,
  c: ChargeData,
): Prisma.CreditChargeCreateManyInput {
  return {
    creditId,
    name: c.name,
    type: c.type,
    calc: c.calc,
    value: c.value,
    frequency: c.frequency,
    startDate: c.startDate ? parseDateKey(c.startDate) : null,
    endDate: c.endDate ? parseDateKey(c.endDate) : null,
    includedInInstallment: c.included,
    accruedAtBalance: c.accrued,
  };
}

export function installmentCreateData(
  creditId: string,
  termsId: string,
  d: InstallmentDraft,
): Prisma.CreditInstallmentCreateManyInput {
  return {
    creditId,
    termsId,
    seq: d.seq,
    dueDate: parseDateKey(d.dueDate),
    amount: d.amount,
    status: InstallmentStatus.PENDING,
    principalPart: d.principalPart,
    interestPart: d.interestPart,
    insurancePart: d.insurancePart,
    feesPart: d.feesPart,
    lateInterestPart: d.lateInterestPart,
    openingBalance: d.openingBalance,
    closingBalance: d.closingBalance,
  };
}

/**
 * El crédito como está: sus condiciones vigentes, sus cargos y los abonos de sus pagos activos (sin uno, si se va a
 * reversar). `base` es sin abonos. Si se guardó con la cuota y no con el número de cuotas, se cuentan en su tabla
 * (solo si sale idéntica) para que un abono pueda bajar la cuota.
 */
export function creditSpec(credit: CreditRow, withoutPaymentId?: string) {
  const termsRow = credit.terms[0];
  if (credit.mode !== CreditMode.FINANCIAL || !termsRow)
    throw new BadRequestException(
      isOpenCredit(credit) ? OPEN_NO_PLAN : NOT_FINANCIAL,
    );
  const terms = termsDataFromRow(termsRow);
  const charges = credit.charges.map(chargeDataFromRow);
  const original =
    credit.originalPrincipal === null
      ? null
      : moneyStr(credit.originalPrincipal.toString());
  const currency = creditCurrencyOf(credit);
  const base = runEngine(
    () => withContractPeriods(termsToSpec(terms, charges, original, currency)),
    currency,
  );
  const extras = activeExtras(
    credit.payments,
    termsRow.id,
    withoutPaymentId,
    termsRow.otherAccrued,
  );
  return {
    termsRow,
    terms,
    charges,
    currency,
    base,
    spec: extras.length ? { ...base, extraPayments: extras } : base,
  };
}

/**
 * Lo que necesitan registrar un pago, «Cancelar todo» y la deuda de hoy: las condiciones con sus abonos, la tabla,
 * las cuotas sin pagar del todo y desde qué días puede contar un abono. El crédito tiene que tener tabla.
 */
export function paymentContext(credit: CreditRow) {
  const parts = creditSpec(credit);
  const schedule = runEngine(() => buildSchedule(parts.spec));
  const termsId = parts.termsRow.id;
  return {
    ...parts,
    termsId,
    schedule,
    open: openInstallments(credit.installments, termsId, credit.payments),
    notBefore: notBeforeOf(
      credit.installments,
      termsId,
      schedule.rows.filter((r) => r.kind === 'INSTALLMENT').map((r) => r.date),
    ),
    effectiveFrom: toDateKey(parts.termsRow.effectiveFrom),
    paymentsFrom: paymentsFromOf(parts.termsRow),
  };
}

const num2 = (v: string) => Number(v);
/** Un Decimal del motor como número de plata (centavos). */
const toMoney = (d: Dec) => Number(d.toFixed(2));

/**
 * La posición de un crédito activo hoy (auditoría, sección 3): con tabla, del motor y con el mismo cálculo que
 * «Cancelar todo»; sin tabla, lo que falta de sus cuotas (sin tasa no se separan los intereses). Si el motor no puede
 * con los datos, dice por qué y usa lo que falta de las cuotas.
 */
export function creditPosition(
  credit: CreditRow,
  today: DateKey,
): CreditPositionOut {
  const pending = credit.installments.filter(
    (i) => i.status === InstallmentStatus.PENDING,
  );
  const leftOf = (i: (typeof pending)[number]) =>
    maxDec(dec(i.amount.toString()).minus(i.coveredAmount.toString()), dec(0));
  const owedTotal = moneyStr(
    pending.reduce((s, i) => s.plus(leftOf(i)), dec(0)),
  );
  const simple = (note: string | null): CreditPositionOut => ({
    kind: 'SIMPLE',
    payoffDate: null,
    principal: null,
    interest: null,
    insurance: null,
    fees: null,
    lateInterest: null,
    currentDebt: num2(owedTotal),
    futureInterest: null,
    futureCharges: null,
    pendingCost: null,
    projectedTotal: num2(owedTotal),
    principalGap: 0,
    estimated: false,
    notes: note ? [note] : [],
  });
  // Sin fecha fija: se sabe exactamente lo que se debe y no hay nada más que pagar.
  if (isOpenCredit(credit)) {
    const owed = num2(moneyStr(openOwed(credit)));
    return {
      kind: 'OPEN',
      payoffDate: null,
      principal: owed,
      interest: 0,
      insurance: 0,
      fees: 0,
      lateInterest: 0,
      currentDebt: owed,
      futureInterest: 0,
      futureCharges: 0,
      pendingCost: 0,
      projectedTotal: owed,
      principalGap: 0,
      estimated: false,
      notes: [],
    };
  }
  if (credit.mode !== CreditMode.FINANCIAL || !credit.terms[0])
    return simple(null);
  try {
    const ctx = paymentContext(credit);
    const p = runEngine(() =>
      debtPosition({
        date: today,
        open: ctx.open,
        loan: ctx.spec,
        notBefore: ctx.notBefore,
        startsOn: ctx.effectiveFrom,
      }),
    );
    const rateEstimated =
      ctx.termsRow.rateSource === 'USER_ESTIMATE' ||
      ctx.termsRow.rateSource === 'IMPLIED';
    return {
      kind: 'FINANCIAL',
      payoffDate: p.payoffDate,
      principal: num2(p.principal),
      interest: num2(p.interest),
      insurance: num2(p.insurance),
      fees: num2(p.fees),
      lateInterest: num2(p.lateInterest),
      currentDebt: num2(p.currentDebt),
      futureInterest: num2(p.futureInterest),
      futureCharges: num2(
        moneyStr(
          dec(p.futureInsurance).plus(p.futureFees).plus(p.futureLateInterest),
        ),
      ),
      pendingCost: num2(p.pendingCost),
      projectedTotal: num2(p.projectedTotal),
      principalGap: num2(p.principalGap),
      estimated: p.estimated || (rateEstimated && dec(p.interest).gt(0)),
      notes: [
        ...p.messages.map((m) => m.text),
        ...(rateEstimated
          ? ['La tasa es estimada: los intereses también lo son.']
          : []),
      ],
    };
  } catch (e) {
    // Datos que el motor no acepta: se dice por qué. Un error de otro tipo es un error del programa y no se esconde.
    if (!(e instanceof BadRequestException)) throw e;
    const body = e.getResponse() as { message?: unknown };
    return simple(
      `No pude calcular la deuda de hoy: ${typeof body.message === 'string' ? body.message : e.message}`,
    );
  }
}

/** La posición de hoy de cada crédito activo. */
function positionsOf(rows: CreditRow[], today: DateKey) {
  const out = new Map<string, CreditPositionOut>();
  for (const r of rows)
    if (r.status === CreditStatus.ACTIVE)
      out.set(r.id, creditPosition(r, today));
  return out;
}

/** Bloquea el crédito hasta que termine la transacción: un pago y un cambio de condiciones no se cruzan. */
export async function lockCredit(
  tx: Prisma.TransactionClient,
  userId: string,
  creditId: string,
) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM \`Credit\` WHERE id = ${creditId} AND userId = ${userId} FOR UPDATE`;
  if (!rows.length) throw new NotFoundException('No encontré ese crédito.');
}

const numOrNull = (v: { toString(): string } | null | undefined) =>
  v === null || v === undefined ? null : decimalToNumber(v);

/** Lo que el motor resolvió, sin los datos internos y con la tabla recortada (la vista previa no la necesita toda). */
function publicResult(result: SolveResult, full: boolean) {
  const { spec: _spec, schedule, ...rest } = result;
  void _spec;
  return {
    ...rest,
    schedule: schedule
      ? {
          summary: schedule.summary,
          rate: schedule.rate,
          periodicRate: schedule.periodicRate,
          rows: full ? schedule.rows : previewRows(schedule),
          rowsTotal: schedule.rows.length,
        }
      : null,
  };
}

/**
 * Lo que se muestra antes de guardar sale de lo mismo que se guarda: la tasa implícita redondeada a 6 decimales
 * (y el capital original para los cargos que lo usan). Así «Revisar» y el crédito guardado dan los mismos centavos.
 */
export function asSaved(result: SolveResult, dto: LoanTermsDto): SolveResult {
  if (result.status !== 'OK' || !result.spec) return result;
  const spec = termsToSpec(
    termsDataFrom(result, dto),
    chargesFromDto(dto.charges),
    dto.originalPrincipal === undefined || dto.originalPrincipal === null
      ? null
      : moneyStr(dto.originalPrincipal),
    dto.currency,
  );
  const schedule = runEngine(() => buildSchedule(spec));
  return {
    ...result,
    spec,
    schedule,
    values: {
      ...result.values,
      principal: moneyStr(spec.principal),
      periods: schedule.summary.periods,
      installment:
        schedule.summary.levelInstallment ?? result.values.installment,
      typicalPayment: schedule.summary.typicalPayment,
      lastPayment: schedule.summary.lastPayment,
      rate: schedule.rate ?? result.values.rate,
    },
    messages: mergeMessages(result.messages, schedule.messages),
    assumptions: [...new Set([...result.assumptions, ...schedule.assumptions])],
  };
}

/** Une los avisos sin repetir el mismo (mismo código y texto). */
function mergeMessages(
  a: EngineMessage[],
  b: EngineMessage[],
): EngineMessage[] {
  const seen = new Set(a.map((m) => `${m.code}|${m.text}`));
  return [...a, ...b.filter((m) => !seen.has(`${m.code}|${m.text}`))];
}

/**
 * Créditos con tasa, intereses y tabla de amortización: crear, completar la información de uno de antes, cambiar
 * condiciones, ver la tabla, simular abonos y el resumen «Tu camino hacia una vida sin deudas». Todo se calcula con
 * el motor (decimal.js) en el servidor: la web nunca repite fórmulas. Nada de esto crea movimientos ni toca pagos
 * ya hechos.
 */
@Injectable()
export class FernanceCreditFinanceService {
  constructor(
    private prisma: PrismaService,
    private credits: FernanceCreditsService,
    private accounts: FernanceAccountsService,
    private ledger: FernanceLedgerService,
  ) {}

  // ——— Motor sin guardar ———

  /** Equivalencias de una tasa (E.A., E.M., nominal, diaria). */
  rates(dto: EngineRatesDto) {
    return runEngine(() => {
      const rate = normalizeRate({
        percent: dto.percent,
        kind: dto.kind,
        compoundingPerYear: dto.compoundingPerYear ?? null,
        timing: dto.timing ?? null,
      });
      const out = rateOut(rate, dto.periodMonths ?? 1);
      const messages: EngineMessage[] = [];
      if (rate.ea.gt(1))
        messages.push(
          warning(
            'HIGH_RATE',
            `Esa tasa equivale a ${out.labels.ea}: es muy alta. Compárala con la tasa de usura vigente que publica la Superintendencia Financiera.`,
            'rate',
          ),
        );
      return { ...out, messages };
    });
  }

  /** Lo que sabes → lo que falta (cuota, plazo, capital o tasa implícita), con supuestos y avisos. */
  solve(dto: LoanTermsDto) {
    const result = asSaved(solveTerms(dto), dto);
    return { ...publicResult(result, false), ...this.notices(result, dto) };
  }

  /** La tabla completa sin guardar (también con abonos para ver qué pasaría). */
  schedule(dto: EngineScheduleDto) {
    const result = asSaved(solveTerms(dto), dto);
    if (result.status !== 'OK' || !result.spec || !dto.extraPayments?.length)
      return { ...publicResult(result, true), ...this.notices(result, dto) };
    const spec: LoanSpec = { ...result.spec, extraPayments: dto.extraPayments };
    const schedule = runEngine(() => buildSchedule(spec));
    return {
      ...publicResult({ ...result, schedule }, true),
      messages: [...result.messages, ...schedule.messages],
      ...this.notices({ ...result, schedule }, dto),
    };
  }

  /** Avisos que dependen de hoy o de la deuda que escribiste (el motor no sabe qué día es). */
  private notices(result: SolveResult, dto: LoanTermsDto) {
    const today = localTodayKey();
    const notices: EngineMessage[] = [];
    let pastInstallments = 0;
    if (result.schedule) {
      const past = pastRowsNotice(result.schedule, today);
      pastInstallments = past.count;
      if (past.message) notices.push(past.message);
    }
    let debt: ReturnType<typeof debtCheck> | null = null;
    if (result.status === 'OK' && dto.declaredDebt !== undefined) {
      debt = runEngine(
        () =>
          debtCheck(termsDataFrom(result, dto), chargesFromDto(dto.charges)),
        dto.currency,
      );
      if (debt.message) notices.push(debt.message);
    }
    return { notices, pastInstallments, debt };
  }

  // ——— Créditos guardados ———

  private async load(userId: string, id: string): Promise<CreditRow> {
    const credit = await this.prisma.credit.findFirst({
      where: { id, userId },
      include: CREDIT_INCLUDE,
    });
    if (!credit) throw new NotFoundException('No encontré ese crédito.');
    return credit;
  }

  /** Resuelve, guarda en limpio (tasa redondeada) y vuelve a armar la tabla con lo que se va a guardar. */
  private plan(dto: LoanTermsDto, original: number | null, todayKey: string) {
    const result = solveTerms(dto, original);
    const data = termsDataFrom(result, dto);
    const charges = chargesFromDto(dto.charges);
    const spec = termsToSpec(
      data,
      charges,
      original === null ? null : moneyStr(original),
      dto.currency,
    );
    const schedule = runEngine(() => buildSchedule(spec));
    const drafts = installmentDrafts(schedule, todayKey);
    if (!drafts.length)
      throw new BadRequestException(
        'Todas las cuotas de esa tabla ya pasaron. Si el crédito sigue activo, escribe el saldo de hoy y la fecha de la próxima cuota.',
      );
    return { result, data, charges, schedule, drafts };
  }

  /** Crear un crédito con tasa y tabla. Guarda el crédito, sus condiciones, sus cargos y sus cuotas de una vez. */
  async createFinancial(userId: string, dto: CreateFinancialCreditDto) {
    const account = await this.accounts.assertActiveAccount(
      userId,
      dto.accountId,
    );
    const today = localTodayKey();
    const original =
      dto.terms.originalPrincipal ?? dto.originalPrincipal ?? null;
    const {
      currency: typedCurrency,
      fxBaseRate,
      fxBaseDate,
      replacesCreditId,
      ...info
    } = dto;
    const started = dto.terms.startDate ?? today;
    const money = await newCreditCurrency(
      this.prisma,
      userId,
      account.currency,
      { currency: typedCurrency, fxBaseRate, fxBaseDate },
      started < today ? started : today,
    );
    const { data, charges, schedule, drafts } = this.plan(
      { ...dto.terms, currency: money.currency },
      original,
      today,
    );
    const past = pastRowsNotice(schedule, today);
    const now = new Date();
    const id = await this.prisma.$transaction(async (tx) => {
      const credit = await tx.credit.create({
        data: {
          userId,
          accountId: dto.accountId,
          name: dto.name.trim(),
          totalAmount: 0,
          installmentAmount: typicalAmount(drafts, schedule),
          status: CreditStatus.ACTIVE,
          datesCheckedAt: now,
          mode: CreditMode.FINANCIAL,
          financialSince: now,
          ...money,
          ...generalInfoData(info),
          originalPrincipal:
            original === null ? undefined : roundMoney(original),
          installmentsPaidDeclared:
            dto.installmentsPaidDeclared ?? (past.count || undefined),
        },
      });
      const terms = await tx.creditTerms.create({
        data: {
          ...termsCreateData(credit.id, 1, data),
          reason: CreditTermsReason.INITIAL,
        },
      });
      if (charges.length)
        await tx.creditCharge.createMany({
          data: charges.map((c) => chargeCreateData(credit.id, c)),
        });
      await tx.creditInstallment.createMany({
        data: drafts.map((d) => installmentCreateData(credit.id, terms.id, d)),
      });
      await this.credits.refresh(tx, credit.id);
      if (replacesCreditId)
        await this.credits.replace(tx, userId, replacesCreditId, {
          id: credit.id,
          currency: money.currency,
        });
      return credit.id;
    });
    return this.credits.getOne(userId, id);
  }

  private assertChangeable(credit: CreditRow) {
    if (isOpenCredit(credit))
      throw new BadRequestException(
        'Esta deuda no tiene fecha fija ni cuotas: no hay condiciones que cambiar. Si las necesitas, devuélvele primero sus cuotas.',
      );
    if (credit.status === CreditStatus.CANCELLED)
      throw new BadRequestException(
        'Este crédito está cancelado: reactívalo antes de cambiar sus condiciones.',
      );
    if (
      credit.status === CreditStatus.PAID_OFF ||
      !credit.installments.some((i) => i.status === InstallmentStatus.PENDING)
    )
      throw new BadRequestException(
        'Este crédito ya no tiene cuotas por pagar: no hay condiciones que cambiar.',
      );
    // Lo pagado en parte de una cuota se perdería al reemplazarla.
    const partial = credit.installments.find(
      (i) =>
        i.status === InstallmentStatus.PENDING &&
        dec(i.coveredAmount.toString()).gt(0),
    );
    if (partial)
      throw new BadRequestException(
        `La cuota del ${longDateEs(toDateKey(partial.dueDate))} está pagada en parte: termina de pagarla (o reversa ese pago) antes de cambiar las condiciones.`,
      );
  }

  /** Antes y después de completar la información (o cambiar las condiciones). No guarda nada. */
  async preview(userId: string, id: string, dto: CompleteFinancialDto) {
    const credit = await this.load(userId, id);
    this.assertChangeable(credit);
    const today = localTodayKey();
    const currentVersion = credit.terms[0]?.version ?? 0;
    const original =
      dto.terms.originalPrincipal ??
      dto.originalPrincipal ??
      numOrNull(credit.originalPrincipal);
    // La moneda es la del crédito: las condiciones no la cambian.
    const dtoTerms = { ...dto.terms, currency: creditCurrencyOf(credit) };
    const result = solveTerms(dtoTerms, original);
    const base = {
      ...publicResult(result, false),
      ...this.notices(result, dtoTerms),
    };
    const visible = credit.installments.filter(
      (i) => i.status !== InstallmentStatus.SKIPPED,
    );
    const pending = visible.filter(
      (i) => i.status === InstallmentStatus.PENDING,
    );
    const overdue = pending.filter((i) => toDateKey(i.dueDate) < today);
    const financial = credit.mode === CreditMode.FINANCIAL;
    const firstPending = pending[0];
    const left = financial
      ? pendingByPart(pending, coverageByInstallment(credit.payments))
      : null;
    const before = {
      mode: credit.mode,
      paidCount: visible.length - pending.length,
      pendingCount: pending.length,
      pendingTotal: roundMoney(
        pending.reduce((s, i) => s + decimalToNumber(i.amount), 0),
      ),
      installmentAmount: decimalToNumber(credit.installmentAmount),
      endDate: pending.length
        ? toDateKey(pending[pending.length - 1].dueDate)
        : null,
      totalAmount: decimalToNumber(credit.totalAmount),
      legacyTotalMeaning: credit.legacyTotalMeaning,
      principalOutstanding: financial
        ? principalOutstanding(pending, coverageByInstallment(credit.payments))
        : null,
      // Lo que falta por concepto, con lo que ya cubrieron los pagos: la misma cuenta de la tabla y del detalle.
      pendingInterest: left ? toMoney(left.INTEREST) : null,
      pendingCharges: left ? toMoney(left.INSURANCE.plus(left.FEES)) : null,
      pendingLateInterest: left ? toMoney(left.LATE_INTEREST) : null,
      nextDueDate: firstPending ? toDateKey(firstPending.dueDate) : null,
    };
    let after:
      | (ReturnType<typeof draftTotals> & {
          typicalPayment: string;
          firstDueDate: string;
        })
      | null = null;
    if (result.status === 'OK') {
      const { schedule, drafts } = this.plan(dtoTerms, original, today);
      after = {
        ...draftTotals(drafts),
        typicalPayment: typicalAmount(drafts, schedule),
        firstDueDate: drafts[0].dueDate,
      };
    }
    // Refinanciar o cambiar la tasa: cuánto cambia lo que falta por pagar (positivo = ahorras).
    const savings =
      financial && after && before.pendingInterest !== null
        ? {
            total: roundMoney(
              before.pendingTotal - decimalToNumber(after.total),
            ),
            costs: roundMoney(
              before.pendingInterest +
                (before.pendingCharges ?? 0) -
                decimalToNumber(after.interest) -
                decimalToNumber(after.charges),
            ),
            installment: roundMoney(
              before.installmentAmount - decimalToNumber(after.typicalPayment),
            ),
            installmentsLess: before.pendingCount - after.count,
            endDateBefore: before.endDate,
            endDateAfter: after.endDate,
          }
        : null;
    return {
      ...base,
      currentVersion,
      versionMatches: currentVersion === dto.expectedVersion,
      before,
      after,
      savings,
      overdue: overdue.map((i) => ({
        id: i.id,
        dueDate: toDateKey(i.dueDate),
        amount: decimalToNumber(i.amount),
      })),
      needsOverdueAction: overdue.length > 0,
      replacedCount: pending.length - overdue.length,
    };
  }

  /**
   * Aplica la información financiera (o condiciones nuevas) en una transacción: las cuotas pagadas no se tocan; las
   * pendientes quedan guardadas como reemplazadas (SKIPPED, con fecha y motivo) y llegan las de la tabla nueva.
   * Pide la versión que viste: si cambió, responde 409 (así un doble clic no aplica dos veces).
   */
  async apply(userId: string, id: string, dto: CompleteFinancialDto) {
    const credit = await this.load(userId, id);
    this.assertChangeable(credit);
    if ((credit.terms[0]?.version ?? 0) !== dto.expectedVersion)
      throw new ConflictException(VERSION_CHANGED);
    const today = localTodayKey();
    const original =
      dto.terms.originalPrincipal ??
      dto.originalPrincipal ??
      numOrNull(credit.originalPrincipal);
    const { data, charges, schedule, drafts } = this.plan(
      { ...dto.terms, currency: creditCurrencyOf(credit) },
      original,
      today,
    );
    const overdue = credit.installments.filter(
      (i) =>
        i.status === InstallmentStatus.PENDING && toDateKey(i.dueDate) < today,
    );
    if (overdue.length && !dto.overdueAction)
      throw new BadRequestException(
        `Hay ${plural(overdue.length, 'cuota vencida', 'cuotas vencidas')} sin marcar: di si ya las pagaste o si el saldo de hoy ya las incluye.`,
      );
    const now = new Date();
    try {
      await this.prisma.$transaction(
        async (tx) => {
          // Mientras se cambian las condiciones no entra ningún pago (y viceversa).
          await lockCredit(tx, userId, id);
          const current = await tx.creditTerms.findFirst({
            where: { creditId: id, supersededAt: null },
            orderBy: { version: 'desc' },
          });
          if ((current?.version ?? 0) !== dto.expectedVersion)
            throw new ConflictException(VERSION_CHANGED);
          const partial = await tx.creditInstallment.count({
            where: {
              creditId: id,
              status: InstallmentStatus.PENDING,
              coveredAmount: { gt: 0 },
            },
          });
          if (partial)
            throw new ConflictException(
              'Una cuota de este crédito quedó pagada en parte mientras tanto: termina de pagarla antes de cambiar las condiciones.',
            );
          const max = await tx.creditTerms.aggregate({
            where: { creditId: id },
            _max: { version: true },
          });
          for (const i of overdue) {
            await tx.creditInstallment.updateMany({
              where: { id: i.id, status: InstallmentStatus.PENDING },
              data:
                dto.overdueAction === 'PAID'
                  ? {
                      status: InstallmentStatus.PAID,
                      paidAt: now,
                      paidDate: i.dueDate,
                    }
                  : {
                      status: InstallmentStatus.SKIPPED,
                      supersededAt: now,
                      supersededReason:
                        InstallmentSupersededReason.INCLUDED_IN_BALANCE,
                    },
            });
          }
          await tx.creditInstallment.updateMany({
            where: { creditId: id, status: InstallmentStatus.PENDING },
            data: {
              status: InstallmentStatus.SKIPPED,
              supersededAt: now,
              supersededReason: InstallmentSupersededReason.REPLACED_BY_TERMS,
            },
          });
          if (current)
            await tx.creditTerms.update({
              where: { id: current.id },
              data: { supersededAt: now },
            });
          await tx.creditCharge.updateMany({
            where: { creditId: id, archivedAt: null },
            data: { archivedAt: now },
          });
          const version = (max._max.version ?? 0) + 1;
          const reason =
            dto.reason ??
            (current ? CreditTermsReason.OTHER : CreditTermsReason.INITIAL);
          const terms = await tx.creditTerms.create({
            data: { ...termsCreateData(id, version, data), reason },
          });
          if (charges.length)
            await tx.creditCharge.createMany({
              data: charges.map((c) => chargeCreateData(id, c)),
            });
          await tx.creditInstallment.createMany({
            data: drafts.map((d) => installmentCreateData(id, terms.id, d)),
          });
          await tx.credit.update({
            where: { id },
            data: {
              ...generalInfoData(dto),
              mode: CreditMode.FINANCIAL,
              financialSince: credit.financialSince ?? now,
              legacyTotalMeaning: dto.legacyTotalMeaning,
              installmentAmount: typicalAmount(drafts, schedule),
              datesCheckedAt: now,
              originalPrincipal:
                original === null ? undefined : roundMoney(original),
            },
          });
          await this.credits.refresh(tx, id);
          await tx.financeAudit.create({
            data: {
              userId,
              creditId: id,
              action: FinanceAuditAction.TERMS_CHANGED,
              detail: {
                fromVersion: current?.version ?? 0,
                toVersion: version,
                reason,
                replacedInstallments: credit.installments.filter(
                  (i) => i.status === InstallmentStatus.PENDING,
                ).length,
                newInstallments: drafts.length,
                overdueAction: dto.overdueAction ?? null,
              },
            },
          });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
      );
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      )
        throw new ConflictException(VERSION_CHANGED);
      throw e;
    }
    return this.credits.getOne(userId, id);
  }

  private financialParts(credit: CreditRow) {
    return creditSpec(credit);
  }

  /** La tabla: el contrato vigente, lo pagado de verdad y, si pagas más de la cuota, tu plan. */
  async creditSchedule(userId: string, id: string) {
    const credit = await this.load(userId, id);
    const { termsRow, terms, base, spec } = this.financialParts(credit);
    const today = localTodayKey();
    const contract = runEngine(() => buildSchedule(spec));
    const installments = currentInstallments(credit);
    const current = installments.filter((i) => i.termsId === termsRow.id);
    const pending = installments.filter(
      (i) => i.status === InstallmentStatus.PENDING,
    );
    // Lo pagado incluye lo que ya se había pagado de cuotas que corrigió una conciliación con el banco.
    const paid = [
      ...installments.filter((i) => i.status === InstallmentStatus.PAID),
      ...paidBeforeCorrection(credit).carried,
    ];
    const sum = (
      list: typeof installments,
      pick: (i: (typeof installments)[number]) => number | null,
    ) => toMoney(sumDec(list.map((i) => dec(pick(i) ?? 0))));
    // Lo que los pagos ya cubrieron de las cuotas pendientes (pagadas en parte) se descuenta de lo que falta.
    const cov = coverageByInstallment(credit.payments);
    const covered = (id: string, part: AllocationBucket) =>
      decimalToNumber(cov.get(id)?.parts[part].toFixed(2) ?? '0');
    const owedNow = pendingByPart(pending, cov);
    const pay = creditPaymentStats(credit.payments);
    let abonoInterest = 0;
    for (const p of credit.payments)
      for (const a of p.allocations)
        if (
          !a.installmentId &&
          (a.part === 'INTEREST' || a.part === 'LATE_INTEREST')
        )
          abonoInterest = roundMoney(abonoInterest + decimalToNumber(a.amount));
    // Lo que te ahorras con los abonos hechos: la tabla sin ellos contra la de ahora.
    let interestSaved = 0;
    let installmentsSaved = 0;
    if (spec.extraPayments?.length) {
      const plain = runEngine(() => buildSchedule(base));
      interestSaved = Math.max(
        0,
        roundMoney(
          decimalToNumber(plain.summary.totalCost) -
            decimalToNumber(contract.summary.totalCost),
        ),
      );
      installmentsSaved = Math.max(
        0,
        plain.summary.periods - contract.summary.periods,
      );
    }
    const stats = {
      principalOutstanding: principalOutstanding(installments, cov) ?? 0,
      paidInterest: roundMoney(
        sum(paid, (i) => i.interestPart) +
          sum(pending, (i) => covered(i.id, 'INTEREST')) +
          abonoInterest,
      ),
      paidPrincipal: roundMoney(
        sum(paid, (i) => i.principalPart) +
          sum(pending, (i) => covered(i.id, 'PRINCIPAL')) +
          pay.extraPrincipalTotal,
      ),
      // Lo que falta por concepto: la misma cuenta de la vista previa de cambiar condiciones (pendingByPart).
      pendingInterest: toMoney(owedNow.INTEREST),
      pendingCharges: toMoney(owedNow.INSURANCE.plus(owedNow.FEES)),
      pendingLateInterest: toMoney(owedNow.LATE_INTEREST),
      pendingTotal: sum(pending, (i) => i.remaining),
      pendingCount: pending.length,
      overdueCount: pending.filter((i) => i.dueDate < today).length,
      endDate: pending.length ? pending[pending.length - 1].dueDate : null,
      /** Cuotas de estas condiciones anteriores a hoy que no se anotaron (se tomaron como pagadas). */
      pastNotRecorded: contract.rows.filter(
        (r) =>
          r.kind === 'INSTALLMENT' && r.date < (current[0]?.dueDate ?? today),
      ).length,
      /** Abonado a capital por fuera de las cuotas, con pagos de verdad. */
      extraPrincipal: pay.extraPrincipalTotal,
      paymentsCount: pay.paymentsCount,
      interestSaved,
      installmentsSaved,
    };
    return {
      creditId: credit.id,
      terms: serializeTerms(termsRow),
      charges: credit.charges.map(serializeCharge),
      contract: {
        rows: contract.rows,
        summary: contract.summary,
        rate: contract.rate,
        messages: contract.messages,
        assumptions: contract.assumptions,
      },
      installments,
      stats,
      plan: this.plannedPayment(credit, terms, spec, contract, today),
    };
  }

  /**
   * Un crédito en otra moneda visto en pesos (auditoría, sección 8): la tasa con que se anotó, la de hoy, la de cada pago
   * (que ya no cambia) y la diferencia en cambio, aparte de los intereses y de los abonos. `position` null = va en pesos.
   */
  async creditFx(userId: string, id: string) {
    const credit = await this.load(userId, id);
    const today = localTodayKey();
    const c = serializeCredit(credit, today);
    const { currency, fxBaseRate, fxBaseDate } = c;
    const [rows, accounts] = await Promise.all([
      fxRateRows(this.prisma, userId),
      this.prisma.financeAccount.findMany({
        where: { userId },
        select: { id: true, name: true, currency: true },
      }),
    ]);
    const accountOf = new Map(accounts.map((a) => [a.id, a]));
    const ctx = {
      credit: { currency, currencySet: true, fxBaseRate },
      currencyOf: (accountId: string) => accountOf.get(accountId)?.currency,
    };
    const paid = [
      ...credit.payments.map((p) => ({
        ...paymentOutflow(p, ctx),
        source: 'payment' as const,
      })),
      ...credit.installments.flatMap((i) => {
        const p = paidWithPagar(i, credit.accountId, ctx);
        return p ? [{ ...p, source: 'installment' as const }] : [];
      }),
    ].flatMap(({ fx, ...p }) => (fx ? [{ ...p, fx }] : []));
    const reference =
      currency === 'COP' ? null : pickRate(rows, currency, 'REFERENCE');
    const history = paid
      .map((p) => ({
        id: p.id,
        source: p.source,
        date: p.dateKey,
        ...p.fx,
        accountName: accountOf.get(p.accountId)?.name ?? 'Cuenta',
        accountCurrency: accountOf.get(p.accountId)?.currency ?? 'COP',
        /** Lo que salió de la cuenta, en su moneda. */
        accountAmount: p.amount,
      }))
      .sort((a, b) => b.date.localeCompare(a.date));
    return {
      currency,
      today,
      base: fxBaseRate === null ? null : { rate: fxBaseRate, date: fxBaseDate },
      /** La tasa de referencia más reciente: lo que se calcula con ella es estimado. */
      reference: reference && {
        rate: Number(reference.rate),
        date: reference.date,
        source: reference.source,
      },
      position:
        currency === 'COP'
          ? null
          : creditFxPosition({
              outstanding: c.principalOutstanding ?? c.pendingTotal,
              baseRate: fxBaseRate,
              currentRate: reference?.rate ?? null,
              payments: paid.map(({ fx }) => ({
                amount: fx.creditAmount,
                principal: fx.principal ?? 0,
                base: fx.base,
                rate: fx.rate,
              })),
            }),
      history,
      /** Si viene de pasar otro crédito a esta moneda, se puede deshacer mientras no tenga pagos. */
      replaces: c.replacesCreditId
        ? {
            id: c.replacesCreditId,
            canUndo:
              !paid.length &&
              (await this.prisma.creditPayment.count({
                where: { creditId: id },
              })) === 0,
          }
        : null,
    };
  }

  /**
   * Las 6 gráficas del crédito (sección 24): el saldo (real hasta hoy y proyectado), capital frente a intereses por
   * año, cómo se reparte cada cuota, lo pagado frente a lo que tocaba, el efecto de tus abonos y el plan original
   * frente al actual. Todo sale de la tabla del motor y de lo registrado (pagos y cuotas). Un crédito sin tasa tiene
   * las que se pueden armar con sus cuotas y dice por qué faltan las otras.
   */
  async creditCharts(userId: string, id: string) {
    const credit = await this.load(userId, id);
    const today = localTodayKey();
    const cur = creditCurrencyOf(credit);
    const installments = currentInstallments(credit);
    const pending = installments.filter(
      (i) => i.status === InstallmentStatus.PENDING,
    );
    // Las cuotas pagadas con «Pagar» de antes (las de «Registrar pago» ya están en los pagos).
    const legacyPaid = installments.filter(
      (i) => i.status === InstallmentStatus.PAID && !i.paidByPayments,
    );
    const paidList = [
      ...credit.payments.map((p) => ({
        date: toDateKey(p.date),
        amount: p.amount.toString(),
      })),
      ...legacyPaid.map((i) => ({
        date: i.paidDate ?? i.dueDate,
        amount: i.paidAmount ?? i.amount,
      })),
    ];

    // 4. Lo pagado frente a lo que tocaba, acumulado por mes.
    const vsPoints = runEngine(() =>
      paidVsExpected({
        today,
        // Lo ya pagado de una cuota que corrigió una conciliación con el banco también tocaba.
        expected: [
          ...installments,
          ...paidBeforeCorrection(credit).carried,
        ].map((i) => ({
          date: i.dueDate,
          amount: i.amount,
        })),
        paid: paidList,
      }),
    );
    const lastVs = vsPoints[vsPoints.length - 1];
    const paidVs = {
      points: vsPoints,
      difference: lastVs
        ? moneyStr(dec(lastVs.paid).minus(lastVs.expected))
        : null,
      message: vsPoints.length
        ? null
        : 'Todavía no vence ninguna cuota ni hay pagos: la comparación empieza con la primera.',
    };

    const overdue = pending.filter((i) => i.dueDate < today);
    const overdueTotal = roundMoney(
      overdue.reduce((s, i) => s + i.remaining, 0),
    );
    const assumptions = [
      'Lo pagado incluye los pagos registrados y las cuotas marcadas como pagadas, por su fecha.',
    ];

    if (isOpenCredit(credit)) {
      const none =
        'Esta deuda no tiene cuotas ni intereses: aquí no hay nada que comparar.';
      const since = openSinceKey(credit) ?? today;
      return {
        creditId: credit.id,
        name: credit.name,
        currency: cur,
        mode: credit.mode,
        today,
        balance: {
          points: runEngine(() =>
            balanceTimeline({
              start: {
                date: since,
                balance: credit.openBase?.toString() ?? 0,
              },
              reductions: openReductions(credit.payments),
              today,
              current: moneyStr(openOwed(credit)),
              future: [],
            }),
          ),
          kind: 'DEBT' as const,
          message: credit.plannedPayment
            ? 'No tiene fecha fija, así que la línea llega hasta hoy. En «Planear» ves cuándo terminarías con tu pago sugerido.'
            : 'No tiene fecha fija, así que la línea llega hasta hoy. Si le escribes un pago sugerido, en «Planear» ves cuándo terminarías.',
        },
        years: { rows: null, message: none },
        installments: { rows: null, message: none },
        paidVsExpected: { points: [], difference: null, message: none },
        extras: { points: null, message: none, summary: null },
        plans: { points: null, message: none, original: null, current: null },
        assumptions: [
          'Lo que debes es lo que anotaste menos tus abonos. Si cambiaste lo que debes, la línea parte del valor nuevo.',
        ],
        estimated: false,
      };
    }

    if (credit.mode !== CreditMode.FINANCIAL || !credit.terms[0]) {
      // Sin tasa: lo que debes es la suma de las cuotas que faltan.
      const total = roundMoney(installments.reduce((s, i) => s + i.amount, 0));
      const current = roundMoney(pending.reduce((s, i) => s + i.remaining, 0));
      let left = current;
      const future = pending
        .filter((i) => i.dueDate > today)
        .map((i) => {
          left = Math.max(0, roundMoney(left - i.remaining));
          return { date: i.dueDate, balance: left };
        });
      const dates = [
        ...installments.map((i) => i.dueDate),
        ...paidList.map((p) => p.date),
      ].sort();
      const points = dates.length
        ? runEngine(() =>
            balanceTimeline({
              start: { date: dates[0], balance: total },
              reductions: paidList,
              today,
              current,
              future,
            }),
          )
        : [];
      const noRate =
        'Este crédito no tiene tasa ni tabla: completa su información financiera para ver esta gráfica.';
      return {
        creditId: credit.id,
        name: credit.name,
        currency: cur,
        mode: credit.mode,
        today,
        balance: {
          points,
          kind: 'DEBT' as const,
          message: overdue.length
            ? `La línea proyectada no llega a cero: ${plural(overdue.length, 'cuota vencida', 'cuotas vencidas')} por ${fmtMoney(overdueTotal, cur)} todavía no se ha${overdue.length === 1 ? '' : 'n'} pagado.`
            : null,
        },
        years: { rows: null, message: noRate },
        installments: { rows: null, message: noRate },
        paidVsExpected: paidVs,
        extras: { points: null, message: noRate, summary: null },
        plans: { points: null, message: noRate, original: null, current: null },
        assumptions: [
          'Lo que debes es la suma de las cuotas que faltan (este crédito no tiene tasa).',
          ...assumptions,
        ],
        estimated: false,
      };
    }

    const { termsRow, terms, charges, base, spec } = creditSpec(credit);
    const contract = runEngine(() => buildSchedule(spec));
    const start = effectiveFrom(terms);
    const summaryOf = (s: ScheduleResult, version: number) => ({
      version,
      endDate: s.summary.endDate,
      periods: s.summary.periods,
      payment: s.summary.typicalPayment,
      totalInterest: s.summary.totalInterest,
      totalCost: s.summary.totalCost,
    });

    // 1. El capital pendiente: lo real (lo que bajó con cada pago) hasta hoy y lo que dice la tabla desde hoy.
    const cov = coverageByInstallment(credit.payments);
    const principalNow = pending.length
      ? (principalOutstanding(pending, cov) ?? decimalToNumber(terms.principal))
      : 0;
    // El saldo del que parten las condiciones ya cuenta con los pagos hechos antes con otras.
    const reductions: { date: string; amount: string | number }[] = [];
    for (const p of credit.payments.filter((x) => x.termsId === termsRow.id))
      for (const a of p.allocations)
        if (a.part === 'PRINCIPAL')
          reductions.push({
            date: toDateKey(p.date),
            amount: a.amount.toString(),
          });
    for (const i of legacyPaid)
      if (i.termsId === termsRow.id && i.principalPart !== null)
        reductions.push({
          date: i.paidDate ?? i.dueDate,
          amount: i.principalPart,
        });
    // Las cuotas de la tabla anteriores a la primera anotada se tomaron como pagadas (así se registró el crédito).
    const firstRecorded =
      installments.find((i) => i.termsId === termsRow.id)?.dueDate ?? today;
    for (const r of contract.rows)
      if (r.kind === 'INSTALLMENT' && r.date < firstRecorded)
        reductions.push({ date: r.date, amount: r.principal });
    const balancePoints = runEngine(() =>
      balanceTimeline({
        start: { date: start, balance: terms.principal },
        reductions,
        today,
        current: principalNow,
        future: contract.rows
          .filter((r) => r.date > today)
          .map((r) => ({ date: r.date, balance: r.closingBalance })),
      }),
    );

    // 5. El efecto de tus abonos: la tabla con ellos frente a la misma sin ellos.
    const plain = spec.extraPayments?.length
      ? runEngine(() => buildSchedule(base))
      : null;
    const extras = plain
      ? {
          points: mergeSeries([
            { key: 'withExtras', points: balancesOf(contract.rows, start) },
            { key: 'withoutExtras', points: balancesOf(plain.rows, start) },
          ]),
          message: null,
          summary: {
            totalExtra: contract.summary.totalExtra,
            interestSaved: moneyStr(
              maxDec(
                dec(0),
                dec(plain.summary.totalCost).minus(contract.summary.totalCost),
              ),
            ),
            installmentsSaved: Math.max(
              0,
              plain.summary.periods - contract.summary.periods,
            ),
            endWith: contract.summary.endDate,
            endWithout: plain.summary.endDate,
          },
        }
      : {
          points: null,
          message:
            'Todavía no has hecho abonos a capital. En «Simular abono» puedes ver qué pasaría con uno.',
          summary: null,
        };

    // 6. El plan original (la primera versión de las condiciones) frente al de hoy.
    const firstTerms = await this.prisma.creditTerms.findFirst({
      where: { creditId: credit.id },
      orderBy: { version: 'asc' },
    });
    let plans: {
      points: ReturnType<typeof mergeSeries<'original' | 'current'>> | null;
      message: string | null;
      original: ReturnType<typeof summaryOf> | null;
      current: ReturnType<typeof summaryOf> | null;
    };
    if (firstTerms && firstTerms.id !== termsRow.id) {
      try {
        const origTerms = termsDataFromRow(firstTerms);
        const original =
          credit.originalPrincipal === null
            ? null
            : moneyStr(credit.originalPrincipal.toString());
        const orig = runEngine(() =>
          buildSchedule(
            withContractPeriods(termsToSpec(origTerms, charges, original, cur)),
          ),
        );
        plans = {
          points: mergeSeries([
            {
              key: 'original',
              points: balancesOf(orig.rows, effectiveFrom(origTerms)),
            },
            { key: 'current', points: balancesOf(contract.rows, start) },
          ]),
          message: null,
          original: summaryOf(orig, firstTerms.version),
          current: summaryOf(contract, termsRow.version),
        };
        assumptions.push(
          'El plan original se arma con la primera versión de las condiciones y los seguros de hoy.',
        );
      } catch {
        plans = {
          points: null,
          message:
            'No pude rearmar el plan original con las condiciones de la primera versión.',
          original: null,
          current: summaryOf(contract, termsRow.version),
        };
      }
    } else if (plain) {
      plans = {
        points: mergeSeries([
          { key: 'original', points: balancesOf(plain.rows, start) },
          { key: 'current', points: balancesOf(contract.rows, start) },
        ]),
        message:
          'No has cambiado las condiciones: el plan original es la tabla sin tus abonos.',
        original: summaryOf(plain, termsRow.version),
        current: summaryOf(contract, termsRow.version),
      };
    } else {
      plans = {
        points: null,
        message:
          'Tu plan es el mismo del principio: no has cambiado las condiciones ni hecho abonos.',
        original: summaryOf(contract, termsRow.version),
        current: summaryOf(contract, termsRow.version),
      };
    }

    assumptions.push(
      'Lo que viene sale de la tabla del motor con tus abonos: es un estimado.',
    );
    if (terms.rateSource === 'IMPLIED' || terms.rateSource === 'USER_ESTIMATE')
      assumptions.push(
        'La tasa es estimada (calculada por FerFinance o escrita por ti), así que la tabla también lo es.',
      );

    return {
      creditId: credit.id,
      name: credit.name,
      currency: cur,
      mode: credit.mode,
      today,
      balance: {
        points: balancePoints,
        kind: 'PRINCIPAL' as const,
        message: overdue.length
          ? `${plural(overdue.length, 'cuota vencida', 'cuotas vencidas')} por ${fmtMoney(overdueTotal, cur)}: la línea proyectada cuenta con que la${overdue.length === 1 ? '' : 's'} pagas.`
          : null,
      },
      years: { rows: runEngine(() => yearSplit(contract.rows)), message: null },
      installments: {
        rows: runEngine(() => installmentSplit(contract.rows)),
        message: null,
      },
      paidVsExpected: paidVs,
      extras,
      plans,
      assumptions,
      estimated: true,
    };
  }

  /**
   * «Tu plan»: lo que pasa si pagas lo que planeas cada periodo (más que la cuota). Lo anterior a hoy y lo ya pagado
   * queda como dice la tabla; desde ahí cada pago es el planeado y lo que sobra va a capital (baja el plazo).
   */
  private plannedPayment(
    credit: CreditRow,
    terms: TermsData,
    spec: LoanSpec,
    contract: ScheduleResult,
    todayKey: string,
  ) {
    const planned = numOrNull(credit.plannedPayment);
    if (planned === null) return null;
    if (terms.system !== 'FRENCH' && terms.system !== 'ZERO_INTEREST')
      return {
        plannedPayment: planned,
        available: false as const,
        message:
          'El plan de pago se calcula para créditos de cuota fija (sistema francés o sin intereses).',
      };
    const regular = dec(contract.summary.typicalPayment);
    if (dec(planned).lte(regular))
      return {
        plannedPayment: planned,
        available: false as const,
        message: `Tu pago planeado (${fmtMoney(planned, creditCurrencyOf(credit))}) no supera la cuota (${fmtMoney(regular, creditCurrencyOf(credit))}): tu plan es el mismo del contrato.`,
      };
    const paidSeqs = new Set(
      credit.installments
        .filter(
          (i) =>
            i.status === InstallmentStatus.PAID &&
            i.seq !== null &&
            i.termsId === credit.terms[0]?.id,
        )
        .map((i) => i.seq),
    );
    // Las cuotas de antes que siguen sin pagar (una corrección con el banco) ya van aparte en las condiciones.
    const old = spec.arrears?.length ?? 0;
    const asContract = contract.rows.filter(
      (r) =>
        r.kind === 'INSTALLMENT' &&
        (r.seq ?? 0) > old &&
        (r.date < todayKey || (r.seq !== null && paidSeqs.has(r.seq))),
    );
    const planSpec: LoanSpec = {
      ...spec,
      system: 'CUSTOM',
      periods: null,
      installment: null,
      firstInstallment: null,
      customPayments: asContract.map((r) => ({
        dueDate: r.date,
        amount: r.payment,
      })),
      customDefault: moneyStr(planned),
    };
    const plan = runEngine(() => buildSchedule(planSpec));
    const interestSaved = dec(contract.summary.totalInterest)
      .plus(contract.summary.totalInsurance)
      .plus(contract.summary.totalFees)
      .minus(plan.summary.totalInterest)
      .minus(plan.summary.totalInsurance)
      .minus(plan.summary.totalFees);
    return {
      plannedPayment: planned,
      available: true as const,
      rows: plan.rows,
      summary: plan.summary,
      saved: {
        interest: moneyStr(interestSaved.gt(0) ? interestSaved : 0),
        installments: Math.max(
          0,
          contract.summary.periods - plan.summary.periods,
        ),
        endDate: plan.summary.endDate,
      },
      messages: plan.messages.filter((m) => m.code !== 'CUSTOM_SHORT'),
    };
  }

  /** Simular un abono: antes, reducir plazo, reducir cuota y cancelar todo. No guarda nada. */
  async simulateExtra(userId: string, id: string, dto: SimulateExtraDto) {
    const credit = await this.load(userId, id);
    const { spec } = this.financialParts(credit);
    const today = localTodayKey();
    if (dto.date < today)
      throw new BadRequestException(
        'La fecha del abono no puede ser anterior a hoy.',
      );
    const comparison = runEngine(
      () => compareExtraPayment(spec, dto.date, dto.amount),
      creditCurrencyOf(credit),
    );
    const overdue = credit.installments.filter(
      (i) =>
        i.status === InstallmentStatus.PENDING && toDateKey(i.dueDate) < today,
    ).length;
    const assumptions = [
      ...comparison.assumptions,
      'Supuse que las cuotas hasta la fecha del abono se pagan como dice la tabla.',
    ];
    const messages = [...comparison.messages];
    if (overdue)
      messages.push(
        info(
          'DERIVED_VALUE',
          `Tienes ${plural(overdue, 'cuota vencida', 'cuotas vencidas')} sin marcar: la simulación supone que ya están al día.`,
        ),
      );
    return { ...comparison, assumptions, messages };
  }

  /**
   * Indicadores de todos tus créditos y «Tu camino hacia una vida sin deudas». `path` trae las tarjetas y la
   * proyección de los planes (fase 3); sin eso, las tarjetas solo se nombran.
   */
  async overview(
    userId: string,
    path?: {
      cards: OverviewCard[];
      plans: OverviewPlan[];
      rateOf: (currency: string) => number | null;
      commitment?: OverviewCommitment | null;
    },
  ) {
    const today = localTodayKey();
    if (path) {
      const rows = await this.prisma.credit.findMany({
        where: { userId, account: { archivedAt: null } },
        orderBy: { createdAt: 'asc' },
        include: CREDIT_INCLUDE,
      });
      return buildCreditsOverview(
        rows.map((r) => serializeCredit(r, today)),
        today,
        path.cards,
        path.plans,
        path.rateOf,
        positionsOf(rows, today),
        path.commitment ?? null,
      );
    }
    const [rows, cards] = await Promise.all([
      this.prisma.credit.findMany({
        where: { userId, account: { archivedAt: null } },
        orderBy: { createdAt: 'asc' },
        include: CREDIT_INCLUDE,
      }),
      this.prisma.financeAccount.findMany({
        where: {
          userId,
          archivedAt: null,
          kind: FinanceAccountKind.CREDIT_CARD,
        },
        select: { id: true, name: true },
      }),
    ]);
    const balances = cards.length
      ? await this.ledger.balances(
          userId,
          today,
          cards.map((c) => c.id),
        )
      : new Map<string, number>();
    return buildCreditsOverview(
      rows.map((r) => serializeCredit(r, today)),
      today,
      cards.map((c) => ({
        id: c.id,
        name: c.name,
        balance: balances.get(c.id) ?? 0,
      })),
      undefined,
      undefined,
      positionsOf(rows, today),
    );
  }
}
