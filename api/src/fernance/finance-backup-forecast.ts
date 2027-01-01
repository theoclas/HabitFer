import { FinanceAccountKind, Prisma } from '@prisma/client';
import { parseDateKey, toDateKey } from '../common/date.utils';
import { cleanText, normTitle, validDateKey } from '../export/export.utils';
import { PrismaService } from '../prisma/prisma.service';
import {
  checkChange,
  checkLoadRanges,
  GOAL_KINDS,
  SCENARIO_CHANGE_KINDS,
  STRATEGY_METHODS,
  type ScenarioChange,
} from './engine';
import {
  changeJson,
  MAX_SCENARIOS,
  parseChanges,
  parseStrategy,
} from './fernance-forecast.service';
import { MAX_GOALS } from './fernance-goals.service';
import {
  MAX_PURCHASES,
  parseInputs,
  purchaseFromBackup,
} from './fernance-purchases.service';
import {
  instant,
  intIn,
  isObj,
  list,
  MAX_DATE,
  money,
  moneyOrZero,
  num,
  type Obj,
} from './finance-backup.utils';

/**
 * Respaldo v7 (fase 5): las compras guardadas de «¿Puedo permitirme esta compra?» y los días y la hora de los avisos.
 * Por seguridad, al importar los avisos por notificación, correo y WhatsApp quedan apagados (y sin cifras): los prendes
 * tú en «Cómo te aviso», así un archivo nunca manda tu información a otro lado sin que lo escojas.
 *
 * Respaldo v6: lo de la fase 4 de FerFinance. Los ajustes de planear (rangos de la carga, valores del mes y la
 * estrategia), los escenarios guardados y las metas. Importar suma lo que falta y nunca cambia lo que ya existe: si ya
 * tienes ajustes, se quedan los tuyos; un escenario o una meta con el mismo nombre no se repite.
 */

export type ForecastImportReport = {
  planningSettings: number;
  scenarios: number;
  goals: number;
  purchases: number;
};

const date = (v: unknown) => validDateKey(v, MAX_DATE);
const pct = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= 1 && v <= 100
    ? Math.round(v * 100) / 100
    : null;
/** Un número entre 0 y un máximo, con los decimales de su columna. */
const between = (v: unknown, max: number, decimals: number): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max
    ? Number(v.toFixed(decimals))
    : null;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const timeOf = (v: unknown): string | null =>
  typeof v === 'string' && TIME.test(v) ? v : null;
const keysOf = (json: unknown): string[] =>
  Array.isArray(json)
    ? json.filter((k): k is string => typeof k === 'string')
    : [];

export async function exportForecast(prisma: PrismaService, userId: string) {
  const [settings, scenarios, goals, purchases] = await Promise.all([
    prisma.financePlanningSettings.findUnique({ where: { userId } }),
    prisma.financeScenario.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.financeGoal.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.financePurchase.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
    }),
  ]);
  return {
    planningSettings: settings
      ? {
          loadLow: num(settings.loadLow),
          loadModerate: num(settings.loadModerate),
          loadHigh: num(settings.loadHigh),
          cardAlertPct: num(settings.cardAlertPct),
          capacityLimitPct: num(settings.capacityLimitPct),
          effortAlertPct: num(settings.effortAlertPct),
          minFreePct: num(settings.minFreePct),
          minCoverageMonths: num(settings.minCoverageMonths),
          variableMonthly: num(settings.variableMonthly),
          essentialMonthly: num(settings.essentialMonthly),
          familyMonthly: num(settings.familyMonthly),
          minSavingsMonthly: num(settings.minSavingsMonthly),
          reserveMonthly: num(settings.reserveMonthly),
          strategy: parseStrategy(settings.strategy),
          alerts: {
            push: settings.alertsPush,
            email: settings.alertsEmail,
            whatsapp: settings.alertsWhatsapp,
            detail: settings.alertsDetail,
            insist: settings.alertsInsist,
            daysBefore: settings.alertsDaysBefore,
            time: settings.alertsTime,
          },
        }
      : null,
    scenarios: scenarios.map((s) => ({
      name: s.name,
      note: s.note,
      horizonMonths: s.horizonMonths,
      changes: parseChanges(s.changes),
      strategy: parseStrategy(s.strategy),
      createdAt: s.createdAt.toISOString(),
    })),
    goals: goals.map((g) => ({
      name: g.name,
      kind: g.kind,
      targetAmount: num(g.targetAmount),
      savedAmount: num(g.savedAmount),
      startAmount: num(g.startAmount),
      startPct: num(g.startPct),
      targetPct: num(g.targetPct),
      targetDate: g.targetDate ? toDateKey(g.targetDate) : null,
      priority: g.priority,
      monthlyContribution: num(g.monthlyContribution),
      accountId: g.accountId,
      useAccountBalance: g.useAccountBalance,
      debtKeys: keysOf(g.debtKeys),
      note: g.note,
      achievedAt: g.achievedAt?.toISOString() ?? null,
      archivedAt: g.archivedAt?.toISOString() ?? null,
    })),
    purchases: purchases.map((p) => ({
      name: p.name,
      inputs: parseInputs(p.inputs),
      createdAt: p.createdAt.toISOString(),
    })),
  };
}

