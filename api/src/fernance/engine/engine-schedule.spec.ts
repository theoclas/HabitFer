import {
  annuityPayment,
  annuityPeriods,
  buildSchedule,
  ceilPeriods,
  cents,
  compareExtraPayment,
  dec,
  EngineError,
  NEVER_AMORTIZES_TEXT,
  normalizeRate,
  periodicRate,
  solveLoan,
  sumDec,
  type LoanSpec,
  type ScheduleResult,
} from './index';

/** Revisa lo que toda tabla debe cumplir. */
function checkInvariants(s: ScheduleResult, principal: string) {
  let prevClosing: string | null = null;
  for (const r of s.rows) {
    const parts = dec(r.principal)
      .plus(r.interest)
      .plus(r.insurance)
      .plus(r.fees)
      .plus(r.lateInterest);
    expect(parts.toFixed(2)).toBe(r.payment);
    expect(dec(r.openingBalance).minus(r.principal).toFixed(2)).toBe(
      r.closingBalance,
    );
    if (prevClosing !== null) expect(r.openingBalance).toBe(prevClosing);
    prevClosing = r.closingBalance;
    for (const v of [
      r.principal,
      r.interest,
      r.insurance,
      r.fees,
      r.lateInterest,
      r.payment,
      r.closingBalance,
    ])
      expect(dec(v).isNegative()).toBe(false);
  }
  expect(sumDec(s.rows.map((r) => dec(r.principal))).toFixed(2)).toBe(
    dec(principal).toFixed(2),
  );
}

const monthly = (percent: string) => ({ percent, kind: 'EM' as const });

