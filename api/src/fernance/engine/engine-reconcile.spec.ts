import {
  buildSchedule,
  cents,
  D,
  dec,
  EngineError,
  moneyStr,
  positionOf,
  reconcile,
  stateAt,
  sumDec,
  type BankStatement,
  type Dec,
  type LoanHistory,
  type LoanSpec,
  type RecordedPayment,
  type ReconcileCauseCode,
  type ReconcileConcept,
  type ReconcileResult,
  type ScheduleRow,
} from './index';

/**
 * «Conciliar con el banco». Números genéricos: nada de los datos reales de nadie.
 *
 * Lo que «dice el banco» se calcula aquí aparte, con la fórmula escrita a mano, para no comprobar el motor contra sí
 * mismo.
 */

/** 12 millones al 24 % E.A. en 24 cuotas: desembolso el 20 de octubre, primera cuota el 20 de noviembre. */
const LOAN: LoanSpec = {
  system: 'FRENCH',
  principal: 12_000_000,
  rate: { percent: '24', kind: 'EA' },
  startDate: '2026-10-20',
  firstDueDate: '2026-11-20',
  periods: 24,
};

/** Interés compuesto de una parte de año: P × ((1 + E.A.)^años − 1). */
const grow = (base: Dec | string, ea: string, years: Dec): Dec =>
  cents(dec(base).times(dec(ea).plus(1).pow(years).minus(1)));
/** Una parte de mes con todos los meses iguales. */
const ofMonth = (days: number, length: number) =>
  new D(days).div(length).div(12);
const over = (days: number, year: number) => new D(days).div(year);

const rowsOf = (loan: LoanSpec) =>
  buildSchedule(loan).rows.filter((r) => r.kind === 'INSTALLMENT');
const ROWS = rowsOf(LOAN);
const row = (seq: number) => ROWS[seq - 1];

const partsOf = (r: ScheduleRow) => ({
  LATE_INTEREST: r.lateInterest,
  INTEREST: r.interest,
  INSURANCE: r.insurance,
  FEES: r.fees,
  PRINCIPAL: r.principal,
});

/** El pago completo de una cuota. */
const paid = (r: ScheduleRow, date = r.date): RecordedPayment => ({
  id: `pago-${r.date}`,
  date,
  amount: r.payment,
  covers: [{ dueDate: r.date, parts: partsOf(r) }],
  toLoan: moneyStr(dec(r.interest).plus(r.principal)),
});

/** Un abono a capital. */
const extra = (id: string, date: string, amount: string): RecordedPayment => ({
  id,
  date,
  amount,
  covers: [],
  extra: { date, amount, mode: 'REDUCE_TERM' },
  toLoan: amount,
});

const history = (
  payments: RecordedPayment[] = [paid(row(1))],
  loan: LoanSpec = LOAN,
): LoanHistory => ({ loan, startsOn: loan.startDate!, payments, closed: [] });

const compare = (
  statement: BankStatement,
  h: LoanHistory = history(),
): ReconcileResult => reconcile({ statement, history: h });

const codes = (r: ReconcileResult): ReconcileCauseCode[] =>
  r.causes.map((c) => c.code);
const cause = (r: ReconcileResult, code: ReconcileCauseCode) =>
  r.causes.find((c) => c.code === code)!;
const line = (r: ReconcileResult, concept: ReconcileConcept) =>
  r.rows.find((x) => x.concept === concept)!;

/** Todo lo que no cuadra tiene que quedar explicado por alguna causa. */
function everythingExplained(r: ReconcileResult) {
  for (const x of r.rows)
    if (x.matches === false)
      expect([x.concept, r.causes.flatMap((c) => c.concepts)]).toEqual([
        x.concept,
        expect.arrayContaining([x.concept]),
      ]);
}

/** El 5 de diciembre: la cuota de noviembre pagada y 15 de 30 días de intereses. */
const DAY = '2026-12-05';
const BALANCE = row(2).openingBalance;
const INTEREST = grow(BALANCE, '0.24', ofMonth(15, 30));

