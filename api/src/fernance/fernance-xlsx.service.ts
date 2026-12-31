import { Injectable } from '@nestjs/common';
import { localTodayKey } from '../common/date.utils';
import {
  buildXlsx,
  type XlsxColumn,
  type XlsxSheet,
  type XlsxValue,
} from '../common/xlsx';
import type { ProjectionQuery } from './dto/forecast.dto';
import type { ListMovementsQuery } from './dto/transaction.dto';
import { dec, fmtMoney, longDateEs, PROJECTION_LINES } from './engine';
import { breakdownCost } from './fernance-credit-outflows';
import { FernanceCreditFinanceService } from './fernance-credit-finance.service';
import { FernanceCreditPaymentsService } from './fernance-credit-payments.service';
import { FernanceCreditsService } from './fernance-credits.service';
import { FernanceForecastService } from './fernance-forecast.service';
import { FernanceTransactionsService } from './fernance-transactions.service';

/** Los mismos nombres de la app. */
const KIND: Record<string, string> = {
  PERSONAL_LOAN: 'Libre inversión',
  CONSUMER: 'Consumo',
  MORTGAGE: 'Hipotecario',
  VEHICLE: 'Vehículo',
  MOTORCYCLE: 'Moto',
  EDUCATION: 'Educativo',
  CREDIT_CARD: 'Tarjeta de crédito',
  FINANCED_PURCHASE: 'Compra financiada',
  STORE_CREDIT: 'Crédito de almacén',
  PRIVATE_LOAN: 'Préstamo personal',
  FAMILY_LOAN: 'Préstamo familiar',
  NO_INTEREST: 'Préstamo sin intereses',
  FOREIGN_CURRENCY: 'En moneda extranjera',
  INFORMAL: 'Deuda informal',
  OTHER: 'Otro',
};
const STATUS: Record<string, string> = {
  ACTIVE: 'Activo',
  PAID_OFF: 'Pagado',
  CANCELLED: 'Cancelado',
};
const SYSTEM: Record<string, string> = {
  FRENCH: 'Cuota fija (sistema francés)',
  GERMAN: 'Abono fijo a capital (sistema alemán)',
  AMERICAN: 'Solo intereses y el capital al final',
  ZERO_INTEREST: 'Sin intereses',
  CUSTOM: 'Cuotas que yo decido',
  MANUAL: 'Cronograma del banco',
};
const OWNERSHIP: Record<string, string> = {
  OWN: 'Propia',
  THIRD_PARTY: 'De alguien a quien ayudo',
  SHARED: 'Compartida',
};
const REMINDER: Record<string, string> = {
  WEEKLY: 'Cada semana',
  SEMIMONTHLY: 'Cada quincena',
  MONTHLY: 'Cada mes',
  BIMONTHLY: 'Cada dos meses',
  QUARTERLY: 'Cada tres meses',
};
const longDateOrNull = (key: string | null) => (key ? longDateEs(key) : null);
const PAYMENT_KIND: Record<string, string> = {
  INSTALLMENT: 'Cuota',
  EXTRA: 'Abono a capital',
  PAYOFF: 'Cancelación',
};
const MOVEMENT_TYPE: Record<string, string> = {
  INCOME: 'Ingreso',
  EXPENSE: 'Gasto',
  TRANSFER: 'Transferencia',
  ADJUSTMENT: 'Ajuste',
  INSTALLMENT: 'Pago de crédito',
};
const LINE: Record<string, string> = {
  INCOME: 'Ingresos',
  EXTRA_INCOME: 'Ingresos extraordinarios',
  OTHER_IN: 'Otras entradas',
  FIXED: 'Gastos fijos',
  VARIABLE: 'Gastos variables (estimados)',
  MIN_PAYMENT: 'Cuotas mínimas',
  EXTRA_PAYMENT: 'Pagos adicionales',
  SAVINGS: 'Ahorro',
  FAMILY: 'Responsabilidades familiares',
  OTHER_OUT: 'Otras salidas',
};

