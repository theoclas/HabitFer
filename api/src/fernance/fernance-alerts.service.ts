import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import {
  CreditOwnership,
  CreditPaymentStatus,
  UserStatus,
  type FinancePlanningSettings,
} from '@prisma/client';
import { localTodayKey, parseDateKey, toDateKey } from '../common/date.utils';
import { EmailRemindersService } from '../mail/email-reminders.service';
import { PrismaService } from '../prisma/prisma.service';
import { PushService } from '../push/push.service';
import { formatHHmm } from '../reminders/reminders.utils';
import { WhatsappRemindersService } from '../whatsapp/whatsapp-reminders.service';
import type { AlertSettingsDto, DismissAlertDto } from './dto/alerts.dto';
import {
  addDaysKey,
  ALERT_BELOW_DAYS,
  ALERT_RED_DAYS,
  alertDigest,
  alertsForDigest,
  buildAlerts,
  cashRows,
  MAX_ALERT_DAYS,
  monthRange,
  needsMark,
  type AlertFacts,
  type DateKey,
  type FinanceAlert,
} from './engine';
import { runEngine } from './fernance-credit-finance.utils';
import { FernanceForecastService } from './fernance-forecast.service';
import { FernanceGoalsService } from './fernance-goals.service';
import { FernancePlanningService } from './fernance-planning.service';
import {
  recurringToConfirm,
  responsibilityDues,
} from './fernance-responsibilities.utils';
import { decimalToNumber } from './fernance.utils';

/** Los ajustes de los avisos (por defecto: ninguna vía encendida, sin detalle, 5 días antes, a las 8:00). */
export function alertSettingsOut(row: FinancePlanningSettings | null) {
  return {
    push: row?.alertsPush ?? false,
    email: row?.alertsEmail ?? false,
    whatsapp: row?.alertsWhatsapp ?? false,
    detail: row?.alertsDetail ?? false,
    insist: row?.alertsInsist ?? false,
    daysBefore: row?.alertsDaysBefore ?? 5,
    time: row?.alertsTime ?? '08:00',
    sentOn: row?.alertsSentOn ? toDateKey(row.alertsSentOn) : null,
  };
}

/** Del 1 al 15 o del 16 al último día del mes de `today`. */
export function fortnightOf(today: DateKey): { from: DateKey; to: DateKey } {
  const month = today.slice(0, 7);
  return Number(today.slice(8, 10)) <= 15
    ? { from: `${month}-01`, to: `${month}-15` }
    : { from: `${month}-16`, to: monthRange(month).to };
}

/**
 * Los avisos de FerFinance (sección 26). Salen de los mismos cálculos de las pantallas (las cuotas, la proyección,
 * las tarjetas, los planes y las metas) y de reglas que se pueden revisar en `engine/alerts.ts`. En la app se ven
 * siempre; por fuera (notificación, correo, WhatsApp) solo si la persona enciende cada vía, una vez al día y sin cifras
 * ni nombres salvo que pida «con detalle». Nada de aquí mueve plata.
 */
@Injectable()
export class FernanceAlertsService {
  private readonly logger = new Logger(FernanceAlertsService.name);
  private running = false;

  constructor(
    private prisma: PrismaService,
    private forecast: FernanceForecastService,
    private planning: FernancePlanningService,
    private goals: FernanceGoalsService,
    private push: PushService,
    private email: EmailRemindersService,
    private whatsapp: WhatsappRemindersService,
  ) {}

  // ---------------------------------------------------------------- cálculo

