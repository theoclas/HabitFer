/**
 * Tablero de créditos: los tres escenarios de la deuda. Las partes suman los totales que se muestran, al centavo.
 * Números genéricos: nada de los datos reales de nadie.
 */
import {
  annuityPayment,
  dec,
  debtEvolution,
  payMorePath,
  projectPlans,
  simulateDebts,
  strategyDebtFrom,
  type DebtSpec,
  type EvolutionInput,
  type EvolutionResult,
} from './index';

const TODAY = '2027-01-10';

/** Una deuda con cuota fija al 2 % mensual y su tabla completa. */
function loan(
  key: string,
  balance: number,
  months: number,
  over: Partial<DebtSpec> = {},
  rate = '0.02',
): DebtSpec {
  const cuota =
    rate === '0'
      ? dec(balance).div(months).toDecimalPlaces(2)
      : annuityPayment(dec(balance), dec(rate), months).toDecimalPlaces(2);
  const dues: DebtSpec['dues'] = [];
  let left = dec(balance);
  for (let k = 0; k < months; k++) {
    const m = (k % 12) + 1;
    const y = 2027 + Math.floor(k / 12);
    const interest = left.times(rate).toDecimalPlaces(2);
    const amount = k === months - 1 ? left.plus(interest) : cuota;
    dues.push({
      date: `${y}-${String(m).padStart(2, '0')}-15`,
      amount: amount.toFixed(2),
      interest: interest.toFixed(2),
      charges: '0',
    });
    left = left.plus(interest).minus(amount);
  }
  return {
    key,
    name: key.toUpperCase(),
    balance,
    monthlyRate: rate,
    dues,
    duesCloseDebt: true,
    firstPaymentDate: dues[0].date,
    paymentDay: 15,
    usualPayment: cuota.toFixed(2),
    steps: [],
    today: TODAY,
    ...over,
  };
}

function run(
  specs: DebtSpec[],
  o: Partial<EvolutionInput> & { factors?: Record<string, string> } = {},
) {
  const plan = projectPlans(specs);
  const contract = projectPlans(
    specs.map((s) => ({ ...s, steps: [], defaultPayment: null })),
  );
  const { factors, ...rest } = o;
  return {
    plan,
    contract,
    e: debtEvolution({
      today: TODAY,
      debts: specs.map((s, i) => ({
        plan: plan.debts[i],
        contract: contract.debts[i],
        factor: factors?.[s.key] ?? '1',
        monthlyRate: s.monthlyRate,
      })),
      ...rest,
    }),
  };
}
const of = (e: EvolutionResult, key: string) =>
  e.scenarios.find((s) => s.key === key)!;

/** Las cuentas que siempre tienen que dar, al centavo. */
function checkSums(e: EvolutionResult) {
  expect(e.debts.reduce((s, d) => s.plus(d.principal), dec(0)).toFixed(2)).toBe(
    e.principal,
  );
  for (const s of e.scenarios) {
    expect(s.points[0]).toMatchObject({
      date: TODAY,
      principal: e.principal,
      paid: '0.00',
    });
    let prev = s.points[0];
    for (const p of s.points) {
      expect(dec(p.principal).plus(p.capital).toFixed(2)).toBe(e.principal);
      expect(dec(p.capital).plus(p.interest).plus(p.charges).toFixed(2)).toBe(
        p.paid,
      );
      expect(dec(p.interest).gte(prev.interest)).toBe(true);
      expect(dec(p.voluntary).gte(prev.voluntary)).toBe(true);
      prev = p;
    }
    expect(dec(s.totalInterest).plus(s.totalCharges).toFixed(2)).toBe(s.cost);
    if (!s.debtFreeDate) continue;
    // Al terminar: capital de hoy + costo financiero = total por pagar.
    const last = s.points.at(-1)!;
    expect(last.principal).toBe('0.00');
    expect(last.interest).toBe(s.totalInterest);
    expect(last.charges).toBe(s.totalCharges);
    expect(last.paid).toBe(s.totalPaid);
    expect(dec(e.principal).plus(s.cost).toFixed(2)).toBe(s.totalPaid);
  }
}

