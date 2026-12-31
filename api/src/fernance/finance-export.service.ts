import { randomUUID } from 'node:crypto';
import { BadRequestException, Injectable } from '@nestjs/common';
import {
  CreditMode,
  CreditPaymentStatus,
  CreditStatus,
  FinanceAccountKind,
  FinanceAccountType,
  FinanceCategoryKind,
  FinanceTxSource,
  FinanceTxType,
  InstallmentStatus,
  type Prisma,
} from '@prisma/client';
import { localTodayKey, parseDateKey, toDateKey } from '../common/date.utils';
import {
  cleanText,
  normTitle,
  oneOf,
  toCsv,
  validDateKey,
} from '../export/export.utils';
import { PrismaService } from '../prisma/prisma.service';
import {
  decimalToNumber,
  paidKeyOf,
  roundMoney,
  roundPesos,
} from './fernance.utils';
import {
  instant,
  isObj,
  list,
  MAX_DATE,
  money,
  num,
  signedMoney,
  str,
  type Obj,
} from './finance-backup.utils';
import {
  exportPlanning,
  importPlanning,
  referencedTxIds,
} from './finance-backup-planning';
import { exportForecast, importForecast } from './finance-backup-forecast';
import {
  exportReconciliation,
  RECONCILE_BACKUP_INCLUDE,
} from './finance-backup-reconcile';
import { isExtraMovement } from './fernance-income.utils';
import { crossCurrency } from './fernance-transactions.service';
import { FernanceCategoriesService } from './fernance-categories.service';
import {
  breakdownCost,
  paidWithPagar,
  paymentOutflow,
} from './fernance-credit-outflows';
import type { MovementBreakdown } from './fernance-movements.utils';
import { serializeOpeningChange } from './fernance-opening.utils';
import {
  creditCurrencyOf,
  type OutflowFx,
} from './fernance-credit-currency.utils';
import {
  importedCreditFields,
  paidExchangeFrom,
  reconcileImportedPayments,
  importedFinancial,
  importedOpenOwed,
  type ImportedFinancial,
} from './finance-import-credit.utils';
import { normalizeKeyword } from './text/money-text.parse';

export const FINANCE_BACKUP_APP = 'FerFinance';
/**
 * 1 = fase 0 (cuentas, ingresos y créditos). 2 = fase 1 (movimientos, categorías, palabras y «lo de siempre»).
 * 3 = créditos con tasa: datos generales, condiciones (con su historial), seguros y cargos, y las partes de cada
 * cuota; también las cuotas reemplazadas. 4 = pagos de verdad: cada pago con su reparto (también los reversados), por
 * qué cambiaron las condiciones y lo que los pagos cubrieron de cada cuota. 5 = tarjetas (datos, extractos y compras a
 * cuotas), tasas de cambio, lo que llegó en otra moneda en cada transferencia, lo que se repite (con cada vez confirmada
 * o saltada) y los planes de pago. 6 = planear: los ajustes (rangos de la carga, valores del mes y la estrategia), los
 * escenarios guardados, las metas y qué fijos son responsabilidad familiar. 7 = las compras guardadas y los días y la
 * hora de los avisos (los canales de los avisos no se copian prendidos). 8 = las conciliaciones con el banco, sus
 * correcciones (como historia: ya no se deshacen) y lo que ellas agregan a las condiciones. 9 = la fecha del saldo
 * inicial de cada cuenta, con sus cambios, y qué veces de un fijo se marcaron con un gasto que ya estaba anotado. 10 = la
 * moneda propia de cada crédito, la tasa con que se anotó y la de cada pago, con lo que salió de la cuenta. 12 = las
 * deudas sin fecha fija: lo que se debía, desde cuándo y cada cuánto recordar el abono, y la cuenta con que abre FerFinance.
 * 13 = las tarjetas en dos monedas: de qué tarjeta es cada saldo.
 */
export const FINANCE_BACKUP_VERSION = 13;
const ACCEPTED_VERSIONS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
const HEX = /^#[0-9A-Fa-f]{6}$/;

export type FinanceImportReport = {
  accounts: number;
  categories: number;
  transactions: number;
  /** Ingresos de un respaldo viejo (versión 1), que entran como movimientos. */
  incomes: number;
  keywords: number;
  shortcuts: number;
  credits: number;
  installments: number;
  /** Pagos de créditos con su reparto (respaldo v4). */
  creditPayments: number;
  /** Conciliaciones con el banco (respaldo v8). */
  reconciliations: number;
  /** Respaldo v5: tarjetas, tasas de cambio, lo que se repite y los planes. */
  cardProfiles: number;
  cardStatements: number;
  cardPurchases: number;
  fxRates: number;
  recurrings: number;
  recurringOccurrences: number;
  paymentPlans: number;
  /** Respaldo v6: planear. */
  planningSettings: number;
  scenarios: number;
  goals: number;
  purchases: number;
};

const TX_TYPES = [
  FinanceTxType.INCOME,
  FinanceTxType.EXPENSE,
  FinanceTxType.TRANSFER,
  FinanceTxType.ADJUSTMENT,
];
const TX_TYPE_LABEL: Record<FinanceTxType, string> = {
  INCOME: 'ingreso',
  EXPENSE: 'gasto',
  TRANSFER: 'transferencia',
  ADJUSTMENT: 'ajuste',
};

/**
 * Respaldo de FerFinance: cuentas (también las archivadas), categorías, movimientos, palabras enseñadas, «lo de
 * siempre» y créditos con sus cuotas, en JSON (también dentro del respaldo de HabitFer), y los movimientos en CSV
 * para Excel. Importar suma lo que falta y nunca borra ni cambia lo que ya existe. Acepta los respaldos de antes.
 */
@Injectable()
export class FinanceExportService {
  constructor(
    private prisma: PrismaService,
    private categories: FernanceCategoriesService,
  ) {}

