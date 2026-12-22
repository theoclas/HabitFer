import {
  buildSchedule,
  compareExtraPayment,
  dec,
  EngineError,
  planPayment,
  sumDec,
  supportsReduceInstallment,
  withContractPeriods,
  type LoanSpec,
  type OpenInstallment,
  type PaymentInput,
  type ScheduleResult,
} from './index';

/** Números genéricos: 10 millones al 29,25 % E.A. en 60 cuotas mensuales. */
const loan: LoanSpec = {
  system: 'FRENCH',
  principal: 10_000_000,
  rate: { percent: '29.25', kind: 'EA' },
  periods: 60,
  firstDueDate: '2027-01-15',
};

/** Las cuotas de la tabla desde un día, como cuotas sin pagar (lo que falta = sus partes). */
function openFrom(s: ScheduleResult, fromKey: string): OpenInstallment[] {
  return s.rows
    .filter((r) => r.kind === 'INSTALLMENT' && r.date >= fromKey)
    .map((r) => ({
      id: `c${r.seq}`,
      seq: r.seq,
      dueDate: r.date,
      amount: r.payment,
      owed: {
        LATE_INTEREST: r.lateInterest,
        INTEREST: r.interest,
        INSURANCE: r.insurance,
        FEES: r.fees,
        PRINCIPAL: r.principal,
      },
      partial: false,
    }));
}

/** Lo que suman las partes con plata (lo que el banco no cobró no es plata). */
function sumAllocations(p: ReturnType<typeof planPayment>) {
  return sumDec(
    p.allocations.filter((a) => a.part !== 'WAIVED').map((a) => dec(a.amount)),
  ).toFixed(2);
}

const partOf = (p: ReturnType<typeof planPayment>, part: string) =>
  p.allocations.find((a) => a.part === part);

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (e) {
    return (e as EngineError).code;
  }
  return undefined;
}

const base = buildSchedule(loan);
const level = base.summary.levelInstallment!;

function input(over: Partial<PaymentInput>): PaymentInput {
  return {
    kind: 'INSTALLMENT',
    date: '2028-03-10',
    amount: level,
    open: openFrom(base, '2028-03-15'),
    loan,
    ...over,
  };
}

