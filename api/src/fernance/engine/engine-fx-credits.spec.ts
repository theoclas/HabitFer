import {
  buildSchedule,
  creditExchange,
  creditFxPosition,
  dec,
  partsAcross,
  planPayment,
  projectPlans,
  realizedFx,
  type DebtSpec,
} from './index';

/**
 * Créditos en otra moneda: el cambio de cada pago, la diferencia en cambio y las proyecciones entre monedas.
 * Números genéricos: nada de los datos reales de nadie.
 */

const DATE = '2026-12-20';
const trm = { rate: '4000', date: '2026-12-18' };

describe('El cambio de un pago', () => {
  const usd = { creditCurrency: 'USD', amount: 150, date: DATE };

  it('de una cuenta en pesos: la tasa real sale de lo que salió', () => {
    expect(
      creditExchange({
        ...usd,
        accountCurrency: 'COP',
        accountAmount: 612_000,
        reference: trm,
      }),
    ).toEqual({
      accountAmount: '612000.00',
      rate: '4080.0000',
      rateDate: DATE,
      real: true,
      suggested: false,
    });
  });

  it('si se dice la tasa, lo que sale es en pesos enteros', () => {
    expect(
      creditExchange({
        ...usd,
        amount: 99.99,
        accountCurrency: 'COP',
        rate: 4080.55,
      }),
    ).toMatchObject({ accountAmount: '408014.00', real: true });
  });

  it('sin saber lo que salió, solo se propone con la de referencia; sin referencia no se inventa', () => {
    expect(
      creditExchange({ ...usd, accountCurrency: 'COP', reference: trm }),
    ).toEqual({
      accountAmount: '600000.00',
      rate: '4000.0000',
      rateDate: '2026-12-18',
      real: false,
      suggested: true,
    });
    expect(creditExchange({ ...usd, accountCurrency: 'COP' })).toMatchObject({
      accountAmount: null,
      rate: null,
      suggested: true,
    });
  });

  it('de una cuenta en la misma moneda sale lo mismo, y la tasa es solo de referencia', () => {
    const same = { ...usd, accountCurrency: 'USD', reference: trm };
    expect(creditExchange(same)).toEqual({
      accountAmount: null,
      rate: '4000.0000',
      rateDate: '2026-12-18',
      real: false,
      suggested: false,
    });
    expect(() => creditExchange({ ...same, accountAmount: 151 })).toThrow(
      /sale lo mismo/,
    );
  });

  it('un crédito en pesos pagado con dólares', () => {
    expect(
      creditExchange({
        creditCurrency: 'COP',
        amount: 820_000,
        accountCurrency: 'USD',
        accountAmount: 200,
        date: DATE,
      }),
    ).toMatchObject({ accountAmount: '200.00', rate: '4100.0000', real: true });
  });

  it('entre dólares y euros hay que decir lo que salió', () => {
    const eur = { ...usd, accountCurrency: 'EUR', reference: trm };
    expect(creditExchange(eur)).toMatchObject({ suggested: true });
    expect(creditExchange({ ...eur, accountAmount: 140 })).toMatchObject({
      accountAmount: '140.00',
      rate: '4000.0000',
      real: false,
      suggested: false,
    });
  });

  it('una tasa imposible (un cero de más) se rechaza', () => {
    expect(() =>
      creditExchange({
        ...usd,
        accountCurrency: 'COP',
        accountAmount: 612,
      }),
    ).toThrow(/revisa lo que pagaste/);
  });

  it('en pesos no hay cambio que guardar', () => {
    expect(
      creditExchange({
        creditCurrency: 'COP',
        amount: 50_000,
        accountCurrency: 'COP',
        date: DATE,
      }),
    ).toEqual({
      accountAmount: null,
      rate: null,
      rateDate: null,
      real: false,
      suggested: false,
    });
  });
});

describe('El reparto en la moneda de la cuenta', () => {
  it('suma exactamente lo que salió, con cualquier tasa', () => {
    for (let k = 1; k <= 200; k++) {
      const parts = {
        principal: dec(k).times('3.37'),
        interest: dec(k).times('0.41'),
        charges: '1.99',
        other: 0,
      };
      const amount = dec(parts.principal).plus(parts.interest).plus('1.99');
      const out = amount.times(3000 + k * 7.13).toDecimalPlaces(0);
      const r = partsAcross(parts, amount, out);
      const sum = dec(r.principal)
        .plus(r.interest)
        .plus(r.charges)
        .plus(r.other);
      expect(sum.eq(out)).toBe(true);
    }
  });
});