  async exportJson(userId: string) {
    const [
      accounts,
      categories,
      transactions,
      keywords,
      shortcuts,
      credits,
      planning,
      forecast,
    ] = await Promise.all([
      this.prisma.financeAccount.findMany({
        where: { userId },
        orderBy: { createdAt: 'asc' },
        include: { openingChanges: { orderBy: { createdAt: 'asc' } } },
      }),
      this.prisma.financeCategory.findMany({
        where: { userId },
        orderBy: [{ kind: 'asc' }, { sortOrder: 'asc' }],
      }),
      this.prisma.financeTransaction.findMany({
        where: { userId },
        orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
      }),
      this.prisma.financeKeyword.findMany({
        where: { userId },
        orderBy: { keyword: 'asc' },
      }),
      this.prisma.financeShortcut.findMany({
        where: { userId },
        orderBy: { sortOrder: 'asc' },
      }),
      this.prisma.credit.findMany({
        where: { userId },
        orderBy: { createdAt: 'asc' },
        include: {
          installments: { orderBy: [{ dueDate: 'asc' }, { seq: 'asc' }] },
          terms: { orderBy: { version: 'asc' } },
          charges: { orderBy: { createdAt: 'asc' } },
          payments: {
            orderBy: { createdAt: 'asc' },
            include: { allocations: true },
          },
          reconciliations: RECONCILE_BACKUP_INCLUDE,
        },
      }),
      exportPlanning(this.prisma, userId),
      exportForecast(this.prisma, userId),
    ]);
    return {
      app: FINANCE_BACKUP_APP,
      version: FINANCE_BACKUP_VERSION,
      exportedAt: new Date().toISOString(),
      accounts: accounts.map((a) => ({
        id: a.id,
        name: a.name,
        type: a.type,
        kind: a.kind,
        institution: a.institution,
        last4: a.last4,
        currency: a.currency,
        color: a.color,
        openingBalance: decimalToNumber(a.openingBalance),
        /** El día del saldo inicial: lo de antes es historia (null = va antes de todo). */
        openingDate: a.openingDate ? toDateKey(a.openingDate) : null,
        /** Cada cambio del saldo inicial, con lo que le hizo al saldo de ese día. */
        openingChanges: a.openingChanges.map(serializeOpeningChange),
        reconciledAt: a.reconciledAt ? toDateKey(a.reconciledAt) : null,
        reconciledBalance:
          a.reconciledBalance === null
            ? null
            : decimalToNumber(a.reconciledBalance),
        reconciledMoment: a.reconciledMoment?.toISOString() ?? null,
        /** La cuenta con que abre FerFinance. */
        isDefault: a.defaultSince !== null,
        /** El saldo en otra moneda de esta tarjeta. */
        partOfId: a.partOfId ?? null,
        archivedAt: a.archivedAt?.toISOString() ?? null,
        createdAt: a.createdAt.toISOString(),
      })),
      categories: categories.map((c) => ({
        id: c.id,
        kind: c.kind,
        parentId: c.parentId,
        name: c.name,
        icon: c.icon,
        color: c.color,
        systemKey: c.systemKey,
        sortOrder: c.sortOrder,
        archivedAt: c.archivedAt?.toISOString() ?? null,
      })),
      transactions: transactions.map((t) => ({
        id: t.id,
        type: t.type,
        accountId: t.accountId,
        toAccountId: t.toAccountId,
        amount: decimalToNumber(t.amount),
        /** Transferencia entre monedas: lo que llegó (en la moneda de la cuenta destino) y la tasa. */
        toAmount: num(t.toAmount),
        fxRate: num(t.fxRate),
        date: toDateKey(t.date),
        categoryId: t.categoryId,
        merchant: t.merchant,
        note: t.note,
        source: t.source,
        rawText: t.rawText,
        extraordinary: t.extraordinary,
        createdAt: t.createdAt.toISOString(),
      })),
      keywords: keywords.map((k) => ({
        keyword: k.keyword,
        categoryId: k.categoryId,
        accountId: k.accountId,
      })),
      shortcuts: shortcuts.map((s) => ({
        label: s.label,
        icon: s.icon,
        type: s.type,
        amount: decimalToNumber(s.amount),
        accountId: s.accountId,
        categoryId: s.categoryId,
        merchant: s.merchant,
        sortOrder: s.sortOrder,
      })),
      credits: credits.map((c) => ({
        id: c.id,
        accountId: c.accountId,
        name: c.name,
        totalAmount: decimalToNumber(c.totalAmount),
        installmentAmount: decimalToNumber(c.installmentAmount),
        status: c.status,
        createdAt: c.createdAt.toISOString(),
        mode: c.mode,
        kind: c.kind,
        lenderType: c.lenderType,
        ownership: c.ownership,
        ownSharePct: num(c.ownSharePct),
        institution: c.institution,
        reference: c.reference,
        description: c.description,
        holderName: c.holderName,
        currency: c.currency,
        /** false = de antes de los créditos en otra moneda: está en la de su cuenta. */
        currencySet: c.currencySet,
        fxBaseRate: num(c.fxBaseRate),
        fxBaseDate: c.fxBaseDate ? toDateKey(c.fxBaseDate) : null,
        replacesCreditId: c.replacesCreditId,
        originalPrincipal: num(c.originalPrincipal),
        disbursementDate: c.disbursementDate
          ? toDateKey(c.disbursementDate)
          : null,
        originalTermPeriods: c.originalTermPeriods,
        installmentsPaidDeclared: c.installmentsPaidDeclared,
        minimumPayment: num(c.minimumPayment),
        plannedPayment: num(c.plannedPayment),
        paymentDay: c.paymentDay,
        legacyTotalMeaning: c.legacyTotalMeaning,
        financialSince: c.financialSince?.toISOString() ?? null,
        // Una deuda sin fecha fija: lo que se debía, desde cuándo y cada cuánto recordar un abono.
        openBase: num(c.openBase),
        openSince: c.openSince?.toISOString() ?? null,
        reminderEvery: c.reminderEvery,
        reminderFrom: c.reminderFrom ? toDateKey(c.reminderFrom) : null,
        terms: c.terms.map((t) => ({
          id: t.id,
          version: t.version,
          reason: t.reason,
          effectiveFrom: toDateKey(t.effectiveFrom),
          system: t.system,
          periodMonths: t.periodMonths,
          dayCount: t.dayCount,
          hasInterest: t.hasInterest,
          rateType: t.rateType,
          rateInput: t.rateInput?.toString() ?? null,
          rateKind: t.rateKind,
          compoundingPerYear: t.compoundingPerYear,
          rateTiming: t.rateTiming,
          eaRate: t.eaRate?.toString() ?? null,
          periodicRate: t.periodicRate?.toString() ?? null,
          rateSource: t.rateSource,
          startDate: t.startDate ? toDateKey(t.startDate) : null,
          principal: decimalToNumber(t.principal),
          accruedInterest: decimalToNumber(t.accruedInterest),
          lateInterest: decimalToNumber(t.lateInterest),
          otherAccrued: decimalToNumber(t.otherAccrued),
          declaredDebt: num(t.declaredDebt),
          periods: t.periods,
          installment: num(t.installment),
          firstDueDate: toDateKey(t.firstDueDate),
          customPlan: t.customPlan ?? null,
          manualRows: t.manualRows ?? null,
          note: t.note,
          dueDay: t.dueDay,
          principalPart: num(t.principalPart),
          firstInstallment: num(t.firstInstallment),
          referencePrincipal: num(t.referencePrincipal),
          accruedSince: t.accruedSince ? toDateKey(t.accruedSince) : null,
          balanceDate: t.balanceDate ? toDateKey(t.balanceDate) : null,
          arrears: t.arrears ?? null,
          undoneAt: t.undoneAt?.toISOString() ?? null,
          createdAt: t.createdAt.toISOString(),
          supersededAt: t.supersededAt?.toISOString() ?? null,
        })),
        charges: c.charges.map((ch) => ({
          name: ch.name,
          type: ch.type,
          calc: ch.calc,
          value: ch.value.toString(),
          frequency: ch.frequency,
          startDate: ch.startDate ? toDateKey(ch.startDate) : null,
          endDate: ch.endDate ? toDateKey(ch.endDate) : null,
          included: ch.includedInInstallment,
          accrued: num(ch.accruedAtBalance),
          archivedAt: ch.archivedAt?.toISOString() ?? null,
        })),
        installments: c.installments.map((i) => ({
          id: i.id,
          dueDate: toDateKey(i.dueDate),
          amount: decimalToNumber(i.amount),
          status: i.status,
          paidAt: i.paidAt?.toISOString() ?? null,
          paidDate: paidKeyOf(i),
          paidAmount:
            i.paidAmount === null ? null : decimalToNumber(i.paidAmount),
          paidAccountId: i.paidAccountId,
          paidAccountAmount: num(i.paidAccountAmount),
          paidFxRate: num(i.paidFxRate),
          paidFxRateDate: i.paidFxRateDate ? toDateKey(i.paidFxRateDate) : null,
          seq: i.seq,
          termsId: i.termsId,
          principalPart: num(i.principalPart),
          interestPart: num(i.interestPart),
          insurancePart: num(i.insurancePart),
          feesPart: num(i.feesPart),
          lateInterestPart: num(i.lateInterestPart),
          openingBalance: num(i.openingBalance),
          closingBalance: num(i.closingBalance),
          supersededAt: i.supersededAt?.toISOString() ?? null,
          supersededReason: i.supersededReason,
          supersededCause: i.supersededCause,
          supersededPaymentId: i.supersededPaymentId,
          paidByPayments: i.paidByPayments,
          coveredAmount: decimalToNumber(i.coveredAmount),
        })),
        payments: c.payments.map((p) => ({
          id: p.id,
          termsId: p.termsId,
          kind: p.kind,
          status: p.status,
          date: toDateKey(p.date),
          amount: decimalToNumber(p.amount),
          extraAmount: decimalToNumber(p.extraAmount),
          extraDate: p.extraDate ? toDateKey(p.extraDate) : null,
          extraStrategy: p.extraStrategy,
          accountId: p.accountId,
          /** Lo que salió de la cuenta, si está en otra moneda que el crédito, y la tasa de ese pago. */
          accountAmount: num(p.accountAmount),
          fxRate: num(p.fxRate),
          fxRateDate: p.fxRateDate ? toDateKey(p.fxRateDate) : null,
          note: p.note,
          createdAt: p.createdAt.toISOString(),
          reversedAt: p.reversedAt?.toISOString() ?? null,
          reversalReason: p.reversalReason,
          allocations: p.allocations.map((a) => ({
            installmentId: a.installmentId,
            part: a.part,
            amount: decimalToNumber(a.amount),
          })),
        })),
        reconciliations: c.reconciliations.map(exportReconciliation),
      })),
      ...planning,
      ...forecast,
    };
  }