describe('motor: tabla de amortización (francés)', () => {
  it('caso B genérico: 10 millones al 29,25 % E.A. en 60 cuotas', () => {
    const s = buildSchedule({
      system: 'FRENCH',
      principal: 10_000_000,
      rate: { percent: '29.25', kind: 'EA' },
      periods: 60,
      firstDueDate: '2027-02-15',
    });
    const level = dec(s.summary.levelInstallment!);
    expect(level.gt(299_000) && level.lt(299_030)).toBe(true);
    expect(s.rate?.labels.em).toBe('2,16% M.V.');
    expect(s.rate?.labels.ea).toBe('29,25% E.A.');
    expect(s.summary.periods).toBe(60);
    expect(s.summary.paidOff).toBe(true);
    expect(s.rows[59].closingBalance).toBe('0.00');
    expect(s.summary.endDate).toBe('2032-01-15');
    // la última cuota solo se ajusta por centavos
    expect(dec(s.summary.lastPayment).minus(level).abs().lt(5)).toBe(true);
    checkInvariants(s, '10000000');
    // total de intereses = total pagado − capital
    expect(dec(s.summary.totalPaid).minus(10_000_000).toFixed(2)).toBe(
      s.summary.totalInterest,
    );
  });

  it('es reproducible: la misma entrada da exactamente la misma tabla', () => {
    const spec: LoanSpec = {
      system: 'FRENCH',
      principal: '7350000.55',
      rate: { percent: '24.6', kind: 'NOMINAL', compoundingPerYear: 12 },
      periods: 37,
      firstDueDate: '2027-01-31',
    };
    expect(JSON.stringify(buildSchedule(spec))).toBe(
      JSON.stringify(buildSchedule(spec)),
    );
  });

  it('fechas de fin de mes y 29 de febrero', () => {
    const s = buildSchedule({
      system: 'FRENCH',
      principal: 1_000_000,
      rate: monthly('1'),
      periods: 14,
      firstDueDate: '2027-01-31',
    });
    const dates = s.rows.map((r) => r.date);
    expect(dates.slice(0, 3)).toEqual([
      '2027-01-31',
      '2027-02-28',
      '2027-03-31',
    ]);
    expect(dates[13]).toBe('2028-02-29');
  });

  it('una sola cuota y el máximo de 600', () => {
    const one = buildSchedule({
      system: 'FRENCH',
      principal: 1_000_000,
      rate: monthly('2'),
      periods: 1,
      firstDueDate: '2027-01-10',
    });
    expect(one.rows).toHaveLength(1);
    expect(one.rows[0].payment).toBe('1020000.00');
    const max = buildSchedule({
      system: 'FRENCH',
      principal: 300_000_000,
      rate: { percent: '12', kind: 'EA' },
      periods: 600,
      firstDueDate: '2027-01-10',
    });
    expect(max.rows).toHaveLength(600);
    expect(max.summary.paidOff).toBe(true);
    checkInvariants(max, '300000000');
  });

  it('cuota que no cubre los intereses: avisa con el texto pedido', () => {
    expect(() =>
      buildSchedule({
        system: 'FRENCH',
        principal: 10_000_000,
        rate: { percent: '29.25', kind: 'EA' },
        installment: 200_000,
        firstDueDate: '2027-01-10',
      }),
    ).toThrow(NEVER_AMORTIZES_TEXT);
  });

  it('con la cuota y sin plazo: calcula cuántas cuotas y la última más pequeña', () => {
    const rate = normalizeRate({ percent: '29.25', kind: 'EA' });
    const i = periodicRate(rate, 1);
    const s = buildSchedule({
      system: 'FRENCH',
      principal: 6_500_000,
      rate: { percent: '29.25', kind: 'EA' },
      installment: 300_000,
      firstDueDate: '2027-01-10',
    });
    expect(s.summary.periods).toBe(
      ceilPeriods(annuityPeriods(dec(6_500_000), i, dec(300_000))),
    );
    expect(dec(s.summary.lastPayment).lt(300_000)).toBe(true);
    expect(s.summary.paidOff).toBe(true);
    checkInvariants(s, '6500000');
  });

  it('seguro incluido en la cuota: la cuota total no cambia y el capital abona menos', () => {
    const base = {
      system: 'FRENCH' as const,
      principal: 5_000_000,
      rate: monthly('1.8'),
      installment: 260_000,
      periods: 24,
      firstDueDate: '2027-01-10',
    };
    const withIns = buildSchedule({
      ...base,
      charges: [
        {
          name: 'Seguro de vida',
          type: 'LIFE_INSURANCE',
          calc: 'FIXED',
          value: 9_000,
          frequency: 'EVERY_PERIOD',
          included: true,
        },
      ],
    });
    expect(withIns.rows[0].payment).toBe('260000.00');
    expect(withIns.rows[0].insurance).toBe('9000.00');
    expect(withIns.rows[0].interest).toBe('90000.00');
    expect(withIns.rows[0].principal).toBe('161000.00');
    checkInvariants(withIns, '5000000');
    // un seguro aparte se suma encima de la cuota
    const extra = buildSchedule({
      ...base,
      charges: [
        {
          name: 'Seguro de desempleo',
          type: 'UNEMPLOYMENT_INSURANCE',
          calc: 'FIXED',
          value: 9_000,
          frequency: 'EVERY_PERIOD',
          included: false,
        },
      ],
    });
    expect(extra.rows[0].payment).toBe('269000.00');
    expect(extra.rows[0].principal).toBe('170000.00');
  });

  it('seguro como % del saldo: baja con el capital', () => {
    const s = buildSchedule({
      system: 'FRENCH',
      principal: 20_000_000,
      rate: monthly('1.2'),
      periods: 36,
      firstDueDate: '2027-01-10',
      charges: [
        {
          name: 'Seguro de vida',
          type: 'LIFE_INSURANCE',
          calc: 'PCT_BALANCE',
          value: '0.05',
          frequency: 'EVERY_PERIOD',
          included: false,
        },
      ],
    });
    expect(s.rows[0].insurance).toBe('10000.00');
    expect(dec(s.rows[35].insurance).lt(10_000)).toBe(true);
    checkInvariants(s, '20000000');
  });
});

