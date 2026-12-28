import { Injectable } from '@nestjs/common';
import {
  FinanceAccountKind,
  FinanceTxType,
  Prisma,
  type FinanceAccountType,
} from '@prisma/client';
import { localTodayKey, parseDateKey, toDateKey } from '../common/date.utils';
import { PrismaService } from '../prisma/prisma.service';
import {
  addDaysKey,
  cents,
  dec,
  monthRange,
  timesPerMonth,
  ZERO,
  type DateKey,
  type Dec,
} from './engine';
import { runEngine } from './fernance-credit-finance.utils';
import { FernanceFxService } from './fernance-fx.service';
import { FernanceLedgerService } from './fernance-ledger.service';
import {
  converter,
  FernancePlanningService,
  viewCurrency,
} from './fernance-planning.service';
import {
  FernanceRecurringService,
  PENDING_LOOKBACK_DAYS,
  ruleOf,
} from './fernance-recurring.service';
import {
  groupOfCategory,
  monthOccurrences,
  RESPONSIBILITY_GROUPS,
  RESPONSIBILITY_PRESETS,
  type DoneOccurrence,
  type MonthOccurrence,
  type ResponsibilityGroupKey,
} from './fernance-responsibilities.utils';
import { decimalToNumber } from './fernance.utils';

const INCLUDE = {
  account: true,
  toAccount: true,
  category: {
    select: {
      id: true,
      name: true,
      icon: true,
      systemKey: true,
      parent: { select: { systemKey: true } },
    },
  },
  occurrences: {
    select: {
      dueDate: true,
      status: true,
      transactionId: true,
      linked: true,
    },
    orderBy: { dueDate: 'desc' },
    take: 60,
  },
} satisfies Prisma.FinanceRecurringInclude;

/** Dinero con centavos, para la respuesta. */
const money = (d: Dec) => Number(cents(d).toFixed(2));

/**
 * Responsabilidades: arriendo, servicios, suscripciones, pasajes… Son los fijos de gasto (los mismos de Planear), así
 * que el calendario, la proyección, la salud financiera, el presupuesto y «¿Puedo permitirme esta compra?» ya los
 * cuentan y nada se cuenta dos veces. Aquí se juntan por grupo con lo del mes: lo pagado, lo que falta y lo que se pasó.
 * Todas las sumas se hacen aquí (con decimales exactos); la web solo las muestra.
 */
@Injectable()
export class FernanceResponsibilitiesService {
  constructor(
    private prisma: PrismaService,
    private ledger: FernanceLedgerService,
    private fx: FernanceFxService,
    private recurring: FernanceRecurringService,
    private planning: FernancePlanningService,
  ) {}