/** Un nombre de archivo sin tildes ni símbolos: «Crédito Moto» → «credito-moto». */
export function fileSlug(name: string, fallback = 'credito'): string {
  const s = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return s || fallback;
}

/** Una tasa E.A. (fracción en texto) a su mes vencido, para la celda (el texto exacto va en la app). */
const emOf = (ea: string | null) =>
  ea === null
    ? null
    : dec(1)
        .plus(ea)
        .pow(dec(1).div(12))
        .minus(1)
        .toDecimalPlaces(8)
        .toNumber();

const MONEY = (header: string, width = 16): XlsxColumn => ({
  header,
  width,
  format: 'money',
});
const TEXT = (header: string, width = 18): XlsxColumn => ({ header, width });
const DATE = (header: string): XlsxColumn => ({
  header,
  width: 12,
  format: 'date',
});
const INT = (header: string, width = 8): XlsxColumn => ({
  header,
  width,
  format: 'int',
});

export interface XlsxFile {
  filename: string;
  buffer: Buffer;
}

/**
 * Excel de FerFinance (sin librerías: `common/xlsx.ts`). Los números van como números (se pueden sumar en Excel) y
 * los textos nunca como fórmulas. Cada hoja dice qué es estimado. Sale de los mismos servicios que las pantallas.
 */
@Injectable()
export class FernanceXlsxService {
  constructor(
    private credits: FernanceCreditsService,
    private creditFinance: FernanceCreditFinanceService,
    private payments: FernanceCreditPaymentsService,
    private transactions: FernanceTransactionsService,
    private forecast: FernanceForecastService,
  ) {}