describe('conciliar: lo que FerFinance dice el día del extracto', () => {
  it('si el banco dice lo mismo, cuadra y no hay causas', () => {
    const r = compare({
      date: DAY,
      principal: BALANCE,
      interest: INTEREST,
      lateInterest: 0,
      insurance: 0,
      fees: 0,
      total: dec(BALANCE).plus(INTEREST),
      nextPayment: row(2).payment,
      nextDueDate: '2026-12-20',
    });
    expect(r.status).toBe('MATCH');
    expect(r.causes).toEqual([]);
    expect(r.action).toBe('NONE');
    expect(r.rows.map((x) => x.matches)).toEqual(r.rows.map(() => true));
    expect(line(r, 'PRINCIPAL')).toMatchObject({
      ours: BALANCE,
      bank: BALANCE,
      difference: '0.00',
      derived: false,
    });
    expect(line(r, 'INTEREST').ours).toBe(moneyStr(INTEREST));
    expect(line(r, 'NEXT_DUE_DATE')).toMatchObject({
      ours: '2026-12-20',
      days: 0,
      difference: null,
    });
    expect(r.next).toEqual({
      dueDate: '2026-12-20',
      amount: row(2).payment,
      left: row(2).payment,
      partial: false,
    });
    expect(r.overdue).toEqual({ count: 0, amount: '0.00' });
  });

  it('la diferencia es banco menos FerFinance', () => {
    const r = compare({
      date: DAY,
      principal: dec(BALANCE).plus(6000),
      nextDueDate: '2026-12-23',
    });
    expect(line(r, 'PRINCIPAL').difference).toBe('6000.00');
    expect(line(r, 'NEXT_DUE_DATE').days).toBe(3);
  });

  it('un extracto de antes de tus últimos pagos se compara sin ellos', () => {
    // Pagó la cuota de diciembre el día 20 y abonó el 22; el extracto es del 5.
    const h = history([
      paid(row(1)),
      paid(row(2)),
      extra('abono', '2026-12-22', '500000.00'),
    ]);
    const r = compare({ date: DAY, principal: BALANCE, interest: INTEREST }, h);
    expect(r.status).toBe('MATCH');
    expect(r.messages.map((m) => m.code)).toContain('LATER_PAYMENTS');
    expect(r.messages.find((m) => m.code === 'LATER_PAYMENTS')!.text).toContain(
      '2 pagos',
    );
    // Con los pagos ya hechos, el 23 de diciembre el capital es otro.
    const after = positionOf(stateAt(h, '2026-12-23'));
    expect(dec(after.principal).lt(row(2).closingBalance)).toBe(true);
  });

  it('los pagos del mismo día del extracto sí cuentan', () => {
    const h = history([paid(row(1)), paid(row(2))]);
    const r = compare(
      { date: '2026-12-20', principal: row(2).closingBalance },
      h,
    );
    expect(r.status).toBe('MATCH');
  });

  it('las cuotas marcadas como pagadas cuentan desde el día en que se pagaron', () => {
    const h: LoanHistory = {
      ...history([]),
      closed: [
        { dueDate: row(1).date, on: '2026-11-20' },
        { dueDate: row(2).date, on: '2026-12-18' },
      ],
    };
    expect(stateAt(h, '2026-12-10').open[0].dueDate).toBe(row(2).date);
    expect(stateAt(h, '2026-12-18').open[0].dueDate).toBe(row(3).date);
    const r = compare({ date: DAY, principal: BALANCE }, h);
    expect(r.status).toBe('MATCH');
  });
});

describe('conciliar: lo que el extracto no dice', () => {
  it('lo que ya suma el total deja lo demás en cero, y queda marcado', () => {
    const r = compare({
      date: DAY,
      principal: BALANCE,
      interest: INTEREST,
      total: dec(BALANCE).plus(INTEREST),
    });
    expect(r.status).toBe('MATCH');
    expect(line(r, 'INSURANCE')).toMatchObject({
      bank: '0.00',
      derived: true,
      matches: true,
    });
    expect(line(r, 'INTEREST').derived).toBe(false);
  });

  it('si falta un solo concepto, sale del total', () => {
    const r = compare({
      date: DAY,
      principal: BALANCE,
      lateInterest: 0,
      insurance: 0,
      fees: 0,
      total: dec(BALANCE).plus(INTEREST),
    });
    expect(line(r, 'INTEREST')).toMatchObject({
      bank: moneyStr(INTEREST),
      derived: true,
      matches: true,
    });
  });

  it('si faltan varios, no se inventa cuánto es cada uno', () => {
    const r = compare({
      date: DAY,
      principal: BALANCE,
      total: dec(BALANCE).plus(INTEREST),
    });
    expect(line(r, 'INTEREST')).toMatchObject({ bank: null, matches: null });
    expect(line(r, 'TOTAL').matches).toBe(true);
    expect(r.status).toBe('MATCH');
  });

  it('solo con el capital también se puede', () => {
    const r = compare({ date: DAY, principal: BALANCE });
    expect(r.status).toBe('MATCH');
    expect(r.rows.filter((x) => x.matches !== null)).toHaveLength(1);
  });

  it('el saldo total es solo el capital: no es un error', () => {
    const r = compare({ date: DAY, principal: BALANCE, total: BALANCE });
    expect(codes(r)).toEqual(['TOTAL_IS_PRINCIPAL']);
    expect(r.status).toBe('EXPECTED');
    expect(cause(r, 'TOTAL_IS_PRINCIPAL')).toMatchObject({
      harmless: true,
      certainty: 'EXACT',
      amount: moneyStr(INTEREST.neg()),
    });
    everythingExplained(r);
  });

  it('lo que escribiste no suma el total: pide revisarlo antes de corregir', () => {
    const r = compare({
      date: DAY,
      principal: BALANCE,
      interest: INTEREST,
      lateInterest: 0,
      insurance: 0,
      fees: 0,
      total: dec(BALANCE).plus(INTEREST).plus(40_000),
    });
    expect(codes(r)).toEqual(['STATEMENT_SUM']);
    expect(cause(r, 'STATEMENT_SUM').amount).toBe('40000.00');
    expect(r.action).toBe('CHECK_STATEMENT');
    // También si lo escrito pasa del total, aunque falten conceptos.
    const over2 = compare({
      date: DAY,
      principal: BALANCE,
      interest: INTEREST,
      total: dec(BALANCE).minus(100_000),
    });
    expect(codes(over2)).toEqual(['STATEMENT_SUM']);
  });

  it('rechaza lo que no sirve, con el campo que hay que revisar', () => {
    const fails = (s: BankStatement, field: string) => {
      try {
        compare(s);
      } catch (e) {
        expect(e).toBeInstanceOf(EngineError);
        expect((e as EngineError).field).toBe(field);
        return;
      }
      throw new Error(`Tenía que fallar por ${field}.`);
    };
    fails({ date: '2026-13-40', principal: 1 }, 'date');
    fails({ date: DAY }, 'principal');
    fails({ date: DAY, interest: 1000 }, 'principal');
    fails({ date: DAY, principal: -1 }, 'principal');
    fails({ date: DAY, principal: 1, insurance: 'abc' }, 'insurance');
    fails(
      { date: DAY, principal: 1, nextDueDate: '2026-12-01' },
      'nextDueDate',
    );
    fails(
      { date: DAY, principal: 1, nextDueDate: '2026-02-30' },
      'nextDueDate',
    );
    // Antes de la fecha del saldo no hay con qué comparar.
    fails({ date: '2026-10-19', principal: 1 }, 'date');
  });
});

