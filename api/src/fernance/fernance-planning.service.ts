import { BadRequestException, Injectable } from '@nestjs/common';
import {
  CreditPaymentStatus,
  FinanceAccountKind,
  FinanceOccurrenceStatus,
  FinanceTxType,
  type FinanceAccount,
  type FinanceAccountType,
  type FinanceRecurring,
  type FinanceTransaction,
} from '@prisma/client';
import { localTodayKey, parseDateKey, toDateKey } from '../common/date.utils';
import { PrismaService } from '../prisma/prisma.service';
import {
  addDaysKey,
  addMonthsKey,
  buildCashflow,
  cashRows,
  cyclesFrom,
  daysBetween,
  dec,
  fortnightTable,
  MAX_CASHFLOW_DAYS,
  monthBudget,
  monthRange,
  occurrencesBetween,
  pickRate,
  type BudgetLine,
  type CashEvent,
  type CashLine,
  type DateKey,
  type FxRateRow,
} from './engine';
import type { FortnightsQuery } from './dto/plan.dto';
import { runEngine } from './fernance-credit-finance.utils';
import { FernanceFxService } from './fernance-fx.service';
import { isExtraRecurring } from './fernance-income.utils';
import { FernanceLedgerService } from './fernance-ledger.service';
import { txToItem } from './fernance-movements.utils';
import { FernancePlansService, type DebtMeta } from './fernance-plans.service';
import {
  FernanceRecurringService,
  pendingOccurrences,
  ruleOf,
  type ActiveRecurring,
} from './fernance-recurring.service';
import { toMovementTx } from './fernance-transactions.service';
import {
  PAID_INSTALLMENT_SELECT,
  paidWithPagar,
  paidWithPagarWhere,
} from './fernance-credit-outflows';
import { decimalToNumber, roundMoney } from './fernance.utils';

export const isCardAccount = (a: { kind: FinanceAccountKind }) =>
  a.kind === FinanceAccountKind.CREDIT_CARD;

/** Pasa un valor de una moneda a otra con las tasas (vía pesos). null = falta una tasa. */
export function converter(
  rows: FxRateRow[],
  target: string,
  mode: 'REFERENCE' | 'BUDGET',
) {
  const missing = new Set<string>();
  const rate = (cur: string, on: DateKey | null) => {
    if (cur === 'COP') return 1;
    const pick = pickRate(rows, cur, mode, on);
    if (!pick) {
      missing.add(cur);
      return null;
    }
    return Number(pick.rate);
  };
  const convert = (amount: number, from: string, on: DateKey | null = null) => {
    if (from === target) return amount;
    const toCop = rate(from, on);
    if (toCop === null) return null;
    const cop = dec(amount).times(toCop);
    if (target === 'COP') return roundMoney(cop.toNumber());
    const back = rate(target, on);
    return back === null ? null : roundMoney(cop.div(back).toNumber());
  };
  return { convert, missing };
}

/**
 * La fila de un fijo en la vista por quincenas. Va por su nombre: si lo archivaste y lo creaste otra vez, sigue siendo la
 * misma fila. Una transferencia que se repite a una tarjeta es el pago de esa tarjeta.
 */
function fixedLine(
  r: Pick<FinanceRecurring, 'name' | 'type' | 'toAccountId'> & {
    category?: { icon: string | null } | null;
  },
  byId: Map<string, FinanceAccount>,
): CashLine {
  const to = r.toAccountId ? byId.get(r.toAccountId) : undefined;
  if (r.type === FinanceTxType.TRANSFER && to && isCardAccount(to))
    return { key: `card:${to.id}`, name: to.name, group: 'DEBT' };
  return {
    key: `fixed:${r.type}:${r.name.trim().toLowerCase()}`,
    name: r.name,
    group: r.type === FinanceTxType.INCOME ? 'INCOME' : 'FIXED',
    icon: r.category?.icon ?? null,
  };
}

/** La moneda en que se muestran varias cuentas: la de todas si es una sola; si se mezclan, pesos. */
export function viewCurrency(accounts: FinanceAccount[]) {
  const set = new Set(accounts.map((a) => a.currency));
  return set.size === 1 ? [...set][0] : 'COP';
}

/**
 * Planear: el presupuesto de un mes («te queda») y el calendario de la plata día a día. Todo es proyección: lo
 * proyectado nunca cambia el saldo real; lo real sale de los movimientos. Un ingreso futuro no suma al saldo hasta que
 * lo confirmas.
 */