  /** Todo lo que miran las reglas, leído una vez. */
  async facts(userId: string, daysBefore: number): Promise<AlertFacts> {
    const pre = await this.forecast.loadPlanning(userId);
    const { ctx } = pre;
    const today = ctx.today;
    const q = fortnightOf(today);
    const [s, calendar, capital] = await Promise.all([
      this.forecast.snapshot(userId, pre),
      // Si el calendario falla (una cuenta rara), los demás avisos siguen.
      this.planning
        .calendar(userId, { from: q.from, to: q.to })
        .catch(() => null),
      this.capitalReduced(userId, today),
    ]);
    const goals = await this.goals.activeWith(userId, s);

    // Lo que hay que pagar: las cuotas pendientes de los créditos y el próximo pago de cada tarjeta.
    const limit = addDaysKey(today, MAX_ALERT_DAYS);
    const dues: AlertFacts['dues'] = [];
    for (const spec of ctx.specs) {
      if (!spec.key.startsWith('credit:')) continue;
      const m = ctx.meta.get(spec.key);
      if (!m) continue;
      for (const d of spec.dues) {
        if (d.date > limit || Number(d.amount) <= 0) continue;
        dues.push({
          ref: spec.key,
          id: m.id,
          kind: 'credit',
          name: m.name,
          dueDate: d.date,
          amount: d.amount,
          currency: m.currency,
        });
      }
    }
    const reminders: NonNullable<AlertFacts['reminders']> = [];
    for (const m of ctx.meta.values())
      if (m.open?.reminderDue)
        reminders.push({
          ref: m.key,
          id: m.id,
          name: m.name,
          date: m.open.reminderDue,
          owed: m.balance,
          suggested: m.plannedPayment,
          currency: m.currency,
        });
    for (const c of ctx.cards) {
      const n = c.next;
      if (!n || n.amount === null || n.amount <= 0 || n.date > limit) continue;
      dues.push({
        ref: `card:${c.id}`,
        id: c.id,
        kind: 'card',
        name: c.name,
        dueDate: n.date,
        amount: n.amount,
        currency: c.currency,
        estimated: n.estimated,
      });
    }
    // Las responsabilidades (arriendo, servicios, suscripciones…): lo que se pasó sin marcar y lo que viene.
    dues.push(
      ...runEngine(() => responsibilityDues(pre.base.recurrings, today, limit)),
    );

    // La plata de los próximos 90 días, con y sin los ingresos extraordinarios.
    const outlook = this.forecast.cashOutlook(pre, ALERT_RED_DAYS);
    const lowest = Number(outlook.with.lowest.balance);
    const extraTips =
      outlook.with.firstRedDay === null
        ? this.forecast.extraTips(pre, lowest)
        : [];

    // Deudas que terminan pronto y pagos planeados por debajo de lo que piden.
    const ending: AlertFacts['ending'] = [];
    const plannedBelow: AlertFacts['plannedBelow'] = [];
    const plannedDue: NonNullable<AlertFacts['plannedDue']> = [];
    const belowLimit = addDaysKey(today, ALERT_BELOW_DAYS);
    for (const d of ctx.projection.debts) {
      const m = ctx.meta.get(d.key);
      if (!m || d.key.startsWith('new:')) continue;
      if (
        d.payoffDate &&
        d.payoffDate >= today &&
        d.freed &&
        Number(d.freed.monthly) > 0 &&
        m.currency === 'COP'
      )
        ending.push({
          ref: d.key,
          id: m.id,
          kind: m.kind,
          name: m.name,
          payoffDate: d.payoffDate,
          freedMonthly: d.freed.monthly,
        });
      // Con un plan, el día que escogió para pagar (puede ser antes de la fecha límite).
      if (m.plan && !m.open) {
        const now = cashRows(d.rows).find(
          (r) => r.date <= today && Number(r.payment) > 0,
        );
        if (now)
          plannedDue.push({
            ref: d.key,
            id: m.id,
            kind: m.kind,
            name: m.name,
            due: now.due,
            amount: now.payment,
            currency: m.currency,
            estimated: m.kind === 'card' || d.rateEstimated,
          });
      }
      const row = d.rows.find(
        (r) =>
          r.date >= today &&
          r.date <= belowLimit &&
          Number(r.planned) > 0 &&
          Number(r.planned) < Number(r.required),
      );
      if (row)
        plannedBelow.push({
          ref: d.key,
          id: m.id,
          kind: m.kind,
          name: m.name,
          date: row.date,
          planned: row.planned,
          required: row.required,
          currency: m.currency,
        });
    }

    const fortnight = calendar?.quincenas.find(
      (p) => p.from <= today && today <= p.to,
    );
    return {
      today,
      daysBefore,
      dues,
      reminders,
      toConfirm: runEngine(() =>
        recurringToConfirm(pre.base.recurrings, today),
      ),
      plannedDue,
      fortnight: fortnight
        ? {
            from: q.from,
            to: q.to,
            income: fortnight.income,
            expense: fortnight.expense,
          }
        : null,
      cash: outlook.with,
      cashWithoutExtra: outlook.without,
      extraTips,
      ending,
      cards: s.usage.cards
        .filter((c) => c.pct !== null && c.limit !== null)
        .map((c) => ({
          id: c.key,
          name: c.name,
          usedPct: c.pct as string,
          owed: c.owed,
          limit: c.limit as string,
        })),
      cardAlertPct: ctx.settings.cardAlertPct,
      capitalReduced: capital,
      plannedBelow,
      health: {
        month: s.months[0].month,
        flags: s.flags,
        load: s.months[0].load,
        loadLimit: s.limits.high,
        effort: s.months[0].budgeted,
        effortLimit: s.limits.effortPct,
        freeMoney: s.months[0].freeMoney,
        freePct: s.months[0].freePct,
        freeLimit: s.limits.minFreePct,
        coverage: s.coverage.months,
        coverageLimit: s.limits.minCoverageMonths,
      },
      goals: goals
        .filter(
          (g) => g.progress.status === 'BEHIND' || g.progress.status === 'LATE',
        )
        .map((g) => ({
          id: g.id,
          name: g.name,
          status: g.progress.status as 'BEHIND' | 'LATE',
          neededMonthly: g.progress.neededMonthly ?? null,
          targetDate: g.targetDate,
        })),
    };
  }

