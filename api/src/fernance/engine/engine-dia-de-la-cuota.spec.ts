import {
  addMonthsKey,
  applyScenario,
  cashRows,
  projectDebt,
  type DebtSpec,
} from '.';

/** El día en que se paga la cuota de un crédito: solo cambia cuándo sale la plata. Números genéricos: nada de los datos
 * reales de nadie. */

const INTEREST = [20_000, 15_000, 10_000, 5_000];
const credit = (over: Partial<DebtSpec> = {}): DebtSpec => ({
  key: 'credit:a',
  name: 'Préstamo',
  balance: 1_000_000,
  monthlyRate: '0.02',
  dues: INTEREST.map((interest, k) => ({
    date: addMonthsKey('2027-03-13', k),
    amount: 250_000 + interest,
    interest,
  })),
  duesCloseDebt: true,
  firstPaymentDate: '2027-03-13',
  paymentDay: 13,
  steps: [],
  today: '2027-03-01',
  ...over,
});
const day = (over: object = {}) => ({
  kind: 'RECURRING' as const,
  amount: null,
  startDate: '2027-03-01',
  dayOfMonth: 4,
  ...over,
});
const outs = (d: DebtSpec) =>
  cashRows(projectDebt(d).rows).map((r) => [r.date, Number(r.payment)]);

describe('El día en que pagas la cuota de un crédito', () => {
  it('cada cuota sale ese día con su propio valor', () => {
    expect(outs(credit({ steps: [day()] }))).toEqual([
      ['2027-03-04', 270_000],
      ['2027-04-04', 265_000],
      ['2027-05-04', 260_000],
      ['2027-06-04', 255_000],
    ]);
  });

  it('no cambia cuotas, intereses, avisos ni lo que se libera', () => {
    const a = projectDebt(credit());
    const b = projectDebt(credit({ steps: [day()] }));
    const same = (p: typeof a) => ({
      rows: p.rows.map((r) => [r.date, r.payment, r.interest, r.closing]),
      end: p.payoffDate,
      freed: p.freed,
      messages: p.messages,
      interest: p.totalInterest,
    });
    expect(same(b)).toEqual(same(a));
  });

  it('desde un mes y por un número de veces', () => {
    expect(
      outs(
        credit({ steps: [day({ startDate: '2027-04-04', repetitions: 1 })] }),
      ),
    ).toEqual([
      ['2027-03-13', 270_000],
      ['2027-04-04', 265_000],
      ['2027-05-13', 260_000],
      ['2027-06-13', 255_000],
    ]);
  });

  it('un día mayor que el de la cuota es del mes anterior, y uno que ya pasó cuenta hoy', () => {
    expect(
      outs(credit({ steps: [day({ dayOfMonth: 31 })] })).map((x) => x[0]),
    ).toEqual(['2027-03-13', '2027-03-31', '2027-04-30', '2027-05-31']);
    expect(outs(credit({ steps: [day()], today: '2027-03-08' }))[0]).toEqual([
      '2027-03-08',
      270_000,
    ]);
  });

  it('una cuota pagada en parte solo pide lo que falta', () => {
    const spec = credit({ steps: [day()] });
    spec.dues[0] = { ...spec.dues[0], amount: 170_000, paid: 100_000 };
    expect(outs(spec)[0]).toEqual(['2027-03-04', 170_000]);
  });

  it('con un pago planeado mayor sale todo ese día, y si es menor sale la cuota completa', () => {
    const first = (defaultPayment: number) =>
      outs(credit({ steps: [day()], defaultPayment }))[0];
    expect(first(400_000)).toEqual(['2027-03-04', 400_000]);
    expect(first(100_000)).toEqual(['2027-03-04', 270_000]);
  });

  it('un abono único va aparte, en su fecha', () => {
    const steps = [
      day(),
      { kind: 'ONE_TIME' as const, amount: 90_000, startDate: '2027-03-10' },
    ];
    expect(outs(credit({ steps })).slice(0, 2)).toEqual([
      ['2027-03-04', 270_000],
      ['2027-03-10', 90_000],
    ]);
  });

  it('con otro valor de cada mes también vale el día, y en una simulación', () => {
    const monthly = {
      kind: 'RECURRING' as const,
      amount: 500_000,
      startDate: '2027-03-01',
    };
    expect(outs(credit({ steps: [day(), monthly] }))[0]).toEqual([
      '2027-03-04',
      500_000,
    ]);
    const sim = applyScenario(
      [credit({ steps: [day()] })],
      [
        {
          kind: 'MONTHLY_PAYMENT',
          debtKey: 'credit:a',
          amount: 500_000,
          date: '2027-04-01',
        } as never,
      ],
      { today: '2027-03-01', until: '2027-12-31' },
    );
    expect(outs(sim.specs[0]).slice(0, 2)).toEqual([
      ['2027-03-04', 270_000],
      ['2027-04-04', 500_000],
    ]);
  });

  it('las partes suman el pago, y sin día sigue pidiendo el valor', () => {
    const p = projectDebt(credit({ steps: [day()] }));
    for (const r of p.rows)
      expect(
        cashRows([r]).reduce((s, c) => s + Number(c.required), 0),
      ).toBeCloseTo(Number(r.required), 2);
    expect(() =>
      projectDebt(credit({ steps: [day({ dayOfMonth: null })] })),
    ).toThrow('mayor que cero');
  });
});
