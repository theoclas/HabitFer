import {
  allocate,
  applyScenario,
  buildAlerts,
  buildProjection,
  buildSchedule,
  compareExtraPayment,
  dec,
  projectPlans,
  purchaseCosts,
  purchasePlan,
  sumDec,
  yearSplit,
  type DebtSpec,
  type LoanSpec,
} from './engine';
import { installmentDrafts } from './fernance-credit-finance.utils';
import { combineBalances } from './fernance-movements.utils';

/**
 * Pruebas de regresión: las 12 propiedades de la sección 33 de la especificación, cada una con su nombre. Corren con
 * datos inventados y una semilla fija (siempre los mismos casos). Las de servicios (pagos con clave, cuotas que se
 * reemplazan sin borrarse) también están probadas en sus propios archivos; aquí se revisa la regla en el cálculo.
 */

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

/** Créditos al azar (francés, alemán, americano y sin intereses), algunos con abonos. */
function loans(n: number, seed = 33): LoanSpec[] {
  const r = rng(seed);
  const out: LoanSpec[] = [];
  for (let k = 0; k < n; k++) {
    const system = (
      ['FRENCH', 'FRENCH', 'GERMAN', 'AMERICAN', 'ZERO_INTEREST'] as const
    )[Math.floor(r() * 5)];
    const principal = Math.round(500_000 + r() * 80_000_000);
    const periods = 1 + Math.floor(r() * 84);
    const month = 1 + Math.floor(r() * 12);
    const firstDueDate = `2027-${String(month).padStart(2, '0')}-${String(1 + Math.floor(r() * 28)).padStart(2, '0')}`;
    const spec: LoanSpec = {
      system,
      principal,
      rate:
        system === 'ZERO_INTEREST'
          ? null
          : { percent: (5 + r() * 40).toFixed(2), kind: 'EA' },
      periods,
      firstDueDate,
    };
    if (system === 'FRENCH' && periods > 6 && r() < 0.5)
      spec.extraPayments = [
        {
          date: `2027-${String(month).padStart(2, '0')}-28`.replace(
            /^2027/,
            String(2027 + 1),
          ),
          amount: Math.round(principal * (0.05 + r() * 0.3)),
          mode: r() < 0.5 ? 'REDUCE_TERM' : 'REDUCE_INSTALLMENT',
        },
      ];
    out.push(spec);
  }
  return out;
}

const deepFreeze = <T>(o: T): T => {
  if (o && typeof o === 'object') {
    for (const v of Object.values(o as object)) deepFreeze(v);
    Object.freeze(o);
  }
  return o;
};

const CASES = loans(200);
const TABLES = CASES.map((spec) => ({ spec, s: buildSchedule(spec) }));