@Injectable()
export class FernancePlanningService {
  constructor(
    private prisma: PrismaService,
    private ledger: FernanceLedgerService,
    private fx: FernanceFxService,
    private recurring: FernanceRecurringService,
    private plans: FernancePlansService,
  ) {}

  /** Lo que se pagó de verdad a cada deuda entre dos fechas, desde las cuentas que se miran. */
  private async debtPayments(
    userId: string,
    ids: string[],
    from: DateKey,
    to: DateKey,
  ) {
    if (to < from || !ids.length) return [];
    const [payments, installments, cardFlows] = await Promise.all([
      this.prisma.creditPayment.findMany({
        where: {
          userId,
          status: CreditPaymentStatus.ACTIVE,
          accountId: { in: ids },
          date: { gte: parseDateKey(from), lte: parseDateKey(to) },
        },
        select: {
          creditId: true,
          date: true,
          amount: true,
          accountAmount: true,
          accountId: true,
        },
      }),
      this.prisma.creditInstallment.findMany({
        where: paidWithPagarWhere(userId, { accountIds: ids, from, to }),
        select: {
          ...PAID_INSTALLMENT_SELECT,
          creditId: true,
          credit: { select: { accountId: true } },
        },
      }),
      this.prisma.financeTransaction.findMany({
        where: {
          userId,
          type: FinanceTxType.TRANSFER,
          accountId: { in: ids },
          toAccount: { kind: FinanceAccountKind.CREDIT_CARD },
          date: { gte: parseDateKey(from), lte: parseDateKey(to) },
        },
        select: {
          toAccountId: true,
          date: true,
          amount: true,
          accountId: true,
        },
      }),
    ]);
    const out: {
      key: string;
      date: DateKey;
      amount: number;
      accountId: string;
    }[] = [];
    for (const p of payments)
      out.push({
        key: `credit:${p.creditId}`,
        date: toDateKey(p.date),
        // Lo que salió de la cuenta, en su moneda.
        amount: decimalToNumber(p.accountAmount ?? p.amount),
        accountId: p.accountId,
      });
    for (const i of installments) {
      const p = paidWithPagar(i, i.credit.accountId);
      if (
        !p ||
        p.dateKey < from ||
        p.dateKey > to ||
        !ids.includes(p.accountId)
      )
        continue;
      out.push({
        key: `credit:${i.creditId}`,
        date: p.dateKey,
        amount: p.amount,
        accountId: p.accountId,
      });
    }
    for (const t of cardFlows)
      out.push({
        key: `card:${t.toAccountId}`,
        date: toDateKey(t.date),
        amount: decimalToNumber(t.amount),
        accountId: t.accountId,
      });
    return out;
  }