  /**
   * Movimientos en CSV: ingresos, gastos, transferencias, ajustes, cuotas (pagadas y pendientes) y pagos de créditos.
   *
   * «monto» es lo que cada movimiento le hizo a su cuenta (+ entró, − salió), en la moneda de esa cuenta; en una
   * transferencia, «llegó» es lo que entró a la cuenta destino, en la suya. Así la suma por cuenta da lo mismo que en
   * FerFinance. Lo que falta por pagar no es un movimiento: va aparte, en «por pagar», y no entra en «monto».
   * Lo pagado a un crédito con reparto conocido trae lo que fue a capital y lo que costó, en la moneda de la cuenta. Si
   * el crédito está en otra moneda, al final van esa moneda, lo pagado en ella y la tasa de ese pago; «por pagar» va
   * siempre en la moneda del crédito.
   */
  async exportCsv(userId: string): Promise<string> {
    const data = await this.exportJson(userId);
    const today = localTodayKey();
    const accounts = new Map(data.accounts.map((a) => [a.id, a]));
    const accountName = (id: string | null) => {
      const a = id ? accounts.get(id) : undefined;
      return a ? `${a.name}${a.archivedAt ? ' (archivada)' : ''}` : '';
    };
    const currency = (id: string | null) =>
      (id ? accounts.get(id)?.currency : undefined) ?? 'COP';
    /** Lo anotado antes del saldo inicial es historia: ya está dentro de ese saldo. */
    const history = (id: string | null, date: string) => {
      const opening = id ? accounts.get(id)?.openingDate : null;
      return !!opening && date < opening;
    };
    const HISTORY = 'antes del saldo inicial';
    const byId = new Map(data.categories.map((c) => [c.id, c]));
    const categoryName = (id: string | null) => {
      const c = id ? byId.get(id) : undefined;
      if (!c) return '';
      const parent = c.parentId ? byId.get(c.parentId) : undefined;
      return parent ? `${parent.name} › ${c.name}` : c.name;
    };
    type CsvRow = {
      date: string;
      type: string;
      title: string;
      category?: string;
      accountId: string;
      toAccountId?: string | null;
      amount?: number;
      arrived?: number;
      credit?: string;
      status?: string;
      breakdown?: MovementBreakdown | null;
      due?: number;
      /** Lo pagado en la moneda del crédito, si no es la de la cuenta (o no es pesos). */
      inCredit?: number;
      creditCurrency?: string;
      rate?: number | null;
    };
    const fxColumns = (fx: OutflowFx | null | undefined) =>
      fx ? { inCredit: fx.creditAmount, rate: fx.rate } : {};
    const rows: CsvRow[] = [];
    for (const t of data.transactions) {
      const category = categoryName(t.categoryId);
      const out =
        t.type === FinanceTxType.EXPENSE || t.type === FinanceTxType.TRANSFER;
      const legs = [t.accountId, t.toAccountId].filter((id) => id !== null);
      rows.push({
        date: t.date,
        type: TX_TYPE_LABEL[t.type],
        title: t.note || t.merchant || category || TX_TYPE_LABEL[t.type],
        category,
        accountId: t.accountId,
        toAccountId: t.toAccountId,
        amount: out ? -t.amount : t.amount,
        arrived:
          t.type === FinanceTxType.TRANSFER
            ? (t.toAmount ?? t.amount)
            : undefined,
        status: [
          isExtraMovement(t, t.categoryId ? byId.get(t.categoryId) : null)
            ? 'extraordinario'
            : '',
          legs.every((id) => history(id, t.date)) ? HISTORY : '',
        ]
          .filter(Boolean)
          .join(', '),
      });
    }
    const PAYMENT_LABEL = {
      INSTALLMENT: 'Cuota',
      EXTRA: 'Abono a capital',
      PAYOFF: 'Cancelación del crédito',
    } as const;
    const paidStatus = (word: string, accountId: string, date: string) =>
      history(accountId, date) ? `${word} (${HISTORY})` : word;
    for (const c of data.credits) {
      const creditCurrency = creditCurrencyOf({
        ...c,
        account: { currency: currency(c.accountId) },
      });
      const ctx = { credit: c, currencyOf: currency };
      for (const row of c.payments) {
        if (row.status !== CreditPaymentStatus.ACTIVE) continue;
        const p = paymentOutflow(
          {
            ...row,
            date: parseDateKey(row.date),
            createdAt: new Date(row.createdAt),
            fxRateDate: row.fxRateDate ? parseDateKey(row.fxRateDate) : null,
          },
          ctx,
        );
        rows.push({
          date: p.dateKey,
          type: 'pago de crédito',
          title:
            p.kind === 'INSTALLMENT' && p.extraAmount > 0
              ? 'Cuota y abono a capital'
              : p.kind === 'EXTRA' &&
                  row.allocations.every((a) => a.installmentId === null) &&
                  row.termsId === null
                ? 'Abono'
                : PAYMENT_LABEL[p.kind],
          accountId: p.accountId,
          amount: -p.amount,
          credit: c.name,
          status: paidStatus('pagado', p.accountId, p.dateKey),
          breakdown: p.breakdown,
          creditCurrency,
          ...fxColumns(p.fx),
        });
      }
      // Las cuotas reemplazadas por condiciones nuevas no se pagan: no salen en el CSV ni cuentan al numerar.
      const visible = c.installments.filter(
        (i) => i.status !== InstallmentStatus.SKIPPED,
      );
      visible.forEach((i, k) => {
        const title = `Cuota ${k + 1} de ${visible.length}`;
        if (i.status === InstallmentStatus.PAID) {
          // Las que cubrió un pago de «Registrar pago» ya salieron en ese pago.
          const p = paidWithPagar(
            {
              ...i,
              dueDate: parseDateKey(i.dueDate),
              paidAt: null,
              paidDate: i.paidDate ? parseDateKey(i.paidDate) : null,
              paidFxRateDate: i.paidFxRateDate
                ? parseDateKey(i.paidFxRateDate)
                : null,
            },
            c.accountId,
            ctx,
          );
          if (p)
            rows.push({
              date: p.dateKey,
              type: 'cuota pagada',
              title,
              accountId: p.accountId,
              amount: -p.amount,
              credit: c.name,
              status: paidStatus('pagada', p.accountId, p.dateKey),
              breakdown: p.breakdown,
              creditCurrency,
              ...fxColumns(p.fx),
            });
          return;
        }
        // Un crédito cancelado ya no pide sus cuotas.
        const cancelled = c.status === CreditStatus.CANCELLED;
        rows.push({
          date: i.dueDate,
          type: 'cuota pendiente',
          title,
          accountId: c.accountId,
          credit: c.name,
          status:
            (cancelled
              ? 'cancelada'
              : i.dueDate < today
                ? 'vencida'
                : 'pendiente') +
            (i.coveredAmount > 0 ? ' (pagada en parte)' : ''),
          due: cancelled ? undefined : roundMoney(i.amount - i.coveredAmount),
          creditCurrency,
        });
      });
    }
    rows.sort((a, b) => a.date.localeCompare(b.date));
    return toCsv([
      [
        'fecha',
        'tipo',
        'descripción',
        'categoría',
        'cuenta',
        'cuenta destino',
        'monto',
        'moneda',
        'llegó',
        'moneda de llegada',
        'crédito',
        'estado',
        'capital',
        'intereses y cargos',
        'por pagar',
        'moneda del crédito',
        'pagado en esa moneda',
        'tasa',
      ],
      ...rows.map((r) => [
        r.date,
        r.type,
        r.title,
        r.category ?? '',
        accountName(r.accountId),
        accountName(r.toAccountId ?? null),
        r.amount ?? '',
        currency(r.accountId),
        r.arrived ?? '',
        r.arrived === undefined ? '' : currency(r.toAccountId ?? null),
        r.credit ?? '',
        r.status ?? '',
        r.breakdown ? r.breakdown.principal : '',
        r.breakdown ? breakdownCost(r.breakdown) : '',
        r.due ?? '',
        r.creditCurrency ?? '',
        r.inCredit ?? '',
        r.rate ?? '',
      ]),
    ]);
  }

