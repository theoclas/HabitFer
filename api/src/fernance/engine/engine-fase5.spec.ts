import {
  addMonthsKey,
  alertDigest,
  alertPrint,
  alertsForDigest,
  altDownOf,
  annuityPayment,
  balancesOf,
  balanceTimeline,
  buildAlerts,
  buildSchedule,
  checkPurchase,
  dec,
  EngineError,
  inDaysText,
  installmentSplit,
  mergeSeries,
  monthlyFromEa,
  paidVsExpected,
  purchaseConclusion,
  purchaseCosts,
  purchasePlan,
  yearSplit,
  type AlertFacts,
  type PurchaseInput,
  type PurchaseOutcome,
} from './index';

const TODAY = '2027-01-10';

function facts(over: Partial<AlertFacts> = {}): AlertFacts {
  return {
    today: TODAY,
    daysBefore: 5,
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
    ...over,
  };
}

const due = (over: Partial<AlertFacts['dues'][number]> = {}) => ({
  ref: 'credit:c1',
  id: 'c1',
  kind: 'credit' as const,
  name: 'Bancolombia',
  dueDate: '2027-01-15',
  amount: '450000.00',
  ...over,
});

describe('Avisos (sección 26)', () => {
  it('avisa con días de anticipación lo que vence, con el texto de la especificación', () => {
    const [a] = buildAlerts(facts({ dues: [due()] }));
    expect(a.code).toBe('DUE_SOON');
    expect(a.text).toBe(
      'En 5 días vence tu crédito Bancolombia: $ 450.000 (15 de enero de 2027).',
    );
    expect(a.link).toBe('/credits/c1?pagar=cuota');
    expect(a.key).toBe('due:credit:c1:2027-01-15');
    // Fuera del rango de días, no avisa.
    expect(buildAlerts(facts({ daysBefore: 4, dues: [due()] }))).toHaveLength(
      0,
    );
    expect(inDaysText(0)).toBe('Hoy');
    expect(inDaysText(1)).toBe('Mañana');
  });

  it('junta las cuotas vencidas de un mismo crédito en un aviso urgente', () => {
    const alerts = buildAlerts(
      facts({
        dues: [
          due({ dueDate: '2026-12-15', amount: 100 }),
          due({ dueDate: '2026-11-15', amount: 100 }),
          due({ dueDate: '2027-02-15', amount: 100 }),
        ],
      }),
    );
    expect(alerts).toHaveLength(1);
    const [a] = alerts;
    expect(a.code).toBe('OVERDUE');
    expect(a.level).toBe('critical');
    expect(a.data.count).toBe(2);
    expect(a.data.oldest).toBe('2026-11-15');
    expect(a.text).toContain('2 cuotas vencidas');
    expect(a.text).toContain('$ 200');
    expect(a.privateText).toBe('Tienes pagos vencidos.');
  });

  it('avisa el saldo en rojo solo dentro de 90 días, urgente si es en menos de 30', () => {
    const cash = (d: string) => ({
      firstRedDay: d,
      lowest: { date: d, balance: '-120000' },
    });
    const near = buildAlerts(facts({ cash: cash('2027-01-20') }))[0];
    expect(near.code).toBe('NEGATIVE_BALANCE');
    expect(near.level).toBe('critical');
    expect(near.text).toContain('será negativo el próximo 20 de enero de 2027');
    expect(buildAlerts(facts({ cash: cash('2027-03-20') }))[0].level).toBe(
      'warning',
    );
    expect(buildAlerts(facts({ cash: cash('2027-06-20') }))).toHaveLength(0);
    // Si cambia el día pero no el mes, sigue siendo el mismo aviso (no vuelve a salir después de ocultarlo).
    expect(
      buildAlerts(facts({ cash: cash('2027-01-21') }))[0].fingerprint,
    ).toBe(near.fingerprint);
  });

  it('avisa si el plan depende de un ingreso extraordinario sin confirmar', () => {
    const base = {
      cash: { firstRedDay: null, lowest: { date: TODAY, balance: '50000' } },
      cashWithoutExtra: {
        firstRedDay: '2027-02-01',
        lowest: { date: '2027-02-01', balance: '-1' },
        extraTotal: '1500000',
        names: ['Prima'],
      },
    };
    const [a] = buildAlerts(facts(base));
    expect(a.code).toBe('UNCONFIRMED_EXTRA_INCOME');
    expect(a.text).toContain('depende de Prima ($ 1.500.000)');
    // Si sin la prima tampoco hay rojo antes, no avisa.
    expect(
      buildAlerts(
        facts({
          ...base,
          cash: {
            firstRedDay: '2027-01-15',
            lowest: { date: '2027-01-15', balance: '-5' },
          },
        }),
      ).some((x) => x.code === 'UNCONFIRMED_EXTRA_INCOME'),
    ).toBe(false);
  });

  it('avisa la quincena con más gastos que ingresos y el pago planeado bajo el mínimo', () => {
    const alerts = buildAlerts(
      facts({
        fortnight: {
          from: '2027-01-01',
          to: '2027-01-15',
          income: '1000000',
          expense: '1250000',
        },
        plannedBelow: [
          {
            ref: 'card:t1',
            id: 't1',
            kind: 'card',
            name: 'Visa',
            date: '2027-01-25',
            planned: '80000',
            required: '120000',
          },
          // Muy lejos: no se mira todavía.
          {
            ref: 'card:t2',
            id: 't2',
            kind: 'card',
            name: 'Master',
            date: '2027-04-25',
            planned: '1',
            required: '2',
          },
        ],
      }),
    );
    expect(alerts.map((a) => a.code).sort()).toEqual([
      'FORTNIGHT_DEFICIT',
      'PLAN_BELOW_MINIMUM',
    ]);
    const q = alerts.find((a) => a.code === 'FORTNIGHT_DEFICIT');
    expect(q?.text).toContain('faltan $ 250.000');
    const b = alerts.find((a) => a.code === 'PLAN_BELOW_MINIMUM');
    expect(b?.text).toBe(
      'El pago presupuestado de Visa ($ 80.000) es inferior al mínimo ($ 120.000) del 25 de enero de 2027.',
    );
  });

  it('avisa el uso del cupo desde el % elegido y no cambia de huella por poquito', () => {
    const card = (used: string) => ({
      id: 't1',
      name: 'Visa',
      usedPct: used,
      owed: '850000',
      limit: '1000000',
    });
    const [a] = buildAlerts(facts({ cards: [card('85')] }));
    expect(a.text).toBe(
      'Tu tarjeta Visa está utilizando el 85 % del cupo disponible ($ 850.000 de $ 1.000.000).',
    );
    expect(buildAlerts(facts({ cards: [card('86.2')] }))[0].fingerprint).toBe(
      a.fingerprint,
    );
    expect(buildAlerts(facts({ cards: [card('91')] }))[0].fingerprint).not.toBe(
      a.fingerprint,
    );
    expect(buildAlerts(facts({ cards: [card('79.9')] }))).toHaveLength(0);
    expect(buildAlerts(facts({ cards: [card('100')] }))[0].level).toBe(
      'critical',
    );
  });

  it('sugiere solo el abono que la plata alcanza a cubrir, el que más meses ahorra', () => {
    const alerts = buildAlerts(
      facts({
        extraTips: [
          {
            creditId: 'a',
            name: 'Moto',
            amount: '500000',
            monthsSaved: 3,
            interestSaved: '210000',
            newEndDate: '2028-01-10',
            affordable: true,
          },
          {
            creditId: 'b',
            name: 'Carro',
            amount: '500000',
            monthsSaved: 5,
            interestSaved: '900000',
            newEndDate: '2029-01-10',
            affordable: false,
          },
          {
            creditId: 'c',
            name: 'Celular',
            amount: '500000',
            monthsSaved: 0,
            interestSaved: '5000',
            newEndDate: null,
            affordable: true,
          },
        ],
      }),
    );
    expect(alerts).toHaveLength(1);
    expect(alerts[0].text).toBe(
      'Si abonas $ 500.000 adicionales a Moto, terminarías 3 meses antes y te ahorrarías $ 210.000 de intereses (estimado).',
    );
  });

  it('cuenta lo bueno (deuda que termina, capital que bajó) y lo deja fuera de los mensajes de afuera', () => {
    const alerts = buildAlerts(
      facts({
        ending: [
          {
            ref: 'credit:c9',
            id: 'c9',
            kind: 'credit',
            name: 'Nevera',
            payoffDate: '2027-02-15',
            freedMonthly: '300000',
          },
        ],
        capitalReduced: { month: '2027-01', amount: '800000' },
        goals: [
          {
            id: 'g1',
            name: 'Viaje',
            status: 'BEHIND',
            neededMonthly: '250000',
            targetDate: '2027-12-01',
          },
        ],
      }),
    );
    expect(alerts.map((a) => a.text)).toEqual([
      'Tu meta Viaje va atrasada: para llegar el 1 de diciembre de 2027 necesitas $ 250.000 al mes.',
      'Al finalizar Nevera (15 de febrero de 2027) recuperarás $ 300.000 mensuales.',
      'Este mes has reducido tu capital pendiente en $ 800.000.',
    ]);
    expect(alertsForDigest(alerts).map((a) => a.code)).toEqual(['GOAL_BEHIND']);
  });

  it('ordena por urgencia y el texto privado no lleva cifras ni nombres', () => {
    const alerts = buildAlerts(
      facts({
        dues: [
          due(),
          due({
            ref: 'credit:c2',
            id: 'c2',
            name: 'Moto Yamaha',
            dueDate: '2026-12-01',
          }),
        ],
        cards: [
          { id: 't1', name: 'Visa Oro', usedPct: '90', owed: '9', limit: '10' },
        ],
        capitalReduced: { month: '2027-01', amount: '1' },
      }),
    );
    expect(alerts.map((a) => a.level)).toEqual([
      'critical',
      'warning',
      'info',
      'good',
    ]);
    for (const a of alerts) {
      expect(a.privateText).not.toMatch(/\d/);
      expect(a.privateText).not.toMatch(/Bancolombia|Yamaha|Visa/);
    }
  });

  it('el resumen de afuera sin permiso solo dice cuántos avisos hay', () => {
    const alerts = buildAlerts(
      facts({
        dues: [
          due(),
          due({ ref: 'credit:c2', id: 'c2', dueDate: '2026-12-01' }),
        ],
      }),
    );
    const quiet = alertDigest(alerts, { detail: false });
    expect(quiet.title).toBe('FerFinance');
    expect(quiet.body).toBe(
      'Tienes 2 avisos nuevos en FerFinance. Uno es urgente. Ábrelos en la app para ver el detalle.',
    );
    expect(quiet.lines.join(' ')).not.toMatch(/\$|Bancolombia/);
    const loud = alertDigest(alerts, { detail: true });
    expect(loud.lines.join(' ')).toContain('Bancolombia');
  });

  it('la huella es estable y corta', () => {
    expect(alertPrint(['a', 1, null])).toBe(alertPrint(['a', 1, null]));
    expect(alertPrint(['a', 1])).not.toBe(alertPrint(['a', 2]));
    expect(alertPrint(['x'])).toMatch(/^[0-9a-f]{8}$/);
  });
});