  /** Un crédito: resumen, tabla de amortización (si tiene tasa), cuotas y pagos. */
  async credit(userId: string, id: string): Promise<XlsxFile> {
    const today = localTodayKey();
    const c = await this.credits.getOne(userId, id);
    const cur = c.currency;
    const financial = c.mode === 'FINANCIAL' && !!c.terms;
    const [sched, history] = await Promise.all([
      financial ? this.creditFinance.creditSchedule(userId, id) : null,
      this.payments.list(userId, id),
    ]);
    const money = (v: number | string | null | undefined) =>
      v === null || v === undefined ? null : fmtMoney(v, cur);

    const summary: XlsxValue[][] = [];
    const add = (label: string, value: XlsxValue) => {
      if (value !== null && value !== undefined && value !== '')
        summary.push([label, value]);
    };
    add('Nombre', c.name);
    add('Entidad', c.institution);
    add('Tipo', c.kind ? (KIND[c.kind] ?? c.kind) : null);
    add('Estado', STATUS[c.status] ?? c.status);
    add('De quién es', OWNERSHIP[c.ownership] ?? c.ownership);
    if (c.ownership === 'SHARED' && c.ownSharePct !== null)
      add('Tu parte', `${c.ownSharePct} %`);
    add('Moneda', cur);
    add('Cuenta', c.account.name);
    if (cur !== 'COP' && c.fxBaseRate !== null)
      add(
        'Tasa con que se anotó',
        `${fmtMoney(c.fxBaseRate)}${c.fxBaseDate ? ` (${longDateEs(c.fxBaseDate)})` : ''}`,
      );
    if (sched && c.terms) {
      const s = sched.stats;
      add(
        'Capital original',
        money(
          c.originalPrincipal ??
            c.terms.referencePrincipal ??
            c.terms.principal,
        ),
      );
      add('Capital pendiente', money(s.principalOutstanding));
      add('Sistema', SYSTEM[c.terms.system] ?? c.terms.system);
      add(
        'Tasa',
        c.terms.rateLabels
          ? `${c.terms.rateLabels.ea} · ${c.terms.rateLabels.em}${c.terms.rateSource === 'IMPLIED' || c.terms.rateSource === 'USER_ESTIMATE' ? ' (estimada)' : ''}`
          : c.terms.hasInterest
            ? 'Falta la tasa'
            : 'Sin intereses',
      );
      add(
        'Cuota',
        money(
          sched.contract.summary.levelInstallment ??
            sched.contract.summary.typicalPayment,
        ),
      );
      add('Pago presupuestado', money(c.plannedPayment));
      add('Cuotas pagadas', c.paidCount);
      add('Cuotas pendientes', s.pendingCount);
      add('Cuotas vencidas', s.overdueCount);
      add(
        'Próximo vencimiento',
        c.nextDue ? longDateEs(c.nextDue.dueDate) : null,
      );
      add(
        'Fecha estimada de fin',
        s.endDate ? `${longDateEs(s.endDate)} (estimada)` : null,
      );
      add('Intereses pagados', money(s.paidInterest));
      add('Intereses por pagar (estimado)', money(s.pendingInterest));
      add('Seguros y cargos por pagar (estimado)', money(s.pendingCharges));
      add('Total por pagar', money(s.pendingTotal));
      if (s.extraPrincipal > 0)
        add('Abonado a capital', money(s.extraPrincipal));
      if (s.interestSaved > 0)
        add('Intereses que te ahorras con los abonos', money(s.interestSaved));
    } else if (c.open) {
      const r = c.open.reminder;
      add('Lo que debes', money(c.open.owed));
      add('Abonado', money(c.open.paid));
      add('Pago sugerido (opcional)', money(c.plannedPayment));
      add('Recordatorio', r ? REMINDER[r.every] : 'Sin recordatorio');
      add('Último abono', longDateOrNull(c.open.lastPaymentDate));
    } else {
      add('Total', money(c.totalAmount));
      add('Cuota', money(c.installmentAmount));
      add('Pagado', money(c.paidTotal));
      add('Por pagar', money(c.pendingTotal));
      add('Cuotas pagadas', c.paidCount);
      add('Cuotas pendientes', c.pendingCount);
      add('Cuotas vencidas', c.overdueCount);
      add(
        'Próximo vencimiento',
        c.nextDue ? longDateEs(c.nextDue.dueDate) : null,
      );
    }
    add('Descargado el', longDateEs(today));

    const sheets: XlsxSheet[] = [
      {
        name: 'Resumen',
        title: c.name,
        notes: financial
          ? [
              'Lo pendiente sale de la tabla de amortización de FerFinance: es estimado.',
            ]
          : c.open
            ? [
                'Esta deuda no tiene fecha fija ni cuotas: lo que debes es lo que anotaste menos tus abonos.',
              ]
            : [
                'Este crédito no tiene tasa: lo pendiente es la suma de las cuotas que faltan.',
              ],
        columns: [TEXT('Dato', 34), TEXT('Valor', 44)],
        rows: summary,
      },
    ];

    if (sched) {
      const sm = sched.contract.summary;
      sheets.push({
        name: 'Amortización',
        title: `Tabla de amortización — ${c.name}`,
        notes: [
          'Calculada por FerFinance con las condiciones vigentes y tus abonos: valores estimados.',
          ...sched.contract.assumptions.slice(0, 6),
        ],
        columns: [
          INT('N.º', 6),
          TEXT('Tipo', 10),
          DATE('Fecha'),
          MONEY('Saldo inicial'),
          MONEY('Pago'),
          MONEY('Capital'),
          MONEY('Intereses'),
          MONEY('Seguros'),
          MONEY('Cargos'),
          MONEY('Mora', 12),
          MONEY('Saldo final'),
        ],
        rows: sched.contract.rows.map((r) => [
          r.seq,
          r.kind === 'EXTRA' ? 'Abono' : 'Cuota',
          r.date,
          r.openingBalance,
          r.payment,
          r.principal,
          r.interest,
          r.insurance,
          r.fees,
          r.lateInterest,
          r.closingBalance,
        ]),
        totals: [
          'Total',
          null,
          null,
          null,
          sm.totalPaid,
          sm.totalPrincipal,
          sm.totalInterest,
          sm.totalInsurance,
          sm.totalFees,
          sm.totalLateInterest,
          null,
        ],
      });
    }

    const withFx = history.payments.some(
      (p) => p.fxRate !== null || p.accountAmount !== null,
    );
    const inst = c.installments;
    // Una deuda sin fecha fija solo tiene cuotas si antes las tuvo.
    if (!c.open || inst.length)
      sheets.push({
        name: 'Cuotas',
        title: `Cuotas — ${c.name}`,
        notes: ['Las cuotas reemplazadas por condiciones nuevas no aparecen.'],
        columns: [
          INT('N.º', 6),
          DATE('Vence'),
          MONEY('Valor'),
          TEXT('Estado', 12),
          DATE('Pagada el'),
          MONEY('Valor pagado'),
          MONEY('Falta'),
          ...(financial
            ? [
                MONEY('Capital'),
                MONEY('Intereses'),
                MONEY('Seguros'),
                MONEY('Cargos'),
              ]
            : []),
        ],
        rows: inst.map((i, k) => [
          i.seq ?? k + 1,
          i.dueDate,
          i.amount,
          i.status === 'PAID'
            ? 'Pagada'
            : i.dueDate < today
              ? 'Vencida'
              : i.coveredAmount > 0
                ? 'Pagada en parte'
                : 'Pendiente',
          i.status === 'PAID' ? i.paidDate : null,
          i.status === 'PAID'
            ? (i.paidAmount ?? i.amount)
            : i.coveredAmount > 0
              ? i.coveredAmount
              : null,
          i.remaining,
          ...(financial
            ? [i.principalPart, i.interestPart, i.insurancePart, i.feesPart]
            : []),
        ]),
      });

    sheets.push({
      name: 'Pagos',
      title: `Pagos registrados — ${c.name}`,
      notes: [
        'Los pagos de «Registrar pago» con su reparto. Las cuotas pagadas con «Pagar» de antes están en la hoja Cuotas.',
        ...(history.payments.length
          ? []
          : ['Todavía no hay pagos registrados con «Registrar pago».']),
        ...(withFx
          ? [
              `Los valores van en ${cur}. «Salió de la cuenta» va en la moneda de la cuenta y la tasa es la que quedó guardada en cada pago.`,
            ]
          : []),
      ],
      columns: [
        DATE('Fecha'),
        TEXT('Tipo', 16),
        MONEY('Valor'),
        MONEY('A capital'),
        MONEY('Intereses'),
        MONEY('Seguros y cargos'),
        MONEY('Otros', 12),
        TEXT('Estado', 12),
        TEXT('Nota', 30),
        ...(withFx
          ? [MONEY('Salió de la cuenta'), MONEY('Tasa', 12), DATE('Tasa del')]
          : []),
      ],
      rows: history.payments.map((p) => [
        p.date,
        c.open && p.kind === 'EXTRA'
          ? 'Abono'
          : (PAYMENT_KIND[p.kind] ?? p.kind),
        p.amount,
        p.totals.principal + p.totals.extraPrincipal,
        p.totals.interest,
        p.totals.charges,
        p.totals.other,
        p.status === 'REVERSED' ? 'Reversado' : 'Activo',
        p.note,
        ...(withFx
          ? [p.accountAmount ?? p.amount, p.fxRate, p.fxRateDate]
          : []),
      ]),
    });

    return {
      filename: `ferfinance-${fileSlug(c.name)}-${today}.xlsx`,
      buffer: buildXlsx(sheets, { title: `FerFinance — ${c.name}` }),
    };
  }