  /** Importar un respaldo de FerFinance (o la parte `finance` del de HabitFer): suma lo que falta. */
  async importJson(
    userId: string,
    body: unknown,
  ): Promise<FinanceImportReport> {
    if (
      !isObj(body) ||
      body.app !== FINANCE_BACKUP_APP ||
      typeof body.version !== 'number' ||
      !ACCEPTED_VERSIONS.includes(body.version)
    ) {
      throw new BadRequestException(
        'Este archivo no es un respaldo de FerFinance.',
      );
    }
    const report: FinanceImportReport = {
      accounts: 0,
      categories: 0,
      transactions: 0,
      incomes: 0,
      keywords: 0,
      shortcuts: 0,
      credits: 0,
      installments: 0,
      creditPayments: 0,
      reconciliations: 0,
      cardProfiles: 0,
      cardStatements: 0,
      cardPurchases: 0,
      fxRates: 0,
      recurrings: 0,
      recurringOccurrences: 0,
      paymentPlans: 0,
      planningSettings: 0,
      scenarios: 0,
      goals: 0,
      purchases: 0,
    };

    const accountMap = await this.importAccounts(userId, body.accounts, report);
    const categoryMap = await this.importCategories(
      userId,
      body.categories,
      report,
    );
    const txMap = await this.importTransactions(
      userId,
      body,
      accountMap,
      categoryMap,
      report,
      referencedTxIds(body),
    );
    await this.importKeywords(
      userId,
      body.keywords,
      accountMap,
      categoryMap,
      report,
    );
    await this.importShortcuts(
      userId,
      body.shortcuts,
      accountMap,
      categoryMap,
      report,
    );
    const creditMap = await this.importCredits(
      userId,
      body.credits,
      accountMap,
      report,
    );
    await importPlanning(
      this.prisma,
      userId,
      body,
      { accountMap, categoryMap, creditMap, txMap },
      report,
    );
    await importForecast(
      this.prisma,
      userId,
      body,
      { accountMap, creditMap },
      report,
    );
    return report;
  }