const moto: PurchaseInput = {
  name: 'Moto',
  price: '12000000',
  downPayment: '2000000',
  eaPercent: '24',
  termMonths: 36,
  insurance: '60000',
  fuel: '120000',
  maintenance: '50000',
  parking: '0',
  otherMonthly: null,
  soat: '600000',
  taxes: '240000',
  replacedMonthly: '350000',
};

describe('¿Puedo permitirme esta compra? (sección 21)', () => {
  it('calcula la cuota, los intereses y los costos de tenerla; la última cuota cierra', () => {
    const c = purchaseCosts(moto);
    const i = monthlyFromEa(dec('0.24'));
    expect(c.financed).toBe('10000000.00');
    expect(c.installment).toBe(
      annuityPayment(dec(10_000_000), i, 36).toDecimalPlaces(2).toFixed(2),
    );
    expect(c.termMonths).toBe(36);
    // Capital + intereses = lo que se paga en cuotas.
    expect(dec(c.totalInstallments).minus(c.totalInterest).toFixed(2)).toBe(
      '10000000.00',
    );
    // Costos al mes: 60.000 + 120.000 + 50.000 + (600.000 + 240.000) / 12 = 300.000.
    expect(c.runningMonthly).toBe('300000.00');
    expect(dec(c.ownershipMonthly).toFixed(2)).toBe(
      dec(c.installment).plus(300000).toFixed(2),
    );
    expect(c.netMonthly).toBe(dec(c.ownershipMonthly).minus(350000).toFixed(2));
    expect(c.afterNetMonthly).toBe('-50000.00');
    expect(c.totalDuringFinancing).toBe(
      dec(2000000)
        .plus(c.totalInstallments)
        .plus(dec(300000).times(36))
        .toFixed(2),
    );
  });

  it('de contado no hay cuota ni intereses', () => {
    const c = purchaseCosts(moto, moto.price);
    expect(c.financed).toBe('0.00');
    expect(c.installment).toBe('0.00');
    expect(c.totalInterest).toBe('0.00');
    expect(c.termMonths).toBe(0);
  });

  it('pide la tasa si se financia (nunca la inventa) y revisa la cuota inicial', () => {
    const err = (x: PurchaseInput) => {
      try {
        checkPurchase(x);
        return null;
      } catch (e) {
        return (e as EngineError).field;
      }
    };
    expect(err(moto)).toBeNull();
    expect(err({ ...moto, eaPercent: null })).toBe('eaPercent');
    expect(err({ ...moto, termMonths: null })).toBe('termMonths');
    expect(err({ ...moto, downPayment: '13000000' })).toBe('downPayment');
    expect(err({ ...moto, fuel: '-1' })).toBe('fuel');
    // De contado no hace falta tasa ni plazo.
    expect(
      err({
        ...moto,
        downPayment: moto.price,
        eaPercent: null,
        termMonths: null,
      }),
    ).toBeNull();
    // Sin intereses es una tasa de 0 escrita a propósito.
    expect(purchaseCosts({ ...moto, eaPercent: '0' }).totalInterest).toBe(
      '0.00',
    );
  });

  it('la cuota inicial más alta: la escrita, o la de siempre más el 10 % del precio', () => {
    expect(altDownOf(moto).toFixed(2)).toBe('3200000.00');
    expect(altDownOf({ ...moto, altDownPayment: '5000000' }).toFixed(2)).toBe(
      '5000000.00',
    );
    expect(altDownOf({ ...moto, downPayment: '11500000' }).toFixed(2)).toBe(
      '12000000.00',
    );
  });

  it('arma los cambios de cada opción para el simulador de escenarios', () => {
    const until = '2028-01-09';
    const now = purchasePlan(moto, 'NOW', TODAY, until);
    expect(now.changes.map((c) => [c.kind, c.date])).toEqual([
      ['EXPENSE_ONCE', TODAY],
      ['NEW_DEBT', addMonthsKey(TODAY, 1)],
      ['EXPENSE_MONTHLY', TODAY],
      ['EXPENSE_ONCE', TODAY],
      ['INCOME_MONTHLY', TODAY],
    ]);
    const debt = now.changes.find((c) => c.kind === 'NEW_DEBT');
    expect(debt?.amount).toBe('10000000.00');
    expect(debt?.eaRate).toBe('24');
    expect(debt?.termMonths).toBe(36);
    expect(purchasePlan(moto, 'IN_3', TODAY, until).date).toBe('2027-04-10');
    const cash = purchasePlan(moto, 'CASH', TODAY, until);
    expect(cash.changes.some((c) => c.kind === 'NEW_DEBT')).toBe(false);
    expect(cash.changes[0]).toMatchObject({
      kind: 'EXPENSE_ONCE',
      amount: '12000000.00',
    });
    expect(purchasePlan(moto, 'KEEP', TODAY, until).changes).toEqual([]);
    // El SOAT y los impuestos, cada año dentro del horizonte.
    const long = purchasePlan(moto, 'NOW', TODAY, '2029-12-31');
    expect(
      long.changes.filter((c) => c.name?.startsWith('SOAT')).map((c) => c.date),
    ).toEqual(['2027-01-10', '2028-01-10', '2029-01-10']);
  });

  const outcome = (
    variant: PurchaseOutcome['variant'],
    red: string | null,
    extra: Partial<PurchaseOutcome> = {},
  ): PurchaseOutcome => ({
    variant,
    date: TODAY,
    costs:
      variant === 'KEEP'
        ? null
        : purchaseCosts(
            moto,
            variant === 'CASH' ? moto.price : moto.downPayment,
          ),
    lowest: { date: '2027-03-01', balance: red ? '-50000' : '400000' },
    firstRedDay: red,
    redDays: red ? 3 : 0,
    closing: '1000000',
    debtFreeDate: null,
    totalInterest: '0',
    ...extra,
  });

  it('concluye con reglas: comprar ahora si no deja días en rojo y la cuota cabe', () => {
    const r = purchaseConclusion(
      [
        outcome('KEEP', null, { debtFreeDate: '2027-06-01' }),
        outcome('NOW', null, { debtFreeDate: '2030-02-10' }),
        outcome('CASH', '2027-01-10'),
      ],
      { name: 'la moto', capacityMonthly: '500000' },
    );
    expect(r.verdict).toBe('BUY_NOW');
    expect(r.best).toBe('NOW');
    expect(r.headline).toContain('puedes comprar la moto ahora');
    expect(r.lines.join(' ')).toContain(
      'La cuota cabe en tu capacidad de endeudamiento prudente ($ 500.000 al mes).',
    );
    expect(r.lines.join(' ')).toContain('De contado te ahorras');
    expect(r.lines.join(' ')).toContain(
      'pero tu saldo quedaría en rojo el 10 de enero de 2027',
    );
    expect(r.lines.join(' ')).toContain(
      'Tu fecha sin deudas pasaría del 1 de junio de 2027 al 10 de febrero de 2030 (32 meses después).',
    );
  });

  it('si la cuota pasa tu capacidad: con más cuota inicial, de contado o «alcanza, pero aprieta»', () => {
    const more = () =>
      outcome('MORE_DOWN', null, {
        costs: purchaseCosts(moto, altDownOf(moto)),
      });
    // La cuota de ahora (unos $ 380.000) no cabe en $ 350.000; con $ 3.200.000 de cuota inicial (unos $ 335.000) sí.
    const a = purchaseConclusion(
      [outcome('KEEP', null), outcome('NOW', null), more()],
      { name: 'la moto', capacityMonthly: '350000' },
    );
    expect(a.verdict).toBe('MORE_DOWN');
    expect(a.headline).toMatch(
      /^Con \$ 2\.000\.000 de cuota inicial, la cuota \(\$ 380\.\d{3},\d{2}\) pasa tu capacidad de endeudamiento prudente \(\$ 350\.000 al mes\)\. Con \$ 3\.200\.000, la cuota baja a \$ 33\d\.\d{3},\d{2} y cuadra/,
    );
    // Sin capacidad que alcance, de contado (sin cuota) es lo que cuadra.
    const b = purchaseConclusion(
      [
        outcome('KEEP', null),
        outcome('NOW', null),
        more(),
        outcome('CASH', null),
      ],
      { name: 'la moto', capacityMonthly: '0' },
    );
    expect(b.verdict).toBe('CASH');
    expect(b.headline).toContain('de contado no hay cuota');
    expect(b.lines.join(' ')).toContain(
      'seguiría pasando tu capacidad de endeudamiento prudente',
    );
    // Alcanza esperando 3 meses, pero pasándose de la capacidad.
    const c = purchaseConclusion(
      [
        outcome('KEEP', null),
        outcome('NOW', '2027-02-01'),
        outcome('IN_3', null),
        outcome('CASH', '2027-01-10'),
      ],
      { name: 'la moto', capacityMonthly: '300000' },
    );
    expect(c.verdict).toBe('TIGHT');
    expect(c.best).toBe('IN_3');
    expect(c.headline).toContain(
      'Tu saldo alcanzaría si esperas 3 meses, pero la cuota',
    );
    expect(c.headline).toContain('te quedaría muy poco margen');
  });

  it('esperar, de contado, todavía no, o primero cuadrar lo de hoy', () => {
    expect(
      purchaseConclusion(
        [
          outcome('KEEP', null),
          outcome('NOW', '2027-02-01'),
          outcome('IN_3', null),
        ],
        { name: 'x' },
      ).verdict,
    ).toBe('WAIT');
    expect(
      purchaseConclusion(
        [
          outcome('KEEP', null),
          outcome('NOW', '2027-02-01'),
          outcome('IN_3', '2027-05-01'),
          outcome('IN_6', null),
        ],
        { name: 'x' },
      ).best,
    ).toBe('IN_6');
    expect(
      purchaseConclusion(
        [
          outcome('KEEP', null),
          outcome('NOW', '2027-02-01'),
          outcome('CASH', null),
        ],
        { name: 'x' },
      ).verdict,
    ).toBe('CASH');
    expect(
      purchaseConclusion(
        [
          outcome('KEEP', null),
          outcome('NOW', '2027-02-01'),
          outcome('CASH', '2027-01-10'),
        ],
        { name: 'x' },
      ).verdict,
    ).toBe('NOT_YET');
    expect(
      purchaseConclusion(
        [outcome('KEEP', '2027-01-20'), outcome('NOW', '2027-01-15')],
        { name: 'x' },
      ).verdict,
    ).toBe('FIX_FIRST');
  });
});