describe('motor: otros sistemas', () => {
  it('alemán: capital fijo y cuota que baja', () => {
    const s = buildSchedule({
      system: 'GERMAN',
      principal: 2_400_000,
      rate: monthly('2'),
      periods: 12,
      firstDueDate: '2027-01-10',
    });
    expect(s.rows[0].principal).toBe('200000.00');
    expect(s.rows[0].payment).toBe('248000.00');
    expect(s.rows[11].payment).toBe('204000.00');
    expect(s.summary.totalInterest).toBe('312000.00');
    checkInvariants(s, '2400000');
  });

  it('americano: solo intereses y el capital al final', () => {
    const s = buildSchedule({
      system: 'AMERICAN',
      principal: 1_000_000,
      rate: monthly('2'),
      periods: 6,
      firstDueDate: '2027-01-10',
    });
    expect(s.rows.slice(0, 5).every((r) => r.payment === '20000.00')).toBe(
      true,
    );
    expect(s.rows[5].payment).toBe('1020000.00');
    expect(s.summary.totalInterest).toBe('120000.00');
    checkInvariants(s, '1000000');
  });

  it('sin intereses: reparte el valor y la última cuota cierra los centavos', () => {
    const s = buildSchedule({
      system: 'ZERO_INTEREST',
      principal: 1_000_000,
      periods: 3,
      firstDueDate: '2027-01-10',
    });
    expect(s.rows.map((r) => r.payment)).toEqual([
      '333333.33',
      '333333.33',
      '333333.34',
    ]);
    expect(s.summary.totalInterest).toBe('0.00');
    expect(s.rate).toBeNull();
  });

  it('pagos personalizados: un pago fijo mayor que la cuota termina antes', () => {
    const s = buildSchedule({
      system: 'CUSTOM',
      principal: 2_400_000,
      rate: monthly('2'),
      customDefault: 400_000,
      firstDueDate: '2027-01-10',
    });
    expect(s.summary.paidOff).toBe(true);
    expect(s.summary.periods).toBe(7);
    expect(dec(s.summary.lastPayment).lt(400_000)).toBe(true);
    checkInvariants(s, '2400000');
  });

  it('pagos personalizados: lo que no alcanza pasa a la siguiente cuota, sin capitalizar', () => {
    const s = buildSchedule({
      system: 'CUSTOM',
      principal: 1_000_000,
      rate: monthly('2'),
      customPayments: [
        { dueDate: '2027-01-10', amount: 10_000 },
        { dueDate: '2027-02-10', amount: 500_000 },
        { dueDate: '2027-03-10', amount: 600_000 },
      ],
      firstDueDate: '2027-01-10',
    });
    expect(s.rows[0].interest).toBe('10000.00');
    expect(s.rows[0].unpaidInterest).toBe('10000.00');
    expect(s.rows[0].principal).toBe('0.00');
    expect(s.rows[1].interest).toBe('30000.00');
    expect(s.rows[1].principal).toBe('470000.00');
    expect(s.messages.some((m) => m.code === 'PAYMENT_BELOW_COSTS')).toBe(true);
    expect(s.summary.paidOff).toBe(true);
    checkInvariants(s, '1000000');
  });

  it('pagos personalizados que no alcanzan: dice cuánto queda', () => {
    const s = buildSchedule({
      system: 'CUSTOM',
      principal: 1_000_000,
      rate: monthly('2'),
      customPayments: [
        { dueDate: '2027-01-10', amount: 300_000 },
        { dueDate: '2027-02-10', amount: 300_000 },
      ],
      firstDueDate: '2027-01-10',
    });
    expect(s.summary.paidOff).toBe(false);
    expect(dec(s.summary.remainingBalance).gt(400_000)).toBe(true);
    expect(s.messages.some((m) => m.code === 'CUSTOM_SHORT')).toBe(true);
  });

  it('cronograma manual con partes: las usa tal cual', () => {
    const s = buildSchedule({
      system: 'MANUAL',
      principal: 1_000_000,
      firstDueDate: '2027-01-10',
      manualRows: [
        {
          dueDate: '2027-01-10',
          amount: 520_000,
          principal: 500_000,
          interest: 20_000,
        },
        {
          dueDate: '2027-02-10',
          amount: 510_000,
          principal: 500_000,
          interest: 10_000,
        },
      ],
    });
    expect(s.summary.paidOff).toBe(true);
    expect(s.summary.totalInterest).toBe('30000.00');
    checkInvariants(s, '1000000');
  });

  it('cronograma manual sin tasa: la estima y lo dice', () => {
    const level = cents(annuityPayment(dec(3_000_000), dec('0.015'), 12));
    const rows = Array.from({ length: 12 }, (_, k) => ({
      dueDate: `${k < 11 ? 2027 : 2027}-${String(k + 1).padStart(2, '0')}-05`,
      amount: level.toFixed(2),
    }));
    const s = buildSchedule({
      system: 'MANUAL',
      principal: 3_000_000,
      firstDueDate: '2027-01-05',
      manualRows: rows,
    });
    expect(
      s.messages.some(
        (m) =>
          m.text ===
          'Tasa implícita estimada a partir de los datos ingresados.',
      ),
    ).toBe(true);
    const em = dec(s.rate!.em);
    expect(em.minus('0.015').abs().lt('0.0005')).toBe(true);
    expect(dec(s.summary.remainingBalance).lt(1)).toBe(true);
  });

  it('cronograma manual que no cierra: lo avisa', () => {
    const s = buildSchedule({
      system: 'MANUAL',
      principal: 1_000_000,
      firstDueDate: '2027-01-10',
      manualRows: [
        {
          dueDate: '2027-01-10',
          amount: 300_000,
          principal: 300_000,
          interest: 0,
        },
        {
          dueDate: '2027-02-10',
          amount: 300_000,
          principal: 300_000,
          interest: 0,
        },
      ],
    });
    expect(s.messages.some((m) => m.code === 'MANUAL_NOT_CLOSING')).toBe(true);
    expect(s.summary.paidOff).toBe(false);
  });
});

