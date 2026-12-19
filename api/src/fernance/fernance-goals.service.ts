import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type FinanceGoal } from '@prisma/client';
import { localTodayKey, parseDateKey, toDateKey } from '../common/date.utils';
import { PrismaService } from '../prisma/prisma.service';
import type { GoalDto, UpdateGoalDto } from './dto/forecast.dto';
import {
  EngineError,
  firstMonthAtLoad,
  GOAL_KIND_NAMES,
  goalConflicts,
  goalProgress,
  type DateKey,
  type GoalKind,
  type GoalProgress,
} from './engine';
import { FernanceForecastService } from './fernance-forecast.service';
import { isCardAccount } from './fernance-planning.service';
import { decimalToNumber, roundMoney } from './fernance.utils';

/** Máximo de metas por persona (activas y archivadas). */
export const MAX_GOALS = 50;

const AMOUNT_KINDS: GoalKind[] = [
  'SAVINGS',
  'EMERGENCY_FUND',
  'PURCHASE',
  'OTHER',
];

const num = (v: Prisma.Decimal | null | undefined) =>
  v === null || v === undefined ? null : decimalToNumber(v);

const keysOf = (json: unknown): string[] =>
  Array.isArray(json)
    ? json.filter((k): k is string => typeof k === 'string')
    : [];

type Snapshot = Awaited<ReturnType<FernanceForecastService['snapshot']>>;

/**
 * Las metas: ahorrar, el fondo de emergencia, una compra, salir de deudas o bajar la carga. El avance se calcula con
 * tus datos reales (el saldo de la cuenta, lo que ya pagaste, la carga de tus planes); las metas no mueven plata.
 */
/** La fecha de una meta es para después de hoy. */
function checkFutureDate(date: string | null | undefined) {
  if (date && date <= localTodayKey())
    throw new BadRequestException(
      'La fecha de la meta tiene que ser después de hoy.',
    );
}

@Injectable()
export class FernanceGoalsService {
  constructor(
    private prisma: PrismaService,
    private forecast: FernanceForecastService,
  ) {}

  /** Lo que se debe hoy (en pesos) de unas deudas; sin llaves, de todas las tuyas. */
  private owed(s: Snapshot, keys: string[]) {
    const pick = keys.length
      ? s.debts.filter((d) => keys.includes(d.key))
      : s.debts.filter((d) => d.ownership !== 'THIRD_PARTY');
    const missing = pick.filter((d) => d.balanceCop === null);
    const total = roundMoney(pick.reduce((t, d) => t + (d.balanceCop ?? 0), 0));
    // Cuándo terminan todas según tus planes (null si alguna no termina).
    const end =
      pick.length && pick.every((d) => d.payoffDate)
        ? (pick
            .map((d) => d.payoffDate as string)
            .sort()
            .at(-1) ?? null)
        : null;
    return { total, end, names: pick.map((d) => d.name), missing };
  }

  /** La carga de hoy (la del próximo mes, en %), o null si no hay ingresos anotados. */
  private load(s: Snapshot) {
    const l = s.months[0]?.load ?? null;
    return l === null ? null : Number(l);
  }

  /** El saldo de la cuenta de la meta, en pesos (null si falta la tasa o ya no está). */
  private accountBalance(s: Snapshot, accountId: string | null) {
    if (!accountId) return null;
    return s.accounts.find((a) => a.id === accountId)?.balanceCop ?? null;
  }