  /**
   * El presupuesto de un mes: ingresos y gastos fijos, ahorro, pagos de deudas (con su plan, si tienen) y lo que te
   * queda. En el mes de hoy, lo de las deudas que ya pasó sale de lo pagado de verdad y lo que falta, del plan.
   */
  async budget(userId: string, monthIn?: string, book?: FinanceAccountType) {
    const today = localTodayKey();
    const month = monthIn ?? today.slice(0, 7);
    const { from, to } = runEngine(() => monthRange(month));
    const scope = await this.ledger.scope(userId, null, book ?? null);
    const inScope = (id: string | null | undefined) =>
      !!id && scope.ids.has(id);
    const byId = new Map(scope.accounts.map((a) => [a.id, a]));
    const shown = scope.accounts.filter(
      (a) => scope.ids.has(a.id) && !isCardAccount(a),
    );
    const currency = viewCurrency(
      shown.length ? shown : scope.accounts.filter((a) => scope.ids.has(a.id)),
    );
    const [rates, recurrings, all] = await Promise.all([
      this.fx.rows(userId),
      this.recurring.activeRows(userId),
      this.plans.projectAll(userId),
    ]);
    const { convert, missing } = converter(rates, currency, 'BUDGET');
    const lines: BudgetLine[] = [];
    const notes: string[] = [...all.notes];
    const cardsPaidByRecurring = new Set<string>();
    const cardCharges: {
      name: string;
      card: string;
      cardId: string;
      total: number;
      dates: DateKey[];
    }[] = [];

    for (const r of recurrings) {
      const acc = byId.get(r.accountId);
      if (!acc) continue;
      const target = r.toAccountId ? (byId.get(r.toAccountId) ?? null) : null;
      const fromIn = inScope(r.accountId);
      const toIn = inScope(r.toAccountId);
      const rule = ruleOf(r);
      const skipped = new Set(
        r.occurrences
          .filter((o) => o.status === FinanceOccurrenceStatus.SKIPPED)
          .map((o) => toDateKey(o.dueDate)),
      );
      const dates = runEngine(() => occurrencesBetween(rule, from, to))
        .filter((o) => !skipped.has(o.dueDate))
        .map((o) => o.date);
      if (!dates.length) continue;
      const each = convert(decimalToNumber(r.amount), acc.currency, from);
      if (each === null) continue;
      const base = {
        name: r.name,
        amount: each,
        dates: dates.map((date) => ({ date })),
        estimated: r.estimated || acc.currency !== currency,
        ref: `recurring:${r.id}`,
      };
      if (r.type === FinanceTxType.INCOME) {
        if (fromIn && !isCardAccount(acc))
          lines.push({ ...base, kind: 'INCOME', extra: isExtraRecurring(r) });
      } else if (r.type === FinanceTxType.EXPENSE) {
        if (!fromIn) continue;
        if (isCardAccount(acc)) {
          // Se carga a la tarjeta: sale de tu plata cuando pagas la tarjeta (no se cuenta dos veces).
          cardCharges.push({
            name: r.name,
            card: acc.name,
            cardId: acc.id,
            total: roundMoney(each * dates.length),
            dates,
          });
          continue;
        }
        lines.push({ ...base, kind: 'EXPENSE' });
      } else if (r.type === FinanceTxType.TRANSFER && target) {
        if (fromIn && isCardAccount(target)) {
          lines.push({ ...base, kind: 'DEBT', card: true });
          cardsPaidByRecurring.add(target.id);
        } else if (fromIn && target.kind === FinanceAccountKind.INVESTMENT) {
          lines.push({ ...base, kind: 'SAVINGS' });
        } else if (fromIn && !toIn) {
          lines.push({
            ...base,
            name: `${r.name} (a ${target.name})`,
            kind: 'EXPENSE',
          });
        } else if (!fromIn && toIn) {
          lines.push({
            ...base,
            name: `${r.name} (de ${acc.name})`,
            kind: 'INCOME',
          });
        }
      }
    }

    // Las deudas: lo pagado de verdad (hasta ayer, en el mes de hoy o en uno pasado) y lo que falta según el plan.
    const paidUntil = to < today ? to : addDaysKey(today, -1);
    const paid = await this.debtPayments(
      userId,
      [...scope.ids],
      from,
      paidUntil,
    );
    for (const d of all.projection.debts) {
      const m = all.meta.get(d.key) as DebtMeta;
      const payer = m.fromAccountId ?? m.accountId;
      if (!inScope(payer) && !(m.kind === 'card' && inScope(m.accountId)))
        continue;
      if (m.kind === 'card' && cardsPaidByRecurring.has(m.id)) continue;
      const dates: { date: DateKey; amount: number }[] = [];
      let ok = true;
      for (const p of paid.filter((x) => x.key === d.key)) {
        const v = convert(
          p.amount,
          byId.get(p.accountId)?.currency ?? m.currency,
          p.date,
        );
        if (v === null) ok = false;
        else dates.push({ date: p.date, amount: v });
      }
      for (const r of cashRows(d.rows)) {
        // Lo pendiente del mes (también lo que venció este mes y no se ha pagado).
        if (r.date < from || r.date > to || Number(r.payment) <= 0) continue;
        const v = convert(Number(r.payment), m.currency, r.date);
        if (v === null) ok = false;
        else dates.push({ date: r.date, amount: v });
      }
      if (!ok || !dates.length) continue;
      lines.push({
        name: m.name,
        kind: 'DEBT',
        amount: 0,
        dates,
        card: m.kind === 'card',
        estimated:
          m.kind === 'card' || m.currency !== currency || d.rateEstimated,
        ref: d.key,
      });
    }
    // Las tarjetas sin un pago que proyectar: sus cargos fijos cuentan como lo que habrá que pagarle.
    const projectedCards = new Set(
      lines.filter((l) => l.card).map((l) => l.ref?.replace('card:', '')),
    );
    for (const c of cardCharges) {
      if (projectedCards.has(c.cardId) || cardsPaidByRecurring.has(c.cardId))
        continue;
      lines.push({
        name: `${c.name} (con ${c.card})`,
        kind: 'DEBT',
        amount: 0,
        dates: c.dates.map((date) => ({
          date,
          amount: c.total / c.dates.length,
        })),
        card: true,
        estimated: true,
      });
    }
    if (missing.size)
      notes.push(
        `Falta la tasa de ${[...missing].join(' y ')}: lo que está en esa moneda no se sumó. Escríbela en «Tasas de cambio».`,
      );
    const result = runEngine(() => monthBudget(lines, month));
    return {
      ...result,
      currency,
      today,
      from,
      to,
      /** Cargos fijos a tarjetas: se pagan con la tarjeta (ya van en su pago). */
      cardCharges,
      notes,
      missingRates: [...missing],
    };
  }