  /** Todos los créditos (sin los de cuentas archivadas), uno por fila. */
  async creditsList(userId: string): Promise<XlsxFile> {
    const today = localTodayKey();
    const list = await this.credits.list(userId);
    const rows = list.map((c) => {
      const ea = c.terms?.eaRate ?? null;
      const end = [...c.installments]
        .reverse()
        .find((i) => i.status === 'PENDING')?.dueDate;
      const progress = c.capitalProgress?.percent ?? null;
      return [
        c.name,
        c.institution,
        c.kind ? (KIND[c.kind] ?? c.kind) : null,
        STATUS[c.status] ?? c.status,
        c.currency,
        c.originalPrincipal ??
          c.terms?.referencePrincipal ??
          c.terms?.principal ??
          c.totalAmount,
        c.principalOutstanding ?? c.pendingTotal,
        c.pendingTotal,
        ea === null ? null : Number(ea),
        emOf(ea),
        c.open ? null : (c.terms?.installment ?? c.installmentAmount),
        c.plannedPayment,
        c.paidCount,
        c.pendingCount,
        c.overdueCount,
        c.nextDue?.dueDate ?? null,
        end ?? null,
        progress === null ? null : Number(progress) / 100,
      ] as XlsxValue[];
    });
    return {
      filename: `ferfinance-creditos-${today}.xlsx`,
      buffer: buildXlsx(
        [
          {
            name: 'Créditos',
            title: 'Tus créditos',
            notes: [
              `Descargado el ${longDateEs(today)}. Cada valor va en la moneda de su crédito.`,
              'Saldo: el capital pendiente si el crédito tiene tasa; si no, lo que falta de sus cuotas. Las fechas de fin son estimadas.',
            ],
            columns: [
              TEXT('Nombre', 24),
              TEXT('Entidad', 18),
              TEXT('Tipo', 18),
              TEXT('Estado', 10),
              TEXT('Moneda', 8),
              MONEY('Capital original'),
              MONEY('Saldo'),
              MONEY('Por pagar (cuotas)'),
              { header: 'Tasa E.A.', width: 10, format: 'pct' },
              { header: 'Tasa M.V.', width: 10, format: 'rate' },
              MONEY('Cuota'),
              MONEY('Pago presupuestado'),
              INT('Pagadas'),
              INT('Pendientes', 10),
              INT('Vencidas'),
              DATE('Próximo vencimiento'),
              DATE('Fin estimado'),
              { header: 'Capital pagado', width: 10, format: 'pct' },
            ],
            rows,
          },
        ],
        { title: 'FerFinance — Créditos' },
      ),
    };
  }

