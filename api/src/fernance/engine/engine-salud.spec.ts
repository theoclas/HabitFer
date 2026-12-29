import {
  buildAlerts,
  checkHealthLimits,
  DEFAULT_HEALTH_LIMITS,
  DEFAULT_LOAD_RANGES,
  EngineError,
  expenseCoverage,
  freeMoney,
  healthFlags,
  healthTexts,
  monthHealth,
  type AlertFacts,
  type MonthHealthInput,
} from './index';

/**
 * Salud financiera (fase 5 de la auditoría): una sola fórmula del dinero libre, el esfuerzo, la capacidad de ahorro y la
 * cobertura. Números genéricos: nada de los datos reales de nadie.
 */
const LIMITS = { ...DEFAULT_LOAD_RANGES, ...DEFAULT_HEALTH_LIMITS };
const month = (over: Partial<MonthHealthInput> = {}): MonthHealthInput => ({
  month: '2027-02',
  income: 4_000_000,
  extraIncome: 0,
  fixed: 1_000_000,
  variable: 500_000,
  family: 200_000,
  savings: 300_000,
  required: 800_000,
  planned: 1_000_000,
  oneTime: 0,
  ...over,
});

describe('indicadores del mes', () => {
  it('endeudamiento, esfuerzo, dinero libre y capacidad de ahorro', () => {
    const h = monthHealth(month(), LIMITS);
    expect(h).toMatchObject({
      load: '20.00',
      level: 'MODERATE',
      budgeted: '25.00',
      effortLevel: 'OK',
      // 4.000.000 − 500.000 − 1.000.000 − 200.000 − 1.000.000
      freeMoney: '1300000.00',
      freePct: '32.50',
      freeLevel: 'OK',
      savingsRate: '7.50',
      liquidity: '1000000.00',
      withExtra: '1000000.00',
    });
    expect(healthTexts(h)).toEqual({
      load: '$ 800.000 ÷ $ 4.000.000 = 20,00 %',
      effort: '$ 1.000.000 ÷ $ 4.000.000 = 25,00 %',
      free: '$ 4.000.000 − $ 500.000 del día a día − $ 1.200.000 de responsabilidades − $ 1.000.000 de créditos = $ 1.300.000',
      capacity: '$ 1.300.000 ÷ $ 4.000.000 = 32,50 %',
    });
  });

  it('una prima y el abono que se hace con ella no cambian los porcentajes del mes', () => {
    const base = monthHealth(month(), LIMITS);
    const prima = monthHealth(
      month({ extraIncome: 2_000_000, oneTime: 1_500_000 }),
      LIMITS,
    );
    for (const k of ['load', 'budgeted', 'freeMoney', 'freePct'] as const)
      expect(prima[k]).toBe(base[k]);
    expect(prima.withExtra).toBe('1500000.00');
  });

  it('sin ingresos de cada mes no inventa porcentajes', () => {
    const h = monthHealth(month({ income: 0, extraIncome: 900_000 }), LIMITS);
    expect(h.load).toBeNull();
    expect(h.budgeted).toBeNull();
    expect(h.effortLevel).toBeNull();
    expect(h.freePct).toBeNull();
    expect(h.freeLevel).toBe('NEGATIVE');
    expect(healthTexts(h).load).toMatch(/Anota tus ingresos/);
  });

  it('los umbrales: justo en el límite no se pasa; un peso más, sí', () => {
    const at = monthHealth(month({ planned: 2_000_000 }), LIMITS);
    expect(at.budgeted).toBe('50.00');
    expect(at.effortLevel).toBe('OK');
    expect(monthHealth(month({ planned: 2_001_000 }), LIMITS).effortLevel).toBe(
      'OVER',
    );
    // Libre: 10 % exacto = 400.000.
    const free = monthHealth(month({ planned: 1_900_000 }), LIMITS);
    expect(free.freeMoney).toBe('400000.00');
    expect(free.freeLevel).toBe('OK');
    expect(monthHealth(month({ planned: 1_950_000 }), LIMITS).freeLevel).toBe(
      'LOW',
    );
  });

  it('suma con centavos exactos', () => {
    expect(
      freeMoney({
        income: '0.30',
        variable: '0.10',
        fixed: '0.10',
        family: 0,
        planned: '0.10',
      }).toFixed(2),
    ).toBe('0.00');
  });
});

