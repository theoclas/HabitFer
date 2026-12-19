import { existsSync, readFileSync } from 'node:fs';
import {
  buildSchedule,
  fxScenarios,
  monthBudget,
  projectDebt,
  projectPlans,
  type BudgetLine,
  type DebtSpec,
  checkDeclaredDebt,
  compareExtraPayment,
  dec,
  estimateRemainingPeriods,
  solveLoan,
  type DateKey,
  type DebtCheckInput,
  type LoanSpec,
  type SolveInput,
} from './index';

/**
 * Casos reales de la persona. Viven en un archivo privado, fuera de git (variable FERFINANCE_REAL_CASES):
 * el repositorio es público y no guarda ninguna de esas cifras. Sin la variable, esta prueba se salta.
 *
 *   FERFINANCE_REAL_CASES=/ruta/privada/casos-reales.json npx jest src/fernance/engine
 */
const file = process.env.FERFINANCE_REAL_CASES;
const enabled = !!file && existsSync(file);

interface Expectation {
  ruta: string;
  igual?: unknown;
  cerca?: string;
  tolerancia?: string;
  entre?: [string, string];
  menorQue?: string | number;
  mayorQue?: string | number;
}

interface RealCase {
  id: string;
  tipo:
    | 'debtCheck'
    | 'remaining'
    | 'solve'
    | 'schedule'
    | 'extra'
    | 'plan'
    | 'plans'
    | 'fx'
    | 'budget'
    | 'pendiente';
  entrada?: Record<string, unknown>;
  espera?: Expectation[];
}

function get(obj: unknown, path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>(
      (o, k) =>
        o === null || o === undefined
          ? undefined
          : (o as Record<string, unknown>)[k],
      obj,
    );
}

function run(c: RealCase): unknown {
  const input = c.entrada ?? {};
  switch (c.tipo) {
    case 'debtCheck':
      return checkDeclaredDebt(input as unknown as DebtCheckInput);
    case 'remaining':
      return estimateRemainingPeriods(
        input as unknown as Parameters<typeof estimateRemainingPeriods>[0],
      );
    case 'solve':
      return solveLoan(input as unknown as SolveInput);
    case 'schedule':
      return buildSchedule(input as unknown as LoanSpec);
    case 'extra':
      return compareExtraPayment(
        input.loan as LoanSpec,
        input.date as DateKey,
        input.amount as string,
      );
    case 'plan':
      return projectDebt(input as unknown as DebtSpec);
    case 'plans':
      return projectPlans(input.debts as DebtSpec[]);
    case 'fx':
      return fxScenarios(input as unknown as Parameters<typeof fxScenarios>[0]);
    case 'budget':
      return monthBudget(input.lines as BudgetLine[], input.month as string);
    default:
      return undefined;
  }
}

function check(value: unknown, e: Expectation): boolean {
  if ('igual' in e) return JSON.stringify(value) === JSON.stringify(e.igual);
  if (value === null || value === undefined) return false;
  const v = dec(value as string);
  if (e.cerca !== undefined)
    return v
      .minus(e.cerca)
      .abs()
      .lte(e.tolerancia ?? '0.01');
  if (e.entre) return v.gte(e.entre[0]) && v.lte(e.entre[1]);
  if (e.menorQue !== undefined) return v.lt(e.menorQue);
  if (e.mayorQue !== undefined) return v.gt(e.mayorQue);
  return false;
}

(enabled ? describe : describe.skip)(
  'motor: casos reales (archivo privado)',
  () => {
    it('cada caso da lo esperado', () => {
      const data = JSON.parse(readFileSync(file!, 'utf8')) as {
        casos: RealCase[];
      };
      const failures: string[] = [];
      let checked = 0;
      for (const c of data.casos) {
        if (c.tipo === 'pendiente') continue;
        let out: unknown;
        try {
          out = run(c);
        } catch (err) {
          failures.push(`${c.id}: ${(err as Error).message}`);
          continue;
        }
        for (const e of c.espera ?? []) {
          checked++;
          const value = get(out, e.ruta);
          if (!check(value, e))
            failures.push(`${c.id}: ${e.ruta} = ${JSON.stringify(value)}`);
        }
      }
      expect(failures).toEqual([]);
      expect(checked).toBeGreaterThan(0);
    });
  },
);