  /**
   * El calendario de la plata: cuentas de plata (no tarjetas), día por día. Lo de antes de hoy es real (los
   * movimientos); desde hoy es proyectado: los fijos sin confirmar, las cuotas y los pagos de tarjetas según su plan.
   * Un ingreso que ya pasó sin confirmar no se cuenta (no se sabe si llegó); un gasto que ya pasó sin confirmar se
   * cuenta hoy, como pendiente.
   */
  async calendar(
    userId: string,
    q: {
      from?: string;
      to?: string;
      book?: FinanceAccountType;
      accountId?: string;
    },
  ) {
    const today = localTodayKey();
    const from = q.from ?? `${today.slice(0, 7)}-01`;
    const to = q.to ?? runEngine(() => monthRange(from.slice(0, 7))).to;
    if (to < from)
      throw new BadRequestException('«Hasta» es antes de «desde».');
    if (daysBetween(from, to) + 1 > MAX_CASHFLOW_DAYS)
      throw new BadRequestException(
        `El calendario muestra hasta ${MAX_CASHFLOW_DAYS} días de una vez.`,
      );
    const scope = await this.ledger.scope(
      userId,
      q.accountId ?? null,
      q.book ?? null,
    );
    if (scope.account && isCardAccount(scope.account))
      throw new BadRequestException(
        'El calendario es de las cuentas de plata: las fechas de una tarjeta están en su detalle.',
      );
    const cash = scope.accounts.filter(
      (a) => scope.ids.has(a.id) && !isCardAccount(a),
    );
    const ids = new Set(cash.map((a) => a.id));
    const byId = new Map(scope.accounts.map((a) => [a.id, a]));
    const currency = viewCurrency(cash);
    const [rates, recurrings, all, txRows, openingBalances] = await Promise.all(
      [
        this.fx.rows(userId),
        this.recurring.activeRows(userId),
        this.plans.projectAll(userId),
        ids.size
          ? this.prisma.financeTransaction.findMany({
              where: {
                userId,
                date: { gte: parseDateKey(from), lte: parseDateKey(to) },
                OR: [
                  { accountId: { in: [...ids] } },
                  { toAccountId: { in: [...ids] } },
                ],
              },
            })
          : [],
        ids.size
          ? this.ledger.balances(userId, addDaysKey(from, -1), [...ids])
          : new Map<string, number>(),
      ],
    );
    const { convert, missing } = converter(rates, currency, 'REFERENCE');
    const notes: string[] = [];
    // Los saldos se valoran con la tasa más reciente, como en el Balance y el Resumen; los movimientos, con la suya.
    let opening = 0;
    for (const a of cash) {
      const v = convert(openingBalances.get(a.id) ?? 0, a.currency);
      if (v !== null) opening += v;
    }
    const events: CashEvent[] = [];
    // Los fijos ya confirmados: su movimiento va en la misma fila del fijo.
    const confirmed = new Map(
      (txRows.length
        ? await this.prisma.financeRecurringOccurrence.findMany({
            where: { userId, transactionId: { in: txRows.map((t) => t.id) } },
            include: { recurring: { include: { category: true } } },
          })
        : []
      ).map((o) => [o.transactionId as string, o.recurring]),
    );

    // Lo real: movimientos, pagos a créditos y cuotas pagadas a la manera de antes.
    const lookups = await this.ledger.lookups(userId, scope.accounts);
    // Solo si se mezclan monedas: entonces todo se ve en pesos (toBase siempre pasa a pesos).
    if (new Set(cash.map((a) => a.currency)).size > 1)
      lookups.toBase = (amount, cur, date) => convert(amount, cur, date);
    for (const r of txRows) {
      const item = txToItem(toMovementTx(r), lookups, ids);
      if (!item.effect) continue;
      events.push({
        date: item.date,
        amount: item.effect,
        kind:
          r.type === FinanceTxType.ADJUSTMENT
            ? item.effect > 0
              ? 'INCOME'
              : 'EXPENSE'
            : (r.type as CashEvent['kind']),
        label:
          r.type === FinanceTxType.TRANSFER && !r.note && !r.merchant
            ? item.effect < 0
              ? `Transferencia a ${item.toAccountName ?? 'otra cuenta'}`
              : `Transferencia de ${item.accountName}`
            : item.title,
        projected: false,
        ref: `tx:${r.id}`,
        line: this.lineOfTx(r, item, confirmed.get(r.id) ?? null, byId),
        ...(byId.get(r.accountId)?.currency !== currency
          ? {
              currency: byId.get(r.accountId)?.currency,
              originalAmount: item.amount.toFixed(2),
            }
          : {}),
      });
    }
    const realDebt = await this.debtPayments(userId, [...ids], from, to);
    // Un crédito que ya terminaste no se proyecta: su nombre se busca aparte.
    const ended = [
      ...new Set(
        realDebt
          .filter((p) => p.key.startsWith('credit:') && !all.meta.has(p.key))
          .map((p) => p.key.slice(7)),
      ),
    ];
    const endedName = new Map(
      (ended.length
        ? await this.prisma.credit.findMany({
            where: { userId, id: { in: ended } },
            select: { id: true, name: true },
          })
        : []
      ).map((c) => [`credit:${c.id}`, c.name]),
    );
    for (const p of realDebt) {
      if (p.key.startsWith('card:')) continue; // las transferencias a tarjetas ya están en los movimientos
      const v = convert(
        p.amount,
        byId.get(p.accountId)?.currency ?? currency,
        p.date,
      );
      if (v === null) continue;
      const name =
        all.meta.get(p.key)?.name ?? endedName.get(p.key) ?? 'crédito';
      events.push({
        date: p.date,
        amount: -v,
        kind: 'INSTALLMENT',
        label: `Pago: ${name}`,
        projected: false,
        ref: p.key,
        line: { key: p.key, name, group: 'DEBT' },
      });
    }

    // Una tarjeta que se paga con un fijo (una transferencia que se repite): su pago ya está en ese fijo.
    const cardsPaidByRecurring = new Set(
      recurrings
        .filter(
          (r) =>
            r.type === FinanceTxType.TRANSFER &&
            ids.has(r.accountId) &&
            !!r.toAccountId &&
            !!byId.get(r.toAccountId) &&
            isCardAccount(byId.get(r.toAccountId) as FinanceAccount),
        )
        .map((r) => r.toAccountId as string),
    );
    // Lo proyectado, desde hoy. Si el calendario empieza después de hoy, lo proyectado de antes va en el saldo inicial.
    const projected = (start: DateKey, end: DateKey) => {
      const out: CashEvent[] = [];
      for (const r of recurrings)
        this.recurringEvents(r, ids, byId, start, end, today, convert, out);
      for (const d of all.projection.debts) {
        const m = all.meta.get(d.key) as DebtMeta;
        const payer = m.fromAccountId;
        if (!payer || !ids.has(payer)) continue;
        if (m.kind === 'card' && cardsPaidByRecurring.has(m.id)) continue;
        const payerCur = byId.get(payer)?.currency ?? currency;
        for (const r of cashRows(d.rows)) {
          const payment = Number(r.payment);
          if (payment <= 0 || r.date > end) continue;
          // Lo vencido sin pagar se cuenta hoy (solo en el tramo que empieza hoy).
          const overdue = r.date < today;
          if (overdue ? start !== today : r.date < start) continue;
          // La deuda está en su moneda; se paga desde la cuenta en la suya (vía pesos si son distintas).
          const v = convert(payment, m.currency, r.date);
          if (v === null) continue;
          // Un plan que paga justo la cuota (en otro día) sigue siendo la cuota.
          const byPlan =
            !!m.plan && !(r.payment === r.required && Number(r.oneTime) === 0);
          out.push({
            date: overdue ? today : r.date,
            amount: -v,
            kind:
              m.kind === 'card'
                ? 'CARD_PAYMENT'
                : byPlan
                  ? 'PLAN_PAYMENT'
                  : 'INSTALLMENT',
            label:
              m.kind === 'card'
                ? `Pago tarjeta: ${m.name}`
                : `${m.open ? 'Abono opcional' : byPlan ? 'Plan' : 'Cuota'}: ${m.name}`,
            projected: true,
            overdue,
            estimated:
              m.kind === 'card' || d.rateEstimated || payerCur !== m.currency,
            ref: d.key,
            line: { key: d.key, name: m.name, group: 'DEBT' },
            ...(overdue ? { dueDate: r.date } : {}),
            ...(m.currency !== currency
              ? { currency: m.currency, originalAmount: payment.toFixed(2) }
              : {}),
          });
        }
      }
      return out;
    };
    if (from > today) {
      // El saldo con que empieza un mes futuro: el real de hoy más lo proyectado hasta el día antes.
      for (const e of projected(today, addDaysKey(from, -1)))
        opening += Number(e.amount);
    }
    const start = from > today ? from : today;
    if (to >= today) {
      events.push(...projected(start, to));
      // Los cortes de las tarjetas que se pagan desde estas cuentas (solo como aviso).
      const cards = await this.prisma.creditCardProfile.findMany({
        where: {
          userId,
          payFromAccountId: { in: [...ids] },
          statementDay: { not: null },
          dueDay: { not: null },
        },
        include: {
          account: { select: { name: true, archivedAt: true, partOfId: true } },
        },
      });
      for (const c of cards) {
        // El corte es uno solo para todas las monedas de la tarjeta.
        if (c.account.archivedAt || c.account.partOfId) continue;
        for (const cy of runEngine(() =>
          cyclesFrom(start, c.statementDay as number, c.dueDay as number, 4),
        ))
          if (cy.cutoff <= to)
            events.push({
              date: cy.cutoff,
              amount: 0,
              kind: 'CARD_CUTOFF',
              label: `Corte: ${c.account.name}`,
              projected: true,
              ref: `card:${c.accountId}`,
            });
      }
    }
    // Las fechas de tus metas (solo como aviso): las de estas cuentas o sin cuenta.
    const goals = await this.prisma.financeGoal.findMany({
      where: {
        userId,
        archivedAt: null,
        achievedAt: null,
        targetDate: { gte: parseDateKey(from), lte: parseDateKey(to) },
      },
      select: { id: true, name: true, targetDate: true, accountId: true },
    });
    for (const g of goals) {
      if (!g.targetDate || (g.accountId && !ids.has(g.accountId))) continue;
      const date = toDateKey(g.targetDate);
      events.push({
        date,
        amount: 0,
        kind: 'GOAL',
        label: `Meta: ${g.name}`,
        projected: date >= today,
        ref: `goal:${g.id}`,
      });
    }
    // Las deudas sin cuenta de pago: un aviso por cada una que tenga pagos en estas fechas.
    const unassigned = all.projection.debts.filter((d) => {
      const m = all.meta.get(d.key) as DebtMeta;
      return (
        !m.fromAccountId &&
        cashRows(d.rows).some((r) => r.date >= start && r.date <= to)
      );
    });
    for (const d of unassigned)
      notes.push(
        `Elige de qué cuenta pagas «${d.name}» para verla en el calendario.`,
      );
    if (missing.size)
      notes.push(
        `Falta la tasa de ${[...missing].join(' y ')}: lo que está en esa moneda no se sumó.`,
      );
    const flow = runEngine(() =>
      buildCashflow({ from, to, today, opening: roundMoney(opening), events }),
    );
    return {
      ...flow,
      currency,
      today,
      accounts: cash.map((a) => ({
        id: a.id,
        name: a.name,
        currency: a.currency,
      })),
      notes: [...new Set(notes)],
      missingRates: [...missing],
    };
  }