  /** Cuentas: la misma si coincide el id (tuyo) o el nombre. */
  private async importAccounts(
    userId: string,
    value: unknown,
    report: FinanceImportReport,
  ) {
    const mine = await this.prisma.financeAccount.findMany({
      where: { userId },
    });
    const byId = new Map(mine.map((a) => [a.id, a.id]));
    const byName = new Map(mine.map((a) => [normTitle(a.name), a.id]));
    const accountMap = new Map<string, string>();
    let hasDefault = mine.some((a) => a.defaultSince);
    const parts: { id: string; card: string }[] = [];
    for (const r of list(value).filter(isObj)) {
      const srcId = str(r.id);
      const name = cleanText(r.name, 120);
      if (!srcId || !name) continue;
      const found = byId.get(srcId) ?? byName.get(normTitle(name));
      if (found) {
        accountMap.set(srcId, found);
        continue;
      }
      const reconciledAt = validDateKey(r.reconciledAt, MAX_DATE);
      const reconciledBalance = signedMoney(r.reconciledBalance);
      const openingDate = validDateKey(r.openingDate, MAX_DATE);
      const isDefault = r.isDefault === true && !r.archivedAt && !hasDefault;
      hasDefault ||= isDefault;
      const created = await this.prisma.financeAccount.create({
        data: {
          userId,
          name,
          type: oneOf(
            r.type,
            [
              FinanceAccountType.PERSONAL,
              FinanceAccountType.BUSINESS,
              FinanceAccountType.OTHER,
            ],
            FinanceAccountType.PERSONAL,
          ),
          kind: oneOf(
            r.kind,
            Object.values(FinanceAccountKind),
            FinanceAccountKind.OTHER,
          ),
          institution: cleanText(r.institution, 60),
          last4:
            typeof r.last4 === 'string' && /^\d{4}$/.test(r.last4)
              ? r.last4
              : null,
          currency:
            typeof r.currency === 'string' && /^[A-Z]{3}$/.test(r.currency)
              ? r.currency
              : 'COP',
          color:
            typeof r.color === 'string' && HEX.test(r.color)
              ? r.color
              : '#D4AF37',
          openingBalance: signedMoney(r.openingBalance) ?? 0,
          openingDate: openingDate ? parseDateKey(openingDate) : null,
          // Una sola cuenta por defecto: si aquí ya hay una, manda esa.
          defaultSince: isDefault ? new Date() : null,
          openingChanges: {
            create: list(r.openingChanges)
              .filter(isObj)
              .flatMap((c) => {
                const createdAt = instant(c.createdAt);
                const previousDate = validDateKey(c.previousDate, MAX_DATE);
                const newDate = validDateKey(c.newDate, MAX_DATE);
                return createdAt
                  ? [
                      {
                        userId,
                        previousBalance: signedMoney(c.previousBalance) ?? 0,
                        previousDate: previousDate
                          ? parseDateKey(previousDate)
                          : null,
                        newBalance: signedMoney(c.newBalance) ?? 0,
                        newDate: newDate ? parseDateKey(newDate) : null,
                        todayBefore: signedMoney(c.todayBefore) ?? 0,
                        todayAfter: signedMoney(c.todayAfter) ?? 0,
                        createdAt,
                      },
                    ]
                  : [];
              }),
          },
          reconciledAt:
            reconciledAt && reconciledBalance !== null
              ? parseDateKey(reconciledAt)
              : null,
          reconciledBalance:
            reconciledAt && reconciledBalance !== null
              ? reconciledBalance
              : null,
          reconciledMoment:
            reconciledAt && reconciledBalance !== null
              ? instant(r.reconciledMoment)
              : null,
          archivedAt: instant(r.archivedAt),
        },
      });
      accountMap.set(srcId, created.id);
      byName.set(normTitle(name), created.id);
      report.accounts++;
      const card = str(r.partOfId);
      if (card) parts.push({ id: created.id, card });
    }
    for (const p of parts)
      await this.linkPart(userId, p.id, accountMap.get(p.card));
    return accountMap;
  }

  /** Une un saldo recién traído con su tarjeta, si es una tarjeta que todavía no lleva esa moneda. */
  private async linkPart(userId: string, id: string, cardId?: string) {
    if (!cardId || cardId === id) return;
    const [part, card] = await Promise.all(
      [id, cardId].map((x) =>
        this.prisma.financeAccount.findFirst({ where: { id: x, userId } }),
      ),
    );
    if (!part || !card || card.partOfId || card.currency === part.currency)
      return;
    if (
      [part, card].some((a) => a.kind !== FinanceAccountKind.CREDIT_CARD) ||
      Boolean(card.archivedAt && !part.archivedAt)
    )
      return;
    const taken = await this.prisma.financeAccount.count({
      where: { userId, partOfId: cardId, currency: part.currency },
    });
    if (taken) return;
    await this.prisma.financeAccount.update({
      where: { id },
      data: { partOfId: cardId },
    });
  }

  /** Categorías: las de FerFinance por su clave; las tuyas por tipo, principal y nombre. */
  private async importCategories(
    userId: string,
    value: unknown,
    report: FinanceImportReport,
  ) {
    const categoryMap = new Map<string, string>();
    const rows = list(value).filter(isObj);
    if (!rows.length) return categoryMap;
    await this.categories.ensureSeeded(userId);
    const mine = await this.prisma.financeCategory.findMany({
      where: { userId },
    });
    const byId = new Set(mine.map((c) => c.id));
    const bySystem = new Map(
      mine.filter((c) => c.systemKey).map((c) => [c.systemKey as string, c.id]),
    );
    const keyOf = (kind: string, parentId: string | null, name: string) =>
      `${kind}|${parentId ?? ''}|${normalizeKeyword(name)}`;
    const byName = new Map(
      mine.map((c) => [keyOf(c.kind, c.parentId, c.name), c.id]),
    );
    // Primero las principales, después las subcategorías (necesitan la principal).
    const ordered = [
      ...rows.filter((r) => !r.parentId),
      ...rows.filter((r) => r.parentId),
    ];
    for (const r of ordered) {
      const srcId = str(r.id);
      const name = cleanText(r.name, 60);
      if (!srcId || !name) continue;
      const kind = oneOf(
        r.kind,
        [FinanceCategoryKind.EXPENSE, FinanceCategoryKind.INCOME],
        FinanceCategoryKind.EXPENSE,
      );
      const systemKey = str(r.systemKey);
      const srcParent = str(r.parentId);
      const parentId = srcParent ? (categoryMap.get(srcParent) ?? null) : null;
      if (srcParent && !parentId) continue;
      const found =
        (byId.has(srcId) ? srcId : undefined) ??
        (systemKey ? bySystem.get(systemKey) : undefined) ??
        byName.get(keyOf(kind, parentId, name));
      if (found) {
        categoryMap.set(srcId, found);
        continue;
      }
      const created = await this.prisma.financeCategory.create({
        data: {
          userId,
          kind,
          parentId,
          name,
          icon: cleanText(r.icon, 16),
          color:
            typeof r.color === 'string' && HEX.test(r.color) ? r.color : null,
          sortOrder:
            typeof r.sortOrder === 'number' ? Math.trunc(r.sortOrder) : 0,
          archivedAt: instant(r.archivedAt),
        },
      });
      categoryMap.set(srcId, created.id);
      byName.set(keyOf(kind, parentId, name), created.id);
      report.categories++;
    }
    return categoryMap;
  }