type Maps = {
  accountMap: Map<string, string>;
  creditMap: Map<string, string>;
};

/** Una deuda del respaldo con su id nuevo: «credit:<id>» o «card:<id>»; null si no llegó. */
function mapDebtKey(key: unknown, maps: Maps): string | null {
  if (typeof key !== 'string') return null;
  const m = /^(credit|card):(.+)$/.exec(key);
  if (!m) return null;
  const id =
    m[1] === 'credit' ? maps.creditMap.get(m[2]) : maps.accountMap.get(m[2]);
  return id ? `${m[1]}:${id}` : null;
}

/** La estrategia del respaldo, revisada (con el orden propio ya con los ids nuevos). */
function strategyFrom(v: unknown, maps: Maps): Prisma.InputJsonValue | null {
  const s = parseStrategy(v);
  if (!s || !STRATEGY_METHODS.includes(s.method)) return null;
  return {
    method: s.method,
    extraMonthly: moneyOrZero(s.extraMonthly) ?? 0,
    rollover: s.rollover,
    customOrder: s.customOrder
      .map((k) => mapDebtKey(k, maps))
      .filter((k): k is string => k !== null),
    weights: s.weights ? { ...s.weights } : null,
  };
}

export async function importForecast(
  prisma: PrismaService,
  userId: string,
  body: Obj,
  maps: Maps,
  report: ForecastImportReport,
) {
  await importSettings(prisma, userId, body.planningSettings, maps, report);
  await importScenarios(prisma, userId, body.scenarios, maps, report);
  await importGoals(prisma, userId, body.goals, maps, report);
  await importPurchases(prisma, userId, body.purchases, report);
}

async function importSettings(
  prisma: PrismaService,
  userId: string,
  value: unknown,
  maps: Maps,
  report: ForecastImportReport,
) {
  if (!isObj(value)) return;
  const mine = await prisma.financePlanningSettings.findUnique({
    where: { userId },
  });
  if (mine) return;
  const ranges = {
    low: pct(value.loadLow) ?? 20,
    moderate: pct(value.loadModerate) ?? 30,
    high: pct(value.loadHigh) ?? 40,
  };
  try {
    checkLoadRanges(ranges);
  } catch {
    ranges.low = 20;
    ranges.moderate = 30;
    ranges.high = 40;
  }
  const strategy = strategyFrom(value.strategy, maps);
  const alerts = isObj(value.alerts) ? value.alerts : {};
  await prisma.financePlanningSettings.create({
    data: {
      userId,
      loadLow: ranges.low,
      loadModerate: ranges.moderate,
      loadHigh: ranges.high,
      cardAlertPct: pct(value.cardAlertPct) ?? 80,
      capacityLimitPct: pct(value.capacityLimitPct) ?? 35,
      effortAlertPct: pct(value.effortAlertPct) ?? 50,
      minFreePct: between(value.minFreePct, 100, 2) ?? 10,
      minCoverageMonths: between(value.minCoverageMonths, 12, 1) ?? 3,
      variableMonthly: moneyOrZero(value.variableMonthly),
      essentialMonthly: moneyOrZero(value.essentialMonthly),
      familyMonthly: moneyOrZero(value.familyMonthly),
      minSavingsMonthly: moneyOrZero(value.minSavingsMonthly),
      reserveMonthly: moneyOrZero(value.reserveMonthly),
      strategy: strategy ?? Prisma.DbNull,
      // Los canales y las cifras quedan apagados (ver arriba); solo vuelven los días, la hora y si quiere que le insistan.
      alertsInsist: alerts.insist === true,
      alertsDaysBefore: intIn(alerts.daysBefore, 1, 30) ?? 5,
      alertsTime: timeOf(alerts.time) ?? '08:00',
    },
  });
  report.planningSettings++;
}