  async view(
    userId: string,
    q: { month?: string; book?: FinanceAccountType; brief?: boolean } = {},
  ) {
    const today = localTodayKey();
    const month = q.month ?? today.slice(0, 7);
    const range = runEngine(() => monthRange(month));
    const scope = await this.ledger.scope(userId, null, q.book ?? null);
    const active = scope.accounts.filter((a) => scope.ids.has(a.id));
    const cash = active.filter(
      (a) => a.kind !== FinanceAccountKind.CREDIT_CARD,
    );
    // La moneda en que se suma: la de tus cuentas de plata (si se mezclan, pesos), como en el presupuesto.
    const currency = viewCurrency(cash.length ? cash : active);

    const rows = await this.prisma.financeRecurring.findMany({
      where: {
        userId,
        type: FinanceTxType.EXPENSE,
        ...(q.book ? { account: { type: q.book } } : {}),
      },
      include: INCLUDE,
    });

    // Lo hecho en el mes y en los dos meses de antes (lo pendiente), con margen para los fines de semana.
    const back = addDaysKey(today, -PENDING_LOOKBACK_DAYS);
    const lookFrom = addDaysKey(range.from < back ? range.from : back, -7);
    const lookTo = addDaysKey(range.to > today ? range.to : today, 7);
    const [doneRows, rates, categories] = await Promise.all([
      rows.length
        ? this.prisma.financeRecurringOccurrence.findMany({
            where: {
              userId,
              recurringId: { in: rows.map((r) => r.id) },
              dueDate: {
                gte: parseDateKey(lookFrom),
                lte: parseDateKey(lookTo),
              },
            },
            select: {
              recurringId: true,
              dueDate: true,
              status: true,
              transaction: { select: { amount: true, date: true } },
            },
          })
        : [],
      this.fx.rows(userId),
      q.brief
        ? []
        : this.prisma.financeCategory.findMany({
            where: {
              userId,
              archivedAt: null,
              systemKey: {
                in: [
                  ...new Set(RESPONSIBILITY_PRESETS.map((p) => p.systemKey)),
                ],
              },
            },
            select: { id: true, systemKey: true },
          }),
    ]);
    const { convert, missing } = converter(rates, currency, 'BUDGET');

    const doneBy = new Map<string, Map<DateKey, DoneOccurrence>>();
    for (const o of doneRows) {
      const map =
        doneBy.get(o.recurringId) ?? new Map<DateKey, DoneOccurrence>();
      map.set(toDateKey(o.dueDate), {
        status: o.status,
        paidAmount: o.transaction
          ? decimalToNumber(o.transaction.amount)
          : null,
        paidDate: o.transaction ? toDateKey(o.transaction.date) : null,
      });
      doneBy.set(o.recurringId, map);
    }

    let monthly = ZERO;
    let paid = ZERO;
    let pending = ZERO;
    let overdue = ZERO;
    let carried = ZERO;
    let cardCharged = ZERO;
    let cashMonth = ZERO;
    let estimated = false;
    const counts = { active: 0, paused: 0, paid: 0, pending: 0, overdue: 0 };
    const due: {
      id: string;
      name: string;
      dueDate: DateKey;
      date: DateKey;
      status: MonthOccurrence['status'];
      amount: number;
      currency: string;
      estimated: boolean;
      card: boolean;
    }[] = [];

    const items = rows.map((r) => {
      const base = this.recurring.serialize(r, today);
      const group: ResponsibilityGroupKey = groupOfCategory(r.category);
      const card = r.account.kind === FinanceAccountKind.CREDIT_CARD;
      const accountArchived = r.account.archivedAt !== null;
      const paused = r.archivedAt !== null || accountArchived;
      const amount = decimalToNumber(r.amount);
      const cur = r.account.currency;
      const rule = ruleOf(r);
      const { thisMonth, earlier } = paused
        ? {
            thisMonth: [] as MonthOccurrence[],
            earlier: [] as MonthOccurrence[],
          }
        : runEngine(() =>
            monthOccurrences(
              rule,
              range,
              doneBy.get(r.id) ?? new Map<DateKey, DoneOccurrence>(),
              today,
              amount,
            ),
          );
      const average = runEngine(() =>
        cents(dec(amount).times(timesPerMonth(rule))),
      );
      const monthlyInView = paused
        ? null
        : convert(Number(average), cur, today);
      let missingRate = !paused && monthlyInView === null;

      if (paused) counts.paused++;
      else {
        counts.active++;
        if (monthlyInView !== null) monthly = monthly.plus(monthlyInView);
        if (r.estimated || cur !== currency) estimated = true;
        let itemMonth = ZERO;
        for (const o of thisMonth) {
          if (o.status === 'SKIPPED') continue;
          if (o.status === 'PAID') {
            counts.paid++;
            const v = convert(
              o.paidAmount ?? o.amount,
              cur,
              o.paidDate ?? o.date,
            );
            if (v === null) missingRate = true;
            else {
              paid = paid.plus(v);
              itemMonth = itemMonth.plus(v);
            }
            continue;
          }
          counts.pending++;
          if (o.status === 'OVERDUE') counts.overdue++;
          const v = convert(o.amount, cur, o.date);
          if (v === null) missingRate = true;
          else {
            pending = pending.plus(v);
            itemMonth = itemMonth.plus(v);
            if (o.status === 'OVERDUE') overdue = overdue.plus(v);
          }
        }
        for (const o of earlier) {
          counts.overdue++;
          const v = convert(o.amount, cur, o.date);
          if (v === null) missingRate = true;
          else {
            carried = carried.plus(v);
            overdue = overdue.plus(v);
          }
        }
        if (card) cardCharged = cardCharged.plus(itemMonth);
        else cashMonth = cashMonth.plus(itemMonth);
        for (const o of [...earlier, ...thisMonth])
          if (o.status !== 'PAID' && o.status !== 'SKIPPED')
            due.push({
              id: r.id,
              name: r.name,
              dueDate: o.dueDate,
              date: o.date,
              status: o.status,
              amount: o.amount,
              currency: cur,
              estimated: r.estimated,
              card,
            });
      }

      return {
        ...base,
        group,
        card,
        paused,
        accountArchived,
        thisMonth,
        earlier,
        /** Lo que pesa en un mes típico, en la moneda en que se suma (null si falta la tasa). */
        monthlyInView,
        missingRate,
      };
    });
    const sortKeys = new Map(
      items.map((i) => {
        const open =
          i.earlier[0]?.date ??
          i.thisMonth.find((o) => o.status !== 'PAID' && o.status !== 'SKIPPED')
            ?.date;
        const at = open ?? i.thisMonth[0]?.date ?? i.next?.date ?? '9999-12-31';
        return [i.id, `${open ? 0 : 1}${at}`];
      }),
    );

    // Lo que falta primero, por fecha (lo vencido arriba); luego por la próxima vez.
    const byOrder = (a: (typeof items)[number], b: (typeof items)[number]) =>
      (sortKeys.get(a.id) ?? '').localeCompare(sortKeys.get(b.id) ?? '') ||
      a.name.localeCompare(b.name, 'es');
    const shown = items.filter((i) => !i.paused);
    const groups = RESPONSIBILITY_GROUPS.map((g) => {
      const list = shown.filter((i) => i.group === g.key).sort(byOrder);
      let total = ZERO;
      for (const i of list)
        if (i.monthlyInView !== null) total = total.plus(i.monthlyInView);
      return {
        key: g.key,
        label: g.label,
        icon: g.icon,
        monthly: money(total),
        items: list,
      };
    }).filter((g) => g.items.length > 0);

    // Tus compromisos del mes: lo que pagas de tus cuentas y lo de los créditos y las tarjetas, como en el presupuesto
    // (lo que se carga a una tarjeta va en el pago de la tarjeta: no se suma dos veces).
    let commitments: {
      responsibilities: number;
      debts: number;
      total: number;
      estimated: boolean;
    } | null = null;
    const notes: string[] = [];
    if (!q.brief) {
      const budget = await this.planning.budget(userId, month, q.book);
      for (const c of budget.missingRates) missing.add(c);
      if (budget.currency === currency) {
        const debts = dec(budget.debt);
        commitments = {
          responsibilities: money(cashMonth),
          debts: money(debts),
          total: money(cashMonth.plus(debts)),
          estimated:
            estimated ||
            budget.lines.some((l) => l.kind === 'DEBT' && l.estimated),
        };
      } else
        notes.push(
          'Tus cuentas están en otra moneda que las de las deudas: los compromisos del mes se ven en Planear › Fijos y tu mes.',
        );
    }

    const byKey = new Map(categories.map((c) => [c.systemKey, c.id]));
    return {
      month,
      today,
      from: range.from,
      to: range.to,
      currency,
      totals: {
        /** Lo que suman en un mes típico (las de cada año, en doceavos). */
        monthly: money(monthly),
        /** Este mes: lo pagado más lo que falta. */
        month: money(paid.plus(pending)),
        paid: money(paid),
        pending: money(pending),
        /** De lo que falta (este mes y de antes), lo que ya pasó su fecha. */
        overdue: money(overdue),
        /** Lo que quedó sin pagar de meses anteriores (ya va en `overdue`). */
        carried: money(carried),
        /** De este mes, lo que se carga a tarjetas. */
        cardCharged: money(cardCharged),
        estimated,
        counts,
      },
      due: due.sort(
        (a, b) =>
          a.date.localeCompare(b.date) || a.name.localeCompare(b.name, 'es'),
      ),
      groups,
      paused: items.filter((i) => i.paused).sort(byOrder),
      commitments,
      presets: q.brief
        ? []
        : RESPONSIBILITY_PRESETS.map((p) => ({
            key: p.key,
            name: p.name,
            group: p.group,
            estimated: p.estimated,
            frequency: p.frequency,
            helper: p.helper ?? null,
            categoryId: byKey.get(p.systemKey) ?? null,
          })),
      missingRates: [...missing],
      notes,
    };
  }
}
