import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { CreditPaymentStatus, InstallmentStatus, Prisma } from '@prisma/client';
import { dec, planCorrection, reconcile } from './engine';
import {
  creditPosition,
  FernanceCreditFinanceService,
  paymentContext,
} from './fernance-credit-finance.service';
import { serializeCredit } from './fernance-credits.service';
import { FernanceForecastService } from './fernance-forecast.service';
import { FernanceFxService } from './fernance-fx.service';
import { FernancePlansService } from './fernance-plans.service';
import {
  correctedTerms,
  loanHistoryOf,
  scheduleFromSaved,
  storedStateOf,
} from './fernance-reconcile.utils';

/**
 * Los créditos de la persona, de verdad: una copia de solo lectura que vive en su carpeta privada, fuera de git (el
 * repositorio es público y no guarda ninguna de esas cifras). La prueba lee `creditos-reales.json`, junto al archivo de
 * FERFINANCE_REAL_CASES, arma con esas filas el resumen de Créditos, «Tu camino», el compromiso de cada mes, el
 * deslizador «¿qué pasa si pagas más?» y las estrategias con el código de hoy, y compara con lo que se calculó a mano
 * (`esperado`). Sin la variable o sin el archivo, se salta.
 *
 *   FERFINANCE_REAL_CASES=/ruta/privada/casos-reales.json npx jest src/fernance/fernance-real-credits
 *
 * Con FERFINANCE_REAL_PRINT=1 además muestra las cifras calculadas (solo en tu consola).
 */
const cases = process.env.FERFINANCE_REAL_CASES;
const file = cases ? join(dirname(cases), 'creditos-reales.json') : null;
const enabled = !!file && existsSync(file);

interface Expectation {
  ruta: string;
  igual?: unknown;
  cerca?: string;
  tolerancia?: string;
}

type Row = Record<string, unknown>;

interface Copy {
  hoy: string;
  meses?: string[];
  esperado?: Expectation[];
  Credit: Row[];
  CreditTerms: Row[];
  CreditCharge: Row[];
  CreditInstallment: Row[];
  CreditPayment: Row[];
  CreditPaymentAllocation: Row[];
  FinanceAccount: Row[];
}

/** Las marcas de tipo de la copia: {"$d": "1.5"} es un decimal y {"$t": "2026-12-20T00:00:00.000Z"} una fecha. */
function revive(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(revive);
  if (value && typeof value === 'object') {
    const o = value as Row;
    if (typeof o.$d === 'string') return new Prisma.Decimal(o.$d);
    if (typeof o.$t === 'string') return new Date(o.$t);
    return Object.fromEntries(
      Object.entries(o).map(([k, v]) => [k, revive(v)]),
    );
  }
  return value;
}

/** Las columnas de las correcciones con el banco: una copia de antes no las trae. */
const NOT_CORRECTED = {
  dueDay: null,
  principalPart: null,
  firstInstallment: null,
  referencePrincipal: null,
  accruedSince: null,
  balanceDate: null,
  arrears: null,
  undoneAt: null,
};

const time = (v: unknown) => (v instanceof Date ? v.getTime() : 0);

/** Cada crédito como lo trae Prisma con CREDIT_INCLUDE (y la cuenta con su moneda, como lo pide Planear). */
function creditRows(copy: Copy) {
  const accounts = new Map(copy.FinanceAccount.map((a) => [a.id, a]));
  return copy.Credit.map((c) => {
    const id = c.id;
    const account = accounts.get(c.accountId) ?? {
      id: c.accountId,
      name: 'Cuenta',
      color: null,
      archivedAt: null,
      currency: 'COP',
    };
    return {
      ...c,
      account,
      terms: copy.CreditTerms.filter(
        (t) => t.creditId === id && t.supersededAt === null,
      )
        .sort((a, b) => (b.version as number) - (a.version as number))
        .slice(0, 1)
        .map((t) => ({ ...NOT_CORRECTED, ...t })),
      charges: copy.CreditCharge.filter(
        (ch) => ch.creditId === id && ch.archivedAt === null,
      ).sort((a, b) => time(a.createdAt) - time(b.createdAt)),
      installments: copy.CreditInstallment.filter(
        (i) =>
          i.creditId === id &&
          (i.supersededCause === null ||
            i.status !== InstallmentStatus.SKIPPED),
      ).sort(
        (a, b) =>
          time(a.dueDate) - time(b.dueDate) ||
          ((a.seq as number) ?? 0) - ((b.seq as number) ?? 0),
      ),
      payments: copy.CreditPayment.filter(
        (p) => p.creditId === id && p.status === CreditPaymentStatus.ACTIVE,
      )
        .sort((a, b) => time(a.createdAt) - time(b.createdAt))
        .map((p) => ({
          ...p,
          allocations: copy.CreditPaymentAllocation.filter(
            (a) => a.paymentId === p.id,
          ),
        })),
    };
  });
}