describe('Gráficas de un crédito (sección 24)', () => {
  const schedule = buildSchedule({
    system: 'FRENCH',
    principal: 6_000_000,
    rate: { percent: '24', kind: 'EA' },
    startDate: '2026-11-20',
    firstDueDate: '2026-12-20',
    periods: 18,
  });

  it('capital frente a intereses por año: suma lo mismo que la tabla', () => {
    const years = yearSplit(schedule.rows);
    expect(years.map((y) => y.year)).toEqual(['2026', '2027', '2028']);
    const principal = years.reduce((s, y) => s.plus(y.principal), dec(0));
    const interest = years.reduce((s, y) => s.plus(y.interest), dec(0));
    expect(principal.toFixed(2)).toBe(schedule.summary.totalPrincipal);
    expect(interest.toFixed(2)).toBe(schedule.summary.totalInterest);
  });

  it('cada cuota se reparte en partes que suman la cuota', () => {
    const parts = installmentSplit(schedule.rows);
    expect(parts).toHaveLength(18);
    for (const p of parts)
      expect(dec(p.principal).plus(p.interest).plus(p.charges).toFixed(2)).toBe(
        p.payment,
      );
  });

  it('el saldo: lo real hasta hoy y lo proyectado desde hoy, unidos en el punto de hoy', () => {
    const pts = balanceTimeline({
      start: { date: '2026-11-20', balance: '6000000' },
      reductions: [
        { date: '2026-12-20', amount: '200000' },
        { date: '2027-01-05', amount: '500000' },
      ],
      today: TODAY,
      current: '5300000',
      future: [
        { date: '2027-01-20', balance: '5100000' },
        { date: '2027-02-20', balance: '4900000' },
      ],
    });
    expect(pts).toEqual([
      { date: '2026-11-20', real: '6000000.00', projected: null },
      { date: '2026-12-20', real: '5800000.00', projected: null },
      { date: '2027-01-05', real: '5300000.00', projected: null },
      { date: TODAY, real: '5300000.00', projected: '5300000.00' },
      { date: '2027-01-20', real: null, projected: '5100000.00' },
      { date: '2027-02-20', real: null, projected: '4900000.00' },
    ]);
  });

  it('lo pagado frente a lo que tocaba (lo ya vencido), acumulado por mes hasta el mes de hoy', () => {
    const pts = paidVsExpected({
      today: TODAY,
      expected: [
        { date: '2026-11-20', amount: 100 },
        { date: '2026-12-20', amount: 100 },
        { date: '2027-01-20', amount: 100 },
        { date: '2027-02-20', amount: 100 },
      ],
      paid: [
        { date: '2026-11-25', amount: 100 },
        { date: '2027-01-08', amount: 150 },
      ],
    });
    expect(pts).toEqual([
      { month: '2026-11', expected: '100.00', paid: '100.00' },
      { month: '2026-12', expected: '200.00', paid: '100.00' },
      // La del 20 de enero todavía no vence (hoy es 10): no cuenta como atrasada.
      { month: '2027-01', expected: '200.00', paid: '250.00' },
    ]);
    expect(paidVsExpected({ today: TODAY, expected: [], paid: [] })).toEqual(
      [],
    );
  });

  it('une series por fecha y deja un punto por día', () => {
    const merged = mergeSeries([
      {
        key: 'a',
        points: [
          { date: '2027-01-01', balance: 10 },
          { date: '2027-02-01', balance: 5 },
        ],
      },
      { key: 'b', points: [{ date: '2027-02-01', balance: 7 }] },
    ]);
    expect(merged).toEqual([
      { date: '2027-01-01', a: '10.00', b: null },
      { date: '2027-02-01', a: '5.00', b: '7.00' },
    ]);
    const pts = balancesOf(schedule.rows, '2026-11-20');
    expect(pts[0]).toEqual({ date: '2026-11-20', balance: '6000000.00' });
    expect(pts.at(-1)?.balance).toBe('0.00');
    expect(new Set(pts.map((p) => p.date)).size).toBe(pts.length);
  });
});