  /** Los movimientos con los mismos filtros de la pantalla (hasta 2.000). */
  async movements(userId: string, q: ListMovementsQuery): Promise<XlsxFile> {
    const today = localTodayKey();
    const res = await this.transactions.movements(userId, {
      ...q,
      limit: 2000,
    });
    const t = res.totals;
    const range =
      q.from || q.to
        ? `Del ${q.from ? longDateEs(q.from) : 'principio'} al ${q.to ? longDateEs(q.to) : longDateEs(today)}.`
        : 'Todos los movimientos.';
    const notes = [
      range,
      `Totales en ${res.currency} (de todo lo filtrado): entradas ${fmtMoney(t.income, res.currency)}, salidas ${fmtMoney(t.expense + t.installments, res.currency)}, neto ${fmtMoney(t.net, res.currency)}.`,
      '«Efecto» es lo que el movimiento le hizo a tu plata (+ entró, − salió, 0 entre tus cuentas), en la moneda de los totales.',
    ];
    const withExtra = res.items.some((m) => m.extraordinary);
    if (withExtra)
      notes.push(
        '«Extraordinario» es un ingreso que no es de cada mes (prima, cesantías, una devolución…).',
      );
    const withFx = res.items.some((m) => m.creditFx !== null);
    if (withFx)
      notes.push(
        '«En el crédito» es lo que se pagó en la moneda del crédito, con la tasa que quedó guardada en ese pago.',
      );
    if (res.truncated)
      notes.push(
        'Hay más movimientos de los que caben: aquí van los primeros 2.000. Filtra por fechas para ver el resto.',
      );
    if (res.missingRates.length)
      notes.push(
        `Falta la tasa de ${res.missingRates.join(' y ')}: lo de esas monedas no se sumó a los totales.`,
      );
    return {
      filename: `ferfinance-movimientos-${today}.xlsx`,
      buffer: buildXlsx(
        [
          {
            name: 'Movimientos',
            title: 'Movimientos',
            notes,
            columns: [
              DATE('Fecha'),
              TEXT('Tipo', 14),
              TEXT('Descripción', 28),
              TEXT('Categoría', 16),
              TEXT('Cuenta', 16),
              TEXT('Hacia la cuenta', 16),
              TEXT('Crédito', 16),
              MONEY('Valor'),
              TEXT('Moneda', 8),
              MONEY('Efecto'),
              MONEY('A capital'),
              MONEY('Intereses y cargos'),
              TEXT('Comercio', 16),
              TEXT('Nota', 30),
              ...(withExtra ? [TEXT('Extraordinario', 14)] : []),
              ...(withFx
                ? [
                    MONEY('En el crédito'),
                    TEXT('Moneda del crédito', 10),
                    MONEY('Tasa', 12),
                    MONEY('Diferencia en cambio'),
                  ]
                : []),
            ],
            rows: res.items.map((m) => [
              m.date,
              MOVEMENT_TYPE[m.type] ?? m.type,
              m.title,
              m.categoryName,
              m.accountName,
              m.toAccountName,
              m.creditName,
              m.amount,
              m.currency,
              m.effect,
              m.breakdown ? m.breakdown.principal : null,
              m.breakdown ? breakdownCost(m.breakdown) : null,
              m.merchant,
              m.note,
              ...(withExtra ? [m.extraordinary ? 'Sí' : null] : []),
              ...(withFx
                ? [
                    m.creditFx?.creditAmount ?? null,
                    m.creditFx?.creditCurrency ?? null,
                    m.creditFx?.rate ?? null,
                    m.creditFx?.diff ?? null,
                  ]
                : []),
            ]),
          },
        ],
        { title: 'FerFinance — Movimientos' },
      ),
    };
  }