function services(rows: Row[]) {
  const prisma = {
    credit: {
      findMany: ({ where }: { where?: { status?: string } }) =>
        Promise.resolve(
          rows.filter((r) => !where?.status || r.status === where.status),
        ),
    },
    // Sin tarjetas de crédito como cuenta ni planes de pago: los créditos traen todo.
    financeAccount: { findMany: () => Promise.resolve([]) },
    financePaymentPlan: { findMany: () => Promise.resolve([]) },
  };
  const fx = {
    converter: () =>
      Promise.resolve({ reference: () => null, latestToBase: () => null }),
  };
  const plans = new FernancePlansService(
    prisma as never,
    { build: () => Promise.resolve([]) } as never,
    {} as never,
    fx as never,
  );
  const finance = new FernanceCreditFinanceService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
  );
  // El deslizador y las estrategias: sin ajustes guardados ni tasas de cambio (los créditos van en pesos).
  const rates = new FernanceFxService({} as never);
  jest.spyOn(rates, 'rows').mockResolvedValue([]);
  const forecast = new FernanceForecastService(
    {
      financePlanningSettings: { findUnique: () => Promise.resolve(null) },
    } as never,
    {} as never,
    rates,
    {} as never,
    plans,
    finance,
  );
  return { plans, finance, forecast };
}

function get(obj: unknown, path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>(
      (o, k) => (o === null || o === undefined ? undefined : (o as Row)[k]),
      obj,
    );
}

function check(value: unknown, e: Expectation): boolean {
  if ('igual' in e) return JSON.stringify(value) === JSON.stringify(e.igual);
  if (value === null || value === undefined || e.cerca === undefined)
    return false;
  return dec(value as string)
    .minus(e.cerca)
    .abs()
    .lte(e.tolerancia ?? '0.01');
}