/** Las compras guardadas: las que pasan la misma revisión de cuando se escriben; el mismo nombre no se repite. */
async function importPurchases(
  prisma: PrismaService,
  userId: string,
  value: unknown,
  report: ForecastImportReport,
) {
  const rows = list(value).filter(isObj);
  if (!rows.length) return;
  const mine = await prisma.financePurchase.findMany({
    where: { userId },
    select: { name: true },
  });
  const names = new Set(mine.map((p) => normTitle(p.name)));
  let count = mine.length;
  for (const r of rows) {
    if (count >= MAX_PURCHASES) break;
    const name = cleanText(r.name, 80);
    if (!name || names.has(normTitle(name))) continue;
    const inputs = purchaseFromBackup(name, r.inputs);
    if (!inputs) continue;
    await prisma.financePurchase.create({
      data: {
        userId,
        name,
        inputs,
        createdAt: instant(r.createdAt) ?? undefined,
      },
    });
    names.add(normTitle(name));
    count++;
    report.purchases++;
  }
}

/** Los cambios de un escenario del respaldo: los que se pueden revisar y cuyas deudas llegaron. */
function changesFrom(v: unknown, maps: Maps) {
  const out: ReturnType<typeof changeJson>[] = [];
  for (const raw of list(v).filter(isObj).slice(0, 30)) {
    const kind = SCENARIO_CHANGE_KINDS.find((k) => k === raw.kind);
    const d = date(raw.date);
    if (!kind || !d) continue;
    const debtKey =
      raw.debtKey === null || raw.debtKey === undefined
        ? null
        : mapDebtKey(raw.debtKey, maps);
    if (raw.debtKey && !debtKey) continue;
    const ea =
      typeof raw.eaRate === 'number' &&
      Number.isFinite(raw.eaRate) &&
      raw.eaRate >= 0 &&
      raw.eaRate <= 1000
        ? raw.eaRate
        : null;
    const c = {
      kind,
      debtKey,
      amount: money(raw.amount),
      date: d,
      endDate: date(raw.endDate),
      eaRate: ea,
      termMonths: intIn(raw.termMonths, 1, 600),
      name: cleanText(raw.name, 80),
    };
    const forEngine: ScenarioChange = {
      ...c,
      eaRate: ea === null ? null : String(ea / 100),
    };
    try {
      checkChange(forEngine, 0);
    } catch {
      continue;
    }
    out.push(changeJson(c));
  }
  return out;
}

