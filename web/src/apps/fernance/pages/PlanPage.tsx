import { ScheduleOutlined } from "@ant-design/icons";
import { App, Button, Segmented } from "antd";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { todayKey } from "../../../utils/dates";
import { apiErrorMessage } from "../../habitfer/format";
import { fetchRecurring } from "../api";
import { GoalsView } from "../components/forecast/GoalsView";
import { HealthView } from "../components/forecast/HealthView";
import { PayMoreSlider } from "../components/forecast/PayMoreSlider";
import { ProjectionView } from "../components/forecast/ProjectionView";
import { PurchaseView } from "../components/forecast/PurchaseView";
import { ScenariosView } from "../components/forecast/ScenariosView";
import { StrategiesCard } from "../components/forecast/StrategiesCard";
import { BudgetCard } from "../components/plan/BudgetCard";
import { CashCalendar } from "../components/plan/CashCalendar";
import { ConfirmOccurrenceModal, type ConfirmTarget } from "../components/plan/ConfirmOccurrenceModal";
import { FortnightView } from "../components/plan/FortnightView";
import { PlansList } from "../components/plan/PlansList";
import { RecurringFormModal } from "../components/plan/RecurringFormModal";
import { RecurringList } from "../components/plan/RecurringList";
import { ScopeSelector } from "../components/ScopeSelector";
import { useFinanceContext } from "../context/FinanceContext";
import type { Recurring } from "../types";

type Tab = "calendario" | "quincenas" | "proyeccion" | "fijos" | "planes" | "simular" | "comprar" | "salud" | "metas";
const TABS: { value: Tab; label: string }[] = [
  { value: "calendario", label: "Calendario" },
  { value: "quincenas", label: "Quincenas" },
  { value: "proyeccion", label: "Proyección" },
  { value: "fijos", label: "Fijos y tu mes" },
  { value: "planes", label: "Deudas" },
  { value: "simular", label: "Simular" },
  { value: "comprar", label: "Comprar" },
  { value: "salud", label: "Salud" },
  { value: "metas", label: "Metas" },
];
const isTab = (v: string | null): v is Tab => TABS.some((t) => t.value === v);

/**
 * Planear: el calendario de la plata (lo real y lo proyectado), el mes por quincenas, la proyección a meses, tus fijos con lo que te queda cada
 * mes, tus deudas (planes y estrategias), escenarios para simular, tu salud financiera y tus metas. Nada de esto mueve
 * plata: lo proyectado se vuelve real solo cuando lo confirmas.
 */
export function PlanPage() {
  const { scopeParams, dataVersion, bumpData } = useFinanceContext();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { message } = App.useApp();
  const rawTab = params.get("tab");
  const tab: Tab = isTab(rawTab) ? rawTab : "calendario";
  const scenarioId = params.get("escenario");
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

  // Desde un aviso (?confirmar=id): abre la vez más antigua sin marcar de ese fijo y se quita la marca.
  const toConfirm = params.get("confirmar");
  useEffect(() => {
    if (!toConfirm || !items) return;
    const r = items.find((i) => i.id === toConfirm);
    const due = r ? (r.pending[0] ?? (r.next && r.next.date <= today ? r.next : null)) : null;
    if (r && due) setConfirm({ recurring: r, dueDate: due.dueDate, date: due.date });
    else message.info({ key: "ff-confirmar", content: "Ese fijo ya no tiene nada por marcar." });
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        next.delete("confirmar");
        return next;
      },
      { replace: true },
    );
  }, [toConfirm, items, today, message, setParams]);

  const setTab = (t: Tab, escenario: string | null = null) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (t === "calendario") next.delete("tab");
        else next.set("tab", t);
        if (escenario) next.set("escenario", escenario);
        else next.delete("escenario");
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
        <div className="ff-actions">
          <Button icon={<ScheduleOutlined />} onClick={() => navigate("/app/fernance/responsibilities")}>
            Responsabilidades
          </Button>
        </div>
      </div>

      <div className="ff-toolbar">
        <ScopeSelector />
      </div>

      <div className="ff-tabscroll">
        <Segmented aria-label="Secciones de Planear" className="ff-tabs ff-tabs--scroll" value={tab} onChange={(v) => setTab(v as Tab)} options={TABS} />
      </div>

      {tab === "calendario" && <CashCalendar recurrings={items} onConfirm={setConfirm} />}

      {tab === "quincenas" && <FortnightView recurrings={items} onConfirm={setConfirm} />}

      {tab === "proyeccion" && <ProjectionView scenarioId={scenarioId} onScenario={(id) => setTab("proyeccion", id)} />}

      {tab === "fijos" && (
        <div className="ff-plan-grid">
          <p className="ff-hint ff-plan-note" role="note">
            El arriendo, los servicios y las suscripciones también se ven por grupos en{" "}
            <Link to="/app/fernance/responsibilities">Responsabilidades</Link>, con lo pagado y lo que falta del mes. Son los mismos fijos: no se
            cuentan dos veces.
          </p>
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

      {tab === "planes" && (
        <div className="ff-stack">
          <PlansList />
          <PayMoreSlider inPlanner />
          <StrategiesCard />
        </div>
      )}

      {tab === "simular" && <ScenariosView onOpenProjection={(id) => setTab("proyeccion", id)} />}

      {tab === "comprar" && <PurchaseView />}

      {tab === "salud" && <HealthView />}

      {tab === "metas" && <GoalsView />}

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