describe('Regresión: las 12 propiedades de la sección 33', () => {
  it('1. El saldo final de una obligación cancelada es 0', () => {
    for (const { s } of TABLES) {
      expect(s.summary.paidOff).toBe(true);
      expect(s.rows.at(-1)?.closingBalance).toBe('0.00');
    }
  });

  it('2. Lo que se abona a capital suma el capital financiado (con los abonos)', () => {
    for (const { spec, s } of TABLES) {
      const principal = sumDec(s.rows.map((r) => dec(r.principal)));
      expect(principal.toFixed(2)).toBe(dec(spec.principal).toFixed(2));
      expect(s.summary.totalPrincipal).toBe(dec(spec.principal).toFixed(2));
    }
  });

  it('3. Las partes de cada pago suman su total (en la tabla y al repartir un pago)', () => {
    for (const { s } of TABLES)
      for (const r of s.rows)
        expect(
          dec(r.principal)
            .plus(r.interest)
            .plus(r.insurance)
            .plus(r.fees)
            .plus(r.lateInterest)
            .toFixed(2),
        ).toBe(r.payment);
    const { applied, remaining } = allocate(dec(1_000_000), {
      LATE_INTEREST: dec(10_000),
      INTEREST: dec(120_000),
      INSURANCE: dec(15_000),
      FEES: dec(5_000),
      PRINCIPAL: dec(700_000),
    });
    const parts = sumDec(Object.values(applied).map((v) => dec(v)));
    expect(parts.plus(remaining).toFixed(2)).toBe('1000000.00');
  });

  it('4. Ningún pago crea movimientos duplicados: cada pago sale una sola vez de su cuenta', () => {
    // Un pago de $ 500.000 y una cuota pagada con ese mismo pago (la cuota no cuenta: la cuenta el pago).
    const balances = combineBalances(
      [{ id: 'a', openingBalance: 2_000_000 }],
      [],
      [],
      [{ accountId: 'a', amount: 500_000 }],
    );
    expect(balances.get('a')).toBe(1_500_000);
  });

  it('5. Las simulaciones nunca alteran los saldos reales (no tocan lo que reciben)', () => {
    const spec = deepFreeze({
      ...CASES.find((c) => c.system === 'FRENCH' && !c.extraPayments),
    } as LoanSpec);
    const before = JSON.stringify(spec);
    const due = spec.firstDueDate;
    expect(() =>
      compareExtraPayment(spec, due, dec(spec.principal).div(10).toFixed(2)),
    ).not.toThrow();
    expect(JSON.stringify(spec)).toBe(before);
    const debts: DebtSpec[] = deepFreeze([
      {
        key: 'credit:x',
        name: 'X',
        balance: '1000000',
        monthlyRate: '0.02',
        dues: [{ date: '2027-02-01', amount: '100000' }],
        duesCloseDebt: true,
        firstPaymentDate: '2027-02-01',
        paymentDay: 1,
        steps: [],
      },
    ]);
    const snapshot = JSON.stringify(debts);
    applyScenario(
      debts,
      [
        {
          kind: 'EXTRA_PAYMENT',
          debtKey: 'credit:x',
          date: '2027-01-15',
          amount: '200000',
        },
      ],
      {
        today: '2027-01-10',
        until: '2027-12-31',
      },
    );
    expect(JSON.stringify(debts)).toBe(snapshot);
    const input = deepFreeze({
      name: 'Moto',
      price: '12000000',
      downPayment: '2000000',
      eaPercent: '24',
      termMonths: 36,
    });
    expect(() =>
      purchasePlan(input, 'NOW', '2027-01-10', '2028-01-09'),
    ).not.toThrow();
  });

  it('6. Los registros históricos quedan intactos: lo que se reemplaza es solo desde hoy', () => {
    const s = buildSchedule({
      system: 'FRENCH',
      principal: 6_000_000,
      rate: { percent: '24', kind: 'EA' },
      periods: 12,
      firstDueDate: '2027-01-15',
    });
    const drafts = installmentDrafts(s, '2027-05-01');
    expect(drafts.every((d) => d.dueDate >= '2027-05-01')).toBe(true);
    expect(drafts.map((d) => d.seq)).toEqual([5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it('7. No se generan cuotas negativas', () => {
    for (const { s } of TABLES)
      for (const r of s.rows) {
        expect(dec(r.payment).isNegative()).toBe(false);
        expect(dec(r.interest).isNegative()).toBe(false);
        expect(dec(r.principal).isNegative()).toBe(false);
      }
  });

  it('8. Una obligación cancelada no genera nuevos intereses', () => {
    for (const { s } of TABLES) {
      const k = s.rows.findIndex((r) => dec(r.closingBalance).isZero());
      expect(k).toBeGreaterThanOrEqual(0);
      expect(s.rows.slice(k + 1)).toEqual([]);
    }
    // Cancelar todo con un abono: después no hay más filas ni intereses.
    const spec: LoanSpec = {
      system: 'FRENCH',
      principal: 3_000_000,
      rate: { percent: '20', kind: 'EA' },
      periods: 24,
      firstDueDate: '2027-01-10',
    };
    const cmp = compareExtraPayment(spec, '2027-03-15', '99999999');
    expect(cmp.coversPayoff).toBe(true);
    expect(dec(cmp.payoff.interestSaved).gt(0)).toBe(true);
  });

  it('9. La última cuota se ajusta correctamente (cierra el saldo exacto)', () => {
    for (const { s } of TABLES) {
      const last = s.rows.filter((r) => r.kind === 'INSTALLMENT').at(-1);
      if (!last) continue;
      expect(dec(last.openingBalance).minus(last.principal).toFixed(2)).toBe(
        '0.00',
      );
    }
  });

  it('10. Los resultados son reproducibles', () => {
    for (const { spec, s } of TABLES.slice(0, 50))
      expect(JSON.stringify(buildSchedule(spec))).toBe(JSON.stringify(s));
    const facts = {
      today: '2027-01-10',
      daysBefore: 5,
      dues: [
        {
          ref: 'credit:c',
          id: 'c',
          kind: 'credit' as const,
          name: 'C',
          dueDate: '2027-01-12',
          amount: '1',
        },
      ],
      fortnight: null,
      cash: null,
      cashWithoutExtra: null,
      extraTips: [],
      ending: [],
      cards: [],
      cardAlertPct: 80,
      capitalReduced: null,
      plannedBelow: [],
      goals: [],
    };
    expect(JSON.stringify(buildAlerts(facts))).toBe(
      JSON.stringify(buildAlerts(facts)),
    );
    const p = {
      name: 'X',
      price: '1000',
      downPayment: '100',
      eaPercent: '12',
      termMonths: 6,
    };
    expect(JSON.stringify(purchaseCosts(p))).toBe(
      JSON.stringify(purchaseCosts(p)),
    );
  });

  it('11. Los intereses futuros no se suman dos veces', () => {
    for (const { s } of TABLES) {
      const interest = sumDec(s.rows.map((r) => dec(r.interest)));
      expect(interest.toFixed(2)).toBe(s.summary.totalInterest);
      const byYear = sumDec(yearSplit(s.rows).map((y) => dec(y.interest)));
      expect(byYear.toFixed(2)).toBe(s.summary.totalInterest);
    }
    const plans = projectPlans([
      {
        key: 'credit:y',
        name: 'Y',
        balance: '2000000',
        monthlyRate: '0.015',
        dues: Array.from({ length: 12 }, (_, k) => ({
          date: `2027-${String(k + 1).padStart(2, '0')}-05`,
          amount: '183360',
        })),
        duesCloseDebt: true,
        firstPaymentDate: '2027-01-05',
        paymentDay: 5,
        steps: [],
      },
    ]);
    const d = plans.debts[0];
    expect(sumDec(d.rows.map((r) => dec(r.interest))).toFixed(2)).toBe(
      d.totalInterest,
    );
  });

  it('12. Lo proyectado nunca modifica el efectivo real', () => {
    const events = deepFreeze([
      {
        date: '2027-01-15',
        amount: '-300000',
        line: 'FIXED' as const,
        label: 'Arriendo',
      },
      {
        date: '2027-01-30',
        amount: '2000000',
        line: 'INCOME' as const,
        label: 'Quincena',
      },
    ]);
    const real = combineBalances(
      [{ id: 'a', openingBalance: 1_000_000 }],
      [],
      [],
      [],
    );
    const p = buildProjection({
      from: '2027-01-10',
      to: '2027-02-09',
      opening: real.get('a') as number,
      events,
      view: 'MONTH',
    });
    expect(p.opening).toBe('1000000.00');
    expect(real.get('a')).toBe(1_000_000);
    expect(dec(p.closing).toFixed(2)).toBe('2700000.00');
  });
});
