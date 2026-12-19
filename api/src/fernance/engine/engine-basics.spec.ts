import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  type DecLike,
  annuityPayment,
  annuityPeriods,
  annuityPrincipal,
  capitalProgress,
  ceilPeriods,
  checkDeclaredDebt,
  dec,
  EngineError,
  estimateRemainingPeriods,
  fmtMoney,
  impliedPeriodicRate,
  NEVER_AMORTIZES_TEXT,
  normalizeRate,
  periodicRate,
  rateFromPeriodic,
  xirr,
  addMonthsKey,
  gridPosition,
  days30E360,
  moneyStr,
  cents,
} from './index';

const close = (a: DecLike, b: DecLike, tol = '1e-12') =>
  expect(dec(a).minus(b).abs().lte(tol)).toBe(true);

describe('motor: tasas', () => {
  it('convierte E.M. a E.A. con (1+i)^12 − 1', () => {
    const r = normalizeRate({ percent: 2, kind: 'EM' });
    close(r.ea, '0.268241794562545');
    close(r.em, '0.02');
  });

  it('convierte E.A. a E.M. con la raíz doce, nunca dividiendo entre 12', () => {
    const r = normalizeRate({ percent: 12, kind: 'EA' });
    expect(r.em.toDecimalPlaces(10).toString()).toBe('0.0094887929');
    expect(r.em.eq(dec('0.01'))).toBe(false);
    // ida y vuelta exacta
    close(dec(1).plus(r.em).pow(12).minus(1), '0.12', '1e-30');
  });

  it('nominal mes vencido: periódica = N/12', () => {
    const r = normalizeRate({
      percent: 24,
      kind: 'NOMINAL',
      compoundingPerYear: 12,
    });
    close(r.em, '0.02');
    close(r.ea, '0.268241794562545');
    close(r.nominalMonthly, '0.24');
  });

  it('nominal trimestral y anticipada', () => {
    const t = normalizeRate({
      percent: 12,
      kind: 'NOMINAL',
      compoundingPerYear: 4,
    });
    close(t.ea, dec('1.03').pow(4).minus(1));
    const a = normalizeRate({ percent: 2, kind: 'EM', timing: 'ANTICIPADA' });
    close(a.em, dec('0.02').div('0.98'));
  });

  it('tasa de otro periodo: (1 + E.A.)^(p/12) − 1', () => {
    const r = normalizeRate({ percent: 2, kind: 'EM' });
    close(periodicRate(r, 3), dec('1.02').pow(3).minus(1));
    close(periodicRate(r, 12), r.ea);
  });

  it('rechaza tasas negativas o absurdas', () => {
    expect(() => normalizeRate({ percent: -1, kind: 'EA' })).toThrow(
      EngineError,
    );
    expect(() => normalizeRate({ percent: 2000, kind: 'EA' })).toThrow(
      /demasiado alta/,
    );
  });

  it('rateFromPeriodic devuelve la misma tasa mensual', () => {
    const r = rateFromPeriodic(dec('0.0175'), 1);
    close(r.em, '0.0175');
  });
});

describe('motor: cuota fija, plazo y capital', () => {
  it('cuota del francés (valor de referencia)', () => {
    const c = annuityPayment(dec(1_000_000), dec('0.01'), 12);
    expect(cents(c).toFixed(2)).toBe('88848.79');
  });

  it('con tasa 0 la cuota es P/n', () => {
    expect(annuityPayment(dec(1_200_000), dec(0), 12).toString()).toBe(
      '100000',
    );
  });

  it('capital y plazo son el inverso de la cuota', () => {
    const P = dec(7_350_000);
    const i = dec('0.0185');
    const C = annuityPayment(P, i, 48);
    close(annuityPrincipal(C, i, 48), P, '1e-20');
    const n = annuityPeriods(P, i, C);
    close(n, 48, '1e-20');
    expect(ceilPeriods(n)).toBe(48);
  });

  it('avisa con el texto pedido si la cuota no cubre los intereses', () => {
    expect(() =>
      annuityPeriods(dec(1_000_000), dec('0.02'), dec(20_000)),
    ).toThrow(NEVER_AMORTIZES_TEXT);
  });
});

