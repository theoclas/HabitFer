import {
  EditOutlined,
  LeftOutlined,
  MoreOutlined,
  PauseCircleOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  RightOutlined,
  StopOutlined,
  UndoOutlined,
} from "@ant-design/icons";
import { App, Button, Dropdown, Skeleton } from "antd";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { todayKey } from "../../../utils/dates";
import { apiErrorMessage } from "../../habitfer/format";
import { archiveRecurring, fetchResponsibilities, restoreRecurring, skipRecurring, unconfirmRecurring } from "../api";
import { DateBlock, EmptyState } from "../components/bits";
import { ConfirmOccurrenceModal, type ConfirmTarget } from "../components/plan/ConfirmOccurrenceModal";
import { GROUP_ICONS, ResponsibilityFormModal } from "../components/responsibilities/ResponsibilityFormModal";
import { ScopeSelector } from "../components/ScopeSelector";
import { useFinanceContext } from "../context/FinanceContext";
import { formatMoneyIn, keepMoneyTogether } from "../money";
import { monthTitle, recurrenceText, shiftMonth } from "../planning";
import { dayMonth, monthName, occurrenceText, paidShare, payableOccurrence, shownDate, STATUS_CHIP } from "../responsibilities";
import type { Recurring, Responsibility, ResponsibilitiesView } from "../types";

/**
 * Responsabilidades: arriendo, servicios, suscripciones, pasajes. Lo que pagas cada mes sin que sea una deuda. Por
 * dentro son fijos de gasto, así que el calendario, la proyección y el presupuesto ya los cuentan (una sola vez).
 */