  private progressOf(
    g: FinanceGoal,
    s: Snapshot,
    today: DateKey,
  ): { progress: GoalProgress; current: number | null; notes: string[] } {
    const kind = g.kind;
    const notes: string[] = [];
    const base = {
      id: g.id,
      name: g.name,
      kind,
      priority: g.priority,
      startedOn: toDateKey(g.createdAt),
      targetDate: g.targetDate ? toDateKey(g.targetDate) : null,
      monthly: num(g.monthlyContribution),
      accountId: g.accountId,
    };
    let current: number | null;
    let progress: GoalProgress;
    try {
      if (kind === 'DEBT_PAYOFF') {
        const o = this.owed(s, keysOf(g.debtKeys));
        const start = num(g.startAmount) ?? o.total;
        current = roundMoney(Math.max(0, start - o.total));
        if (o.missing.length)
          notes.push(
            `Falta la tasa de cambio de ${o.missing.map((d) => `«${d.name}»`).join(', ')}: no se contó.`,
          );
        progress = goalProgress(
          {
            ...base,
            target: start,
            current,
            start: 0,
            projectedDate: o.end,
          },
          today,
        );
      } else if (kind === 'DEBT_LOAD') {
        current = this.load(s);
        if (current === null) {
          progress = {
            id: g.id,
            pct: '0.00',
            remaining: '0.00',
            monthsLeft: null,
            neededMonthly: null,
            estimatedDate: null,
            status: 'NO_PLAN',
            expectedNow: null,
            deviation: null,
            texts: [
              'Anota tus ingresos fijos (tu salario o tus quincenas) para calcular tu carga financiera.',
            ],
          };
        } else {
          const target = num(g.targetPct) ?? 0;
          const month = firstMonthAtLoad(s.series, target);
          progress = goalProgress(
            {
              ...base,
              target,
              current,
              start: num(g.startPct),
              projectedDate: month ? `${month}-01` : null,
            },
            today,
          );
        }
      } else {
        const fromAccount = g.useAccountBalance
          ? this.accountBalance(s, g.accountId)
          : null;
        if (g.useAccountBalance && fromAccount === null)
          notes.push(
            g.accountId
              ? 'No pude leer el saldo de la cuenta de la meta (falta la tasa de cambio o está archivada): se usa lo que anotaste.'
              : 'La cuenta de la meta ya no existe: se usa lo que anotaste.',
          );
        current = fromAccount ?? num(g.savedAmount) ?? 0;
        progress = goalProgress(
          {
            ...base,
            target: num(g.targetAmount),
            current,
            start: num(g.startAmount),
          },
          today,
        );
      }
    } catch (e) {
      if (!(e instanceof EngineError)) throw e;
      current = null;
      progress = {
        id: g.id,
        pct: '0.00',
        remaining: '0.00',
        monthsLeft: null,
        neededMonthly: null,
        estimatedDate: null,
        status: 'NO_PLAN',
        expectedNow: null,
        deviation: null,
        texts: [e.message],
      };
    }
    return { progress, current, notes };
  }

  private goalOut(
    g: FinanceGoal & { account?: { name: string } | null },
    s: Snapshot,
    today: DateKey,
  ) {
    const { progress, current, notes } = this.progressOf(g, s, today);
    const keys = keysOf(g.debtKeys);
    const names = new Map(s.debts.map((d) => [d.key, d.name]));
    return {
      id: g.id,
      name: g.name,
      kind: g.kind,
      kindName: GOAL_KIND_NAMES[g.kind],
      priority: g.priority,
      targetAmount: num(g.targetAmount),
      savedAmount: num(g.savedAmount) ?? 0,
      startAmount: num(g.startAmount),
      startPct: num(g.startPct),
      targetPct: num(g.targetPct),
      targetDate: g.targetDate ? toDateKey(g.targetDate) : null,
      monthlyContribution: num(g.monthlyContribution),
      accountId: g.accountId,
      accountName: g.account?.name ?? null,
      useAccountBalance: g.useAccountBalance,
      debtKeys: keys,
      debtNames: keys.map((k) => names.get(k) ?? 'Una deuda que ya terminó'),
      note: g.note,
      current,
      achievedAt: g.achievedAt?.toISOString() ?? null,
      archivedAt: g.archivedAt?.toISOString() ?? null,
      createdAt: g.createdAt.toISOString(),
      progress,
      notes,
    };
  }

