import {
  addDaysKey,
  allocate,
  buildSchedule,
  cents,
  dec,
  debtPosition,
  MAX_MONEY,
  planPayment,
  sumDec,
  ZERO,
  type ChargeSpec,
  type Dec,
  type LoanSpec,
  type OpenInstallment,
  type ScheduleResult,
} from './index';

/**
 * Auditoría de créditos, fase 1: la posición de una deuda (lo que se debe hoy y lo que falta según el contrato) y
 * «Cancelar todo» con los seguros ya causados. Números genéricos.
 */

/** Las cuotas de la tabla desde un día, sin pagar; a la primera se le puede abonar algo antes (en su orden). */
function openFrom(
  s: ScheduleResult,
  fromKey: string,
  coverFirst: Dec = ZERO,
): OpenInstallment[] {
  return s.rows
    .filter((r) => r.kind === 'INSTALLMENT' && r.date >= fromKey)
    .map((r, k) => {
      const parts = {
        LATE_INTEREST: dec(r.lateInterest),
        INTEREST: dec(r.interest),
        INSURANCE: dec(r.insurance),
        FEES: dec(r.fees),
        PRINCIPAL: dec(r.principal),
      };
      const paid = k === 0 ? allocate(coverFirst, parts).applied : null;
      const owed = {
        LATE_INTEREST: parts.LATE_INTEREST.minus(paid?.LATE_INTEREST ?? 0),
        INTEREST: parts.INTEREST.minus(paid?.INTEREST ?? 0),
        INSURANCE: parts.INSURANCE.minus(paid?.INSURANCE ?? 0),
        FEES: parts.FEES.minus(paid?.FEES ?? 0),
        PRINCIPAL: parts.PRINCIPAL.minus(paid?.PRINCIPAL ?? 0),
      };
      return {
        id: `c${r.seq}`,
        seq: r.seq,
        dueDate: r.date,
        amount: r.payment,
        owed: {
          LATE_INTEREST: owed.LATE_INTEREST.toFixed(2),
          INTEREST: owed.INTEREST.toFixed(2),
          INSURANCE: owed.INSURANCE.toFixed(2),
          FEES: owed.FEES.toFixed(2),
          PRINCIPAL: owed.PRINCIPAL.toFixed(2),
        },
        partial: k === 0 && coverFirst.gt(0),
      };
    });
}

const add = (...xs: string[]) => sumDec(xs.map((x) => dec(x))).toFixed(2);

/** Lo que pide «Cancelar todo» ese día, con el cálculo de registrar la cancelación. */
const payoffNeeded = (
  loan: LoanSpec,
  open: OpenInstallment[],
  date: string,
  notBefore: string | null = null,
) =>
  planPayment({
    kind: 'PAYOFF',
    date,
    amount: MAX_MONEY,
    open,
    loan,
    notBefore,
  }).needed;

/** 12 millones al 24 % E.A. en 24 cuotas: desembolso el 20 de octubre, primera cuota el 20 de noviembre. */
const loan: LoanSpec = {
  system: 'FRENCH',
  principal: 12_000_000,
  rate: { percent: '24', kind: 'EA' },
  startDate: '2026-10-20',
  firstDueDate: '2026-11-20',
  periods: 24,
};
const schedule = buildSchedule(loan);
const row = (seq: number) =>
  schedule.rows.find((r) => r.kind === 'INSTALLMENT' && r.seq === seq)!;