export function ResponsibilitiesPage() {
  const { message, modal } = App.useApp();
  const [params, setParams] = useSearchParams();
  const { scopeParams, accounts, dataVersion, bumpData } = useFinanceContext();
  const today = todayKey();
  const [month, setMonth] = useState(() => today.slice(0, 7));
  const [view, setView] = useState<ResponsibilitiesView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<{ open: boolean; item: Recurring | null; preset: string | null }>({ open: false, item: null, preset: null });
  const [confirm, setConfirm] = useState<ConfirmTarget | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [showPaused, setShowPaused] = useState(false);

  // Un libro (o el de la cuenta elegida): las responsabilidades se miran por libro.
  const book = scopeParams.book ?? (scopeParams.accountId ? accounts.find((a) => a.id === scopeParams.accountId)?.type : undefined);

  const load = useCallback(async () => {
    setError(null);
    try {
      setView(await fetchResponsibilities({ month, book }));
    } catch (e) {
      setError(apiErrorMessage(e, "No se pudieron cargar tus responsabilidades"));
    }
  }, [month, book]);

  useEffect(() => {
    void load();
  }, [load, dataVersion]);

  const items = useMemo(() => (view ? view.groups.flatMap((g) => g.items) : []), [view]);

  // Desde un aviso (?pagar=id) o desde el Resumen (?nueva=1 o ?nueva=arriendo).
  useEffect(() => {
    if (!view) return;
    const pay = params.get("pagar");
    const fresh = params.get("nueva");
    if (!pay && !fresh) return;
    if (pay) {
      const item = items.find((i) => i.id === pay);
      const occ = item ? payableOccurrence(item) : null;
      if (item && occ) setConfirm({ recurring: item, dueDate: occ.dueDate, date: occ.date });
      else message.info("Esa responsabilidad ya no tiene nada por pagar.");
    }
    if (fresh) setForm({ open: true, item: null, preset: fresh === "1" ? null : fresh });
    const next = new URLSearchParams(params);
    next.delete("pagar");
    next.delete("nueva");
    setParams(next, { replace: true });
  }, [view, items, params, setParams, message]);

  const run = async (key: string, fn: () => Promise<unknown>, ok: string, fail: string) => {
    setBusy(key);
    try {
      await fn();
      message.success(ok);
      bumpData();
    } catch (e) {
      message.error(apiErrorMessage(e, fail));
    } finally {
      setBusy(null);
    }
  };

  const pay = (r: Responsibility) => {
    const occ = payableOccurrence(r);
    if (occ) setConfirm({ recurring: r, dueDate: occ.dueDate, date: occ.date });
  };

  const pause = (r: Responsibility) =>
    modal.confirm({
      title: `¿Pausar «${r.name}»?`,
      content: "Deja de contar en tus totales, el calendario y la proyección. Lo que ya pagaste se queda en tus movimientos. La puedes reanudar cuando quieras.",
      okText: "Pausar",
      cancelText: "Cancelar",
      onOk: () => run(r.id, () => archiveRecurring(r.id), `${r.name}: pausada`, "No se pudo pausar"),
    });

  const resume = (r: Responsibility) =>
    modal.confirm({
      title: `¿Reanudar «${r.name}»?`,
      content: "Vuelve a contar desde hoy. Lo que tocaba mientras estuvo pausada no se cobra: queda como que no aplicó.",
      okText: "Reanudar",
      cancelText: "Cancelar",
      onOk: () => run(r.id, () => restoreRecurring(r.id, { skipPaused: true }), `${r.name}: otra vez activa`, "No se pudo reanudar"),
    });

  const undoPaid = (r: Responsibility, dueDate: string) =>
    modal.confirm({
      title: `¿Deshacer el pago de «${r.name}»?`,
      content: r.occurrences.some((o) => o.dueDate === dueDate && o.linked)
        ? "Vuelve a quedar por pagar. El gasto con que la marcaste se queda en tus movimientos."
        : "Se borra el movimiento que se anotó al pagarla y vuelve a quedar por pagar.",
      okText: "Deshacer",
      okButtonProps: { danger: true },
      cancelText: "Cancelar",
      onOk: () => run(r.id, () => unconfirmRecurring(r.id, dueDate), "Listo: vuelve a quedar por pagar", "No se pudo deshacer"),
    });

  const money = (v: number) => keepMoneyTogether(formatMoneyIn(v, view?.currency ?? "COP"));
  const isCurrent = month === today.slice(0, 7);
  const totals = view?.totals;
  const hasAny = !!view && (view.groups.length > 0 || view.paused.length > 0);

  const row = (r: Responsibility) => {
    const date = shownDate(r);
    const open = payableOccurrence(r);
    const paidHere = r.thisMonth.filter((o) => o.status === "PAID");
    const lastPaid = paidHere.at(-1);
    const skippedHere = r.thisMonth.find((o) => o.status === "SKIPPED");
    const openHere = [...r.earlier, ...r.thisMonth].find((o) => o.status !== "PAID" && o.status !== "SKIPPED");
    const shown = lastPaid && !openHere ? (lastPaid.paidAmount ?? r.amount) : r.amount;
    const menu = [
      { key: "edit", icon: <EditOutlined />, label: "Editar", onClick: () => setForm({ open: true, item: r, preset: null }) },
      ...(openHere
        ? [
            {
              key: "skip",
              icon: <StopOutlined />,
              label: `No aplica (${dayMonth(openHere.date)})`,
              onClick: () => void run(r.id, () => skipRecurring(r.id, openHere.dueDate), "Listo: esa vez no cuenta", "No se pudo"),
            },
          ]
        : []),
      ...(lastPaid
        ? [{ key: "undo", icon: <UndoOutlined />, label: `Deshacer el pago (${dayMonth(lastPaid.date)})`, onClick: () => undoPaid(r, lastPaid.dueDate) }]
        : []),
      ...(skippedHere
        ? [
            {
              key: "unskip",
              icon: <UndoOutlined />,
              label: `Volver a contar la del ${dayMonth(skippedHere.date)}`,
              onClick: () => void run(r.id, () => unconfirmRecurring(r.id, skippedHere.dueDate), "Listo: vuelve a contar", "No se pudo"),
            },
          ]
        : []),
      { key: "pause", icon: <PauseCircleOutlined />, label: "Pausar", onClick: () => pause(r) },
    ];
    return (
      <div key={r.id} className="ff-row ff-resp-row" role="listitem">
        {date ? <DateBlock dateKey={date} /> : <span className="ff-row__date" aria-hidden="true" />}
        <span className="ff-row__main">
          <span className="ff-row__title">
            {r.categoryIcon && (
              <span aria-hidden="true" className="ff-resp-icon">
                {r.categoryIcon}
              </span>
            )}
            {r.name}
          </span>
          <span className="ff-row__meta">
            {recurrenceText(r)} · {r.accountName}
          </span>
        </span>
        <span className="ff-row__end">
          <span className="ff-amount">
            {r.estimated && !lastPaid ? "≈ " : ""}
            {formatMoneyIn(shown, r.currency)}
          </span>
          <span className="ff-resp-actions">
            {openHere && open ? (
              <Button size="small" type="primary" loading={busy === r.id} onClick={() => pay(r)} aria-label={`Pagar ${r.name}`}>
                Pagar
              </Button>
            ) : null}
            <Dropdown menu={{ items: menu }} trigger={["click"]} placement="bottomRight">
              <Button size="small" type="text" icon={<MoreOutlined />} aria-label={`Más opciones de ${r.name}`} />
            </Dropdown>
          </span>
        </span>
        <span className="ff-resp-status">
          {r.earlier.map((o) => (
            <span key={o.dueDate} className={STATUS_CHIP.OVERDUE}>
              Sin pagar: {dayMonth(o.date)}
            </span>
          ))}
          {r.thisMonth.map((o) => (
            <span key={o.dueDate} className={STATUS_CHIP[o.status]}>
              {occurrenceText(o)}
            </span>
          ))}
          {r.thisMonth.length === 0 && r.earlier.length === 0 && (
            <span className="ff-chip">{r.next ? `Este mes no toca · la próxima: ${dayMonth(r.next.date)}` : "Ya no tiene más fechas"}</span>
          )}
          {r.estimated && <span className="ff-chip ff-chip--gold">aproximado</span>}
          {r.family && <span className="ff-chip">familia</span>}
          {r.card && <span className="ff-chip">con tarjeta</span>}
          {r.missingRate && <span className="ff-chip ff-chip--late">falta la tasa</span>}
        </span>
      </div>
    );
  };

  return (
    <div className="ff-page">
      <div className="ff-pagehead">
        <div>
          <h1 className="ff-title">Responsabilidades</h1>
          <p className="ff-subtitle">Arriendo, servicios, suscripciones, pasajes: lo que pagas cada mes sin que sea una deuda.</p>
        </div>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => setForm({ open: true, item: null, preset: null })}>
          Agregar
        </Button>
      </div>
      <div className="ff-toolbar">
        <ScopeSelector />
        <div className="ff-monthnav" role="group" aria-label="Mes">
          <Button icon={<LeftOutlined />} onClick={() => setMonth((m) => shiftMonth(m, -1))} aria-label="Mes anterior" />
          <span className="ff-monthnav__label">{monthTitle(month)}</span>
          <Button icon={<RightOutlined />} onClick={() => setMonth((m) => shiftMonth(m, 1))} aria-label="Mes siguiente" />
          {!isCurrent && (
            <Button type="link" onClick={() => setMonth(today.slice(0, 7))}>
              Este mes
            </Button>
          )}
        </div>
      </div>

      {error && (
        <EmptyState title="No se pudieron cargar tus responsabilidades" action={<Button onClick={() => void load()}>Reintentar</Button>}>
          {error}
        </EmptyState>
      )}
      {!view && !error && <Skeleton active paragraph={{ rows: 6 }} />}

      {view && totals && !hasAny && (
        <EmptyState
          title="Anota lo que pagas cada mes"
          action={
            <div className="ff-form-stack">
              <div className="ff-chips" role="list" aria-label="Sugerencias">
                {view.presets.slice(0, 12).map((p) => (
                  <button key={p.key} type="button" role="listitem" className="ff-pick" onClick={() => setForm({ open: true, item: null, preset: p.key })}>
                    <span aria-hidden="true">{GROUP_ICONS[p.group] ?? "📌"}</span>
                    {p.name}
                  </button>
                ))}
              </div>
              <Button icon={<PlusOutlined />} onClick={() => setForm({ open: true, item: null, preset: null })}>
                Agregar otra
              </Button>
            </div>
          }
        >
          El arriendo, los servicios, las suscripciones, los pasajes: lo que no es una deuda pero hay que pagar. Elige uno y solo escribes el valor y el día.
        </EmptyState>
      )}

      {view && totals && hasAny && (
        <>
          <div className="ff-tiles ff-tiles--kpi">
            <div className="ff-tile">
              <span className="ff-tile__label">{isCurrent ? "Este mes" : `En ${monthName(month)}`}</span>
              <span className="ff-tile__value">{money(totals.month)}</span>
              <div className="ff-progress" role="img" aria-label={`Pagado ${paidShare(totals.paid, totals.month)} %`}>
                <i style={{ width: `${paidShare(totals.paid, totals.month)}%` }} />
              </div>
              <span className="ff-tile__sub">
                Pagado {money(totals.paid)} · falta {money(totals.pending)}
              </span>
            </div>
            {totals.overdue > 0 ? (
              <div className="ff-tile ff-tile--late">
                <span className="ff-tile__label">Se pasó la fecha</span>
                <span className="ff-tile__value">{money(totals.overdue)}</span>
                <span className="ff-tile__sub">
                  {totals.counts.overdue === 1 ? "1 pago sin marcar" : `${totals.counts.overdue} pagos sin marcar`}
                  {totals.carried > 0 ? ` (${money(totals.carried)} de meses anteriores)` : ""}
                </span>
              </div>
            ) : (
              <div className="ff-tile">
                <span className="ff-tile__label">Por pagar</span>
                <span className="ff-tile__value">{money(totals.pending)}</span>
                <span className="ff-tile__sub">
                  {totals.counts.pending === 0 ? "Nada pendiente" : totals.counts.pending === 1 ? "1 pago" : `${totals.counts.pending} pagos`}
                  {totals.counts.paid > 0 ? ` · ${totals.counts.paid} ${totals.counts.paid === 1 ? "pagado" : "pagados"}` : ""}
                </span>
              </div>
            )}
            <div className="ff-tile">
              <span className="ff-tile__label">Al mes (promedio estimado)</span>
              <span className="ff-tile__value">{money(totals.monthly)}</span>
              <span className="ff-tile__sub">
                {totals.counts.active === 1 ? "1 responsabilidad" : `${totals.counts.active} responsabilidades`}; lo de cada año va en doceavos
              </span>
            </div>
            {view.commitments && (
              <div className="ff-tile">
                <span className="ff-tile__label">Tus compromisos del mes{view.commitments.estimated ? " (estimado)" : ""}</span>
                <span className="ff-tile__value">{money(view.commitments.total)}</span>
                <span className="ff-tile__sub">
                  {money(view.commitments.responsibilities)} de responsabilidades + {money(view.commitments.debts)} de créditos y tarjetas
                </span>
              </div>
            )}
          </div>

          {totals.cardCharged > 0 && (
            <p className="ff-hint" role="note">
              Lo que cargas a tarjetas ({money(totals.cardCharged)}) se paga con la tarjeta: en tus compromisos va con lo de las tarjetas, no dos veces.
            </p>
          )}
          {view.missingRates.length > 0 && (
            <p className="ff-hint" role="note">
              Falta la tasa de cambio de {view.missingRates.join(" y ")}: lo que está en esa moneda no se sumó. Escríbela en Cuentas › Dólares y euros.
            </p>
          )}
          {view.notes.map((n) => (
            <p key={n} className="ff-hint" role="note">
              {n}
            </p>
          ))}

          <div className="ff-resp-groups">
            {view.groups.map((g) => (
              <section key={g.key} className="ff-card ff-card--list" aria-labelledby={`ff-resp-${g.key}`}>
                <div className="ff-card__head">
                  <h2 id={`ff-resp-${g.key}`} className="ff-section-title">
                    <span aria-hidden="true">{g.icon}</span> {g.label}
                  </h2>
                  <span className="ff-resp-group-total">{money(g.monthly)} al mes</span>
                </div>
                <div className="ff-list" role="list">
                  {g.items.map(row)}
                </div>
              </section>
            ))}
          </div>

          {view.paused.length > 0 && (
            <section className="ff-card ff-card--list" aria-labelledby="ff-resp-paused">
              <div className="ff-card__head">
                <h2 id="ff-resp-paused" className="ff-section-title">
                  Pausadas ({view.paused.length})
                </h2>
                <Button type="link" size="small" onClick={() => setShowPaused((v) => !v)} aria-expanded={showPaused}>
                  {showPaused ? "Ocultar" : "Ver"}
                </Button>
              </div>
              {showPaused && (
                <>
                  <p className="ff-hint">No cuentan en los totales, el calendario ni la proyección mientras estén pausadas.</p>
                  <div className="ff-list" role="list">
                    {view.paused.map((r) => (
                      <div key={r.id} className="ff-row ff-row--compact" role="listitem">
                        <span className="ff-row__main">
                          <span className="ff-row__title">{r.name}</span>
                          <span className="ff-row__meta">
                            {formatMoneyIn(r.amount, r.currency)} · {recurrenceText(r)}
                            {r.accountArchived ? ` · la cuenta «${r.accountName}» está archivada` : ""}
                          </span>
                        </span>
                        {!r.accountArchived && (
                          <Button size="small" icon={<PlayCircleOutlined />} loading={busy === r.id} onClick={() => resume(r)} aria-label={`Reanudar ${r.name}`}>
                            Reanudar
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                </>
              )}
            </section>
          )}
        </>
      )}

      <ResponsibilityFormModal
        open={form.open}
        item={form.item}
        presets={view?.presets ?? []}
        presetKey={form.preset}
        onClose={() => setForm({ open: false, item: null, preset: null })}
        onDone={() => bumpData()}
      />
      <ConfirmOccurrenceModal target={confirm} onClose={() => setConfirm(null)} onDone={bumpData} />
    </div>
  );
}
