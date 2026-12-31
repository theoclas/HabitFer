import { EditOutlined, FileDoneOutlined, SwapOutlined } from "@ant-design/icons";
import { Button } from "antd";
import type { ReactNode } from "react";
import {
  CHARGE_CALC_LABELS,
  CHARGE_FREQUENCY_LABELS,
  CREDIT_KIND_ICONS,
  CREDIT_KIND_LABELS,
  DAY_COUNT_LABELS,
  IMPLIED_RATE_TEXT,
  LEGACY_MEANING_LABELS,
  LENDER_TYPE_LABELS,
  OWNERSHIP_LABELS,
  PERIOD_LABELS,
  RATE_SOURCE_LABELS,
  RATE_TYPE_LABELS,
  SYSTEM_LABELS,
} from "../../credit-form";
import { openFacts } from "../../open-credit";
import { useMoneyFormat, useWholeFormat } from "../../context/CurrencyContext";
import { formatMoneyIn, formatRateInput, fullDate, unitWord } from "../../money";
import { CURRENCY_LABELS, TERMS_REASON_LABELS, type Currency, type Credit, type CreditCharge, type CreditTerms } from "../../types";
import { FfHelp } from "../FfHelp";
import { BankReconcileHistory } from "./BankReconcileHistory";

function Item({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function chargeValue(c: CreditCharge, formatMoney: (v: string | number) => string): string {
  if (c.calc === "FIXED") return formatMoney(c.value);
  const pct = `${String(Number(c.value)).replace(".", ",")} %`;
  return c.calc === "PCT_BALANCE" ? `${pct} del saldo` : `${pct} del capital prestado`;
}

/** La tasa como la escribiste y, aparte, su equivalente (sin repetir la misma forma dos veces). */
function rateText(t: CreditTerms): string {
  if (!t.hasInterest) return "Sin intereses";
  const typed = t.rateInput !== null && t.rateKind ? formatRateInput(t.rateInput, t.rateKind, t.compoundingPerYear, t.rateTiming) : null;
  if (!t.rateLabels) return typed ?? "—";
  const eq = typed && t.rateKind === "EA" ? t.rateLabels.em : typed && t.rateKind === "EM" ? t.rateLabels.ea : `${t.rateLabels.ea} · ${t.rateLabels.em}`;
  return typed ? `${typed} · equivale a ${eq}` : eq;
}

type Props = {
  credit: Credit;
  /** Abre «Completar información financiera» (crédito de antes) o «Cambiar condiciones» (crédito con tasa). */
  onFinancial: (() => void) | null;
  onEdit: () => void;
  /** Abre «Pasar a otra moneda» (null si no aplica). */
  onCurrency: (() => void) | null;
  /** Abre «Conciliar con el banco» (null si no aplica). */
  onReconcile: (() => void) | null;
  /** Se deshizo una corrección con el banco. */
  onChanged: (credit: Credit) => void;
};

/** Las condiciones del crédito (tasa, sistema, seguros) y sus datos generales, con lo que se puede hacer con ellos. */
export function CreditConditions({ credit: c, onFinancial, onEdit, onCurrency, onReconcile, onChanged }: Props) {
  const formatMoney = useMoneyFormat();
  const formatCop = useWholeFormat();
  const t = c.terms;
  return (
    <div className="ff-conditions">
      {c.open ? (
        <section className="ff-card" aria-labelledby="cond-open-title">
          <h3 id="cond-open-title" className="ff-section-title">
            Sin fecha fija
          </h3>
          <dl className="ff-deflist">
            {openFacts({ ...c, open: c.open }).map((f) => (
              <Item key={f.label} label={f.label}>
                {f.value}
              </Item>
            ))}
          </dl>
          {c.open.converted && (
            <p className="ff-hint">
              Antes tenía cuotas: están guardadas.{" "}
              {c.open.canUndo ? "Puedes volver a ellas con «Volver a las cuotas»." : "Ya no se puede volver a ellas porque hiciste abonos o cambiaste lo que debes."}
            </p>
          )}
        </section>
      ) : c.mode === "SIMPLE" ? (
        <section className="ff-card ff-card--note" aria-labelledby="cond-simple-title">
          <h3 id="cond-simple-title" className="ff-section-title">
            Sin información financiera
          </h3>
          <p className="ff-hint">
            Este crédito se anotó como antes: {formatCop(c.totalAmount)} en cuotas de {formatCop(c.installmentAmount)}, sin tasa. Con la tasa y el saldo de hoy verás los
            intereses, la tabla de amortización y cuánto ahorras con un abono.
          </p>
          {onFinancial && (
            <Button type="primary" icon={<FileDoneOutlined />} onClick={onFinancial} style={{ justifySelf: "start" }}>
              Completar información financiera
            </Button>
          )}
        </section>
      ) : (
        t && (
          <section className="ff-card" aria-labelledby="cond-terms-title">
            <div className="ff-card__head">
              <h3 id="cond-terms-title" className="ff-section-title">
                Condiciones vigentes
              </h3>
              <span className="ff-chip">
                Versión {t.version}
                {t.reason && t.reason !== "INITIAL" ? ` · ${TERMS_REASON_LABELS[t.reason].toLowerCase()}` : ""} · desde {fullDate(t.effectiveFrom)}
              </span>
            </div>
            <dl className="ff-deflist">
              <Item label={<span className="ff-help-label">Tasa <FfHelp term="ea" /></span>}>
                {rateText(t)}
              </Item>
              {t.hasInterest && (
                <Item label="De dónde sale">
                  {RATE_SOURCE_LABELS[t.rateSource]}
                  {t.rateSource === "IMPLIED" ? <span className="ff-hint ff-block">{IMPLIED_RATE_TEXT}.</span> : null}
                </Item>
              )}
              {t.hasInterest && <Item label="La tasa es">{RATE_TYPE_LABELS[t.rateType]}</Item>}
              <Item label={<span className="ff-help-label">Sistema <FfHelp term="amortizacion" /></span>}>{SYSTEM_LABELS[t.system]}</Item>
              <Item label="Cada cuánto se paga">{PERIOD_LABELS[t.periodMonths] ?? `Cada ${t.periodMonths} meses`}</Item>
              <Item label="Cómo cuenta los días">{DAY_COUNT_LABELS[t.dayCount]}</Item>
              <Item label="Capital al empezar estas condiciones">{formatMoney(t.principal)}</Item>
              <Item label={t.installment !== null ? "Cuota" : "Cuota (calculada)"}>{formatMoney(t.installment ?? c.installmentAmount)}</Item>
              {t.periods !== null && <Item label="Número de cuotas">{t.periods}</Item>}
              {(t.firstInstallment ?? null) !== null && <Item label="Valor de la primera cuota">{formatMoney(t.firstInstallment)}</Item>}
              {(t.arrearsCount ?? 0) > 0 && <Item label="Cuotas de antes sin pagar">{t.arrearsCount}</Item>}
              <Item label="Primera cuota">{fullDate(t.firstDueDate)}</Item>
              {t.startDate && <Item label="Fecha del saldo">{fullDate(t.startDate)}</Item>}
              {(t.accruedInterest > 0 || t.lateInterest > 0 || t.otherAccrued > 0) && (
                <Item label="Ya causado a esa fecha">
                  {[
                    t.accruedInterest > 0 ? `intereses ${formatMoney(t.accruedInterest)}` : null,
                    t.lateInterest > 0 ? `mora ${formatMoney(t.lateInterest)}` : null,
                    t.otherAccrued > 0 ? `otros ${formatMoney(t.otherAccrued)}` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Item>
              )}
              {t.declaredDebt !== null && <Item label="Deuda según el extracto">{formatMoney(t.declaredDebt)}</Item>}
              {t.note && <Item label="Nota">{t.note}</Item>}
            </dl>
            {c.charges.length > 0 && (
              <>
                <h4 className="ff-terms__title">Seguros y cargos</h4>
                <ul className="ff-charges-list">
                  {c.charges.map((ch) => (
                    <li key={ch.id}>
                      <strong>{ch.name}</strong> · {chargeValue(ch, formatMoney)} · {CHARGE_FREQUENCY_LABELS[ch.frequency].toLowerCase()} ·{" "}
                      {ch.included ? "dentro de la cuota" : "aparte de la cuota"}
                      {ch.startDate || ch.endDate ? ` · ${ch.startDate ? `desde ${fullDate(ch.startDate)}` : ""}${ch.endDate ? ` hasta ${fullDate(ch.endDate)}` : ""}` : ""}
                      <span className="ff-sr"> ({CHARGE_CALC_LABELS[ch.calc]})</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {onFinancial && (
              <Button icon={<SwapOutlined />} onClick={onFinancial} style={{ justifySelf: "start" }}>
                Cambiar condiciones
              </Button>
            )}
          </section>
        )
      )}

      {c.mode === "FINANCIAL" && t && <BankReconcileHistory credit={c} onReconcile={onReconcile} onChanged={onChanged} />}

      <section className="ff-card" aria-labelledby="cond-general-title">
        <div className="ff-card__head">
          <h3 id="cond-general-title" className="ff-section-title">
            Datos generales
          </h3>
          <Button size="small" icon={<EditOutlined />} onClick={onEdit}>
            Editar
          </Button>
        </div>
        <dl className="ff-deflist">
          <Item label="Tipo">{c.kind ? `${CREDIT_KIND_ICONS[c.kind]} ${CREDIT_KIND_LABELS[c.kind]}` : "Sin escoger"}</Item>
          <Item label="Moneda">
            {CURRENCY_LABELS[c.currency as Currency] ?? c.currency}
            {onCurrency && (
              <>
                {" · "}
                <button type="button" className="ff-linkbtn" onClick={onCurrency}>
                  Pasar a otra moneda
                </button>
              </>
            )}
          </Item>
          {c.currency !== "COP" && (
            <Item label="Tasa con que anotaste la deuda">
              {c.fxBaseRate ? `${formatMoneyIn(c.fxBaseRate)} por ${unitWord(c.currency)}${c.fxBaseDate ? `, del ${fullDate(c.fxBaseDate)}` : ""}` : "Sin dato"}
            </Item>
          )}
          <Item label="¿Quién te prestó?">
            {c.lenderType ? LENDER_TYPE_LABELS[c.lenderType] : "Sin dato"}
            {c.institution ? ` · ${c.institution}` : ""}
          </Item>
          <Item label="¿De quién es?">
            {OWNERSHIP_LABELS[c.ownership]}
            {c.ownership === "SHARED" ? ` · tu parte ${String(c.ownSharePct ?? 50).replace(".", ",")} %` : ""}
            {c.holderName ? ` · a nombre de ${c.holderName}` : ""}
          </Item>
          {c.reference && <Item label="Número de la obligación">{c.reference}</Item>}
          {c.paymentDay !== null && <Item label="Día de pago">{c.paymentDay}</Item>}
          {c.minimumPayment !== null && <Item label="Pago mínimo">{formatMoney(c.minimumPayment)}</Item>}
          {c.plannedPayment !== null && !c.open && <Item label="Lo que planeas pagar">{formatMoney(c.plannedPayment)} al mes</Item>}
          {c.originalPrincipal !== null && <Item label="Lo que te prestaron">{formatMoney(c.originalPrincipal)}</Item>}
          {c.disbursementDate && <Item label="Desembolso">{fullDate(c.disbursementDate)}</Item>}
          {c.originalTermPeriods !== null && <Item label="Plazo original">{c.originalTermPeriods} cuotas</Item>}
          {c.installmentsPaidDeclared !== null && <Item label="Cuotas ya pagadas (según tú)">{c.installmentsPaidDeclared}</Item>}
          {c.legacyTotalMeaning && <Item label="El total que anotaste antes era">{LEGACY_MEANING_LABELS[c.legacyTotalMeaning].title.toLowerCase()}</Item>}
          {c.description && <Item label="Descripción">{c.description}</Item>}
        </dl>
      </section>
    </div>
  );
}