(enabled ? describe : describe.skip)(
  'créditos reales (copia privada de solo lectura)',
  () => {
    // Se lee aquí y no al armar la lista de pruebas: sin la copia, Jest igual recorre este bloque para saltarlo.
    let copy: Copy;
    beforeAll(() => {
      copy = revive(JSON.parse(readFileSync(file!, 'utf8'))) as Copy;
    });

    beforeEach(() => {
      const [y, m, d] = copy.hoy.split('-').map(Number);
      jest.useFakeTimers({ now: new Date(y, m - 1, d, 12, 0, 0) });
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    async function compute() {
      const rows = creditRows(copy);
      const userId = copy.Credit[0].userId as string;
      const { plans, finance, forecast } = services(rows);
      const inputs = await plans.pathInputs(userId);
      const overview = await finance.overview(userId, inputs ?? undefined);
      const months = copy.meses ?? [];
      const compromiso: Row = {};
      for (const month of months) {
        const c = await plans.commitment(userId, month);
        compromiso[month] = {
          totales: c.totals,
          lineas: Object.fromEntries(c.lines.map((l) => [l.name, l])),
        };
      }
      const path = await forecast.path(userId);
      return {
        resumen: overview,
        creditos: Object.fromEntries(
          rows.map((r) => {
            const c = serializeCredit(r as never, copy.hoy);
            return [c.name, c];
          }),
        ),
        deuda: Object.fromEntries(
          (overview.debt?.credits ?? []).map((c) => [c.name, c.position]),
        ),
        compromiso,
        deslizador: path,
        // Lo que pide al mes cada deuda en el deslizador y las estrategias, por nombre.
        pagoAlMes: Object.fromEntries(
          path.debts.map((d) => [d.name, d.obligation]),
        ),
        estrategias: await forecast.strategies(userId, {}),
      };
    }

    it('la deuda de hoy más lo que falta de costo da el total proyectado, crédito por crédito y en total', async () => {
      const out = await compute();
      const debt = out.resumen.debt;
      expect(debt).not.toBeNull();
      const gaps: string[] = [];
      for (const c of debt!.credits) {
        const p = c.position;
        if (!p || p.pendingCost === null) continue;
        const gap = dec(p.currentDebt)
          .plus(p.pendingCost)
          .minus(p.projectedTotal);
        if (gap.abs().gt('0.01')) gaps.push(`${c.name}: ${gap.toFixed(2)}`);
      }
      const all = debt!.all!;
      const total = dec(all.currentDebt)
        .plus(all.pendingCost)
        .minus(all.projectedTotal);
      if (total.abs().gt('0.05')) gaps.push(`total: ${total.toFixed(2)}`);
      expect(gaps).toEqual([]);
    });

    it('«Conciliar con el banco»: la columna de FerFinance es la deuda de hoy, y lo corregido se guarda tal como se ve', () => {
      const problems: string[] = [];
      let compared = 0;
      let corrected = 0;
      for (const row of creditRows(copy)) {
        const credit = row as unknown as Parameters<typeof paymentContext>[0];
        if (credit.status !== 'ACTIVE' || credit.mode !== 'FINANCIAL') continue;
        const ctx = paymentContext(credit);
        const history = loanHistoryOf(credit, ctx);
        const state = storedStateOf(ctx, history, copy.hoy);
        const position = creditPosition(credit, copy.hoy);
        const compare = (
          statement: Parameters<typeof reconcile>[0]['statement'],
        ) => reconcile({ statement, history, state });
        const ours = Object.fromEntries(
          compare({ date: copy.hoy, total: 1 }).rows.map((r) => [
            r.concept,
            r.ours ?? '0',
          ]),
        );
        compared++;
        if (!dec(ours.TOTAL).eq(position.currentDebt))
          problems.push(`${credit.name}: la deuda no es la misma`);
        const same = {
          date: copy.hoy,
          principal: ours.PRINCIPAL,
          interest: ours.INTEREST,
          lateInterest: ours.LATE_INTEREST,
          insurance: ours.INSURANCE,
          fees: ours.FEES,
          total: ours.TOTAL,
        };
        if (compare(same).status !== 'MATCH')
          problems.push(`${credit.name}: lo mismo no cuadra`);
        const statement = {
          ...same,
          principal: dec(ours.PRINCIPAL).plus('1234.56').toFixed(2),
          total: dec(ours.TOTAL).plus('1234.56').toFixed(2),
        };
        try {
          const plan = planCorrection({ statement, history, state });
          const { terms, charges } = correctedTerms(plan, ctx.terms, null);
          const saved = scheduleFromSaved(
            terms,
            charges,
            credit.originalPrincipal?.toString() ?? null,
          );
          corrected++;
          if (JSON.stringify(saved.rows) !== JSON.stringify(plan.schedule.rows))
            problems.push(`${credit.name}: la tabla guardada cambia`);
          if (!dec(plan.after.currentDebt).eq(statement.total))
            problems.push(`${credit.name}: no queda con el saldo del banco`);
        } catch (e) {
          // Una cuota pagada en parte pide la fecha de la próxima cuota: es lo que se espera.
          if (!/pagada en parte/.test((e as Error).message))
            problems.push(`${credit.name}: ${(e as Error).message}`);
        }
      }
      expect(problems).toEqual([]);
      expect(compared).toBeGreaterThan(0);
      expect(corrected).toBeGreaterThan(0);
    });

    it('cada cifra da lo que se calculó a mano', async () => {
      const out = await compute();
      if (process.env.FERFINANCE_REAL_PRINT === '1')
        console.log(JSON.stringify(out, null, 1));
      const failures: string[] = [];
      for (const e of copy.esperado ?? []) {
        const value = get(out, e.ruta);
        if (!check(value, e))
          failures.push(`${e.ruta} = ${JSON.stringify(value)}`);
      }
      expect(failures).toEqual([]);
    });
  },
);