describe('motor: pagos de verdad', () => {
  it('la cuota exacta cubre la próxima cuota con sus partes y no cambia la tabla', () => {
    const p = planPayment(input({}));
    expect(p.installments).toHaveLength(1);
    expect(p.installments[0].dueDate).toBe('2028-03-15');
    expect(p.installments[0].completes).toBe(true);
    expect(p.extra).toBeNull();
    expect(p.schedule).toBeNull();
    const row = base.rows.find((r) => r.date === '2028-03-15')!;
    const interest = p.allocations.find((a) => a.part === 'INTEREST')!;
    const principal = p.allocations.find((a) => a.part === 'PRINCIPAL')!;
    expect(interest.amount).toBe(row.interest);
    expect(principal.amount).toBe(row.principal);
    expect(sumAllocations(p)).toBe(dec(level).toFixed(2));
  });

  it('pagar más que la cuota: lo que sobra es un abono a capital el día de la cuota, sin intereses', () => {
    const p = planPayment(
      input({ amount: dec(level).plus(500_000).toFixed(2) }),
    );
    expect(p.extra).not.toBeNull();
    expect(p.extra!.date).toBe('2028-03-15');
    expect(p.extra!.mode).toBe('REDUCE_TERM');
    expect(p.extra!.principal).toBe('500000.00');
    expect(p.extra!.interest).toBe('0.00');
    expect(
      p.assumptions.some((a) => a.includes('justo después de pagarla')),
    ).toBe(true);
    // menos cuotas con la misma cuota
    const after = p.schedule!.rows.filter((r) => r.kind === 'INSTALLMENT');
    expect(after.length).toBeLessThan(60);
    expect(sumAllocations(p)).toBe(dec(level).plus(500_000).toFixed(2));
  });

  it('pagar de más el mismo día de la cuota: lo que sobra es abono, no la cuota siguiente', () => {
    const p = planPayment(
      input({
        date: '2028-03-15',
        amount: dec(level).plus(300_000).toFixed(2),
      }),
    );
    expect(p.installments.map((e) => e.dueDate)).toEqual(['2028-03-15']);
    expect(p.extra!.date).toBe('2028-03-15');
    expect(p.extra!.principal).toBe('300000.00');
  });

  it('pagar menos que la cuota: queda debiendo una parte y no hay abono', () => {
    const p = planPayment(input({ amount: 100_000 }));
    expect(p.installments[0].completes).toBe(false);
    expect(dec(p.installments[0].owedAfter).toFixed(2)).toBe(
      dec(level).minus(100_000).toFixed(2),
    );
    expect(p.extra).toBeNull();
    // Auditoría: un pago menor que la cuota es una advertencia con lo que queda pendiente.
    const below = p.messages.find(
      (m) => m.code === 'PAYMENT_BELOW_INSTALLMENT',
    );
    expect(below?.level).toBe('warning');
    expect(below?.field).toBe('amount');
    expect(below?.text).toContain('quedan');
    // los intereses se pagan primero
    expect(p.allocations[0].part).toBe('INTEREST');
  });

  it('primero lo vencido: la cuota vieja se cubre antes que la próxima', () => {
    const p = planPayment(
      input({
        date: '2028-03-20',
        amount: dec(level).times(2).toFixed(2),
        open: openFrom(base, '2028-03-15'),
      }),
    );
    expect(p.installments.map((e) => e.dueDate)).toEqual([
      '2028-03-15',
      '2028-04-15',
    ]);
    expect(p.installments.every((e) => e.completes)).toBe(true);
    expect(p.due).toBe(dec(level).times(2).toFixed(2));
  });

  it('abono a mitad de periodo: paga los intereses causados hasta ese día y lo demás va a capital', () => {
    const p = planPayment(
      input({
        kind: 'EXTRA',
        date: '2028-03-01',
        amount: 2_000_000,
        open: openFrom(base, '2028-03-15'),
      }),
    );
    expect(p.installments).toHaveLength(0);
    expect(p.extra!.date).toBe('2028-03-01');
    expect(dec(p.extra!.interest).gt(0)).toBe(true);
    expect(dec(p.extra!.principal).plus(p.extra!.interest).toFixed(2)).toBe(
      '2000000.00',
    );
    // es lo mismo que mostró el simulador
    const sim = compareExtraPayment(loan, '2028-03-01', 2_000_000);
    const next = p.schedule!.rows.find(
      (r) => r.kind === 'INSTALLMENT' && r.date > '2028-03-01',
    )!;
    expect(next.payment).toBe(sim.reduceTerm!.nextInstallment);
  });

  it('reducir la cuota: mismas cuotas, cuota más baja', () => {
    const p = planPayment(
      input({
        kind: 'EXTRA',
        date: '2028-03-15',
        amount: 1_000_000,
        strategy: 'REDUCE_INSTALLMENT',
        open: openFrom(base, '2028-04-15'),
      }),
    );
    const before = base.rows.filter(
      (r) => r.kind === 'INSTALLMENT' && r.date > '2028-03-15',
    );
    const after = p.schedule!.rows.filter(
      (r) => r.kind === 'INSTALLMENT' && r.date > '2028-03-15',
    );
    expect(after.length).toBe(before.length);
    expect(dec(after[1].payment).lt(before[1].payment)).toBe(true);
  });

  it('cancelar todo con el valor exacto deja el crédito en cero', () => {
    const sim = compareExtraPayment(loan, '2028-03-01', 99_000_000);
    const p = planPayment(
      input({
        kind: 'PAYOFF',
        date: '2028-03-01',
        amount: sim.payoffAmount,
      }),
    );
    expect(p.paysOff).toBe(true);
    expect(p.excess).toBe('0.00');
    const later = p.schedule!.rows.filter(
      (r) => r.kind === 'INSTALLMENT' && r.date > '2028-03-01',
    );
    expect(later).toHaveLength(0);
  });

  it('cancelar con más de lo calculado: la diferencia queda aparte', () => {
    const sim = compareExtraPayment(loan, '2028-03-01', 99_000_000);
    const p = planPayment(
      input({
        kind: 'PAYOFF',
        date: '2028-03-01',
        amount: dec(sim.payoffAmount).plus(12_345).toFixed(2),
      }),
    );
    expect(p.paysOff).toBe(true);
    expect(p.excess).toBe('12345.00');
    expect(p.allocations.find((a) => a.part === 'OTHER')!.amount).toBe(
      '12345.00',
    );
  });

  it('cancelar con menos de lo necesario: dice cuánto falta', () => {
    try {
      planPayment(input({ kind: 'PAYOFF', date: '2028-03-01', amount: 1000 }));
      throw new Error('debía fallar');
    } catch (e) {
      expect(e).toBeInstanceOf(EngineError);
      expect((e as EngineError).code).toBe('PAYOFF_SHORT');
    }
  });

  it('la cuota con más de lo que se debe: no lo acepta sin «Cancelar el crédito»', () => {
    const last = openFrom(base, '2031-12-15');
    expect(last).toHaveLength(1);
    try {
      planPayment(
        input({
          date: '2031-12-10',
          amount: dec(last[0].amount).plus(1).toFixed(2),
          open: last,
        }),
      );
      throw new Error('debía fallar');
    } catch (e) {
      expect((e as EngineError).code).toBe('PAYMENT_EXCEEDS_DEBT');
    }
  });

  it('sin cuotas por pagar: lo dice', () => {
    try {
      planPayment(input({ open: [], date: '2032-01-20', amount: 1000 }));
      throw new Error('debía fallar');
    } catch (e) {
      expect((e as EngineError).code).toBe('NOTHING_OWED');
    }
  });

  it('si la cuota del periodo ya está pagada, el abono cuenta desde ese día', () => {
    const p = planPayment(
      input({
        kind: 'EXTRA',
        date: '2028-03-01',
        amount: 500_000,
        notBefore: '2028-03-15',
        open: openFrom(base, '2028-04-15'),
      }),
    );
    expect(p.extra!.date).toBe('2028-03-15');
    expect(p.extra!.interest).toBe('0.00');
    expect(p.extra!.principal).toBe('500000.00');
    expect(p.assumptions.some((a) => a.includes('ya está pagada'))).toBe(true);
  });

  it('si las condiciones empiezan después del día del pago, cuenta desde que empiezan', () => {
    // Pasa al cambiar las condiciones con la cuota del periodo ya pagada: rigen desde que vence esa cuota.
    const open = openFrom(base, '2027-01-15');
    const p = planPayment({
      kind: 'EXTRA',
      date: '2026-12-10',
      amount: 500_000,
      open,
      loan,
      startsOn: '2026-12-15',
    });
    expect(p.extra!.date).toBe('2026-12-15');
    expect(p.extra!.interest).toBe('0.00');
    expect(p.extra!.principal).toBe('500000.00');
    expect(
      p.assumptions.some((a) =>
        a.includes('cuando empiezan las condiciones vigentes'),
      ),
    ).toBe(true);
    // Cancelar antes de que empiecen es pagar el capital, sin intereses.
    const off = planPayment({
      kind: 'PAYOFF',
      date: '2026-12-10',
      amount: 10_000_000,
      open,
      loan,
      startsOn: '2026-12-15',
    });
    expect(off.paysOff).toBe(true);
    expect(off.payoffAmount).toBe('10000000.00');
  });

  it('un pago de antes de un abono ya registrado cuenta desde ese abono, y lo dice', () => {
    const withExtra: LoanSpec = {
      ...loan,
      extraPayments: [{ date: '2028-03-20', amount: 1_000_000 }],
    };
    const p = planPayment({
      kind: 'EXTRA',
      date: '2028-03-18',
      amount: 500_000,
      open: openFrom(buildSchedule(withExtra), '2028-04-15'),
      loan: withExtra,
    });
    expect(p.extra!.date).toBe('2028-03-20');
    expect(
      p.assumptions.some((a) => a.includes('el día de tu último abono')),
    ).toBe(true);
    expect(p.assumptions.some((a) => a.includes('ya está pagada'))).toBe(false);
  });

  it('con un abono anterior: el nuevo parte del capital que dejó ese abono', () => {
    const withExtra: LoanSpec = {
      ...loan,
      extraPayments: [{ date: '2028-01-15', amount: 1_000_000 }],
    };
    const s = buildSchedule(withExtra);
    const p = planPayment({
      kind: 'EXTRA',
      date: '2028-03-15',
      amount: 500_000,
      open: openFrom(s, '2028-04-15'),
      loan: withExtra,
    });
    const extras = p.schedule!.rows.filter((r) => r.kind === 'EXTRA');
    expect(extras).toHaveLength(2);
    const c = compareExtraPayment(withExtra, '2028-03-15', 500_000);
    const firstRow = s.rows.find((r) => r.date === '2028-03-15')!;
    expect(c.before.principalOutstanding).toBe(firstRow.closingBalance);
    expect(c.reduceTerm!.principalOutstanding).toBe(
      dec(firstRow.closingBalance).minus(500_000).toFixed(2),
    );
  });

  it('cronograma del banco: no calcula abonos (el banco da uno nuevo)', () => {
    const manual: LoanSpec = {
      system: 'MANUAL',
      principal: 1_000_000,
      firstDueDate: '2027-01-05',
      manualRows: [
        { dueDate: '2027-01-05', amount: 510_000 },
        { dueDate: '2027-02-05', amount: 510_000 },
      ],
    };
    const s = buildSchedule(manual);
    try {
      planPayment({
        kind: 'INSTALLMENT',
        date: '2027-01-05',
        amount: 600_000,
        open: openFrom(s, '2027-01-05'),
        loan: manual,
      });
      throw new Error('debía fallar');
    } catch (e) {
      expect((e as EngineError).code).toBe('EXTRA_NOT_SUPPORTED');
    }
  });

  describe('lo que el banco cobró por la cuota', () => {
    const row = base.rows.find((r) => r.date === '2028-03-15')!;

    it('un poco menos (redondeo): la cuota queda pagada y la diferencia no se cobró', () => {
      const p = planPayment(
        input({ amount: dec(level).minus('0.5').toFixed(2) }),
      );
      expect(p.installments[0].completes).toBe(true);
      expect(p.waived).toBe('0.50');
      expect(partOf(p, 'WAIVED')).toEqual({
        installmentId: `c${row.seq}`,
        part: 'WAIVED',
        amount: '0.50',
      });
      expect(partOf(p, 'PRINCIPAL')!.amount).toBe(row.principal);
      expect(p.extra).toBeNull();
      expect(sumAllocations(p)).toBe(dec(level).minus('0.5').toFixed(2));
    });

    it('un poco más (redondeo): no es un abono, queda como cargo de la cuota', () => {
      const p = planPayment(
        input({ amount: dec(level).plus('0.4').toFixed(2) }),
      );
      expect(p.extra).toBeNull();
      expect(p.schedule).toBeNull();
      expect(p.charged).toBe('0.40');
      expect(partOf(p, 'OTHER')).toEqual({
        installmentId: `c${row.seq}`,
        part: 'OTHER',
        amount: '0.40',
      });
    });

    it('«el banco cobró eso» con menos: lo que falta sale de los intereses, el capital completo', () => {
      const p = planPayment(
        input({ amount: dec(level).minus(5000).toFixed(2), bankCharged: true }),
      );
      expect(p.installments[0].completes).toBe(true);
      expect(p.waived).toBe('5000.00');
      expect(partOf(p, 'PRINCIPAL')!.amount).toBe(row.principal);
      expect(partOf(p, 'INTEREST')!.amount).toBe(
        dec(row.interest).minus(5000).toFixed(2),
      );
      expect(sumAllocations(p)).toBe(dec(level).minus(5000).toFixed(2));
    });

    it('«el banco cobró eso» con más: mora o cargos, no un abono', () => {
      const p = planPayment(
        input({
          amount: dec(level).plus(20_000).toFixed(2),
          bankCharged: true,
        }),
      );
      expect(p.extra).toBeNull();
      expect(p.charged).toBe('20000.00');
      expect(sumAllocations(p)).toBe(dec(level).plus(20_000).toFixed(2));
    });

    it('«el banco cobró eso» sin alcanzar el capital: no lo acepta', () => {
      expect(
        codeOf(() =>
          planPayment(
            input({
              amount: dec(row.principal).minus(1).toFixed(2),
              bankCharged: true,
            }),
          ),
        ),
      ).toBe('PARTIAL_PAYMENT');
    });
  });

  it('cancelar con un poco menos de lo calculado: el capital completo y lo demás no se cobró', () => {
    const full = planPayment(input({ kind: 'PAYOFF', amount: 99_000_000 }));
    const need = dec(full.needed);
    const p = planPayment(
      input({ kind: 'PAYOFF', amount: need.minus(1000).toFixed(2) }),
    );
    expect(p.paysOff).toBe(true);
    expect(p.waived).toBe('1000.00');
    expect(partOf(p, 'WAIVED')!.installmentId).toBeNull();
    expect(sumAllocations(p)).toBe(need.minus(1000).toFixed(2));
    const end = p.schedule!.rows[p.schedule!.rows.length - 1];
    expect(end.closingBalance).toBe('0.00');
  });

  it('cancelar con una cuota pagada más adelante: también paga la que quedó antes', () => {
    // La del 15 de abril ya está pagada (adelantada); la del 15 de marzo no.
    const open = openFrom(base, '2028-03-15').filter(
      (i) => i.dueDate !== '2028-04-15',
    );
    const march = base.rows.find((r) => r.date === '2028-03-15')!;
    const april = base.rows.find((r) => r.date === '2028-04-15')!;
    const need = dec(march.payment).plus(april.closingBalance);
    const p = planPayment({
      kind: 'PAYOFF',
      date: '2028-03-10',
      amount: need.toFixed(2),
      open,
      loan,
      notBefore: '2028-04-15',
    });
    expect(p.paysOff).toBe(true);
    expect(p.installments.map((e) => e.dueDate)).toEqual(['2028-03-15']);
    expect(p.installments[0].completes).toBe(true);
    expect(p.extra!.date).toBe('2028-04-15');
    expect(p.extra!.amount).toBe(april.closingBalance);
    expect(p.extra!.interest).toBe('0.00');
    expect(p.waived).toBe('0.00');
    expect(sumAllocations(p)).toBe(need.toFixed(2));
  });

  it('un crédito guardado con la cuota (sin número de cuotas) cuenta sus cuotas para poder bajar la cuota', () => {
    const byInstallment: LoanSpec = {
      system: 'FRENCH',
      principal: 10_000_000,
      rate: { percent: '29.25', kind: 'EA' },
      installment: '320000',
      firstDueDate: '2027-01-15',
    };
    expect(supportsReduceInstallment(byInstallment)).toBe(false);
    const fixed = withContractPeriods(byInstallment);
    const n = buildSchedule(byInstallment).rows.filter(
      (r) => r.kind === 'INSTALLMENT',
    ).length;
    expect(fixed.periods).toBe(n);
    expect(supportsReduceInstallment(fixed)).toBe(true);
    // La tabla no cambia por contar las cuotas.
    expect(buildSchedule(fixed).summary).toEqual(
      buildSchedule(byInstallment).summary,
    );
  });

  it('el reparto siempre suma el pago (500 pagos al azar con semilla)', () => {
    let seed = 20261219;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const open = openFrom(base, '2028-03-15');
    const payoff = dec(
      compareExtraPayment(loan, '2028-03-15', 99_000_000).payoffAmount,
    );
    for (let k = 0; k < 500; k++) {
      const kind = rnd() < 0.5 ? 'INSTALLMENT' : 'EXTRA';
      const amount = dec(Math.floor(rnd() * 3_000_000) + 1).toFixed(2);
      const date = rnd() < 0.5 ? '2028-03-15' : '2028-03-10';
      if (dec(amount).gte(payoff)) continue;
      const p = planPayment({ kind, date, amount, open, loan });
      expect(sumAllocations(p)).toBe(amount);
      for (const a of p.allocations) expect(dec(a.amount).gt(0)).toBe(true);
    }
  });
});
