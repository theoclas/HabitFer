import { annuityPayment } from './annuity';
import { daysBetween, type DateKey } from './dates';
import { D, ONE, ZERO, type Dec } from './decimal';
import { EngineError } from './errors';

/** Tolerancia de las tasas: 1e-12 (una milmillonésima de punto porcentual). */
export const RATE_TOLERANCE = new D('1e-12');
export const MAX_ITERATIONS = 200;

export interface RootResult {
  root: Dec;
  iterations: number;
  method: 'brent' | 'bisection';
}

const TINY = new D('1e-36');

function sameSign(a: Dec, b: Dec): boolean {
  return (
    (a.isNegative() && b.isNegative()) || (a.isPositive() && b.isPositive())
  );
}

/** Método de Brent (como en Numerical Recipes), con aritmética decimal. Devuelve null si no converge. */
export function brent(
  f: (x: Dec) => Dec,
  lo: Dec,
  hi: Dec,
  tol: Dec = RATE_TOLERANCE,
  maxIter = MAX_ITERATIONS,
): RootResult | null {
  let a = lo;
  let b = hi;
  let fa = f(a);
  let fb = f(b);
  if (fa.isZero()) return { root: a, iterations: 0, method: 'brent' };
  if (fb.isZero()) return { root: b, iterations: 0, method: 'brent' };
  if (sameSign(fa, fb)) return null;
  let c = b;
  let fc = fb;
  let d = b.minus(a);
  let e = d;
  for (let iter = 1; iter <= maxIter; iter++) {
    if (sameSign(fb, fc)) {
      c = a;
      fc = fa;
      d = b.minus(a);
      e = d;
    }
    if (fc.abs().lt(fb.abs())) {
      a = b;
      b = c;
      c = a;
      fa = fb;
      fb = fc;
      fc = fa;
    }
    const tol1 = TINY.times(2).times(b.abs()).plus(tol.div(2));
    const xm = c.minus(b).div(2);
    if (xm.abs().lte(tol1) || fb.isZero())
      return { root: b, iterations: iter, method: 'brent' };
    if (e.abs().gte(tol1) && fa.abs().gt(fb.abs())) {
      const s = fb.div(fa);
      let p: Dec;
      let q: Dec;
      if (a.eq(c)) {
        p = xm.times(2).times(s);
        q = ONE.minus(s);
      } else {
        const qq = fa.div(fc);
        const r = fb.div(fc);
        p = s.times(
          xm
            .times(2)
            .times(qq)
            .times(qq.minus(r))
            .minus(b.minus(a).times(r.minus(ONE))),
        );
        q = qq.minus(ONE).times(r.minus(ONE)).times(s.minus(ONE));
      }
      if (p.isPositive()) q = q.neg();
      p = p.abs();
      const min1 = xm.times(3).times(q).minus(tol1.times(q).abs());
      const min2 = e.times(q).abs();
      if (p.times(2).lt(min1.lt(min2) ? min1 : min2)) {
        e = d;
        d = p.div(q);
      } else {
        d = xm;
        e = d;
      }
    } else {
      d = xm;
      e = d;
    }
    a = b;
    fa = fb;
    if (d.abs().gt(tol1)) b = b.plus(d);
    else b = b.plus(xm.isNegative() ? tol1.neg() : tol1);
    fb = f(b);
  }
  return null;
}

/** Bisección: más lenta, pero siempre converge si hay cambio de signo. */
export function bisection(
  f: (x: Dec) => Dec,
  lo: Dec,
  hi: Dec,
  tol: Dec = RATE_TOLERANCE,
  maxIter = MAX_ITERATIONS,
): RootResult | null {
  let a = lo;
  let b = hi;
  let fa = f(a);
  const fb = f(b);
  if (fa.isZero()) return { root: a, iterations: 0, method: 'bisection' };
  if (fb.isZero()) return { root: b, iterations: 0, method: 'bisection' };
  if (sameSign(fa, fb)) return null;
  for (let iter = 1; iter <= maxIter; iter++) {
    const m = a.plus(b).div(2);
    const fm = f(m);
    if (fm.isZero() || b.minus(a).div(2).lt(tol))
      return { root: m, iterations: iter, method: 'bisection' };
    if (sameSign(fm, fa)) {
      a = m;
      fa = fm;
    } else b = m;
  }
  return null;
}

/** Brent y, si no converge, bisección. Si ninguno converge, error. */
export function solveRoot(
  f: (x: Dec) => Dec,
  lo: Dec,
  hi: Dec,
  tol: Dec = RATE_TOLERANCE,
): RootResult {
  const r = brent(f, lo, hi, tol) ?? bisection(f, lo, hi, tol);
  if (!r)
    throw new EngineError(
      'NOT_CONVERGED',
      'No pude calcular la tasa con estos datos. Revisa el valor, la cuota y el número de cuotas.',
      'rate',
    );
  return r;
}

/** Busca un tope `hi` con f(hi) > 0, duplicando desde `start` hasta `max`. */
function bracketUp(f: (x: Dec) => Dec, start: Dec, max: Dec): Dec | null {
  let hi = start;
  while (hi.lte(max)) {
    if (f(hi).isPositive()) return hi;
    hi = hi.times(2);
  }
  return null;
}