describe('conciliar: los intereses', () => {
  const withInterest = (interest: Dec, h?: LoanHistory) =>
    compare({ date: DAY, principal: BALANCE, interest }, h);

  it('el banco cuenta los días reales sobre 365', () => {
    const bank = grow(BALANCE, '0.24', over(15, 365));
    const r = withInterest(bank);
    expect(codes(r)).toEqual(['DAY_COUNT']);
    expect(cause(r, 'DAY_COUNT')).toMatchObject({
      dayCount: 'ACT_365',
      certainty: 'EXACT',
      harmless: true,
      amount: moneyStr(bank.minus(INTEREST)),
    });
    expect(r.dayCount).toBe('ACT_365');
    expect(r.status).toBe('EXPECTED');
  });

  it('y al revés: FerFinance por días reales y el banco con meses iguales', () => {
    const loan: LoanSpec = { ...LOAN, dayCount: 'ACT_365' };
    const [first, second] = rowsOf(loan);
    const h = history([paid(first)], loan);
    const r = compare(
      {
        date: '2026-12-10',
        principal: second.openingBalance,
        interest: grow(second.openingBalance, '0.24', over(20, 360)),
      },
      h,
    );
    expect(codes(r)).toEqual(['DAY_COUNT']);
    // Con meses de 30 días y con 360 da lo mismo ese día: se dicen las dos y se propone la más usual.
    expect(r.dayCount).toBe('D30_360');
    expect(cause(r, 'DAY_COUNT').text).toContain('360');
  });

  it('el banco reparte la tasa del mes por días (interés simple)', () => {
    const em = dec('1.24').pow(new D(1).div(12)).minus(1);
    const bank = cents(dec(BALANCE).times(em).times(15).div(30));
    const r = withInterest(bank);
    expect(codes(r)).toEqual(['SIMPLE_INTEREST']);
    expect(r.status).toBe('EXPECTED');
    // También si cuenta un día más.
    const more = cents(dec(BALANCE).times(em).times(16).div(30));
    expect(codes(withInterest(more))).toEqual(['SIMPLE_INTEREST']);
    expect(cause(withInterest(more), 'SIMPLE_INTEREST').text).toContain(
      'un día más',
    );
  });

  it('el banco cuenta un día más: es usual; cinco más: hay que mirar la fecha', () => {
    const one = withInterest(grow(BALANCE, '0.24', ofMonth(16, 30)));
    expect(codes(one)).toEqual(['INTEREST_DAYS']);
    expect(cause(one, 'INTEREST_DAYS')).toMatchObject({
      harmless: true,
      action: 'NONE',
      title: 'El banco cuenta 1 día más',
    });
    const five = withInterest(grow(BALANCE, '0.24', ofMonth(20, 30)));
    expect(cause(five, 'INTEREST_DAYS')).toMatchObject({
      harmless: false,
      action: 'CORRECT',
      title: 'El banco cuenta 5 días más',
    });
    const less = withInterest(grow(BALANCE, '0.24', ofMonth(12, 30)));
    expect(cause(less, 'INTEREST_DAYS').title).toBe(
      'El banco cuenta 3 días menos',
    );
  });

  it('otra tasa: la dice, pero pide confirmarla y nunca la cambia sola', () => {
    const r = withInterest(grow(BALANCE, '0.27', ofMonth(15, 30)));
    expect(codes(r)).toEqual(['RATE']);
    expect(cause(r, 'RATE')).toMatchObject({
      certainty: 'CHECK',
      harmless: false,
      action: 'CHANGE_TERMS',
    });
    expect(cause(r, 'RATE').text).toContain('27,00% E.A.');
    expect(cause(r, 'RATE').text).toContain('24,00% E.A.');
    expect(r.action).toBe('CHANGE_TERMS');
  });

  it('la misma tasa con más decimales no es un error', () => {
    const r = withInterest(grow(BALANCE, '0.2404', ofMonth(15, 30)));
    expect(codes(r)).toEqual(['RATE']);
    expect(cause(r, 'RATE').harmless).toBe(true);
    expect(r.status).toBe('EXPECTED');
  });

  it('el extracto trae los intereses de toda la próxima cuota', () => {
    const r = withInterest(dec(row(2).interest));
    expect(codes(r)).toEqual(['INTEREST_WHOLE_INSTALLMENT']);
    expect(r.status).toBe('EXPECTED');
  });

  it('el extracto no trae los intereses que van corriendo', () => {
    const r = compare({ date: DAY, principal: BALANCE, interest: 0 });
    expect(codes(r)).toEqual(['INTEREST_NOT_SHOWN']);
    expect(r.status).toBe('EXPECTED');
  });

  it('solo con el total: la causa es probable, no segura', () => {
    const bank = grow(BALANCE, '0.24', over(15, 365));
    const r = compare({ date: DAY, total: dec(BALANCE).plus(bank) });
    expect(codes(r)).toEqual(['DAY_COUNT']);
    expect(cause(r, 'DAY_COUNT')).toMatchObject({
      certainty: 'LIKELY',
      concepts: ['TOTAL'],
    });
    everythingExplained(r);
  });

  it('sin tasa anotada: dice que falta, no inventa una', () => {
    const loan: LoanSpec = {
      ...LOAN,
      system: 'ZERO_INTEREST',
      rate: null,
    };
    const [first, second] = rowsOf(loan);
    const r = compare(
      { date: DAY, principal: second.openingBalance, interest: 80_000 },
      history([paid(first)], loan),
    );
    expect(codes(r)).toEqual(['NO_RATE']);
    expect(r.action).toBe('CHANGE_TERMS');
  });

  it('unos pesos de redondeo no son un error', () => {
    const r = compare({
      date: DAY,
      principal: dec(BALANCE).plus(2),
      interest: INTEREST.minus(3),
      nextPayment: dec(row(2).payment).toDecimalPlaces(0, D.ROUND_UP),
    });
    expect(codes(r)).toEqual(['ROUNDING']);
    expect(r.status).toBe('EXPECTED');
    everythingExplained(r);
  });
});