  /** Tus metas con su avance y los conflictos entre ellas (la plata que piden frente a lo que te sobra al mes). */
  /** Las metas activas con su avance, con un resumen de los meses ya calculado (para los avisos). */
  async activeWith(userId: string, s: Snapshot) {
    const rows = await this.prisma.financeGoal.findMany({
      where: { userId, archivedAt: null },
      include: { account: { select: { name: true } } },
      orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map((g) => this.goalOut(g, s, s.today));
  }

  async list(userId: string) {
    const [rows, s] = await Promise.all([
      this.prisma.financeGoal.findMany({
        where: { userId },
        include: { account: { select: { name: true } } },
        orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
      }),
      this.forecast.snapshot(userId),
    ]);
    const today = s.today;
    const all = rows.map((g) => this.goalOut(g, s, today));
    const active = all.filter((g) => !g.archivedAt);
    const available = s.months[0]?.liquidity ?? null;
    const { conflicts, covered, uncovered } = goalConflicts(
      active.map((g) => ({
        id: g.id,
        name: g.name,
        kind: g.kind,
        priority: g.priority,
        targetDate: g.targetDate,
        monthly: g.monthlyContribution,
        neededMonthly: g.progress.neededMonthly,
        accountId: g.accountId,
        usesAccount: g.useAccountBalance,
        status: g.progress.status,
      })),
      available,
    );
    return {
      today,
      available,
      availableMonth: s.months[0]?.month ?? null,
      goals: active,
      archived: all.filter((g) => g.archivedAt),
      conflicts,
      covered,
      uncovered,
      debts: s.debts
        .filter((d) => d.ownership !== 'THIRD_PARTY')
        .map((d) => ({
          key: d.key,
          name: d.name,
          kind: d.kind,
          balanceCop: d.balanceCop,
        })),
      load: s.months[0]?.load ?? null,
      notes: s.notes,
    };
  }

  private async goalRow(userId: string, id: string) {
    const row = await this.prisma.financeGoal.findFirst({
      where: { id, userId },
    });
    if (!row) throw new NotFoundException('No encontré esa meta.');
    return row;
  }

  /** La cuenta de una meta: tuya y que no sea una tarjeta. */
  private async checkAccount(userId: string, accountId: string | null) {
    if (!accountId) return;
    const acc = await this.prisma.financeAccount.findFirst({
      where: { id: accountId, userId },
    });
    if (!acc) throw new BadRequestException('No encontré esa cuenta.');
    if (isCardAccount(acc))
      throw new BadRequestException(
        'La meta va en una cuenta de plata (ahorros, efectivo…), no en una tarjeta.',
      );
  }

  private checkDebtKeys(s: Snapshot, keys: string[]) {
    const known = new Set(s.debts.map((d) => d.key));
    if (keys.some((k) => !known.has(k)))
      throw new BadRequestException(
        'Una deuda de la meta no está entre tus deudas.',
      );
  }

  /** Revisa lo que pide cada tipo de meta. */
  private checkFields(
    kind: GoalKind,
    v: {
      targetAmount: number | null;
      targetPct: number | null;
      accountId: string | null;
      useAccountBalance: boolean;
    },
  ) {
    if (AMOUNT_KINDS.includes(kind) && !v.targetAmount)
      throw new BadRequestException('Escribe el valor de la meta.');
    if (kind === 'DEBT_LOAD' && !v.targetPct)
      throw new BadRequestException('Escribe la carga que quieres (%).');
    if (v.useAccountBalance && !v.accountId)
      throw new BadRequestException(
        'Elige la cuenta cuyo saldo sigue la meta.',
      );
    if (v.useAccountBalance && !AMOUNT_KINDS.includes(kind))
      throw new BadRequestException(
        'Solo una meta de ahorro, fondo o compra sigue el saldo de una cuenta.',
      );
  }

  async create(userId: string, dto: GoalDto) {
    const count = await this.prisma.financeGoal.count({ where: { userId } });
    if (count >= MAX_GOALS)
      throw new BadRequestException(
        `Puedes tener hasta ${MAX_GOALS} metas: borra o archiva una que ya no uses.`,
      );
    const kind = dto.kind;
    const accountId = dto.accountId ?? null;
    const useAccountBalance = dto.useAccountBalance ?? false;
    checkFutureDate(dto.targetDate);
    this.checkFields(kind, {
      targetAmount: dto.targetAmount ?? null,
      targetPct: dto.targetPct ?? null,
      accountId,
      useAccountBalance,
    });
    await this.checkAccount(userId, accountId);
    const s = await this.forecast.snapshot(userId);
    const keys = kind === 'DEBT_PAYOFF' ? (dto.debtKeys ?? []) : [];
    this.checkDebtKeys(s, keys);

    // Con lo que arranca.
    let startAmount: number | null = null;
    let startPct: number | null = null;
    if (kind === 'DEBT_PAYOFF') {
      const o = this.owed(s, keys);
      if (o.total <= 0)
        throw new BadRequestException(
          keys.length
            ? 'Esas deudas ya están en cero.'
            : 'No tienes deudas para esta meta.',
        );
      startAmount = o.total;
    } else if (kind === 'DEBT_LOAD') {
      startPct = this.load(s);
      if (startPct === null)
        throw new BadRequestException(
          'Anota tus ingresos fijos (tu salario o tus quincenas) para medir tu carga.',
        );
    } else {
      startAmount = useAccountBalance
        ? this.accountBalance(s, accountId)
        : (dto.savedAmount ?? 0);
    }
    const row = await this.prisma.financeGoal.create({
      data: {
        userId,
        name: dto.name.trim(),
        kind,
        targetAmount: AMOUNT_KINDS.includes(kind)
          ? (dto.targetAmount ?? null)
          : null,
        savedAmount: AMOUNT_KINDS.includes(kind) ? (dto.savedAmount ?? 0) : 0,
        startAmount,
        startPct,
        targetPct: kind === 'DEBT_LOAD' ? (dto.targetPct ?? null) : null,
        targetDate: dto.targetDate ? parseDateKey(dto.targetDate) : null,
        priority: dto.priority ?? 3,
        monthlyContribution: AMOUNT_KINDS.includes(kind)
          ? (dto.monthlyContribution ?? null)
          : null,
        accountId,
        useAccountBalance,
        debtKeys: keys.length ? keys : Prisma.DbNull,
        note: dto.note?.trim() || null,
      },
      include: { account: { select: { name: true } } },
    });
    return this.settleAchieved(row, s);
  }

  /** Si la meta ya se logró, guarda cuándo (una sola vez). */
  private async settleAchieved(
    row: FinanceGoal & { account?: { name: string } | null },
    s: Snapshot,
  ) {
    const out = this.goalOut(row, s, s.today);
    const done = out.progress.status === 'DONE';
    if (done === (row.achievedAt !== null)) return out;
    const updated = await this.prisma.financeGoal.update({
      where: { id: row.id },
      data: { achievedAt: done ? new Date() : null },
      include: { account: { select: { name: true } } },
    });
    return this.goalOut(updated, s, s.today);
  }

  async update(userId: string, id: string, dto: UpdateGoalDto) {
    const row = await this.goalRow(userId, id);
    const kind = row.kind;
    // Una meta vieja puede tener su fecha vencida: solo se revisa si la cambias.
    if (
      dto.targetDate !== undefined &&
      dto.targetDate !== (row.targetDate ? toDateKey(row.targetDate) : null)
    )
      checkFutureDate(dto.targetDate);
    const accountId =
      dto.accountId !== undefined ? dto.accountId : row.accountId;
    const useAccountBalance = dto.useAccountBalance ?? row.useAccountBalance;
    this.checkFields(kind, {
      targetAmount:
        dto.targetAmount !== undefined
          ? dto.targetAmount
          : num(row.targetAmount),
      targetPct:
        dto.targetPct !== undefined ? dto.targetPct : num(row.targetPct),
      accountId,
      useAccountBalance,
    });
    if (dto.accountId !== undefined) await this.checkAccount(userId, accountId);
    const s = await this.forecast.snapshot(userId);
    const data: Prisma.FinanceGoalUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name.trim();
    if (dto.targetDate !== undefined)
      data.targetDate = dto.targetDate ? parseDateKey(dto.targetDate) : null;
    if (dto.priority !== undefined) data.priority = dto.priority;
    if (dto.note !== undefined) data.note = dto.note?.trim() || null;
    if (dto.accountId !== undefined)
      data.account = accountId
        ? { connect: { id: accountId } }
        : { disconnect: true };
    if (dto.useAccountBalance !== undefined)
      data.useAccountBalance = useAccountBalance;
    if (AMOUNT_KINDS.includes(kind)) {
      if (dto.targetAmount !== undefined) data.targetAmount = dto.targetAmount;
      if (dto.savedAmount !== undefined) data.savedAmount = dto.savedAmount;
      if (dto.monthlyContribution !== undefined)
        data.monthlyContribution = dto.monthlyContribution;
    }
    if (kind === 'DEBT_LOAD' && dto.targetPct !== undefined)
      data.targetPct = dto.targetPct;
    if (kind === 'DEBT_PAYOFF' && dto.debtKeys !== undefined) {
      const keys = dto.debtKeys ?? [];
      this.checkDebtKeys(s, keys);
      const before = keysOf(row.debtKeys);
      const same =
        before.length === keys.length && before.every((k) => keys.includes(k));
      if (!same) {
        // Otras deudas: la meta vuelve a medir desde lo que se debe hoy de ellas.
        const o = this.owed(s, keys);
        if (o.total <= 0)
          throw new BadRequestException(
            keys.length
              ? 'Esas deudas ya están en cero.'
              : 'No tienes deudas para esta meta.',
          );
        data.debtKeys = keys.length ? keys : Prisma.DbNull;
        data.startAmount = o.total;
      }
    }
    const updated = await this.prisma.financeGoal.update({
      where: { id },
      data,
      include: { account: { select: { name: true } } },
    });
    return this.settleAchieved(updated, s);
  }

  async archive(userId: string, id: string) {
    await this.goalRow(userId, id);
    await this.prisma.financeGoal.update({
      where: { id },
      data: { archivedAt: new Date() },
    });
    return { ok: true };
  }

  async restore(userId: string, id: string) {
    await this.goalRow(userId, id);
    await this.prisma.financeGoal.update({
      where: { id },
      data: { archivedAt: null },
    });
    return { ok: true };
  }

  /** Borra la meta (solo la meta: tus cuentas y deudas no cambian). */
  async remove(userId: string, id: string) {
    await this.goalRow(userId, id);
    await this.prisma.financeGoal.delete({ where: { id } });
    return { ok: true };
  }
}