describe('motor: crédito en curso', () => {
  it('la primera cuota suma los intereses ya causados y no los cobra dos veces', () => {
    const s = buildSchedule({
      system: 'FRENCH',
      principal: 5_000_000,
      rate: monthly('2'),
      installment: 300_000,
      startDate: '2027-01-05',
      firstDueDate: '2027-01-20',
      accrued: { interest: 50_000 },
    });
    // 15 de 31 días del periodo 20 dic → 20 ene
    const factor = dec('1.02').pow(dec(15).div(31)).minus(1);
    const expected = cents(dec(5_000_000).times(factor)).plus(50_000);
    expect(s.rows[0].interest).toBe(expected.toFixed(2));
    expect(s.rows[1].interest).toBe(
      cents(dec(s.rows[1].openingBalance).times('0.02')).toFixed(2),
    );
    expect(s.messages.some((m) => m.code === 'ACCRUED_TOO_HIGH')).toBe(false);
    checkInvariants(s, '5000000');
  });

  it('avisa si los intereses causados pasan de un periodo completo', () => {
    const s = buildSchedule({
      system: 'FRENCH',
      principal: 5_000_000,
      rate: monthly('2'),
      installment: 400_000,
      startDate: '2027-01-05',
      firstDueDate: '2027-01-20',
      accrued: { interest: 150_000 },
    });
    expect(s.messages.some((m) => m.code === 'ACCRUED_TOO_HIGH')).toBe(true);
  });

  it('la mora se suma a la próxima cuota con un aviso', () => {
    const s = buildSchedule({
      system: 'FRENCH',
      principal: 2_000_000,
      rate: monthly('2'),
      periods: 10,
      firstDueDate: '2027-01-20',
      accrued: { late: 12_345 },
    });
    expect(s.rows[0].lateInterest).toBe('12345.00');
    expect(s.messages.some((m) => m.code === 'LATE_INTEREST')).toBe(true);
    checkInvariants(s, '2000000');
  });

  it('un seguro ya causado no se cobra dos veces en la primera cuota', () => {
    const s = buildSchedule({
      system: 'FRENCH',
      principal: 3_000_000,
      rate: monthly('2'),
      periods: 12,
      startDate: '2027-01-08',
      firstDueDate: '2027-01-20',
      charges: [
        {
          name: 'Seguro de vida',
          type: 'LIFE_INSURANCE',
          calc: 'FIXED',
          value: 5_000,
          frequency: 'EVERY_PERIOD',
          included: false,
          accrued: 2_000,
        },
      ],
    });
    expect(s.rows[0].insurance).toBe('5000.00');
    expect(s.rows[1].insurance).toBe('5000.00');
    expect(s.summary.totalInsurance).toBe('60000.00');
  });

  it('con intereses causados pide la fecha del saldo', () => {
    expect(() =>
      buildSchedule({
        system: 'FRENCH',
        principal: 1_000_000,
        rate: monthly('2'),
        periods: 10,
        firstDueDate: '2027-01-20',
        accrued: { interest: 5_000 },
      }),
    ).toThrow(/fecha del saldo/);
  });

  it('fecha de inicio después de la primera cuota: error claro', () => {
    expect(() =>
      buildSchedule({
        system: 'FRENCH',
        principal: 1_000_000,
        rate: monthly('2'),
        periods: 10,
        startDate: '2027-02-01',
        firstDueDate: '2027-01-20',
      }),
    ).toThrow(EngineError);
  });
});

