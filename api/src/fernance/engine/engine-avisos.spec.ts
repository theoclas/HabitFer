/**
 * Auditoría, paso 7: los avisos que faltaban.
 * - La primera cuota queda por encima de la cuota que escribiste por «otros cargos pendientes».
 * - Un pago menor que la cuota dice cuánto queda pendiente y si el capital no baja.
 * Números genéricos: nada de los datos reales de nadie.
 */
import {
  buildSchedule,
  dec,
  planPayment,
  type ChargeSpec,
  type LoanSpec,
  type OpenInstallment,
  type ScheduleResult,
} from './index';

const life = (accrued?: number): ChargeSpec => ({
  name: 'Seguro de vida',
  type: 'LIFE_INSURANCE',
  calc: 'FIXED',
  value: 5_000,
  frequency: 'EVERY_PERIOD',
  included: true,
  ...(accrued !== undefined ? { accrued } : {}),
});

/** Un préstamo en curso: cuota fija escrita por la persona (con el seguro incluido). */
const loan = (over: Partial<LoanSpec> = {}): LoanSpec => ({
  system: 'FRENCH',
  principal: 2_000_000,
  rate: { percent: '26.8', kind: 'EA' },
  startDate: '2026-12-05',
  firstDueDate: '2027-01-05',
  periods: 24,
  installment: 120_000,
  charges: [life()],
  ...over,
});

const firstRow = (s: ScheduleResult) =>
  s.rows.find((r) => r.kind === 'INSTALLMENT')!;
const codes = (s: ScheduleResult) => s.messages.map((m) => m.code);

describe('motor: la primera cuota por encima de la cuota que escribiste', () => {
  it('«otros cargos pendientes» se cobran aparte y avisa con el valor', () => {
    const s = buildSchedule(loan({ accrued: { other: 1_500 } }));
    const row = firstRow(s);
    // La cuota escrita ya trae el seguro del periodo: los 1.500 se suman encima.
    expect(dec(row.payment).toFixed(2)).toBe('121500.00');
    const w = s.messages.find((m) => m.code === 'FIRST_ABOVE_INSTALLMENT');
    expect(w?.level).toBe('warning');
    expect(w?.field).toBe('accrued.other');
    expect(w?.text).toContain('$ 121.500');
    expect(w?.text).toContain('$ 120.000');
    expect(w?.text).toContain('$ 1.500');
    // Desde la segunda cuota, la cuota es la escrita.
    const second = s.rows.filter((r) => r.kind === 'INSTALLMENT')[1];
    expect(dec(second.payment).toFixed(2)).toBe('120000.00');
  });

  it('anotado como causado en el seguro incluido, queda dentro de la cuota y no avisa', () => {
    const s = buildSchedule(loan({ charges: [life(1_500)] }));
    expect(dec(firstRow(s).payment).toFixed(2)).toBe('120000.00');
    expect(codes(s)).not.toContain('FIRST_ABOVE_INSTALLMENT');
  });

  it('sin cuota escrita (la calcula el motor) no hay cuota con qué comparar: no avisa', () => {
    const s = buildSchedule(
      loan({ installment: undefined, accrued: { other: 1_500 } }),
    );
    expect(codes(s)).not.toContain('FIRST_ABOVE_INSTALLMENT');
  });

  it('sin otros cargos pendientes no avisa', () => {
    expect(codes(buildSchedule(loan()))).not.toContain(
      'FIRST_ABOVE_INSTALLMENT',
    );
  });
});

describe('motor: pagar menos que la cuota', () => {
  const plain: LoanSpec = {
    system: 'FRENCH',
    principal: 10_000_000,
    rate: { percent: '29.25', kind: 'EA' },
    periods: 60,
    firstDueDate: '2027-01-15',
  };
  const s = buildSchedule(plain);
  const open: OpenInstallment[] = s.rows
    .filter((r) => r.kind === 'INSTALLMENT' && r.date >= '2028-03-15')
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
  const pay = (amount: number) =>
    planPayment({
      kind: 'INSTALLMENT',
      date: '2028-03-10',
      amount,
      open,
      loan: plain,
    });

  it('dice cuánto queda de la cuota y que sí baja el capital', () => {
    const p = pay(250_000);
    const w = p.messages.find((m) => m.code === 'PAYMENT_BELOW_INSTALLMENT');
    expect(w?.level).toBe('warning');
    expect(w?.field).toBe('amount');
    const left = dec(open[0].amount).minus(250_000);
    expect(dec(p.installments[0].owedAfter).toFixed(2)).toBe(left.toFixed(2));
    expect(w?.text).toContain('quedan');
    expect(w?.text).not.toContain('el capital no baja');
    // Ya no sale el aviso suave de antes: este lo reemplaza.
    expect(p.messages.map((m) => m.code)).not.toContain('PARTIAL_PAYMENT');
  });

  it('si no alcanza ni para los intereses, avisa que el capital no baja', () => {
    const interest = dec(open[0].owed.INTEREST!);
    const p = pay(interest.div(2).toDecimalPlaces(0).toNumber());
    const w = p.messages.find((m) => m.code === 'PAYMENT_BELOW_INSTALLMENT');
    expect(w?.text).toContain('el capital no baja');
    expect(p.allocations.some((a) => a.part === 'PRINCIPAL')).toBe(false);
  });

  it('la cuota completa no avisa', () => {
    const p = pay(dec(open[0].amount).toNumber());
    expect(p.messages.map((m) => m.code)).not.toContain(
      'PAYMENT_BELOW_INSTALLMENT',
    );
  });
});