  /** Lo que bajó este mes el capital de tus créditos (en pesos, los tuyos y compartidos) con los pagos registrados. */
  private async capitalReduced(userId: string, today: DateKey) {
    const month = today.slice(0, 7);
    const agg = await this.prisma.creditPaymentAllocation.aggregate({
      where: {
        part: 'PRINCIPAL',
        payment: {
          userId,
          status: CreditPaymentStatus.ACTIVE,
          date: {
            gte: parseDateKey(`${month}-01`),
            lte: parseDateKey(today),
          },
          credit: {
            ownership: { not: CreditOwnership.THIRD_PARTY },
            OR: [
              { currencySet: true, currency: 'COP' },
              { currencySet: false, account: { currency: 'COP' } },
            ],
          },
        },
      },
      _sum: { amount: true },
    });
    const amount = agg._sum.amount ? decimalToNumber(agg._sum.amount) : 0;
    return amount > 0 ? { month, amount: amount.toFixed(2) } : null;
  }

  /** Los avisos de hoy (sin mirar cuáles ocultaste). */
  async compute(userId: string, daysBefore: number): Promise<FinanceAlert[]> {
    const facts = await this.facts(userId, daysBefore);
    return runEngine(() => buildAlerts(facts));
  }

  private async states(userId: string, alerts: FinanceAlert[]) {
    if (!alerts.length)
      return new Map<
        string,
        { dismissedPrint: string | null; notifiedPrint: string | null }
      >();
    const rows = await this.prisma.financeAlertState.findMany({
      where: { userId, key: { in: alerts.map((a) => a.key) } },
      select: { key: true, dismissedPrint: true, notifiedPrint: true },
    });
    return new Map(rows.map((r) => [r.key, r]));
  }

  private async settingsRow(userId: string) {
    return this.prisma.financePlanningSettings.findUnique({
      where: { userId },
    });
  }

  private async channels(userId: string) {
    const [devices, user] = await Promise.all([
      this.prisma.pushSubscription.count({ where: { userId } }),
      this.prisma.user.findUnique({
        where: { id: userId },
        select: { _count: { select: { whatsappNumbers: true } } },
      }),
    ]);
    return {
      push: { available: this.push.enabled, devices },
      email: { available: this.email.enabled },
      whatsapp: {
        available: this.whatsapp.enabled,
        numbers: user?._count.whatsappNumbers ?? 0,
      },
    };
  }