  /**
   * Movimientos (y los ingresos de un respaldo viejo): ya está si coinciden tipo, cuentas, día, monto y nota. Devuelve
   * el id nuevo de los que usan las compras de tarjeta y lo que se repite (`referenced`), para enlazarlos.
   */
  private async importTransactions(
    userId: string,
    body: Obj,
    accountMap: Map<string, string>,
    categoryMap: Map<string, string>,
    report: FinanceImportReport,
    referenced: Set<string>,
  ) {
    const txMap = new Map<string, string>();
    const currencyOf = new Map(
      (
        await this.prisma.financeAccount.findMany({
          where: { userId },
          select: { id: true, currency: true },
        })
      ).map((a) => [a.id, a.currency]),
    );
    const existing = await this.prisma.financeTransaction.findMany({
      where: { userId },
      select: {
        id: true,
        type: true,
        accountId: true,
        toAccountId: true,
        date: true,
        amount: true,
        note: true,
      },
    });
    const keyOf = (
      type: string,
      accountId: string,
      toAccountId: string | null,
      date: string,
      amount: number,
      note: string | null,
    ) =>
      `${type}|${accountId}|${toAccountId ?? ''}|${date}|${Math.round(amount)}|${note ?? ''}`;
    const seen = new Map<string, string | null>(
      existing.map((e) => [
        keyOf(
          e.type,
          e.accountId,
          e.toAccountId,
          toDateKey(e.date),
          decimalToNumber(e.amount),
          e.note,
        ),
        e.id,
      ]),
    );
    const data: Prisma.FinanceTransactionCreateManyInput[] = [];
    const isReferenced = (r: Obj) =>
      typeof r.id === 'string' && referenced.has(r.id);
    const rows = list(body.transactions).filter(isObj);
    // Primero los que hay que enlazar: si otro igual llega antes, se quedaría sin su id.
    const ordered = [
      ...rows.filter(isReferenced),
      ...rows.filter((r) => !isReferenced(r)),
    ];

    for (const r of ordered) {
      const type = oneOf(r.type, TX_TYPES, FinanceTxType.EXPENSE);
      if (r.type !== type) continue;
      const accountId = str(r.accountId)
        ? accountMap.get(r.accountId as string)
        : undefined;
      const toAccountId =
        type === FinanceTxType.TRANSFER && str(r.toAccountId)
          ? accountMap.get(r.toAccountId as string)
          : undefined;
      const date = validDateKey(r.date, MAX_DATE);
      const amount =
        type === FinanceTxType.ADJUSTMENT
          ? signedMoney(r.amount)
          : money(r.amount);
      if (!accountId || !date || amount === null || amount === 0) continue;
      if (
        type === FinanceTxType.TRANSFER &&
        (!toAccountId || toAccountId === accountId)
      )
        continue;
      const note = cleanText(r.note, 300);
      const k = keyOf(type, accountId, toAccountId ?? null, date, amount, note);
      if (seen.has(k)) {
        const id = seen.get(k);
        if (id && isReferenced(r)) txMap.set(r.id as string, id);
        continue;
      }
      // Entre monedas distintas hace falta lo que llegó; sin eso no se sabe cuánto entró a la otra cuenta.
      let cross: { toAmount: number | null; fxRate: number | null } = {
        toAmount: null,
        fxRate: null,
      };
      if (type === FinanceTxType.TRANSFER && toAccountId) {
        const from = currencyOf.get(accountId) ?? 'COP';
        const to = currencyOf.get(toAccountId) ?? 'COP';
        if (from !== to) {
          const arrived = money(r.toAmount);
          if (arrived === null) continue;
          try {
            cross = crossCurrency(
              { currency: from },
              { currency: to },
              amount,
              arrived,
            );
          } catch {
            continue;
          }
        }
      }
      const categoryId =
        (type === FinanceTxType.INCOME || type === FinanceTxType.EXPENSE) &&
        str(r.categoryId)
          ? (categoryMap.get(r.categoryId as string) ?? null)
          : null;
      const row: Prisma.FinanceTransactionCreateManyInput = {
        userId,
        type,
        accountId,
        toAccountId: toAccountId ?? null,
        amount,
        toAmount: cross.toAmount,
        fxRate: cross.fxRate,
        date: parseDateKey(date),
        categoryId,
        merchant: cleanText(r.merchant, 120),
        note,
        source: oneOf(
          r.source,
          Object.values(FinanceTxSource),
          FinanceTxSource.IMPORT,
        ),
        rawText: cleanText(r.rawText, 500),
        extraordinary:
          type === FinanceTxType.INCOME && typeof r.extraordinary === 'boolean'
            ? r.extraordinary
            : null,
        createdAt: instant(r.createdAt) ?? undefined,
      };
      if (isReferenced(r)) {
        // Se crea de una vez para saber su id (una compra de tarjeta o un fijo confirmado lo usa).
        const created = await this.prisma.financeTransaction.create({
          data: row,
        });
        txMap.set(r.id as string, created.id);
        seen.set(k, created.id);
      } else {
        data.push(row);
        seen.set(k, null);
      }
      report.transactions++;
    }

    // Respaldo de la versión 1: los ingresos entran como movimientos.
    for (const r of list(body.incomes).filter(isObj)) {
      const accountId = str(r.accountId)
        ? accountMap.get(r.accountId as string)
        : undefined;
      const date = validDateKey(r.date, MAX_DATE);
      const amount = money(r.amount);
      if (!accountId || !date || amount === null) continue;
      const note = cleanText(r.description, 200);
      const k = keyOf(
        FinanceTxType.INCOME,
        accountId,
        null,
        date,
        amount,
        note,
      );
      if (seen.has(k)) continue;
      seen.set(k, null);
      data.push({
        userId,
        type: FinanceTxType.INCOME,
        accountId,
        amount,
        date: parseDateKey(date),
        note,
        source: FinanceTxSource.IMPORT,
        createdAt: instant(r.createdAt) ?? undefined,
      });
      report.incomes++;
    }
    for (let k = 0; k < data.length; k += 1000)
      await this.prisma.financeTransaction.createMany({
        data: data.slice(k, k + 1000),
      });
    return txMap;
  }

