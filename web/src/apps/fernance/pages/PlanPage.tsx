import { Segmented } from "antd";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { todayKey } from "../../../utils/dates";
import { apiErrorMessage } from "../../habitfer/format";
import { fetchRecurring } from "../api";
import { BudgetCard } from "../components/plan/BudgetCard";
import { CashCalendar } from "../components/plan/CashCalendar";
import { ConfirmOccurrenceModal, type ConfirmTarget } from "../components/plan/ConfirmOccurrenceModal";
import { PlansList } from "../components/plan/PlansList";
import { RecurringFormModal } from "../components/plan/RecurringFormModal";
import { RecurringList } from "../components/plan/RecurringList";
import { ScopeSelector } from "../components/ScopeSelector";
import { useFinanceContext } from "../context/FinanceContext";
import type { Recurring } from "../types";

type Tab = "calendario" | "fijos" | "planes";
const TABS: Tab[] = ["calendario", "fijos", "planes"];

/**
 * Planear: el calendario de la plata (lo real y lo proyectado), tus fijos con lo que te queda cada mes, y tus planes
 * para salir de deudas. Nada de esto mueve plata: lo proyectado se vuelve real solo cuando lo confirmas.
 */
export function PlanPage() {
  const { scopeParams, dataVersion, bumpData } = useFinanceContext();
  const [params, setParams] = useSearchParams();
  const tab: Tab = TABS.includes(params.get("tab") as Tab) ? (params.get("tab") as Tab) : "calendario";
  const today = todayKey();
  const [month, setMonth] = useState(() => today.slice(0, 7));
  const [items, setItems] = useState<Recurring[] | null>(null);
  const [archived, setArchived] = useState<Recurring[] | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<{ open: boolean; recurring: Recurring | null }>({ open: false, recurring: null });
  const [confirm, setConfirm] = useState<ConfirmTarget | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      setItems(await fetchRecurring(scopeParams.book ? { book: scopeParams.book } : {}));
    } catch (err) {
      setError(apiErrorMessage(err, "No se pudieron cargar tus fijos."));
    }
  }, [scopeParams.book]);

  const loadArchived = useCallback(async () => {
    try {
      const all = await fetchRecurring({ ...(scopeParams.book ? { book: scopeParams.book } : {}), archived: true });
      setArchived(all.filter((r) => r.archived));
    } catch {
      setArchived([]);
    }
  }, [scopeParams.book]);

  useEffect(() => {
    void load();
  }, [load, dataVersion]);

  useEffect(() => {
    if (showArchived) void loadArchived();
  }, [showArchived, loadArchived, dataVersion]);

  const setTab = (t: Tab) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (t === "calendario") next.delete("tab");
        else next.set("tab", t);
        return next;
      },
      { replace: true },
    );

  const changed = () => {
    void load();
    if (showArchived) void loadArchived();
  };

  return (
    <div className="ff-page">
      <div className="ff-pagehead">
        <div>
          <h1 className="ff-title">Planear</h1>
          <p className="ff-subtitle">Tu mes por delante: lo que entra, lo que sale y cuándo terminas tus deudas.</p>
        </div>
      </div>

      <div className="ff-toolbar">
        <ScopeSelector />
      </div>

      <Segmented
        aria-label="Secciones de Planear"
        className="ff-tabs"
        block
        value={tab}
        onChange={(v) => setTab(v as Tab)}
        options={[
          { value: "calendario", label: "Calendario" },
          { value: "fijos", label: "Fijos y tu mes" },
          { value: "planes", label: "Salir de deudas" },
        ]}
      />

      {tab === "calendario" && <CashCalendar recurrings={items} onConfirm={setConfirm} />}

      {tab === "fijos" && (
        <div className="ff-plan-grid">
          <BudgetCard month={month} onMonth={setMonth} />
          <RecurringList
            items={items}
            archived={archived}
            showArchived={showArchived}
            onShowArchived={setShowArchived}
            error={error}
            onRetry={() => void load()}
            onNew={() => setForm({ open: true, recurring: null })}
            onEdit={(r) => setForm({ open: true, recurring: r })}
            onConfirm={setConfirm}
            onChanged={changed}
            today={today}
          />
        </div>
      )}

      {tab === "planes" && <PlansList />}

      <RecurringFormModal
        open={form.open}
        recurring={form.recurring}
        onClose={() => setForm({ open: false, recurring: null })}
        onDone={() => {
          changed();
          bumpData();
        }}
      />
      <ConfirmOccurrenceModal
        target={confirm}
        onClose={() => setConfirm(null)}
        onDone={() => {
          changed();
          bumpData();
        }}
      />
    </div>
  );
}