describe('cobertura con el dinero líquido', () => {
  const months = (amounts: number[]) =>
    amounts.map((amount, i) => ({
      month: `2027-${String(i + 2).padStart(2, '0')}`,
      amount,
    }));

  it('primero lo que falta de este mes, luego mes por mes y redondeando hacia abajo', () => {
    const c = expenseCoverage(
      {
        liquid: 5_000_000,
        pendingNow: 500_000,
        months: months([2_000_000, 1_500_000, 2_000_000]),
      },
      3,
    );
    // 4.500.000: febrero y marzo completos, y 1.000.000 de los 2.000.000 de abril.
    expect(c).toMatchObject({
      available: '4500000.00',
      months: '2.5',
      runsOut: '2027-04',
      atLeast: false,
      status: 'LOW',
      shortNow: null,
    });
    const almost = expenseCoverage(
      { liquid: 1_999_999, pendingNow: 0, months: months([2_000_000]) },
      1,
    );
    expect(almost.months).toBe('0.9');
    expect(almost.status).toBe('LOW');
  });

  it('si no alcanza ni para este mes, lo dice', () => {
    const c = expenseCoverage(
      { liquid: 100_000, pendingNow: 350_000, months: months([1_000_000]) },
      0,
    );
    expect(c).toMatchObject({
      months: '0.0',
      shortNow: '250000.00',
      status: 'LOW',
    });
  });

  it('si alcanza para todo lo que se mira, es «más de 12»; sin obligaciones, no hay número', () => {
    const all = expenseCoverage(
      {
        liquid: 99_000_000,
        pendingNow: 0,
        months: Array.from({ length: 14 }, (_, i) => ({
          month: `m${i}`,
          amount: 1_000_000,
        })),
      },
      12,
    );
    expect(all).toMatchObject({ months: '12.0', atLeast: true, status: 'OK' });
    expect(
      expenseCoverage(
        { liquid: 500_000, pendingNow: 0, months: months([0, 0]) },
        3,
      ),
    ).toMatchObject({ months: null, status: null, atLeast: false });
  });

  it('un saldo negativo no cubre nada', () => {
    expect(
      expenseCoverage(
        { liquid: -50_000, pendingNow: 0, months: months([1_000_000]) },
        3,
      ),
    ).toMatchObject({ liquid: '0.00', months: '0.0' });
  });
});

describe('umbrales y su aviso', () => {
  it('no acepta umbrales fuera de rango', () => {
    expect(() => checkHealthLimits(DEFAULT_HEALTH_LIMITS)).not.toThrow();
    for (const bad of [
      { effortPct: 0 },
      { effortPct: 101 },
      { minFreePct: -1 },
      { minCoverageMonths: 13 },
    ])
      expect(() =>
        checkHealthLimits({ ...DEFAULT_HEALTH_LIMITS, ...bad }),
      ).toThrow(EngineError);
  });

  it('dice cuáles se pasaron', () => {
    const h = monthHealth(
      month({ required: 1_700_000, planned: 2_600_000 }),
      LIMITS,
    );
    expect(healthFlags(h, { status: 'LOW' })).toEqual([
      'LOAD',
      'EFFORT',
      'FREE',
      'COVERAGE',
    ]);
    expect(healthFlags(monthHealth(month(), LIMITS), { status: 'OK' })).toEqual(
      [],
    );
  });

  const facts = (health: AlertFacts['health']): AlertFacts => ({
    today: '2027-01-05',
    daysBefore: 3,
    dues: [],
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
    health,
  });
  const over = {
    month: '2027-02',
    flags: ['LOAD', 'COVERAGE'] as ('LOAD' | 'COVERAGE')[],
    load: '45.50',
    loadLimit: 40,
    effort: '45.50',
    effortLimit: 50,
    freeMoney: '900000.00',
    freePct: '20.00',
    freeLimit: 10,
    coverage: '1.5',
    coverageLimit: 3,
  };

  it('un solo aviso con lo que se pasó, y sin cifras en el texto privado', () => {
    const out = buildAlerts(facts(over));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      key: 'health',
      code: 'HEALTH_LIMITS',
      level: 'warning',
      link: '/plan?tab=salud',
    });
    expect(out[0].text).toBe(
      'El próximo mes tus cuotas obligatorias se llevan el 45,5 % de tus ingresos (tu límite es 40 %), y tu dinero líquido cubre 1,5 meses de obligaciones (quieres al menos 3). Es un estimado con tus fijos y tus planes de hoy.',
    );
    expect(out[0].privateText).not.toMatch(/\d/);
  });

  it('oculto, solo vuelve si cambia lo que se pasó (no por cada peso)', () => {
    const print = (h: AlertFacts['health']) =>
      buildAlerts(facts(h))[0].fingerprint;
    expect(print({ ...over, load: '47.00' })).toBe(print(over));
    expect(print({ ...over, flags: ['LOAD'] })).not.toBe(print(over));
  });

  it('sin nada pasado no hay aviso', () => {
    expect(buildAlerts(facts({ ...over, flags: [] }))).toEqual([]);
    expect(buildAlerts(facts(null))).toEqual([]);
  });
});