describe('motor: qué falta (solve)', () => {
  const firstDueDate = '2027-01-10';

  it('caso A genérico: estima la tasa implícita y lo dice', () => {
    const r = solveLoan({
      system: 'FRENCH',
      principal: 10_000_000,
      installment: 300_000,
      periods: 60,
      firstDueDate,
    });
    expect(r.status).toBe('OK');
    expect(r.solvedFor).toBe('RATE');
    expect(r.rateSource).toBe('IMPLIED');
    expect(
      r.messages.some(
        (m) =>
          m.text ===
          'Tasa implícita estimada a partir de los datos ingresados.',
      ),
    ).toBe(true);
    const em = dec(r.values.rate!.em);
    expect(em.gt('0.0216') && em.lt('0.0218')).toBe(true);
    expect(r.schedule!.summary.paidOff).toBe(true);
    expect(
      dec(r.schedule!.summary.lastPayment).minus(300_000).abs().lt(5),
    ).toBe(true);
  });

  it('caso B genérico: calcula la cuota', () => {
    const r = solveLoan({
      system: 'FRENCH',
      principal: 10_000_000,
      rate: { percent: '29.25', kind: 'EA' },
      periods: 60,
      firstDueDate,
    });
    expect(r.solvedFor).toBe('INSTALLMENT');
    const c = dec(r.values.installment!);
    expect(c.gt(299_000) && c.lt(299_030)).toBe(true);
  });

  it('caso C genérico: calcula cuántas cuotas faltan, la última y los intereses', () => {
    const r = solveLoan({
      system: 'FRENCH',
      principal: 6_500_000,
      rate: { percent: '29.25', kind: 'EA' },
      installment: 300_000,
      firstDueDate,
    });
    expect(r.solvedFor).toBe('PERIODS');
    expect(r.values.periods).toBe(30);
    expect(dec(r.values.lastPayment!).lt(300_000)).toBe(true);
    expect(dec(r.schedule!.summary.totalInterest).gt(0)).toBe(true);
  });

  it('caso D genérico: calcula el capital', () => {
    const r = solveLoan({
      system: 'FRENCH',
      rate: { percent: '29.25', kind: 'EA' },
      installment: 250_000,
      periods: 48,
      firstDueDate,
    });
    expect(r.solvedFor).toBe('PRINCIPAL');
    const i = periodicRate(normalizeRate({ percent: '29.25', kind: 'EA' }), 1);
    const expected = dec(250_000)
      .times(dec(1).minus(dec(1).plus(i).pow(-48)))
      .div(i);
    expect(dec(r.values.principal!).minus(expected).abs().lt('0.01')).toBe(
      true,
    );
    expect(r.schedule!.summary.paidOff).toBe(true);
  });

  it('caso E genérico: sin tasa, con saldo, cuota y cuotas que faltan', () => {
    const r = solveLoan({
      system: 'FRENCH',
      principal: 4_000_000,
      installment: 180_000,
      periods: 30,
      firstDueDate,
    });
    expect(r.rateSource).toBe('IMPLIED');
    const i = dec(r.values.rate!.periodic);
    expect(
      cents(annuityPayment(dec(4_000_000), i, 30))
        .minus(180_000)
        .abs()
        .lte(1),
    ).toBe(true);
  });

  it('descuenta los seguros incluidos antes de estimar la tasa', () => {
    const r = solveLoan({
      system: 'FRENCH',
      principal: 4_000_000,
      installment: 190_000,
      periods: 30,
      firstDueDate,
      charges: [
        {
          name: 'Seguro',
          type: 'LIFE_INSURANCE',
          calc: 'FIXED',
          value: 10_000,
          frequency: 'EVERY_PERIOD',
          included: true,
        },
      ],
    });
    const i = dec(r.values.rate!.periodic);
    expect(
      cents(annuityPayment(dec(4_000_000), i, 30))
        .minus(180_000)
        .abs()
        .lte(1),
    ).toBe(true);
  });

  it('datos que no cuadran: lo dice y muestra las alternativas', () => {
    const r = solveLoan({
      system: 'FRENCH',
      principal: 10_000_000,
      rate: { percent: '29.25', kind: 'EA' },
      periods: 60,
      installment: 320_000,
      firstDueDate,
    });
    expect(r.status).toBe('INCONSISTENT');
    expect(r.alternatives).toHaveLength(2);
    expect(r.messages[0].code).toBe('INCONSISTENT');
  });

  it('pide solo lo que falta', () => {
    const r1 = solveLoan({
      system: 'FRENCH',
      principal: 10_000_000,
      rate: { percent: '20', kind: 'EA' },
      firstDueDate,
    });
    expect(r1.status).toBe('MISSING');
    expect(r1.missing).toEqual(['periods', 'installment']);
    const r2 = solveLoan({
      system: 'FRENCH',
      principal: 10_000_000,
      installment: 300_000,
      firstDueDate,
    });
    expect(r2.missing).toEqual(['rate', 'periods']);
    const r3 = solveLoan({
      system: 'GERMAN',
      principal: 10_000_000,
      periods: 12,
      firstDueDate,
    });
    expect(r3.missing).toEqual(['rate']);
    const r4 = solveLoan({ system: 'FRENCH', principal: 1, periods: 1 });
    expect(r4.missing).toEqual(['firstDueDate']);
  });

  it('sin intereses: dos de tres datos', () => {
    const r = solveLoan({
      system: 'ZERO_INTEREST',
      installment: 100_000,
      periods: 12,
      firstDueDate,
    });
    expect(r.solvedFor).toBe('PRINCIPAL');
    expect(r.values.principal).toBe('1200000.00');
    const bad = solveLoan({
      system: 'ZERO_INTEREST',
      principal: 1_000_000,
      installment: 100_000,
      periods: 12,
      firstDueDate,
    });
    expect(bad.status).toBe('INCONSISTENT');
  });

  it('cuota que no cubre los intereses', () => {
    expect(() =>
      solveLoan({
        system: 'FRENCH',
        principal: 10_000_000,
        rate: { percent: '29.25', kind: 'EA' },
        installment: 200_000,
        firstDueDate,
      }),
    ).toThrow(NEVER_AMORTIZES_TEXT);
  });

  it('tasa supuesta: avisa que es una simulación', () => {
    const r = solveLoan({
      system: 'FRENCH',
      principal: 1_000_000,
      rate: { percent: '25', kind: 'EA' },
      rateIsEstimate: true,
      periods: 12,
      firstDueDate,
    });
    expect(r.rateSource).toBe('USER_ESTIMATE');
    expect(r.messages.some((m) => m.code === 'RATE_ESTIMATE')).toBe(true);
  });
});