describe('La diferencia en cambio', () => {
  const pay = { amount: 110, principal: 100, base: 451_000, rate: 4100 };

  it('es solo del capital: lo que costó menos lo que valía al anotar la deuda', () => {
    expect(realizedFx(pay, 4000)!.toNumber()).toBe(10_000);
    expect(realizedFx({ ...pay, base: 429_000 }, 4000)!.toNumber()).toBe(
      -10_000,
    );
    expect(realizedFx({ ...pay, base: null, rate: null }, 4000)).toBeNull();
  });

  it('si la TRM cambia, solo cambia la equivalencia de lo que falta: lo pagado queda igual', () => {
    const at = (currentRate: number) =>
      creditFxPosition({
        outstanding: 900,
        baseRate: 4000,
        currentRate,
        payments: [pay],
      });
    const before = at(4050);
    const after = at(4500);
    expect(before).toMatchObject({
      outstanding: '900.00',
      outstandingBase: '3645000.00',
      outstandingAtStart: '3600000.00',
      unrealized: '45000.00',
      realized: '10000.00',
      principal: '100.00',
      principalBase: '400000.00',
      costsBase: '41000.00',
      paid: '110.00',
      paidBase: '451000.00',
      averageRate: '4100.00',
    });
    expect(after).toEqual({
      ...before,
      outstandingBase: '4050000.00',
      unrealized: '450000.00',
    });
  });

  it('capital + intereses + diferencia en cambio = los pesos que salieron', () => {
    const p = creditFxPosition({
      outstanding: 0,
      baseRate: '3987.61',
      currentRate: null,
      payments: Array.from({ length: 24 }, (_, k) => ({
        amount: 100 + k,
        principal: 90.33 + k,
        base: (100 + k) * (3900 + k * 11),
        rate: 3900 + k * 11,
      })),
    });
    expect(
      dec(p.principalBase!).plus(p.costsBase!).plus(p.realized!).toFixed(2),
    ).toBe(p.paidBase);
    expect(p.outstandingBase).toBeNull();
  });

  it('un pago sin tasa se cuenta aparte: no se inventan sus pesos', () => {
    expect(
      creditFxPosition({
        outstanding: 10,
        baseRate: 4000,
        currentRate: 4000,
        payments: [{ amount: 5, principal: 5, base: null, rate: null }],
      }),
    ).toMatchObject({ paid: '5.00', paidBase: null, withoutRate: 1 });
  });
});

describe('Un crédito en dólares en el motor', () => {
  const loan = {
    system: 'FRENCH' as const,
    currency: 'USD',
    principal: 1200,
    rate: { percent: '24', kind: 'EA' as const },
    startDate: '2026-11-01',
    firstDueDate: '2026-12-01',
    periods: 12,
  };

  it('la tabla va con centavos y cierra en cero', () => {
    const s = buildSchedule(loan);
    expect(s.rows).toHaveLength(12);
    expect(s.rows.at(-1)!.closingBalance).toBe('0.00');
    const total = s.rows.reduce((t, r) => t.plus(r.principal), dec(0));
    expect(total.toFixed(2)).toBe('1200.00');
  });

  it('una diferencia de 50 centavos no se perdona: en dólares cuenta el centavo', () => {
    const [first] = buildSchedule(loan).rows;
    const plan = planPayment({
      kind: 'INSTALLMENT',
      date: '2026-12-01',
      amount: dec(first.payment).minus('0.50').toFixed(2),
      open: [
        {
          id: 'i1',
          seq: 1,
          dueDate: first.date,
          amount: first.payment,
          owed: { INTEREST: first.interest, PRINCIPAL: first.principal },
          partial: false,
        },
      ],
      loan,
      notBefore: '2026-11-01',
    });
    const covered = plan.allocations.reduce((t, a) => t.plus(a.amount), dec(0));
    expect(dec(first.payment).minus(covered).toFixed(2)).toBe('0.50');
  });
});

describe('«Al terminar X, pasar lo que pagabas a Y» entre monedas', () => {
  const debt = (over: Partial<DebtSpec>): DebtSpec => ({
    key: 'credit:a',
    name: 'A',
    balance: 400_000,
    monthlyRate: '0',
    dues: [
      { date: '2027-01-15', amount: 200_000, interest: '0', charges: '0' },
      { date: '2027-02-15', amount: 200_000, interest: '0', charges: '0' },
    ],
    duesCloseDebt: true,
    firstPaymentDate: '2027-01-15',
    paymentDay: 15,
    usualPayment: 200_000,
    steps: [],
    today: DATE,
    ...over,
  });
  const usdDues = Array.from({ length: 10 }, (_, k) => ({
    date: `2027-${String(k + 1).padStart(2, '0')}-20`,
    amount: 100,
    interest: '0',
    charges: '0',
  }));
  const both = (toBase: string | null) =>
    projectPlans([
      debt({ currency: 'COP', toBase: '1' }),
      debt({
        key: 'credit:b',
        name: 'B',
        currency: 'USD',
        toBase,
        balance: 1000,
        dues: usdDues,
        firstPaymentDate: '2027-01-20',
        paymentDay: 20,
        usualPayment: 100,
        steps: [{ kind: 'ROLLOVER', afterDebt: 'credit:a' }],
      }),
    ]).debts.find((d) => d.key === 'credit:b')!;

  it('200.000 pesos pasan como 50 dólares, no como 200.000', () => {
    const b = both('4000');
    const months = b.rows.filter((r) => Number(r.payment) > 0);
    expect(months.some((r) => Number(r.payment) === 150)).toBe(true);
    expect(months.every((r) => Number(r.payment) <= 150)).toBe(true);
    expect(b.payoffDate! < '2027-10-20').toBe(true);
  });

  it('sin la tasa no se suma nada y se avisa', () => {
    const b = both(null);
    expect(b.messages.map((m) => m.code)).toContain('ROLLOVER_UNRESOLVED');
    expect(b.payoffDate).toBe('2027-10-20');
  });
});