  /** La proyección con los mismos filtros de la pantalla: un periodo por fila. Todo es estimado. */
  async projection(userId: string, q: ProjectionQuery): Promise<XlsxFile> {
    const today = localTodayKey();
    const p = await this.forecast.projection(userId, q);
    const cur = p.currency;
    const notes = [
      `Proyección de FerFinance del ${longDateEs(p.from)} al ${longDateEs(p.to)} en ${cur}: todo es estimado y nunca cambia tu saldo real.`,
      ...(p.scenario ? [`Con el escenario «${p.scenario.name}».`] : []),
      ...(p.firstRedDay
        ? [
            `Tu saldo proyectado queda negativo el ${longDateEs(p.firstRedDay)}.`,
          ]
        : []),
    ];
    // Los supuestos van en su propia hoja: así la tabla empieza arriba.
    const assumptions = [...p.assumptions, ...p.notes];
    if (assumptions.length)
      notes.push(
        'Los supuestos de la proyección están en la hoja «Supuestos».',
      );
    return {
      filename: `ferfinance-proyeccion-${today}.xlsx`,
      buffer: buildXlsx(
        [
          {
            name: 'Proyección',
            title: 'Proyección de tu plata',
            notes,
            columns: [
              TEXT('Periodo', 12),
              DATE('Desde'),
              DATE('Hasta'),
              MONEY('Saldo inicial'),
              ...PROJECTION_LINES.map((l) => MONEY(LINE[l] ?? l)),
              MONEY('Total entradas'),
              MONEY('Total salidas'),
              MONEY('Neto'),
              MONEY('Saldo final'),
              MONEY('Saldo más bajo'),
              DATE('Día más bajo'),
              INT('Días en rojo', 10),
              MONEY('Deuda al final'),
            ],
            rows: p.periods.map((r) => [
              r.key,
              r.from,
              r.to,
              r.opening,
              ...PROJECTION_LINES.map((l) => r.lines[l]),
              r.income,
              r.expense,
              r.net,
              r.closing,
              r.lowest,
              r.lowestDate,
              r.redDays,
              r.debt,
            ]),
          },
          ...(assumptions.length
            ? [
                {
                  name: 'Supuestos',
                  title: 'Supuestos de la proyección',
                  columns: [TEXT('Supuesto', 120)],
                  rows: assumptions.map((a) => [a]),
                },
              ]
            : []),
        ],
        { title: 'FerFinance — Proyección' },
      ),
    };
  }
}