describe('motor: abonos extraordinarios', () => {
  const loan: LoanSpec = {
    system: 'FRENCH',
    principal: 10_000_000,
    rate: { percent: '29.25', kind: 'EA' },
    periods: 60,
    firstDueDate: '2027-01-15',
  };

  it('reducir plazo ahorra más intereses que reducir cuota', () => {
    const c = compareExtraPayment(loan, '2028-03-01', 2_000_000);
    expect(c.coversPayoff).toBe(false);
    const term = c.reduceTerm!;
    const inst = c.reduceInstallment!;
    expect(term.installmentsSaved).toBeGreaterThan(5);
    expect(inst.installmentsSaved).toBe(0);
    expect(dec(inst.monthlyRelief).gt(0)).toBe(true);
    expect(dec(term.interestSaved).gt(inst.interestSaved)).toBe(true);
    expect(dec(inst.interestSaved).gt(0)).toBe(true);
    // con reducir plazo la cuota sigue igual
    expect(
      dec(term.nextInstallment).minus(c.before.nextInstallment).abs().lt(1),
    ).toBe(true);
    // el capital baja en el abono menos los intereses causados hasta ese día
    expect(
      dec(c.before.principalOutstanding)
        .minus(term.principalOutstanding)
        .lt(2_000_000),
    ).toBe(true);
    expect(term.endDate! < c.before.endDate!).toBe(true);
  });

  it('abono el día de una cuota: no hay intereses causados y la cuota baja desde la siguiente', () => {
    const c = compareExtraPayment(loan, '2028-03-15', 2_000_000);
    expect(
      dec(c.before.principalOutstanding)
        .minus(c.reduceTerm!.principalOutstanding)
        .toFixed(2),
    ).toBe('2000000.00');
    expect(
      c.assumptions.some((a) => a.includes('también vence una cuota')),
    ).toBe(true);
    expect(dec(c.reduceInstallment!.monthlyRelief).gt(0)).toBe(true);
  });

  it('un abono mayor que la deuda: muestra lo necesario para cancelar', () => {
    const c = compareExtraPayment(loan, '2031-06-01', 9_000_000);
    expect(c.coversPayoff).toBe(true);
    expect(c.reduceTerm).toBeNull();
    expect(dec(c.payoffAmount).lt(9_000_000)).toBe(true);
    expect(c.payoff.installmentsSaved).toBeGreaterThan(0);
  });

  it('abono después de terminar: error claro', () => {
    expect(() => compareExtraPayment(loan, '2033-01-01', 100_000)).toThrow(
      EngineError,
    );
  });

  it('abono el día del desembolso: la primera cuota ya es la nueva', () => {
    const c = compareExtraPayment(
      {
        system: 'GERMAN',
        principal: 3_000_000,
        rate: monthly('2'),
        periods: 10,
        startDate: '2027-01-10',
        firstDueDate: '2027-02-10',
      },
      '2027-01-10',
      1_000_000,
    );
    expect(c.reduceInstallment!.principalOutstanding).toBe('2000000.00');
    // 2.000.000 / 10 de capital + 2 % de intereses
    expect(c.reduceInstallment!.nextInstallment).toBe('240000.00');
  });

  it('alemán con abono: reducir cuota baja el capital fijo', () => {
    const c = compareExtraPayment(
      {
        system: 'GERMAN',
        principal: 2_400_000,
        rate: monthly('2'),
        periods: 12,
        firstDueDate: '2027-01-10',
      },
      '2027-04-10',
      600_000,
    );
    expect(c.reduceInstallment!.remainingInstallments).toBe(
      c.before.remainingInstallments,
    );
    expect(dec(c.reduceInstallment!.monthlyRelief).gt(0)).toBe(true);
    expect(c.reduceTerm!.installmentsSaved).toBe(3);
  });

  it('cronograma manual: simula con los pagos del banco', () => {
    const level = cents(annuityPayment(dec(3_000_000), dec('0.015'), 12));
    const rows = Array.from({ length: 12 }, (_, k) => ({
      dueDate: `2027-${String(k + 1).padStart(2, '0')}-05`,
      amount: level.toFixed(2),
    }));
    const c = compareExtraPayment(
      {
        system: 'MANUAL',
        principal: 3_000_000,
        firstDueDate: '2027-01-05',
        manualRows: rows,
      },
      '2027-06-05',
      500_000,
    );
    expect(c.reduceTerm!.installmentsSaved).toBeGreaterThan(0);
    expect(c.reduceInstallment).toBeNull();
    expect(c.messages.some((m) => m.code === 'CUSTOM_SHORT')).toBe(false);
  });
});