/** El mensaje cuando la cuota por el plazo no alcanza a pagar el valor. */
export const NO_RATE_SOLUTION_TEXT =
  'Con esa cuota y ese número de cuotas no alcanzas a pagar el valor de la deuda (la cuota por el plazo da menos). Revisa los datos.';

/**
 * Tasa periódica implícita de una deuda con cuota fija: resuelve P·i / (1 − (1+i)^−n) − C = 0.
 * Si C·n = P la tasa es 0; si C·n < P no hay solución.
 */
export function impliedPeriodicRate(
  principal: Dec,
  payment: Dec,
  n: number,
): RootResult {
  if (n < 1)
    throw new EngineError(
      'INVALID_INPUT',
      'Debe haber al menos una cuota.',
      'periods',
    );
  const total = payment.times(n);
  if (total.lt(principal))
    throw new EngineError('NO_SOLUTION', NO_RATE_SOLUTION_TEXT, 'installment');
  if (total.eq(principal))
    return { root: ZERO, iterations: 0, method: 'brent' };
  const f = (i: Dec) => annuityPayment(principal, i, n).minus(payment);
  const hi = bracketUp(f, new D('0.05'), new D(10));
  if (!hi)
    throw new EngineError(
      'NO_SOLUTION',
      'La tasa que sale de estos datos sería de más de 1.000 % por periodo: revisa el valor, la cuota y el número de cuotas.',
      'rate',
    );
  return solveRoot(f, ZERO, hi);
}

export interface CashFlow {
  date: DateKey;
  /** Positivo = recibes (el préstamo); negativo = pagas. */
  amount: Dec;
}

export function signChanges(flows: CashFlow[]): number {
  let changes = 0;
  let last = 0;
  for (const fl of flows) {
    const s = fl.amount.isZero() ? 0 : fl.amount.isPositive() ? 1 : -1;
    if (s === 0) continue;
    if (last !== 0 && s !== last) changes++;
    last = s;
  }
  return changes;
}

/**
 * Tasa interna de retorno de flujos con fechas (TIR / XIRR), como efectiva anual con base 365.
 * Si los flujos cambian de signo más de una vez puede haber varias tasas: lo avisa en `multipleRates`.
 */
export function xirr(
  flows: CashFlow[],
): RootResult & { multipleRates: boolean } {
  if (flows.length < 2)
    throw new EngineError(
      'INVALID_INPUT',
      'Se necesitan al menos dos pagos para calcular una tasa.',
    );
  const sorted = [...flows].sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : 0,
  );
  const t0 = sorted[0].date;
  const times = sorted.map((fl) => new D(daysBetween(t0, fl.date)).div(365));
  // (1+r)^t = e^(t·ln(1+r)): el logaritmo se calcula una vez por tasa, no una vez por pago.
  const npv = (r: Dec) => {
    const L = ONE.plus(r).ln();
    return sorted.reduce(
      (s, fl, k) => s.plus(fl.amount.times(L.times(times[k]).neg().exp())),
      ZERO,
    );
  };
  const changes = signChanges(sorted);
  if (changes === 0)
    throw new EngineError(
      'NO_SOLUTION',
      'Todos los pagos van en el mismo sentido: no hay tasa que calcular.',
    );
  const f0 = npv(ZERO);
  if (f0.isZero())
    return {
      root: ZERO,
      iterations: 0,
      method: 'brent',
      multipleRates: changes > 1,
    };
  // Se recorre una rejilla desde 0 hacia arriba (y si no, hacia abajo) y se toma el primer cambio de signo:
  // así, si hay varias tasas posibles, sale la más cercana a cero.
  const bracket = (points: string[]): [Dec, Dec] | null => {
    let a = ZERO;
    let fa = f0;
    for (const p of points) {
      const b = new D(p);
      const fb = npv(b);
      if (fb.isZero()) return [b, b];
      if (!sameSign(fa, fb)) return a.lt(b) ? [a, b] : [b, a];
      a = b;
      fa = fb;
    }
    return null;
  };
  const found =
    bracket([
      '0.02',
      '0.05',
      '0.1',
      '0.2',
      '0.35',
      '0.5',
      '0.75',
      '1',
      '1.5',
      '2',
      '3',
      '5',
      '10',
      '20',
      '50',
      '100',
      '1000',
    ]) ??
    bracket([
      '-0.02',
      '-0.05',
      '-0.1',
      '-0.2',
      '-0.4',
      '-0.6',
      '-0.8',
      '-0.9',
      '-0.95',
      '-0.99',
    ]);
  if (!found)
    throw new EngineError(
      'NO_SOLUTION',
      'No encontré una tasa que cuadre con estos pagos: revisa los datos.',
    );
  if (found[0].eq(found[1]))
    return {
      root: found[0],
      iterations: 0,
      method: 'brent',
      multipleRates: changes > 1,
    };
  const r = solveRoot(npv, found[0], found[1]);
  return { ...r, multipleRates: changes > 1 };
}