  private async importKeywords(
    userId: string,
    value: unknown,
    accountMap: Map<string, string>,
    categoryMap: Map<string, string>,
    report: FinanceImportReport,
  ) {
    const rows = list(value).filter(isObj);
    if (!rows.length) return;
    const have = new Set(
      (
        await this.prisma.financeKeyword.findMany({
          where: { userId },
          select: { keyword: true },
        })
      ).map((k) => k.keyword),
    );
    for (const r of rows) {
      const keyword =
        typeof r.keyword === 'string'
          ? normalizeKeyword(r.keyword).slice(0, 60)
          : '';
      const categoryId = str(r.categoryId)
        ? categoryMap.get(r.categoryId as string)
        : undefined;
      const accountId = str(r.accountId)
        ? accountMap.get(r.accountId as string)
        : undefined;
      if (!keyword || have.has(keyword) || (!categoryId && !accountId))
        continue;
      await this.prisma.financeKeyword.create({
        data: {
          userId,
          keyword,
          categoryId: categoryId ?? null,
          accountId: categoryId ? null : (accountId ?? null),
        },
      });
      have.add(keyword);
      report.keywords++;
    }
  }

  private async importShortcuts(
    userId: string,
    value: unknown,
    accountMap: Map<string, string>,
    categoryMap: Map<string, string>,
    report: FinanceImportReport,
  ) {
    const rows = list(value).filter(isObj);
    if (!rows.length) return;
    const mine = await this.prisma.financeShortcut.findMany({
      where: { userId },
    });
    const keyOf = (label: string, amount: number, accountId: string) =>
      `${normalizeKeyword(label)}|${Math.round(amount)}|${accountId}`;
    const have = new Set(
      mine.map((s) => keyOf(s.label, decimalToNumber(s.amount), s.accountId)),
    );
    let count = mine.length;
    for (const r of rows) {
      if (count >= 24) break;
      const label = cleanText(r.label, 40);
      const amount = money(r.amount);
      const accountId = str(r.accountId)
        ? accountMap.get(r.accountId as string)
        : undefined;
      if (!label || amount === null || !accountId) continue;
      const k = keyOf(label, amount, accountId);
      if (have.has(k)) continue;
      await this.prisma.financeShortcut.create({
        data: {
          userId,
          label,
          icon: cleanText(r.icon, 16),
          type: oneOf(
            r.type,
            [FinanceTxType.EXPENSE, FinanceTxType.INCOME],
            FinanceTxType.EXPENSE,
          ),
          amount: roundPesos(amount),
          accountId,
          categoryId: str(r.categoryId)
            ? (categoryMap.get(r.categoryId as string) ?? null)
            : null,
          merchant: cleanText(r.merchant, 120),
          sortOrder: count,
        },
      });
      have.add(k);
      count++;
      report.shortcuts++;
    }
  }

  /**
   * Créditos: el mismo si coincide el id (tuyo) o el nombre en la misma cuenta. De uno que ya existe solo se
   * suman las cuotas que falten (mismo día y valor).
   */
  private async importCredits(
    userId: string,
    value: unknown,
    accountMap: Map<string, string>,
    report: FinanceImportReport,
  ) {
    const credits = await this.prisma.credit.findMany({
      where: { userId },
      include: { installments: { select: { dueDate: true, amount: true } } },
    });
    const creditById = new Map(credits.map((c) => [c.id, c]));
    const creditByName = new Map(
      credits.map((c) => [`${c.accountId}|${normTitle(c.name)}`, c]),
    );
    const creditMap = new Map<string, string>();
    for (const r of list(value).filter(isObj)) {
      const accountId =
        typeof r.accountId === 'string'
          ? accountMap.get(r.accountId)
          : undefined;
      const name = cleanText(r.name, 120);
      if (!accountId || !name) continue;
      const installments = this.installmentsFrom(r.installments, accountMap);
      // Una deuda sin fecha fija puede no tener cuotas.
      if (!installments.length && r.mode !== 'OPEN') continue;
      const found =
        (typeof r.id === 'string' ? creditById.get(r.id) : undefined) ??
        creditByName.get(`${accountId}|${normTitle(name)}`);
      if (found) {
        if (typeof r.id === 'string') creditMap.set(r.id, found.id);
        // A uno con tabla o sin fecha fija (o desde un respaldo de uno así) no se le suman cuotas sueltas: duplicaría
        // las de las condiciones nuevas o lo que se debe.
        if (
          found.mode !== CreditMode.SIMPLE ||
          r.mode === 'FINANCIAL' ||
          r.mode === 'OPEN'
        )
          continue;
        const have = new Set(
          found.installments.map(
            (i) =>
              `${toDateKey(i.dueDate)}|${Math.round(decimalToNumber(i.amount))}`,
          ),
        );
        const missing = installments.filter(
          (i) => !have.has(`${toDateKey(i.dueDate)}|${Math.round(i.amount)}`),
        );
        if (missing.length) {
          report.installments += (
            await this.prisma.creditInstallment.createMany({
              data: missing.map((i) => ({ ...i, creditId: found.id })),
            })
          ).count;
        }
        continue;
      }
      // El de antes de pasarlo a otra moneda viene primero en el respaldo.
      const replaced =
        typeof r.replacesCreditId === 'string'
          ? (creditMap.get(r.replacesCreditId) ?? null)
          : null;
      const financial = importedFinancial(r, accountMap);
      if (financial) {
        const id = await this.createImportedFinancial(
          userId,
          accountId,
          name,
          r,
          financial,
          replaced,
        );
        if (typeof r.id === 'string') creditMap.set(r.id, id);
        report.credits++;
        report.installments += financial.installments.length;
        report.creditPayments += financial.payments.length;
        report.reconciliations += financial.reconciliations.length;
        continue;
      }
      // Sin fecha fija y sin saber cuánto se debía: no se puede recuperar.
      if (!installments.length) continue;
      const total = roundMoney(installments.reduce((s, i) => s + i.amount, 0));
      const pending = installments.some(
        (i) => i.status === InstallmentStatus.PENDING,
      );
      const status =
        r.status === CreditStatus.CANCELLED
          ? CreditStatus.CANCELLED
          : pending
            ? CreditStatus.ACTIVE
            : CreditStatus.PAID_OFF;
      const created = await this.prisma.credit.create({
        data: {
          userId,
          accountId,
          name,
          totalAmount: total,
          installmentAmount:
            money(r.installmentAmount) ?? roundMoney(installments[0].amount),
          status,
          datesCheckedAt: new Date(),
          ...importedCreditFields(r),
          replacesCreditId: replaced,
          installments: { create: installments },
        },
      });
      if (typeof r.id === 'string') creditMap.set(r.id, created.id);
      report.credits++;
      report.installments += installments.length;
    }
    return creditMap;
  }