describe('los tres escenarios de la deuda', () => {
  it('sin plan ni abonos, con una sola deuda, los tres son la tabla del crédito', () => {
    const { e, contract } = run([loan('a', 1_200_000, 12)]);
    checkSums(e);
    for (const s of e.scenarios) {
      expect(s.debtFreeDate).toBe('2027-12-15');
      expect(s.totalInterest).toBe(contract.debts[0].totalInterest);
      expect(s.totalPaid).toBe(contract.debts[0].totalPaid);
      expect(s.voluntary).toBe('0.00');
      expect(s.points).toHaveLength(13);
    }
    expect(of(e, 'CONTRACT').saved).toBeNull();
    expect(of(e, 'PLAN')).toMatchObject({ saved: '0.00', monthsEarlier: 0 });
  });

  it('hecho a mano: dos deudas sin intereses y la cuota liberada pasa a la otra', () => {
    // A: 3 cuotas de 100.000. B: 10 cuotas de 100.000. Desde abril, B recibe 200.000 al mes: 700.000 en 4 meses.
    const { e } = run([
      loan('a', 300_000, 3, {}, '0'),
      loan('b', 1_000_000, 10, {}, '0'),
    ]);
    checkSums(e);
    expect(e.principal).toBe('1300000.00');
    expect(of(e, 'PLAN').debtFreeDate).toBe('2027-10-15');
    const extra = of(e, 'EXTRA');
    expect(extra.debtFreeDate).toBe('2027-07-15');
    expect(extra.monthsEarlier).toBe(3);
    // Abril, mayo y junio: 100.000 de más; julio: solo faltaban 100.000.
    expect(extra.voluntary).toBe('300000.00');
    expect(extra.points.map((p) => p.principal)).toEqual([
      '1300000.00',
      '1100000.00',
      '900000.00',
      '700000.00',
      '500000.00',
      '300000.00',
      '100000.00',
      '0.00',
      '0.00',
      '0.00',
      '0.00',
    ]);
  });

  it('hecho a mano: una deuda con intereses y un abono de una vez', () => {
    // 1.000.000 al 2 %, dos cuotas de 515.049,50. Con 400.000 más en enero: 1.020.000 − 915.049,50 = 104.950,50.
    const { e } = run([loan('a', 1_000_000, 2)], {
      lumpSums: [{ date: '2027-01-12', amount: 400_000 }],
    });
    checkSums(e);
    const extra = of(e, 'EXTRA');
    expect(extra.points[1]).toMatchObject({
      date: '2027-01-31',
      principal: '104950.50',
      interest: '20000.00',
      paid: '915049.50',
      voluntary: '400000.00',
    });
    // Febrero: 104.950,50 × 2 % = 2.099,01.
    expect(extra.totalInterest).toBe('22099.01');
    expect(of(e, 'CONTRACT').totalInterest).toBe('30099.01');
    expect(extra.saved).toBe('8000.00');
  });

  it('«Tu plan» es la proyección de «Tu camino» y «Solo las cuotas» no cuenta tus pagos planeados', () => {
    const { e, plan, contract } = run([
      loan('a', 2_000_000, 24, { defaultPayment: 250_000 }),
      loan('b', 900_000, 18),
    ]);
    checkSums(e);
    const p = of(e, 'PLAN');
    expect(p.debtFreeDate).toBe(plan.debtFreeDate);
    expect(p.totalInterest).toBe(
      plan.debts.reduce((s, d) => s.plus(d.totalInterest), dec(0)).toFixed(2),
    );
    expect(dec(p.voluntary).gt(0)).toBe(true);
    const c = of(e, 'CONTRACT');
    expect(c.debtFreeDate).toBe(contract.debtFreeDate);
    expect(c.voluntary).toBe('0.00');
    // Ahorro = costo del contrato − costo del escenario.
    expect(p.saved).toBe(dec(c.cost).minus(p.cost).toFixed(2));
    expect(dec(of(e, 'EXTRA').cost).lte(p.cost)).toBe(true);
  });

  it('una tarjeta sin cuotas futuras: el contrato usa lo planeado y lo dice; sin nada planeado, no termina', () => {
    const card: DebtSpec = {
      key: 'card:x',
      name: 'Visa',
      balance: 600_000,
      monthlyRate: '0.02',
      dues: [{ date: '2027-01-20', amount: '60000' }],
      duesCloseDebt: false,
      firstPaymentDate: '2027-01-20',
      paymentDay: 20,
      defaultPayment: 200_000,
      steps: [],
      today: TODAY,
    };
    const planned = run([card, loan('a', 300_000, 6)]).e;
    checkSums(planned);
    expect(planned.contractFromPlan).toEqual(['Visa']);
    expect(of(planned, 'CONTRACT').unfinished).toEqual([]);
    // Lo planeado para la tarjeta es su cuota: pagando solo las cuotas no hay abonos.
    for (const k of ['CONTRACT', 'PLAN'])
      expect(of(planned, k).voluntary).toBe('0.00');

    const none = run([{ ...card, defaultPayment: null }]).e;
    checkSums(none);
    expect(none.contractFromPlan).toEqual([]);
    for (const k of ['CONTRACT', 'PLAN'])
      expect(of(none, k)).toMatchObject({
        unfinished: ['Visa'],
        debtFreeDate: null,
        saved: null,
        monthsEarlier: null,
      });
    // Lo que falta sigue ahí: nunca baja a cero solo.
    expect(dec(of(none, 'CONTRACT').points.at(-1)!.principal).gt(500_000)).toBe(
      true,
    );
  });

  it('lo vencido de antes se paga en el mes de hoy y no crea puntos en el pasado', () => {
    const late = loan('a', 300_000, 3, {}, '0');
    late.dues[0].date = '2026-12-20';
    late.firstPaymentDate = '2026-12-20';
    const { e } = run([late]);
    checkSums(e);
    expect(of(e, 'EXTRA').points.map((p) => p.date)).toEqual([
      TODAY,
      '2027-01-31',
      '2027-02-28',
      '2027-03-31',
    ]);
    expect(of(e, 'PLAN').points[1].capital).toBe('100000.00');
  });

  it('si hoy es el último día del mes, no se repite el punto', () => {
    const spec = loan('a', 300_000, 3, { today: '2027-01-31' }, '0');
    const plan = projectPlans([spec]).debts[0];
    const e = debtEvolution({
      today: '2027-01-31',
      debts: [{ plan, contract: plan, factor: '1', monthlyRate: '0' }],
    });
    const dates = e.scenarios[0].points.map((p) => p.date);
    expect(new Set(dates).size).toBe(dates.length);
  });

  it('sin deudas no inventa una gráfica', () => {
    expect(() => debtEvolution({ today: TODAY, debts: [] })).toThrow(
      'No hay deudas',
    );
  });

  it('150 combinaciones al azar: todo suma, y con más plata nunca se paga más', () => {
    let seed = 7;
    const rnd = () => {
      seed = (seed * 48271) % 2147483647;
      return seed / 2147483647;
    };
    for (let n = 0; n < 150; n++) {
      const specs = Array.from({ length: 1 + Math.floor(rnd() * 4) }, (_, i) =>
        loan(
          `d${i}`,
          Math.round(200_000 + rnd() * 5_000_000),
          2 + Math.floor(rnd() * 30),
          rnd() > 0.6
            ? { defaultPayment: Math.round(100_000 + rnd() * 400_000) }
            : {},
          rnd() > 0.2 ? (0.005 + rnd() * 0.02).toFixed(6) : '0',
        ),
      );
      const factors = Object.fromEntries(
        specs.map((s) => [
          s.key,
          rnd() > 0.7 ? (rnd() > 0.5 ? '0.5' : '4123.45') : '1',
        ]),
      );
      const extra = Math.round(rnd() * 300_000);
      const a = run(specs, { factors, extraMonthly: extra }).e;
      checkSums(a);
      const b = run(specs, { factors, extraMonthly: extra + 200_000 }).e;
      const [x, y] = [of(a, 'EXTRA'), of(b, 'EXTRA')];
      expect(x.debtFreeDate! >= y.debtFreeDate!).toBe(true);
      expect(x.debtFreeDate! <= of(a, 'PLAN').debtFreeDate!).toBe(true);
    }
  });
});