describe('conciliar: el capital y los pagos', () => {
  it('falta registrar la cuota: con ella todo cuadra, también los intereses y la próxima cuota', () => {
    // El banco ya aplicó la cuota del 20 de diciembre; en FerFinance sigue sin pagar.
    const r = compare({
      date: '2026-12-28',
      principal: row(2).closingBalance,
      interest: grow(row(2).closingBalance, '0.24', ofMonth(8, 31)),
      lateInterest: 0,
      insurance: 0,
      fees: 0,
      total: dec(row(2).closingBalance).plus(
        grow(row(2).closingBalance, '0.24', ofMonth(8, 31)),
      ),
      nextPayment: row(3).payment,
      nextDueDate: '2027-01-20',
    });
    expect(codes(r)).toEqual(['PAYMENT_MISSING']);
    expect(cause(r, 'PAYMENT_MISSING')).toMatchObject({
      certainty: 'EXACT',
      harmless: false,
      action: 'REGISTER_PAYMENT',
      amount: moneyStr(dec(row(2).principal).neg()),
    });
    expect(r.action).toBe('REGISTER_PAYMENT');
    expect(r.overdue).toEqual({ count: 1, amount: row(2).payment });
    everythingExplained(r);
  });

  it('faltan dos cuotas', () => {
    const r = compare({
      date: '2027-01-25',
      principal: row(3).closingBalance,
    });
    expect(codes(r)).toEqual(['PAYMENT_MISSING']);
    expect(cause(r, 'PAYMENT_MISSING').text).toContain('las 2 cuotas');
  });

  it('falta una cuota que se pagó antes de vencer: encuentra el día', () => {
    // El banco la aplicó el 1 de diciembre (11 días de intereses) y el extracto es del 5.
    const due = grow(BALANCE, '0.24', ofMonth(11, 30));
    const principal = dec(BALANCE).minus(dec(row(2).payment).minus(due));
    const r = compare({
      date: DAY,
      principal,
      interest: grow(principal, '0.24', ofMonth(4, 30)),
    });
    expect(codes(r)[0]).toBe('PAYMENT_MISSING');
    expect(cause(r, 'PAYMENT_MISSING').text).toContain('1 de diciembre');
    everythingExplained(r);
  });

  it('solo con el total también encuentra el pago que falta, como probable', () => {
    const r = compare({
      date: '2026-12-28',
      total: dec(row(2).closingBalance).plus(
        grow(row(2).closingBalance, '0.24', ofMonth(8, 31)),
      ),
    });
    expect(codes(r)).toEqual(['PAYMENT_MISSING']);
    expect(cause(r, 'PAYMENT_MISSING').certainty).toBe('LIKELY');
    everythingExplained(r);
  });

  it('el banco todavía no aplicó un pago reciente: sugiere esperar', () => {
    const h = history([paid(row(1)), paid(row(2))]);
    const r = compare(
      {
        date: '2026-12-20',
        principal: row(2).openingBalance,
        interest: row(2).interest,
        nextDueDate: '2026-12-20',
        nextPayment: row(2).payment,
      },
      h,
    );
    expect(codes(r)).toEqual(['PAYMENT_NOT_IN_BANK']);
    expect(cause(r, 'PAYMENT_NOT_IN_BANK')).toMatchObject({
      certainty: 'EXACT',
      action: 'WAIT',
      amount: moneyStr(row(2).principal),
    });
    everythingExplained(r);
  });

  it('un abono anotado dos veces', () => {
    const one = extra('a', '2026-12-01', '700000.00');
    const twice = history([paid(row(1)), one, { ...one, id: 'b' }]);
    const once = positionOf(stateAt(history([paid(row(1)), one]), DAY));
    const r = compare({ date: DAY, principal: once.principal }, twice);
    expect(codes(r)).toEqual(['PAYMENT_REPEATED']);
    expect(r.action).toBe('REVIEW_PAYMENTS');
  });

  it('el banco aplica el pago el día en que se hace', () => {
    // Pagó la cuota del 20 de diciembre el día 10 (20 días de intereses); el extracto es del 31.
    const h = history([paid(row(1)), paid(row(2), '2026-12-10')]);
    const due = grow(BALANCE, '0.24', ofMonth(20, 30));
    const principal = dec(BALANCE).minus(dec(row(2).payment).minus(due));
    // Del 10 al 20 de diciembre van 10 de 30 días y del 20 al 31, 11 de 31.
    const first = grow(principal, '0.24', ofMonth(10, 30));
    const interest = first.plus(grow(principal, '0.24', ofMonth(11, 31)));
    const r = compare({ date: '2026-12-31', principal, interest }, h);
    expect(codes(r)[0]).toBe('APPLIED_WHEN_PAID');
    expect(cause(r, 'APPLIED_WHEN_PAID')).toMatchObject({
      certainty: 'EXACT',
      action: 'CORRECT',
    });
    everythingExplained(r);
  });

  it('el banco aplicó el abono unos días después', () => {
    const h = history([paid(row(1)), extra('a', '2026-11-30', '2000000.00')]);
    // Lo aplicó el 2 de diciembre: 12 días de intereses y lo demás a capital.
    const due = grow(BALANCE, '0.24', ofMonth(12, 30));
    const principal = dec(BALANCE).minus(dec(2_000_000).minus(due));
    const r = compare({ date: '2026-12-10', principal }, h);
    expect(codes(r)).toEqual(['EXTRA_DATE']);
    expect(cause(r, 'EXTRA_DATE').text).toContain('2 de diciembre');
  });

  it('un capital que no es el valor de una cuota: lo dice sin inventar la razón', () => {
    const lower = dec(BALANCE).minus(150_000);
    const r = compare({
      date: DAY,
      principal: lower,
      interest: grow(lower, '0.24', ofMonth(15, 30)),
    });
    expect(codes(r).sort()).toEqual([
      'INTEREST_FROM_PRINCIPAL',
      'PRINCIPAL_LOWER',
    ]);
    expect(cause(r, 'PRINCIPAL_LOWER')).toMatchObject({
      certainty: 'CHECK',
      amount: '-150000.00',
      action: 'CORRECT',
    });
    expect(r.status).toBe('DIFFERENT');
    everythingExplained(r);
    const higher = compare({ date: DAY, principal: dec(BALANCE).plus(90_000) });
    expect(codes(higher)).toEqual(['PRINCIPAL_HIGHER']);
  });

  it('el banco pone aparte el capital vencido y suma lo vencido a la próxima cuota', () => {
    const r = compare({
      date: '2027-01-25',
      principal: row(4).openingBalance,
      nextPayment: sumDec([row(2), row(3), row(4)].map((x) => dec(x.payment))),
      nextDueDate: '2027-02-20',
    });
    // Con las dos cuotas pagadas el capital también daría eso: la causa que se muestra es el pago que falta.
    expect(codes(r)[0]).toBe('PAYMENT_MISSING');
    expect(codes(r)).toContain('NEXT_WITH_OVERDUE');
    everythingExplained(r);
  });

  it('la mora que cobra el banco', () => {
    const at = positionOf(stateAt(history(), '2026-12-28'));
    const r = compare({
      date: '2026-12-28',
      principal: at.principal,
      interest: at.interest,
      lateInterest: 4_300,
      insurance: 0,
      fees: 0,
      total: dec(at.currentDebt).plus(4_300),
    });
    expect(codes(r)).toEqual(['LATE_NOT_RECORDED']);
    expect(cause(r, 'LATE_NOT_RECORDED')).toMatchObject({
      concepts: ['LATE_INTEREST', 'TOTAL'],
      amount: '4300.00',
      action: 'CORRECT',
    });
    everythingExplained(r);
  });

  it('un crédito que en FerFinance ya está pagado y el banco todavía cobra', () => {
    const at = stateAt(history(), DAY);
    const due = positionOf(at);
    const payoff: RecordedPayment = {
      id: 'cancelar',
      date: DAY,
      amount: due.currentDebt,
      covers: [],
      extra: {
        date: DAY,
        amount: '999999999999.99',
        mode: 'REDUCE_TERM',
        settlesCharges: true,
      },
      toLoan: due.currentDebt,
      paysOff: true,
    };
    const h = history([paid(row(1)), payoff]);
    const r = compare({ date: '2026-12-15', principal: 0, total: 9_500 }, h);
    expect(codes(r)).toEqual(['PAID_OFF_HERE']);
    expect(r.action).toBe('REVIEW_PAYMENTS');
    expect(r.next).toBeNull();
    everythingExplained(r);
    // Y si el banco también lo tiene en cero, cuadra.
    expect(
      compare({ date: '2026-12-15', principal: 0, total: 0 }, h).status,
    ).toBe('MATCH');
  });
});