  /**
   * El mes por quincenas (del 1 al 15 y del 16 al final), hasta 3 meses: los mismos eventos del calendario puestos en una
   * hoja. Los totales son los del calendario.
   */
  async fortnights(userId: string, q: FortnightsQuery) {
    const month = q.month ?? localTodayKey().slice(0, 7);
    const from = `${month}-01`;
    const last = addMonthsKey(from, (q.months ?? 1) - 1).slice(0, 7);
    const c = await this.calendar(userId, {
      from,
      to: runEngine(() => monthRange(last)).to,
      book: q.book,
      accountId: q.accountId,
    });
    const {
      currency,
      today,
      accounts,
      notes,
      missingRates,
      opening,
      closing,
      income,
      expense,
    } = c;
    return {
      month,
      months: q.months ?? 1,
      today,
      currency,
      accounts,
      opening,
      income,
      expense,
      closing,
      ...runEngine(() => fortnightTable(c, today)),
      notes,
      missingRates,
    };
  }

  /** La fila de un movimiento real: su fijo, su tarjeta o su categoría. */
  private lineOfTx(
    r: FinanceTransaction,
    item: {
      effect: number;
      categoryName: string | null;
      categoryIcon: string | null;
    },
    recurring:
      (FinanceRecurring & { category?: { icon: string | null } | null }) | null,
    byId: Map<string, FinanceAccount>,
  ): CashLine {
    if (recurring) return fixedLine(recurring, byId);
    const to = r.toAccountId ? byId.get(r.toAccountId) : undefined;
    if (r.type === FinanceTxType.TRANSFER && to && isCardAccount(to))
      return { key: `card:${to.id}`, name: to.name, group: 'DEBT' };
    const entra = item.effect > 0;
    const name =
      r.type === FinanceTxType.ADJUSTMENT
        ? 'Cuadre de caja'
        : r.type === FinanceTxType.TRANSFER
          ? 'Transferencias'
          : (item.categoryName ?? (entra ? 'Otros ingresos' : 'Otros gastos'));
    return {
      key: `${entra ? 'in' : 'out'}:${r.type}:${r.categoryId ?? ''}`,
      name,
      group: entra ? 'INCOME' : 'OTHER',
      icon: item.categoryIcon,
    };
  }

