/**
 * Auditoría, paso 7: el deslizador «¿qué pasa si pagas más?» y «Tu camino» salen de la misma proyección. Sin plata
 * adicional, cada deuda del deslizador termina el mismo día que en Planear, así la fecha sin deudas coincide.
 * Números genéricos: nada de los datos reales de nadie.
 */
import {
  addDaysKey,
  allocate,
  buildSchedule,
  cents,
  dec,
  payMorePath,
  projectPlans,
  simulateDebts,
  strategyDebtFrom,
  type DebtDue,
  type DebtSpec,
  type LoanSpec,
  type PlanStepSpec,
} from './index';

const TODAY = '2026-12-20';

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Las cuotas de la tabla como las arma Planear: la primera puede ir pagada en parte. */
function duesOf(loan: LoanSpec, cover: number) {
  const inst = buildSchedule(loan).rows.filter((x) => x.kind === 'INSTALLMENT');
  let balance = dec(inst[0].openingBalance);
  const dues: DebtDue[] = inst.map((r, k) => {
    const parts = {
      LATE_INTEREST: dec(r.lateInterest),
      INTEREST: dec(r.interest),
      INSURANCE: dec(r.insurance),
      FEES: dec(r.fees),
      PRINCIPAL: dec(r.principal),
    };
    const paid = cents(dec(r.payment).times(k === 0 ? cover : 0));
    const applied = allocate(paid, parts).applied;
    if (k === 0) balance = balance.minus(applied.PRINCIPAL);
    return {
      date: r.date,
      amount: dec(r.payment).minus(paid).toFixed(2),
      interest: parts.INTEREST.minus(applied.INTEREST).toFixed(2),
      charges: parts.LATE_INTEREST.minus(applied.LATE_INTEREST)
        .plus(parts.INSURANCE.minus(applied.INSURANCE))
        .plus(parts.FEES.minus(applied.FEES))
        .toFixed(2),
      paid: paid.toFixed(2),
    };
  });
  return { dues, balance };
}

describe('motor: el deslizador arranca en la fecha sin deudas de «Tu camino»', () => {
  it('sin plata adicional, cada deuda termina el mismo día que en la proyección (300 grupos al azar)', () => {
    const r = rng(20261222);
    const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
    for (let n = 0; n < 300; n++) {
      const count = 1 + Math.floor(r() * 4);
      const specs: DebtSpec[] = [];
      for (let j = 0; j < count; j++) {
        const system = pick([
          'FRENCH',
          'FRENCH',
          'GERMAN',
          'AMERICAN',
          'ZERO_INTEREST',
        ] as const);
        const periods = 1 + Math.floor(r() * 36);
        const firstDueDate = addDaysKey('2026-10-01', Math.floor(r() * 150));
        const loan: LoanSpec = {
          system,
          principal: cents(10 ** (5 + r() * 3)).toFixed(2),
          rate:
            system === 'ZERO_INTEREST'
              ? null
              : { percent: (5 + r() * 40).toFixed(2), kind: 'EA' },
          startDate: addDaysKey(firstDueDate, -30),
          firstDueDate,
          periods,
          dayCount: 'MONTHLY_UNIFORM',
          charges:
            r() < 0.4
              ? [
                  {
                    name: 'Seguro',
                    type: 'LIFE_INSURANCE',
                    calc: 'PCT_BALANCE',
                    value: '0.08',
                    frequency: 'EVERY_PERIOD',
                    included: false,
                  },
                ]
              : [],
        };
        const { dues, balance } = duesOf(loan, r() < 0.4 ? r() * 0.9 : 0);
        const rate =
          system === 'ZERO_INTEREST'
            ? '0'
            : dec(1)
                .plus(dec(loan.rate?.percent ?? 0).div(100))
                .pow(dec(1).div(12))
                .minus(1)
                .toString();
        const last = dec(dues.at(-1)?.amount ?? 0);
        const budget =
          r() < 0.4 ? cents(last.times(0.5 + r())).toFixed(2) : null;
        const steps: PlanStepSpec[] =
          r() < 0.3
            ? [
                {
                  kind: 'RECURRING',
                  amount: cents(last.times(0.8 + r())).toFixed(2),
                  startDate: '2027-01-01',
                },
                ...(r() < 0.5
                  ? [
                      {
                        kind: 'ONE_TIME' as const,
                        amount: cents(last.times(r())).toFixed(2),
                        startDate: '2027-06-15',
                      },
                    ]
                  : []),
              ]
            : [];
        specs.push({
          key: `credit:${j}`,
          name: `Crédito ${j}`,
          balance: balance.toFixed(2),
          monthlyRate: rate,
          dues,
          duesCloseDebt: true,
          firstPaymentDate: dues[0].date,
          paymentDay: Number(dues[0].date.slice(8)),
          defaultPayment: budget,
          steps,
          today: TODAY,
        });
      }
      const projection = projectPlans(specs);
      const rateOf = new Map(specs.map((s) => [s.key, s.monthlyRate]));
      const debts = projection.debts
        .filter((p) => p.rows.length)
        .map((p) =>
          strategyDebtFrom(p, { monthlyRate: rateOf.get(p.key) ?? null }),
        );
      const ctx = `${n}: ${specs.length} deudas`;
      const sim = simulateDebts(debts, { start: TODAY, order: [] });
      for (const p of projection.debts.filter((x) => x.rows.length)) {
        const s = sim.debts.find((d) => d.key === p.key);
        expect([ctx, p.key, s?.payoffDate ?? null]).toEqual([
          ctx,
          p.key,
          p.payoffDate,
        ]);
      }
      const dates = projection.debts
        .filter((x) => x.rows.length)
        .map((x) => x.payoffDate);
      const expected = dates.every((d) => d)
        ? ([...dates].sort().at(-1) ?? null)
        : null;
      const path = payMorePath(debts, { start: TODAY, steps: [0] });
      expect([ctx, path.points[0].debtFreeDate]).toEqual([ctx, expected]);
    }
  });
});