describe('conciliar: seguros y otros cargos', () => {
  const insured: LoanSpec = {
    ...LOAN,
    charges: [
      {
        name: 'Seguro de vida',
        type: 'LIFE_INSURANCE',
        calc: 'FIXED',
        value: 9_000,
        frequency: 'EVERY_PERIOD',
        included: false,
      },
    ],
  };
  const rows = rowsOf(insured);
  const h = history([paid(rows[0])], insured);
  const base = { date: DAY, principal: rows[1].openingBalance };

  it('el seguro anotado en «otros cargos» está en otro concepto: la deuda es la misma', () => {
    const loan: LoanSpec = {
      ...LOAN,
      installment: 700_000,
      periods: null,
      accrued: { interest: 60_000, other: 9_000 },
    };
    const same = history([], loan);
    const r = compare(
      {
        date: '2026-10-20',
        principal: 12_000_000,
        interest: 60_000,
        insurance: 9_000,
        total: 12_069_000,
      },
      same,
    );
    expect(codes(r)).toEqual(['OTHER_CONCEPT']);
    expect(cause(r, 'OTHER_CONCEPT')).toMatchObject({
      certainty: 'EXACT',
      concepts: ['INSURANCE', 'FEES'],
      amount: '9000.00',
      action: 'CORRECT',
    });
    expect(line(r, 'TOTAL').matches).toBe(true);
    everythingExplained(r);
  });

  it('el seguro del periodo que va corriendo, completo o por días', () => {
    const whole = compare({ ...base, insurance: 9_000 }, h);
    expect(codes(whole)).toEqual(['CHARGE_RUNNING']);
    expect(whole.status).toBe('EXPECTED');
    const byDays = compare({ ...base, insurance: 4_500 }, h);
    expect(codes(byDays)).toEqual(['CHARGE_RUNNING']);
  });

  it('solo con el total: reconoce el seguro que va corriendo', () => {
    const interest = grow(base.principal, '0.24', ofMonth(15, 30));
    const r = compare(
      {
        ...base,
        interest,
        total: dec(base.principal).plus(interest).plus(9_000),
      },
      h,
    );
    expect(codes(r)).toEqual(['CHARGE_RUNNING']);
    expect(cause(r, 'CHARGE_RUNNING')).toMatchObject({
      certainty: 'LIKELY',
      concepts: ['TOTAL'],
    });
    everythingExplained(r);
  });

  it('un crédito sin seguros anotados y un seguro que vale distinto', () => {
    const none = compare({
      date: DAY,
      principal: BALANCE,
      insurance: 7_700,
    });
    expect(codes(none)).toEqual(['CHARGE_MISSING']);
    expect(none.action).toBe('CHANGE_TERMS');
    const other = compare({ ...base, insurance: 7_700 }, h);
    expect(codes(other)).toEqual(['CHARGE_VALUE']);
    expect(other.action).toBe('CORRECT');
  });
});