  /** Las veces de un fijo en el calendario: lo que entra o sale de las cuentas que se miran. */
  private recurringEvents(
    r: ActiveRecurring,
    ids: Set<string>,
    byId: Map<string, FinanceAccount>,
    start: DateKey,
    to: DateKey,
    today: DateKey,
    convert: (
      amount: number,
      from: string,
      on?: DateKey | null,
    ) => number | null,
    events: CashEvent[],
  ) {
    const acc = byId.get(r.accountId);
    if (!acc) return;
    const fromIn = ids.has(r.accountId);
    const toIn = !!r.toAccountId && ids.has(r.toAccountId);
    let sign = 0;
    if (r.type === FinanceTxType.INCOME) sign = fromIn ? 1 : 0;
    else if (r.type === FinanceTxType.EXPENSE) sign = fromIn ? -1 : 0;
    else if (r.type === FinanceTxType.TRANSFER)
      sign = fromIn && !toIn ? -1 : !fromIn && toIn ? 1 : 0;
    if (!sign) return;
    const line = fixedLine(r, byId);
    const rule = ruleOf(r);
    const done = new Set(r.occurrences.map((o) => toDateKey(o.dueDate)));
    const amount = decimalToNumber(r.amount);
    const kind =
      r.type === FinanceTxType.TRANSFER
        ? 'TRANSFER'
        : r.type === FinanceTxType.INCOME
          ? 'INCOME'
          : 'EXPENSE';
    // Lo que llega a una cuenta de otra moneda se cuenta en la moneda de origen (vía pesos).
    const currencyOf = acc.currency;
    for (const o of runEngine(() => occurrencesBetween(rule, start, to))) {
      if (done.has(o.dueDate)) continue;
      const v = convert(amount, currencyOf, o.date);
      if (v === null) continue;
      events.push({
        date: o.date,
        amount: sign * v,
        kind,
        label: r.name,
        projected: true,
        estimated: r.estimated,
        ref: `recurring:${r.id}`,
        line,
        dueDate: o.dueDate,
      });
    }
    if (start === today)
      for (const o of pendingOccurrences(rule, done, today)) {
        const v = convert(amount, currencyOf, o.date);
        if (v === null) continue;
        // Un ingreso sin confirmar no suma (no se sabe si llegó); un gasto sin confirmar se cuenta hoy.
        events.push({
          date: today,
          amount: sign > 0 ? 0 : -v,
          kind,
          label: sign > 0 ? `Sin confirmar: ${r.name}` : `Pendiente: ${r.name}`,
          ...(sign > 0 ? { expected: String(roundMoney(v)) } : {}),
          projected: true,
          overdue: true,
          estimated: r.estimated,
          ref: `recurring:${r.id}`,
          line,
          dueDate: o.dueDate,
        });
      }
  }
}