describe('motor: la deuda de hoy', () => {
  it('a mitad de periodo: el capital más los intereses causados hasta hoy, y cuadra con el contrato', () => {
    // La cuota de noviembre ya se pagó; hoy es 5 de diciembre.
    const open = openFrom(schedule, '2026-12-20');
    const p = debtPosition({ date: '2026-12-05', open, loan });
    expect(p.principal).toBe(row(2).openingBalance);
    expect(dec(p.interest).gt(0)).toBe(true);
    // Menos que los intereses de toda la cuota de diciembre: solo van 15 de 30 días.
    expect(dec(p.interest).lt(row(2).interest)).toBe(true);
    expect(p.currentDebt).toBe(add(p.principal, p.interest));
    expect(p.currentDebt).toBe(payoffNeeded(loan, open, '2026-12-05'));
    // Lo de hoy más el costo que falta es el total de las cuotas pendientes.
    expect(add(p.currentDebt, p.pendingCost)).toBe(p.projectedTotal);
    expect(p.projectedTotal).toBe(
      add(...schedule.rows.filter((r) => r.seq! >= 2).map((r) => r.payment)),
    );
    expect(p.principalGap).toBe('0.00');
    expect(p.estimated).toBe(true);
    expect(p.payoffDate).toBe('2026-12-05');
  });

  it('con una cuota vencida: la cuota completa y los intereses desde su fecha', () => {
    // La cuota del 20 de diciembre no se pagó; hoy es 28 de diciembre.
    const open = openFrom(schedule, '2026-12-20');
    const p = debtPosition({ date: '2026-12-28', open, loan });
    expect(p.principal).toBe(row(2).openingBalance);
    expect(dec(p.interest).gt(row(2).interest)).toBe(true);
    expect(p.currentDebt).toBe(payoffNeeded(loan, open, '2026-12-28'));
    expect(add(p.currentDebt, p.pendingCost)).toBe(p.projectedTotal);
  });

  it('una cuota que vence después, pagada en parte: cancelar cuenta desde su fecha y no hay intereses de hoy', () => {
    // El 18 de diciembre se pagaron los intereses de la cuota de diciembre y parte de su capital.
    const cover = dec(row(2).interest).plus(100_000);
    const open = openFrom(schedule, '2026-12-20', cover);
    const p = debtPosition({ date: '2026-12-18', open, loan });
    expect(p.payoffDate).toBe('2026-12-20');
    expect(p.interest).toBe('0.00');
    expect(p.principal).toBe(
      dec(row(2).openingBalance).minus(100_000).toFixed(2),
    );
    expect(p.estimated).toBe(false);
    expect(p.messages.map((m) => m.code)).toContain('DERIVED_VALUE');
    expect(add(p.currentDebt, p.pendingCost)).toBe(p.projectedTotal);
  });

  it('un préstamo sin intereses de un solo pago, abonado en parte, debe solo lo que falta', () => {
    const friend: LoanSpec = {
      system: 'ZERO_INTEREST',
      principal: 500_000,
      firstDueDate: '2026-12-30',
      periods: 1,
    };
    const s = buildSchedule(friend);
    const open = openFrom(s, '2026-12-30', dec(300_000));
    const p = debtPosition({ date: '2026-12-20', open, loan: friend });
    expect(p.currentDebt).toBe('200000.00');
    expect(p.pendingCost).toBe('0.00');
    expect(p.projectedTotal).toBe('200000.00');
    expect(p.estimated).toBe(false);
  });

  it('un crédito sin nada por pagar está en cero', () => {
    const p = debtPosition({ date: '2026-12-20', open: [], loan });
    expect(p.currentDebt).toBe('0.00');
    expect(p.projectedTotal).toBe('0.00');
    expect(p.payoffDate).toBeNull();
  });
});

describe('motor: «Cancelar todo» con seguros ya causados', () => {
  // Un crédito anotado con su saldo: el seguro de vida y el de desempleo ya llevan días causados.
  const charges: ChargeSpec[] = [
    {
      name: 'Seguro de vida',
      type: 'LIFE_INSURANCE',
      calc: 'FIXED',
      value: 5_000,
      frequency: 'EVERY_PERIOD',
      included: true,
      accrued: 4_000,
    },
    {
      name: 'Cuota de manejo',
      type: 'HANDLING_FEE',
      calc: 'FIXED',
      value: 2_000,
      frequency: 'EVERY_PERIOD',
      included: false,
      accrued: 1_500,
    },
  ];
  const withCharges: LoanSpec = {
    system: 'FRENCH',
    principal: 1_000_000,
    rate: { percent: '29.25', kind: 'EA' },
    startDate: '2026-12-02',
    firstDueDate: '2027-01-02',
    periods: 12,
    installment: 105_000,
    charges,
  };
  const s = buildSchedule(withCharges);
  const open = openFrom(s, '2027-01-02');

  it('antes de la primera cuota, cancelar paga también los seguros y cargos causados', () => {
    const plan = planPayment({
      kind: 'PAYOFF',
      date: '2026-12-20',
      amount: MAX_MONEY,
      open,
      loan: withCharges,
    });
    expect(plan.extra?.insurance).toBe('4000.00');
    expect(plan.extra?.fees).toBe('1500.00');
    const p = debtPosition({ date: '2026-12-20', open, loan: withCharges });
    expect(p.insurance).toBe('4000.00');
    expect(p.fees).toBe('1500.00');
    expect(p.currentDebt).toBe(plan.needed);
    expect(add(p.currentDebt, p.pendingCost)).toBe(p.projectedTotal);
    // La primera cuota iba a cobrar lo causado: no se cuenta dos veces en lo que falta.
    expect(
      dec(p.futureInsurance).lt(sumDec(s.rows.map((r) => dec(r.insurance)))),
    ).toBe(true);
  });

  it('un abono que no cancela no toca los seguros: quedan en la cuota', () => {
    const plan = planPayment({
      kind: 'EXTRA',
      date: '2026-12-20',
      amount: 200_000,
      open,
      loan: withCharges,
    });
    expect(plan.extra?.insurance).toBe('0.00');
  });

  it('una cancelación de antes (sin seguros) rehace la tabla igual que cuando se anotó', () => {
    const before = buildSchedule({
      ...withCharges,
      extraPayments: [{ date: '2026-12-20', amount: MAX_MONEY }],
    });
    const after = buildSchedule({
      ...withCharges,
      extraPayments: [
        { date: '2026-12-20', amount: MAX_MONEY, settlesCharges: true },
      ],
    });
    const extraOf = (x: ScheduleResult) =>
      x.rows.find((r) => r.kind === 'EXTRA')!;
    expect(extraOf(before).insurance).toBe('0.00');
    expect(extraOf(after).insurance).toBe('4000.00');
    expect(
      dec(extraOf(after).payment).minus(extraOf(before).payment).toFixed(2),
    ).toBe('5500.00');
  });

  it('después de la primera cuota avisa que el banco puede cobrar el seguro del periodo en curso', () => {
    const later = openFrom(s, '2027-02-02');
    const p = debtPosition({
      date: '2027-01-20',
      open: later,
      loan: withCharges,
      notBefore: '2027-01-02',
    });
    expect(p.insurance).toBe('0.00');
    expect(p.messages.map((m) => m.code)).toContain('INSURANCE_IN_PROGRESS');
  });
});