describe('conciliar: la próxima cuota y su fecha', () => {
  /** La cuota del 20 de diciembre, pagada en parte el 1. */
  const cover = dec(row(2).payment).minus(50_000);
  const partial: RecordedPayment = {
    id: 'parte',
    date: '2026-12-01',
    amount: moneyStr(cover),
    covers: [
      {
        dueDate: row(2).date,
        parts: {
          INTEREST: row(2).interest,
          PRINCIPAL: moneyStr(cover.minus(row(2).interest)),
        },
      },
    ],
    toLoan: moneyStr(cover),
  };
  const h = history([paid(row(1)), partial]);

  it('la cuota completa de una que ya pagaste en parte', () => {
    const principal = positionOf(stateAt(h, DAY)).principal;
    const r = compare({ date: DAY, principal, nextPayment: row(2).payment }, h);
    expect(line(r, 'NEXT_PAYMENT')).toMatchObject({
      ours: '50000.00',
      difference: moneyStr(cover),
    });
    expect(codes(r)).toEqual(['NEXT_FULL_INSTALLMENT']);
    expect(r.status).toBe('EXPECTED');
  });

  it('el banco ya la da por pagada: una sola causa explica el valor y la fecha', () => {
    const principal = positionOf(stateAt(h, DAY)).principal;
    const r = compare(
      {
        date: DAY,
        principal,
        nextPayment: row(3).payment,
        nextDueDate: '2027-01-20',
      },
      h,
    );
    expect(codes(r)).toEqual(['DUE_ALREADY_PAID']);
    expect(cause(r, 'DUE_ALREADY_PAID')).toMatchObject({
      concepts: ['NEXT_PAYMENT', 'NEXT_DUE_DATE'],
      action: 'CORRECT',
    });
    everythingExplained(r);
  });

  it('el banco corre la fecha del domingo al lunes', () => {
    // El 20 de diciembre de 2026 es domingo.
    const r = compare({
      date: DAY,
      principal: BALANCE,
      nextDueDate: '2026-12-21',
    });
    expect(codes(r)).toEqual(['DUE_WEEKEND']);
    expect(cause(r, 'DUE_WEEKEND').text).toContain('domingo');
    expect(r.status).toBe('EXPECTED');
  });

  it('el banco cobra otro día del mes', () => {
    const r = compare({
      date: DAY,
      principal: BALANCE,
      nextDueDate: '2026-12-28',
    });
    expect(codes(r)).toEqual(['DUE_OTHER_DAY']);
    expect(line(r, 'NEXT_DUE_DATE').days).toBe(8);
  });

  it('el banco espera una cuota que en FerFinance ya está pagada', () => {
    const paidAhead = history([paid(row(1)), paid(row(2), '2026-12-04')]);
    const at = positionOf(stateAt(paidAhead, DAY));
    const r = compare(
      { date: DAY, principal: at.principal, nextDueDate: '2026-12-20' },
      paidAhead,
    );
    expect(codes(r)).toEqual(['DUE_STILL_PENDING']);
    expect(r.action).toBe('WAIT');
  });

  it('solo la primera cuota es distinta: suma otros cargos', () => {
    const loan: LoanSpec = {
      ...LOAN,
      installment: 700_000,
      periods: null,
      accrued: { interest: 60_000, other: 9_000 },
    };
    const first = history([], loan);
    const r = compare(
      { date: '2026-10-20', principal: 12_000_000, nextPayment: 700_000 },
      first,
    );
    expect(line(r, 'NEXT_PAYMENT').ours).toBe('709000.00');
    expect(codes(r)).toEqual(['NEXT_FIRST_DIFFERENT']);
    const c = cause(r, 'NEXT_FIRST_DIFFERENT');
    expect(c.text).toContain('suma $ 9.000 de cargos');
    // No es una diferencia de forma: la cuota de FerFinance quedó más alta y la corrección la arregla.
    expect(c.harmless).toBe(false);
    expect(c.action).toBe('CORRECT');
    everythingExplained(r);
  });

  it('el banco muestra la cuota sin los seguros que cobra todos los meses', () => {
    const loan: LoanSpec = {
      ...LOAN,
      charges: [
        {
          name: 'Seguro de vida',
          type: 'LIFE_INSURANCE',
          calc: 'FIXED',
          value: 9_000,
          frequency: 'EVERY_PERIOD',
          included: false,
        },
      ],
    };
    const first = history([], loan);
    const mine = dec(
      buildSchedule(loan).rows.find((x) => x.kind === 'INSTALLMENT')!.payment,
    );
    const r = compare(
      {
        date: '2026-10-20',
        principal: 12_000_000,
        nextPayment: mine.minus(9_000),
      },
      first,
    );
    expect(codes(r)).toEqual(['NEXT_WITHOUT_CHARGES']);
    expect(cause(r, 'NEXT_WITHOUT_CHARGES').action).toBe('NONE');
    everythingExplained(r);
  });

  it('un valor de cuota que no se explica: pide mirar el extracto', () => {
    const r = compare({
      date: DAY,
      principal: BALANCE,
      nextPayment: dec(row(2).payment).plus(31_000),
    });
    expect(codes(r)).toEqual(['NEXT_VALUE']);
    expect(cause(r, 'NEXT_VALUE').amount).toBe('31000.00');
  });
});