  /** Los avisos que se ven en la app: los de hoy menos los que ocultaste (vuelven si cambian). */
  async list(userId: string) {
    const settings = alertSettingsOut(await this.settingsRow(userId));
    const all = await this.compute(userId, settings.daysBefore);
    const states = await this.states(userId, all);
    const alerts: FinanceAlert[] = [];
    const hidden: FinanceAlert[] = [];
    for (const a of all)
      (states.get(a.key)?.dismissedPrint === a.fingerprint
        ? hidden
        : alerts
      ).push(a);
    return {
      today: localTodayKey(),
      alerts,
      hidden,
      settings,
      channels: await this.channels(userId),
      rules:
        'Cada aviso sale de un cálculo de FerFinance (tus cuotas, tus responsabilidades, la proyección de tu plata, tus tarjetas, tus planes y tus metas). Los valores proyectados son estimados.',
    };
  }

  /** Oculta un aviso mientras siga igual. */
  async dismiss(userId: string, dto: DismissAlertDto) {
    const now = new Date();
    await this.prisma.financeAlertState.upsert({
      where: { userId_key: { userId, key: dto.key } },
      create: {
        userId,
        key: dto.key,
        dismissedPrint: dto.fingerprint,
        dismissedAt: now,
      },
      update: { dismissedPrint: dto.fingerprint, dismissedAt: now },
    });
    return { ok: true };
  }

  /** Vuelve a mostrar un aviso oculto. */
  async restore(userId: string, key: string) {
    await this.prisma.financeAlertState.updateMany({
      where: { userId, key },
      data: { dismissedPrint: null, dismissedAt: null },
    });
    return { ok: true };
  }

  async settings(userId: string) {
    return {
      settings: alertSettingsOut(await this.settingsRow(userId)),
      channels: await this.channels(userId),
    };
  }

