import {
  addDaysKey,
  annuityPayment,
  buildSchedule,
  cents,
  dec,
  dueDateAt,
  normalizeRate,
  periodicRate,
  sumDec,
  type ChargeSpec,
  type DayCount,
  type LoanSpec,
  type RateSpec,
} from './index';

/** Generador con semilla (mulberry32): las mismas 500 pruebas en cada corrida. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CASES = 500;
const MONEY = /^\d+\.\d{2}$/;

function randomLoan(r: () => number): {
  spec: LoanSpec;
  mustClose: boolean;
  levelCheck: boolean;
} {
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
  const system = pick([
    'FRENCH',
    'FRENCH',
    'FRENCH',
    'GERMAN',
    'AMERICAN',
    'ZERO_INTEREST',
    'CUSTOM',
  ] as const);
  const periodMonths = r() < 0.75 ? 1 : pick([2, 3, 6, 12]);
  const dayCount: DayCount =
    r() < 0.7
      ? 'MONTHLY_UNIFORM'
      : pick(['ACT_365', 'ACT_360', 'D30_360'] as const);
  const principal = (Math.round(10 ** (4.7 + r() * 4) * 100) / 100).toFixed(2);
  const maxN =
    dayCount === 'MONTHLY_UNIFORM'
      ? Math.floor(600 / periodMonths)
      : Math.floor(240 / periodMonths);
  const u = r();
  const periods = Math.max(
    1,
    Math.min(
      maxN,
      u < 0.6
        ? 1 + Math.floor(r() * 60)
        : u < 0.9
          ? 61 + Math.floor(r() * 180)
          : 241 + Math.floor(r() * 360),
    ),
  );
  const zero = system === 'ZERO_INTEREST' || r() < 0.08;
  const ea = (1 + r() * 79).toFixed(4);
  let rate: RateSpec | null = null;
  if (!zero) {
    const kind = pick(['EA', 'EM', 'NOMINAL'] as const);
    if (kind === 'EA') rate = { percent: ea, kind };
    else {
      const em = normalizeRate({ percent: ea, kind: 'EA' })
        .em.times(100)
        .toDecimalPlaces(6)
        .toString();
      rate =
        kind === 'EM'
          ? { percent: em, kind }
          : {
              percent: dec(em).times(12).toString(),
              kind,
              compoundingPerYear: 12,
            };
    }
  }
  const year = 2026 + Math.floor(r() * 5);
  const month = 1 + Math.floor(r() * 12);
  const day = r() < 0.25 ? 28 + Math.floor(r() * 4) : 1 + Math.floor(r() * 27);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const firstDueDate = `${year}-${String(month).padStart(2, '0')}-${String(Math.min(day, lastDay)).padStart(2, '0')}`;
  const startDate =
    r() < 0.5
      ? null
      : addDaysKey(
          firstDueDate,
          -(1 + Math.floor(r() * (periodMonths * 30 + 25))),
        );

  const charges: ChargeSpec[] = [];
  if (r() < 0.4) {
    const n = 1 + Math.floor(r() * 2);
    for (let k = 0; k < n; k++) {
      const pct = r() < 0.5;
      charges.push({
        name: `Cargo ${k + 1}`,
        type: pick([
          'LIFE_INSURANCE',
          'UNEMPLOYMENT_INSURANCE',
          'HANDLING_FEE',
          'ADMIN_FEE',
          'OTHER',
        ] as const),
        calc: pct ? 'PCT_BALANCE' : 'FIXED',
        value: pct
          ? (0.01 + r() * 0.2).toFixed(4)
          : cents(dec(principal).times(r() * 0.004))
              .plus(1)
              .toFixed(2),
        frequency:
          r() < 0.8 ? 'EVERY_PERIOD' : pick(['ANNUAL', 'ONCE'] as const),
        included: r() < 0.5,
        accrued:
          startDate && r() < 0.3
            ? cents(dec(principal).times(r() * 0.001)).toFixed(2)
            : null,
      });
    }
  }
  const accrued =
    startDate && r() < 0.2
      ? {
          interest: cents(dec(principal).times(r() * 0.01)).toFixed(2),
          late:
            r() < 0.5
              ? cents(dec(principal).times(r() * 0.002)).toFixed(2)
              : null,
        }
      : null;

  const extraPayments: LoanSpec['extraPayments'] = [];
  if (r() < 0.3) {
    const n = 1 + Math.floor(r() * 3);
    for (let k = 0; k < n; k++) {
      const j = Math.floor(r() * Math.min(periods, 24));
      extraPayments.push({
        date: addDaysKey(
          dueDateAt(firstDueDate, j, periodMonths),
          Math.floor(r() * 27),
        ),
        amount: cents(dec(principal).times(0.01 + r() * 0.4)).toFixed(2),
        mode: r() < 0.5 ? 'REDUCE_TERM' : 'REDUCE_INSTALLMENT',
      });
    }
  }

  const spec: LoanSpec = {
    system,
    principal,
    rate,
    periodMonths,
    dayCount,
    startDate,
    firstDueDate,
    charges,
    accrued,
    extraPayments,
  };
  const i = rate ? periodicRate(normalizeRate(rate), periodMonths) : dec(0);
  let mustClose = system !== 'CUSTOM';
  let levelCheck = false;
  if (system === 'FRENCH' || system === 'ZERO_INTEREST') {
    if (r() < 0.5) {
      spec.periods = periods;
      levelCheck =
        system === 'FRENCH' &&
        !charges.length &&
        !accrued &&
        !extraPayments.length &&
        dayCount === 'MONTHLY_UNIFORM' &&
        !startDate;
    } else {
      // Cuota que da la persona (con los cargos incluidos que se cobran siempre), y se paga hasta terminar.
      let pctIncl = dec(0);
      let fixedIncl = dec(0);
      for (const c of charges)
        if (c.included && c.frequency === 'EVERY_PERIOD')
          if (c.calc === 'PCT_BALANCE')
            pctIncl = pctIncl.plus(dec(c.value).div(100));
          else fixedIncl = fixedIncl.plus(c.value);
      const n = Math.min(periods, 360);
      spec.installment = cents(
        annuityPayment(dec(principal), i.plus(pctIncl), n).times(1 + r() * 0.3),
      )
        .plus(fixedIncl)
        .plus(1)
        .toFixed(2);
      mustClose = true;
    }
  } else if (system === 'CUSTOM') {
    spec.customDefault = cents(
      annuityPayment(dec(principal), i, Math.min(periods, 240)).times(
        1.05 + r() * 0.5,
      ),
    )
      .plus(charges.length ? cents(dec(principal).times(0.01)) : 0)
      .toFixed(2);
  } else {
    spec.periods = periods;
  }
  return { spec, mustClose, levelCheck };
}

describe('motor: 500 créditos al azar (propiedades)', () => {
  it('cada tabla cumple las reglas: cierra en cero, las partes suman, nada negativo, nada después de pagar', () => {
    const r = rng(20261218);
    let closed = 0;
    let withExtras = 0;
    for (let c = 0; c < CASES; c++) {
      const { spec, mustClose, levelCheck } = randomLoan(r);
      let s;
      try {
        s = buildSchedule(spec);
      } catch (e) {
        throw new Error(
          `Caso ${c} falló: ${(e as Error).message}\n${JSON.stringify(spec)}`,
        );
      }
      const ctx = `caso ${c}: ${JSON.stringify(spec)}`;
      let prev: string | null = null;
      let paidOffAt = -1;
      s.rows.forEach((row, k) => {
        for (const v of [
          row.openingBalance,
          row.principal,
          row.interest,
          row.insurance,
          row.fees,
          row.lateInterest,
          row.payment,
          row.closingBalance,
        ])
          if (!MONEY.test(v))
            throw new Error(`${ctx}\nfila ${k}: valor no válido ${v}`);
        const parts = dec(row.principal)
          .plus(row.interest)
          .plus(row.insurance)
          .plus(row.fees)
          .plus(row.lateInterest);
        if (parts.toFixed(2) !== row.payment)
          throw new Error(`${ctx}\nfila ${k}: las partes no suman`);
        if (
          dec(row.openingBalance).minus(row.principal).toFixed(2) !==
          row.closingBalance
        )
          throw new Error(`${ctx}\nfila ${k}: el saldo no cuadra`);
        if (prev !== null && row.openingBalance !== prev)
          throw new Error(
            `${ctx}\nfila ${k}: saldo inicial distinto al final anterior`,
          );
        if (paidOffAt >= 0)
          throw new Error(`${ctx}\nfila ${k}: hay filas después de pagar todo`);
        if (row.closingBalance === '0.00' && dec(row.unpaidInterest).isZero())
          paidOffAt = k;
        prev = row.closingBalance;
      });
      const totalPrincipal = sumDec(s.rows.map((x) => dec(x.principal)));
      if (totalPrincipal.gt(spec.principal))
        throw new Error(`${ctx}\nse pagó más capital que el prestado`);
      if (mustClose) {
        if (!s.summary.paidOff)
          throw new Error(
            `${ctx}\nno cerró: queda ${s.summary.remainingBalance}`,
          );
        if (totalPrincipal.toFixed(2) !== dec(spec.principal).toFixed(2))
          throw new Error(`${ctx}\nΣ capital ≠ capital`);
        closed++;
      }
      if (levelCheck) {
        const level = dec(s.summary.levelInstallment!);
        const inst = s.rows.filter((x) => x.kind === 'INSTALLMENT');
        inst.slice(0, -1).forEach((x) => {
          if (x.payment !== level.toFixed(2))
            throw new Error(`${ctx}\nuna cuota no es la cuota fija`);
        });
        // El redondeo a centavos de cada cuota crece con los intereses: como mucho 1 centavo por cuota, llevado al final.
        const i = periodicRate(
          normalizeRate(spec.rate!),
          spec.periodMonths ?? 1,
        );
        const n = inst.length;
        const fv = i.isZero() ? dec(n) : dec(1).plus(i).pow(n).minus(1).div(i);
        if (
          dec(inst[n - 1].payment)
            .minus(level)
            .abs()
            .gt(fv.times('0.01').plus(1))
        )
          throw new Error(`${ctx}\nla última cuota se aleja demasiado`);
      }
      if (spec.extraPayments?.length) withExtras++;
      if (
        c % 25 === 0 &&
        JSON.stringify(buildSchedule(spec)) !== JSON.stringify(s)
      )
        throw new Error(`${ctx}\nno es reproducible`);
    }
    expect(closed).toBeGreaterThan(300);
    expect(withExtras).toBeGreaterThan(100);
  });
});