/** Un generador repetible (mulberry32). */
function rng(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('conciliar: 300 créditos al azar (propiedades)', () => {
  const next = rng(20261222);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)];
  const int = (a: number, b: number) => a + Math.floor(next() * (b - a + 1));

  const cases = Array.from({ length: 300 }, () => {
    const system = pick([
      'FRENCH',
      'FRENCH',
      'GERMAN',
      'AMERICAN',
      'CUSTOM',
    ] as const);
    const periods = int(3, 48);
    const principal = int(5, 400) * 100_000;
    const loan: LoanSpec = {
      system,
      principal,
      rate: { percent: String(int(0, 45)), kind: 'EA' },
      dayCount: pick([
        'MONTHLY_UNIFORM',
        'MONTHLY_UNIFORM',
        'ACT_365',
        'ACT_360',
        'D30_360',
      ] as const),
      startDate: '2026-01-15',
      firstDueDate: '2026-02-15',
      periods: system === 'CUSTOM' ? null : periods,
      customDefault:
        system === 'CUSTOM' ? Math.ceil(principal / 20 / 1000) * 1000 : null,
      charges:
        next() < 0.4
          ? [
              {
                name: 'Seguro',
                type: 'LIFE_INSURANCE',
                calc: 'FIXED',
                value: int(1, 20) * 1000,
                frequency: 'EVERY_PERIOD',
                included: false,
              },
            ]
          : [],
    };
    const rows = rowsOf(loan);
    const done = Math.min(int(0, 5), rows.length - 2);
    const payments = rows
      .slice(0, Math.max(0, done))
      .map((r) => paid(r, r.date));
    // El extracto, unos días después de la última cuota pagada (a veces con la siguiente ya vencida).
    const last = done > 0 ? rows[done - 1].date : loan.startDate!;
    const when = new Date(`${last}T12:00:00Z`);
    when.setUTCDate(when.getUTCDate() + int(0, 40));
    return {
      h: history(payments, loan),
      date: when.toISOString().slice(0, 10),
    };
  });

  it('comparar con los mismos valores siempre cuadra y no encuentra causas', () => {
    for (const { h, date } of cases) {
      const state = stateAt(h, date);
      const p = positionOf(state);
      const first = state.open.find((o) => o.dueDate >= date);
      const r = compare(
        {
          date,
          principal: p.principal,
          interest: p.interest,
          lateInterest: p.lateInterest,
          insurance: p.insurance,
          fees: p.fees,
          total: p.currentDebt,
          nextPayment: first?.amount,
          nextDueDate: first?.dueDate,
        },
        h,
      );
      expect(r.status).toBe('MATCH');
      expect(r.causes).toEqual([]);
    }
  });

  it('con valores cambiados al azar nunca falla y todo lo que no cuadra queda explicado', () => {
    const move = (v: string, by: number) =>
      moneyStr(dec(v).plus(by).isNegative() ? 0 : dec(v).plus(by));
    for (const { h, date } of cases) {
      const state = stateAt(h, date);
      const p = positionOf(state);
      const first = state.open.find((o) => o.dueDate >= date);
      const some = (v: string, scale: number) =>
        next() < 0.35
          ? undefined
          : next() < 0.5
            ? v
            : move(v, int(-scale, scale));
      const statement: BankStatement = {
        date,
        principal: move(p.principal, next() < 0.5 ? 0 : int(-900_000, 900_000)),
        interest: some(p.interest, 60_000),
        lateInterest: some(p.lateInterest, 9_000),
        insurance: some(p.insurance, 20_000),
        fees: some(p.fees, 9_000),
        total: some(p.currentDebt, 900_000),
        nextPayment: first && some(moneyStr(first.amount), 90_000),
        nextDueDate:
          first && next() < 0.5
            ? new Date(
                Date.parse(`${first.dueDate}T12:00:00Z`) +
                  int(0, 40) * 86_400_000,
              )
                .toISOString()
                .slice(0, 10)
            : undefined,
      };
      const r = compare(statement, h);
      everythingExplained(r);
      expect(r.status === 'MATCH').toBe(
        r.rows.every((x) => x.matches !== false),
      );
      // Una causa que «da igual que el banco» nunca explica algo que ya cuadraba.
      for (const c of r.causes) {
        expect(c.concepts.length).toBeGreaterThan(0);
        expect(new Set(c.concepts).size).toBe(c.concepts.length);
        expect(c.text).not.toMatch(/undefined|NaN|null/);
      }
    }
  });
});