  async saveSettings(userId: string, dto: AlertSettingsDto) {
    const data = {
      ...(dto.push !== undefined ? { alertsPush: dto.push } : {}),
      ...(dto.email !== undefined ? { alertsEmail: dto.email } : {}),
      ...(dto.whatsapp !== undefined ? { alertsWhatsapp: dto.whatsapp } : {}),
      ...(dto.detail !== undefined ? { alertsDetail: dto.detail } : {}),
      ...(dto.insist !== undefined ? { alertsInsist: dto.insist } : {}),
      ...(dto.daysBefore !== undefined
        ? { alertsDaysBefore: dto.daysBefore }
        : {}),
      ...(dto.time !== undefined ? { alertsTime: dto.time } : {}),
    };
    await this.prisma.financePlanningSettings.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
    });
    return this.settings(userId);
  }

  // ---------------------------------------------------------------- envío

  /** Manda el resumen por las vías encendidas. true si salió por alguna. */
  private async deliver(
    userId: string,
    s: ReturnType<typeof alertSettingsOut>,
    digest: { title: string; body: string; lines: string[] },
  ) {
    const result = { push: 0, email: false, whatsapp: 0 };
    if (s.push)
      result.push = (
        await this.push.sendToUser(userId, {
          title: digest.title,
          body: digest.body,
          tag: 'ferfinance-avisos',
          url: '/app/fernance',
        })
      ).sent;
    if (s.email)
      result.email = await this.email.financeAlerts(userId, {
        title: digest.title,
        body: digest.body,
        items: digest.lines,
      });
    if (s.whatsapp)
      result.whatsapp = await this.whatsapp.financeAlerts(userId, {
        title: digest.title,
        body: digest.body,
        items: digest.lines,
      });
    return {
      ...result,
      any: result.push > 0 || result.email || result.whatsapp > 0,
    };
  }

  /**
   * Una prueba ahora, por las vías encendidas: el resumen de hoy tal como saldría (con o sin detalle). No cuenta como
   * enviado: el resumen del día sale igual.
   */
  async test(userId: string) {
    const s = alertSettingsOut(await this.settingsRow(userId));
    if (!s.push && !s.email && !s.whatsapp)
      return {
        ok: false,
        message: 'Enciende al menos una vía (notificación, correo o WhatsApp).',
        sent: { push: 0, email: false, whatsapp: 0 },
      };
    const all = alertsForDigest(await this.compute(userId, s.daysBefore));
    const digest = all.length
      ? alertDigest(all, {
          detail: s.detail,
          ...(s.insist ? { today: localTodayKey() } : {}),
        })
      : {
          title: 'FerFinance',
          body: 'Prueba de avisos: hoy no tienes avisos nuevos. Así te llegarán cuando los haya.',
          lines: [],
        };
    const sent = await this.deliver(userId, s, digest);
    return {
      ok: sent.any,
      message: sent.any
        ? 'Listo: revisa tus notificaciones, tu correo o tu WhatsApp.'
        : 'No salió por ninguna vía. Revisa que este dispositivo tenga las notificaciones activas, que tengas un número de WhatsApp o que el correo esté configurado.',
      sent: { push: sent.push, email: sent.email, whatsapp: sent.whatsapp },
    };
  }

  /**
   * El resumen del día de una persona: solo lo nuevo (ni lo oculto ni lo ya enviado mientras siga igual). Si pidió que le
   * insistan, también lo que sigue sin marcar como pagado o recibido, aunque ya se haya enviado.
   */
  async sendDigest(row: FinancePlanningSettings, today: DateKey) {
    const userId = row.userId;
    // Se marca primero: si algo falla, no se reintenta cada 10 minutos (mañana se vuelve a mirar).
    await this.prisma.financePlanningSettings.update({
      where: { id: row.id },
      data: { alertsSentOn: parseDateKey(today) },
    });
    const s = alertSettingsOut(row);
    const all = alertsForDigest(await this.compute(userId, s.daysBefore));
    const states = await this.states(userId, all);
    const fresh = all.filter((a) => {
      const st = states.get(a.key);
      return (
        st?.dismissedPrint !== a.fingerprint &&
        (st?.notifiedPrint !== a.fingerprint ||
          (s.insist && needsMark(a, today)))
      );
    });
    if (!fresh.length) return { sent: false, count: 0 };
    const sent = await this.deliver(
      userId,
      s,
      alertDigest(fresh, {
        detail: s.detail,
        ...(s.insist ? { today } : {}),
      }),
    );
    if (sent.any) {
      const now = new Date();
      for (const a of fresh)
        await this.prisma.financeAlertState.upsert({
          where: { userId_key: { userId, key: a.key } },
          create: {
            userId,
            key: a.key,
            notifiedPrint: a.fingerprint,
            notifiedAt: now,
          },
          update: { notifiedPrint: a.fingerprint, notifiedAt: now },
        });
    }
    return { sent: sent.any, count: fresh.length };
  }

  /** Cada 10 minutos: a quien ya le llegó la hora y hoy no se le ha revisado, se le arma y envía el resumen. */
  @Cron('0 */10 * * * *')
  async handleCron() {
    if (this.running) return;
    this.running = true;
    try {
      await this.sendDue(new Date());
    } catch (err) {
      this.logger.error(
        `Fallo revisando los avisos de FerFinance: ${(err as Error).message}`,
      );
    } finally {
      this.running = false;
    }
  }

  async sendDue(now: Date) {
    const today = localTodayKey();
    const rows = await this.prisma.financePlanningSettings.findMany({
      where: {
        AND: [
          {
            OR: [
              { alertsPush: true },
              { alertsEmail: true },
              { alertsWhatsapp: true },
            ],
          },
          {
            OR: [
              { alertsSentOn: null },
              { alertsSentOn: { lt: parseDateKey(today) } },
            ],
          },
          { alertsTime: { lte: formatHHmm(now) } },
          { user: { status: UserStatus.ACTIVE } },
        ],
      },
      take: 50,
    });
    let sent = 0;
    for (const row of rows) {
      try {
        const r = await this.sendDigest(row, today);
        if (r.sent) sent++;
      } catch (err) {
        this.logger.warn(
          `No se pudo armar el resumen de FerFinance: ${(err as Error).message}`,
        );
      }
    }
    // Solo conteos: nada de cifras ni nombres en los registros.
    if (rows.length)
      this.logger.log(
        `Avisos de FerFinance: ${rows.length} revisados, ${sent} enviados.`,
      );
    return { checked: rows.length, sent };
  }
}