describe('«al terminar X, pasar a Y» no se cuenta dos veces al reutilizar cuotas', () => {
  const a = () => loan('a', 300_000, 3, {}, '0');
  const b = (amount: number | null) =>
    loan(
      'b',
      1_000_000,
      10,
      { steps: [{ kind: 'ROLLOVER', afterDebt: 'a', amount }] },
      '0',
    );
  const sim = (specs: DebtSpec[]) => {
    const p = projectPlans(specs);
    const debts = p.debts.map((d) => strategyDebtFrom(d, { monthlyRate: '0' }));
    return {
      p,
      r: simulateDebts(debts, {
        start: TODAY,
        order: ['b'],
        rollover: true,
      }),
    };
  };

  it('el plan ya pasa todo: reutilizar las cuotas da la misma fecha', () => {
    const { p, r } = sim([a(), b(null)]);
    expect(p.debts[0].freed).toMatchObject({
      redirectedTo: 'B',
      redirectedMonthly: '100000.00',
    });
    expect(p.debtFreeDate).toBe('2027-07-15');
    expect(r.debtFreeDate).toBe('2027-07-15');
  });

  it('el plan pasa una parte: solo el resto se suma', () => {
    const { p, r } = sim([a(), b(40_000)]);
    expect(p.debts[0].freed?.redirectedMonthly).toBe('40000.00');
    // Desde abril: 100.000 + 40.000 del plan + 60.000 del resto = 200.000 al mes.
    expect(r.months.slice(3, 6).map((m) => m.paid)).toEqual([
      '200000.00',
      '200000.00',
      '200000.00',
    ]);
    expect(r.debtFreeDate).toBe('2027-07-15');
  });

  it('sin plan que lo pase, nada cambia', () => {
    const p = projectPlans([a()]);
    expect(p.debts[0].freed).not.toHaveProperty('redirectedMonthly');
  });
});

it('el escenario con abonos sin plata de más ni cuotas liberadas coincide con el deslizador', () => {
  const specs = [loan('a', 2_000_000, 12)];
  const { plan, e } = run(specs, { extraMonthly: 100_000 });
  const path = payMorePath(
    [strategyDebtFrom(plan.debts[0], { monthlyRate: '0.02' })],
    { start: TODAY, steps: [0, 100_000] },
  );
  expect(of(e, 'EXTRA')).toMatchObject({
    debtFreeDate: path.points[1].debtFreeDate,
    totalInterest: path.points[1].totalInterest,
  });
});