describe('motor: tasa implícita', () => {
  it('encuentra la tasa de una cuota conocida', () => {
    const r = impliedPeriodicRate(dec(1_000_000), dec('88848.79'), 12);
    close(r.root, '0.01', '1e-7');
  });

  it('caso A genérico: 10 millones, cuota de 300.000, 60 cuotas', () => {
    const r = impliedPeriodicRate(dec(10_000_000), dec(300_000), 60);
    close(annuityPayment(dec(10_000_000), r.root, 60), 300_000, '1e-6');
    expect(r.iterations).toBeLessThanOrEqual(200);
  });

  it('sin solución si la cuota por el plazo no alcanza; cero si da exacto', () => {
    expect(() => impliedPeriodicRate(dec(1_000_000), dec(80_000), 12)).toThrow(
      /no alcanzas/,
    );
    expect(
      impliedPeriodicRate(dec(1_200_000), dec(100_000), 12).root.isZero(),
    ).toBe(true);
  });

  it('tasas cercanas a cero', () => {
    const r = impliedPeriodicRate(dec(1_200_000), dec('100000.50'), 12);
    expect(r.root.gt(0)).toBe(true);
    expect(r.root.lt('0.0001')).toBe(true);
  });

  it('TIR con fechas (base 365)', () => {
    const r = xirr([
      { date: '2026-01-01', amount: dec(1_000_000) },
      { date: '2027-01-01', amount: dec(-1_100_000) },
    ]);
    close(r.root, '0.1', '1e-10');
    expect(r.multipleRates).toBe(false);
  });

  it('avisa cuando puede haber varias tasas', () => {
    const r = xirr([
      { date: '2026-01-01', amount: dec(1_000) },
      { date: '2026-07-01', amount: dec(-3_000) },
      { date: '2027-01-01', amount: dec(2_100) },
    ]);
    expect(r.multipleRates).toBe(true);
  });
});

describe('motor: fechas', () => {
  it('fin de mes y años bisiestos', () => {
    expect(addMonthsKey('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonthsKey('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonthsKey('2027-01-31', 2)).toBe('2027-03-31');
    expect(addMonthsKey('2026-11-30', 3)).toBe('2027-02-28');
  });

  it('posición en la rejilla de cuotas', () => {
    expect(gridPosition('2027-01-15', '2027-01-15', 1).toString()).toBe('0');
    expect(gridPosition('2027-03-15', '2027-01-15', 1).toString()).toBe('2');
    // 10 de 31 días del periodo 15 dic → 15 ene, antes de la primera cuota
    close(
      gridPosition('2026-12-25', '2027-01-15', 1),
      dec(-1).plus(dec(10).div(31)),
    );
  });

  it('30/360', () => {
    expect(days30E360('2027-01-31', '2027-02-28')).toBe(28);
    expect(days30E360('2027-01-15', '2027-02-15')).toBe(30);
  });
});

describe('motor: créditos en curso', () => {
  it('la deuda a la fecha cuadra o muestra la diferencia', () => {
    const ok = checkDeclaredDebt({
      principal: '4000000.50',
      accruedInterest: 12_000,
      chargesAccrued: '1500.25',
      declaredDebt: '4013500.75',
    });
    expect(ok.matches).toBe(true);
    const bad = checkDeclaredDebt({
      principal: '4000000.50',
      accruedInterest: 12_000,
      chargesAccrued: '1500.25',
      declaredDebt: 4_020_000,
    });
    expect(bad.matches).toBe(false);
    expect(bad.difference).toBe('6499.25');
    expect(bad.message?.text).toContain(fmtMoney('6499.25'));
  });

  it('estima las cuotas que faltan desde el plazo original', () => {
    const e = estimateRemainingPeriods({
      disbursementDate: '2024-03-10',
      originalTermPeriods: 48,
      nextDueDate: '2027-01-10',
    });
    expect(e?.elapsed).toBe(33);
    expect(e?.remaining).toBe(15);
  });

  it('progreso del capital', () => {
    expect(capitalProgress(10_000_000, 6_000_000)).toEqual({
      amortized: '4000000.00',
      percent: '40',
    });
    expect(capitalProgress(null, 6_000_000).percent).toBeNull();
  });
});

describe('motor: dinero', () => {
  it('redondea a centavos, mitad hacia arriba', () => {
    expect(moneyStr('0.005')).toBe('0.01');
    expect(moneyStr('-0.004')).toBe('0.00');
    expect(moneyStr('1234.5')).toBe('1234.50');
  });

  it('formato colombiano en los mensajes', () => {
    expect(fmtMoney(1_500_000)).toBe('$ 1.500.000');
    expect(fmtMoney('1234567.89')).toBe('$ 1.234.567,89');
  });
});

describe('motor: independiente', () => {
  it('solo importa decimal.js y sus propios archivos (nada de NestJS, Prisma ni la base)', () => {
    const dir = __dirname;
    const files = readdirSync(dir).filter(
      (f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'),
    );
    expect(files.length).toBeGreaterThan(5);
    for (const f of files) {
      const src = readFileSync(join(dir, f), 'utf8');
      const imports = [...src.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
      for (const imp of imports)
        expect(imp === 'decimal.js' || imp.startsWith('./')).toBe(true);
    }
  });
});