describe('motor: la deuda de hoy en 300 créditos al azar', () => {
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

  it('deuda actual = «Cancelar todo» y deuda actual + costo pendiente = total del contrato, al centavo', () => {
    const r = rng(20261220);
    const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
    let checked = 0;
    for (let n = 0; n < 300; n++) {
      const system = pick([
        'FRENCH',
        'FRENCH',
        'GERMAN',
        'AMERICAN',
        'ZERO_INTEREST',
      ] as const);
      const periods = 1 + Math.floor(r() * 48);
      const principal = cents(10 ** (5 + r() * 3)).toFixed(2);
      const startDate = '2026-03-10';
      const firstDueDate = addDaysKey(startDate, 20 + Math.floor(r() * 25));
      const insured = r() < 0.4;
      const spec: LoanSpec = {
        system,
        principal,
        rate:
          system === 'ZERO_INTEREST'
            ? null
            : { percent: (5 + r() * 40).toFixed(2), kind: 'EA' },
        startDate,
        firstDueDate,
        periods,
        dayCount: pick([
          'MONTHLY_UNIFORM',
          'MONTHLY_UNIFORM',
          'ACT_365',
        ] as const),
        charges: insured
          ? [
              {
                name: 'Seguro',
                type: 'LIFE_INSURANCE',
                calc: 'PCT_BALANCE',
                value: '0.08',
                frequency: 'EVERY_PERIOD',
                included: false,
                accrued:
                  r() < 0.5
                    ? cents(dec(principal).times(0.0004)).toFixed(2)
                    : null,
              },
            ]
          : [],
        accrued:
          r() < 0.3
            ? { interest: cents(dec(principal).times(0.002)).toFixed(2) }
            : null,
      };
      const s = buildSchedule(spec);
      const inst = s.rows.filter((x) => x.kind === 'INSTALLMENT');
      // Hoy: en algún punto del crédito; las cuotas de antes se pagaron (salvo, a veces, la última vencida).
      const k = Math.floor(r() * inst.length);
      const today = addDaysKey(
        k === 0 ? startDate : inst[k - 1].date,
        1 + Math.floor(r() * 26),
      );
      const overdue = r() < 0.2 && k > 0;
      const from = overdue ? inst[k - 1].date : inst[k].date;
      const firstOpen = overdue ? inst[k - 1] : inst[k];
      const cover =
        !overdue && r() < 0.3
          ? cents(dec(firstOpen.payment).times(r() * 0.9))
          : ZERO;
      const notBefore =
        k > 0 && !overdue
          ? inst[k - 1].date
          : overdue && k > 1
            ? inst[k - 2].date
            : null;
      const open = openFrom(s, from, cover);
      const p = debtPosition({ date: today, open, loan: spec, notBefore });
      const ctx = `${n}: ${system} ${periods} cuotas, hoy ${today}`;
      expect([ctx, p.currentDebt]).toEqual([
        ctx,
        payoffNeeded(spec, open, today, notBefore),
      ]);
      expect([ctx, add(p.currentDebt, p.pendingCost, p.principalGap)]).toEqual([
        ctx,
        p.projectedTotal,
      ]);
      expect([ctx, p.principalGap]).toEqual([ctx, '0.00']);
      for (const v of [p.futureInterest, p.futureInsurance, p.futureFees])
        expect([ctx, dec(v).gte(0)]).toEqual([ctx, true]);
      checked++;
    }
    expect(checked).toBe(300);
  });
});