async function importScenarios(
  prisma: PrismaService,
  userId: string,
  value: unknown,
  maps: Maps,
  report: ForecastImportReport,
) {
  const rows = list(value).filter(isObj);
  if (!rows.length) return;
  const mine = await prisma.financeScenario.findMany({
    where: { userId },
    select: { name: true },
  });
  const names = new Set(mine.map((s) => normTitle(s.name)));
  let count = mine.length;
  for (const r of rows) {
    if (count >= MAX_SCENARIOS) break;
    const name = cleanText(r.name, 80);
    if (!name || names.has(normTitle(name))) continue;
    const changes = changesFrom(r.changes, maps);
    if (!changes.length) continue;
    const horizon = intIn(r.horizonMonths, 1, 36);
    const strategy = strategyFrom(r.strategy, maps);
    await prisma.financeScenario.create({
      data: {
        userId,
        name,
        note: cleanText(r.note, 300),
        horizonMonths:
          horizon && [1, 3, 6, 12, 24, 36].includes(horizon) ? horizon : 12,
        changes,
        strategy: strategy ?? Prisma.DbNull,
        createdAt: instant(r.createdAt) ?? undefined,
      },
    });
    names.add(normTitle(name));
    count++;
    report.scenarios++;
  }
}

async function importGoals(
  prisma: PrismaService,
  userId: string,
  value: unknown,
  maps: Maps,
  report: ForecastImportReport,
) {
  const rows = list(value).filter(isObj);
  if (!rows.length) return;
  const [mine, accounts] = await Promise.all([
    prisma.financeGoal.findMany({
      where: { userId },
      select: { name: true, kind: true },
    }),
    prisma.financeAccount.findMany({
      where: { userId },
      select: { id: true, kind: true },
    }),
  ]);
  const kindOf = new Map(accounts.map((a) => [a.id, a.kind]));
  const seen = new Set(mine.map((g) => `${g.kind}|${normTitle(g.name)}`));
  let count = mine.length;
  for (const r of rows) {
    if (count >= MAX_GOALS) break;
    const name = cleanText(r.name, 80);
    const kind = GOAL_KINDS.find((k) => k === r.kind);
    if (!name || !kind) continue;
    const key = `${kind}|${normTitle(name)}`;
    if (seen.has(key)) continue;
    const amountKind = [
      'SAVINGS',
      'EMERGENCY_FUND',
      'PURCHASE',
      'OTHER',
    ].includes(kind);
    const targetAmount = money(r.targetAmount);
    const targetPct = pct(r.targetPct);
    if (amountKind && !targetAmount) continue;
    if (kind === 'DEBT_LOAD' && !targetPct) continue;
    const mappedAccount =
      typeof r.accountId === 'string'
        ? (maps.accountMap.get(r.accountId) ?? null)
        : null;
    // La cuenta de una meta es de plata: una tarjeta no.
    const accountId =
      mappedAccount &&
      kindOf.get(mappedAccount) !== FinanceAccountKind.CREDIT_CARD
        ? mappedAccount
        : null;
    const debtKeys =
      kind === 'DEBT_PAYOFF'
        ? keysOf(r.debtKeys)
            .map((k) => mapDebtKey(k, maps))
            .filter((k): k is string => k !== null)
        : [];
    // Si las deudas de la meta no llegaron, no se inventa con cuáles medirla.
    if (kind === 'DEBT_PAYOFF' && keysOf(r.debtKeys).length && !debtKeys.length)
      continue;
    const useAccountBalance =
      amountKind && r.useAccountBalance === true && accountId !== null;
    const targetDate = date(r.targetDate);
    await prisma.financeGoal.create({
      data: {
        userId,
        name,
        kind,
        targetAmount: amountKind ? targetAmount : null,
        savedAmount: amountKind ? (moneyOrZero(r.savedAmount) ?? 0) : 0,
        startAmount: moneyOrZero(r.startAmount),
        startPct: kind === 'DEBT_LOAD' ? pct(r.startPct) : null,
        targetPct: kind === 'DEBT_LOAD' ? targetPct : null,
        targetDate: targetDate ? parseDateKey(targetDate) : null,
        priority: intIn(r.priority, 1, 5) ?? 3,
        monthlyContribution: amountKind ? money(r.monthlyContribution) : null,
        accountId,
        useAccountBalance,
        debtKeys: debtKeys.length ? debtKeys : Prisma.DbNull,
        note: cleanText(r.note, 300),
        achievedAt: instant(r.achievedAt),
        archivedAt: instant(r.archivedAt),
      },
    });
    seen.add(key);
    count++;
    report.goals++;
  }
}