  /**
   * Un crédito con tabla (o sin fecha fija) desde un respaldo v3 o v4: condiciones (con su historial), cargos, cuotas y pagos (con su
   * reparto), todo de una vez. Las cuotas quedan como dicen los pagos que sí entraron.
   */
  private async createImportedFinancial(
    userId: string,
    accountId: string,
    name: string,
    r: Record<string, unknown>,
    f: ImportedFinancial,
    replacesCreditId: string | null,
  ): Promise<string> {
    const now = new Date();
    reconcileImportedPayments(f, accountId, now);
    const visible = f.installments.filter(
      (i) => i.status !== InstallmentStatus.SKIPPED,
    );
    // De una cuota que corrigió una conciliación con el banco cuenta lo que ya se había pagado.
    const total = f.installments.reduce(
      (s, i) =>
        s +
        Number(
          i.status === InstallmentStatus.SKIPPED ? i.coveredAmount : i.amount,
        ),
      0,
    );
    const pending = f.open
      ? importedOpenOwed(f, f.open.base) > 0
      : visible.some((i) => i.status === InstallmentStatus.PENDING);
    const status =
      r.status === CreditStatus.CANCELLED
        ? CreditStatus.CANCELLED
        : pending
          ? CreditStatus.ACTIVE
          : CreditStatus.PAID_OFF;
    return this.prisma.$transaction(async (tx) => {
      const credit = await tx.credit.create({
        data: {
          userId,
          accountId,
          name,
          totalAmount: Math.round((total + (f.open?.base ?? 0)) * 100) / 100,
          installmentAmount:
            money(r.installmentAmount) ??
            (f.open ? 0 : Number(visible[0]?.amount ?? 1)),
          status,
          datesCheckedAt: new Date(),
          ...importedCreditFields(r),
          replacesCreditId,
          ...(f.open
            ? {
                mode: CreditMode.OPEN,
                openBase: f.open.base,
                openSince: f.open.since,
                reminderEvery: f.open.reminderEvery,
                reminderFrom: f.open.reminderFrom,
                financialSince: instant(r.financialSince),
              }
            : {
                mode: CreditMode.FINANCIAL,
                financialSince: instant(r.financialSince) ?? new Date(),
              }),
        },
      });
      const termsIds = new Map<string, string>();
      for (const t of f.terms) {
        const { backupId, ...data } = t;
        const created = await tx.creditTerms.create({
          data: { ...data, creditId: credit.id },
        });
        if (backupId) termsIds.set(backupId, created.id);
      }
      if (f.charges.length)
        await tx.creditCharge.createMany({
          data: f.charges.map((c) => ({ ...c, creditId: credit.id })),
        });
      // Ids nuevos desde ya: así cada parte de un pago apunta a su cuota.
      const installmentIds = new Map<string, string>();
      const withIds = f.installments.map(
        ({ backupTermsId, backupId, backupSupersededPaymentId, ...i }) => {
          const id = randomUUID();
          if (backupId) installmentIds.set(backupId, id);
          return {
            row: {
              ...i,
              id,
              creditId: credit.id,
              termsId: backupTermsId
                ? (termsIds.get(backupTermsId) ?? null)
                : null,
            },
            backupSupersededPaymentId,
          };
        },
      );
      await tx.creditInstallment.createMany({
        data: withIds.map((w) => w.row),
      });
      const paymentIds = new Map<string, string>();
      for (const p of f.payments) {
        const created = await tx.creditPayment.create({
          data: {
            userId,
            creditId: credit.id,
            accountId: p.accountId ?? accountId,
            accountAmount: p.accountAmount,
            fxRate: p.fxRate,
            fxRateDate: p.fxRateDate,
            termsId: p.backupTermsId
              ? (termsIds.get(p.backupTermsId) ?? null)
              : null,
            kind: p.kind,
            status: p.status,
            date: p.date,
            amount: p.amount,
            extraAmount: p.extraAmount,
            extraDate: p.extraDate,
            extraStrategy: p.extraStrategy,
            idempotencyKey: `import-${randomUUID()}`,
            note: p.note,
            reversedAt: p.reversedAt,
            reversalReason: p.reversalReason,
            ...(p.createdAt ? { createdAt: p.createdAt } : {}),
            allocations: {
              create: p.allocations.map((a) => ({
                installmentId: a.backupInstallmentId
                  ? (installmentIds.get(a.backupInstallmentId) ?? null)
                  : null,
                part: a.part,
                amount: a.amount,
              })),
            },
          },
        });
        paymentIds.set(p.backupId, created.id);
      }
      // Las cuotas que rehízo un pago recuerdan cuál fue.
      const byPayment = new Map<string, string[]>();
      for (const w of withIds) {
        const newPayment = w.backupSupersededPaymentId
          ? paymentIds.get(w.backupSupersededPaymentId)
          : undefined;
        if (!newPayment) continue;
        byPayment.set(newPayment, [
          ...(byPayment.get(newPayment) ?? []),
          w.row.id,
        ]);
      }
      for (const [paymentId, ids] of byPayment)
        await tx.creditInstallment.updateMany({
          where: { id: { in: ids } },
          data: { supersededPaymentId: paymentId },
        });
      const termsId = (id: string | null) =>
        id ? (termsIds.get(id) ?? null) : null;
      for (const r of f.reconciliations) {
        const saved = await tx.creditReconciliation.create({
          data: {
            ...r.data,
            userId,
            creditId: credit.id,
            termsId: termsId(r.backupTermsId),
            idempotencyKey: `import-${randomUUID()}`,
          },
        });
        const a = r.adjustment;
        if (a)
          await tx.creditAdjustment.create({
            data: {
              ...a.data,
              userId,
              creditId: credit.id,
              reconciliationId: saved.id,
              fromTermsId: termsId(a.backupFromTermsId),
              toTermsId: termsId(a.backupToTermsId),
            },
          });
      }
      return credit.id;
    });
  }

  private installmentsFrom(value: unknown, accountMap: Map<string, string>) {
    return list(value)
      .filter(isObj)
      .flatMap((i) => {
        const due = validDateKey(i.dueDate, MAX_DATE);
        const amount = money(i.amount);
        if (!due || amount === null) return [];
        // Una cuota reemplazada ya no se paga: no vuelve como pendiente.
        if (i.status === InstallmentStatus.SKIPPED) return [];
        const paid = i.status === InstallmentStatus.PAID;
        const paidKey = paid ? validDateKey(i.paidDate, MAX_DATE) : null;
        const paidAccountId =
          paid && typeof i.paidAccountId === 'string'
            ? (accountMap.get(i.paidAccountId) ?? null)
            : null;
        return [
          {
            dueDate: parseDateKey(due),
            amount,
            status: paid ? InstallmentStatus.PAID : InstallmentStatus.PENDING,
            paidAt: paid
              ? (instant(i.paidAt) ??
                (paidKey ? parseDateKey(paidKey) : new Date()))
              : null,
            paidDate: paidKey ? parseDateKey(paidKey) : null,
            paidAmount: paid ? money(i.paidAmount) : null,
            paidAccountId,
            ...paidExchangeFrom(
              i,
              paid && (!i.paidAccountId || paidAccountId !== null),
            ),
          },
        ];
      });
  }
}
