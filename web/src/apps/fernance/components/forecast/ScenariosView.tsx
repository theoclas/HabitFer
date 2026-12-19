import { PlusOutlined } from "@ant-design/icons";
import { App, Button, Popconfirm, Skeleton } from "antd";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiErrorMessage } from "../../../habitfer/format";
import { deleteScenario, fetchPlans, fetchScenarios, previewSavedScenario } from "../../api";
import { useFinanceContext } from "../../context/FinanceContext";
import { STRATEGY_LABELS } from "../../forecast";
import { formatMoney, fullDate } from "../../money";
import type { Scenario, ScenarioComparison } from "../../types";
import { EmptyState } from "../bits";
import { ScenarioCompare } from "./ScenarioCompare";
import { ScenarioEditor, type DebtOption } from "./ScenarioEditor";

const MAX_SCENARIOS = 30;

/** La comparación de un escenario guardado (se calcula al abrirlo, con tus datos de hoy). */
function SavedCompare({ id }: { id: string }) {
  const [data, setData] = useState<ScenarioComparison | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    previewSavedScenario(id, ctrl.signal)
      .then(setData)
      .catch((err: unknown) => {
        if (!ctrl.signal.aborted) setError(apiErrorMessage(err, "No se pudo calcular el escenario."));
      });
    return () => ctrl.abort();
  }, [id]);
  if (error) return <p className="ff-note ff-note--error">{error}</p>;
  if (!data) return <Skeleton active paragraph={{ rows: 4 }} />;
  return <ScenarioCompare data={data} />;
}

/**
 * Simular: escenarios con nombre que comparas contra lo de hoy. Se guardan para volver a mirarlos (se recalculan con
 * tus datos del día) y nunca crean movimientos ni cambian tus cuentas o deudas.
 */
export function ScenariosView({ onOpenProjection }: { onOpenProjection: (id: string) => void }) {
  const { message } = App.useApp();
  const { dataVersion } = useFinanceContext();
  const [list, setList] = useState<Scenario[] | null>(null);
  const [debts, setDebts] = useState<DebtOption[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Scenario | "new" | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const editorRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      const [scenarios, plans] = await Promise.all([fetchScenarios(), fetchPlans()]);
      setList(scenarios);
      setDebts(plans.debts.map((d) => ({ key: d.key, name: d.name, kind: d.kind })));
    } catch (err) {
      setError(apiErrorMessage(err, "No se pudieron cargar tus escenarios."));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, dataVersion]);

  useEffect(() => {
    if (editing) editorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [editing]);

  const remove = async (s: Scenario) => {
    try {
      await deleteScenario(s.id);
      message.success("Escenario borrado");
      if (viewing === s.id) setViewing(null);
      await load();
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo borrar."));
    }
  };

  if (error)
    return (
      <EmptyState title="No se pudieron cargar tus escenarios" action={<Button onClick={() => void load()}>Reintentar</Button>}>
        {error}
      </EmptyState>
    );
  if (!list) return <Skeleton active paragraph={{ rows: 5 }} />;

  return (
    <div className="ff-scen">
      <section className="ff-card" aria-labelledby="ff-scen-title">
        <div className="ff-card__head">
          <h2 id="ff-scen-title" className="ff-section-title">
            Simular
          </h2>
          <Button type="primary" icon={<PlusOutlined />} disabled={list.length >= MAX_SCENARIOS || editing !== null} onClick={() => setEditing("new")}>
            Nuevo escenario
          </Button>
        </div>
        <p className="ff-hint">
          Prueba cambios sin tocar tus datos: un abono, refinanciar, una deuda nueva, un ingreso o un gasto, y compáralo con lo de hoy. Guardar un
          escenario nunca mueve plata.
        </p>
        {list.length === 0 && !editing && <p className="ff-hint">Aún no tienes escenarios guardados.</p>}
        {list.length > 0 && (
          <ul className="ff-scen__list">
            {list.map((s) => (
              <li key={s.id} className={`ff-scen__item${viewing === s.id ? " is-open" : ""}`}>
                <div className="ff-scen__head">
                  <div className="ff-row__main">
                    <span className="ff-row__title">{s.name}</span>
                    <span className="ff-row__meta">
                      {s.changes.length === 1 ? "1 cambio" : `${s.changes.length} cambios`} · mira {s.horizonMonths === 1 ? "1 mes" : `${s.horizonMonths} meses`}
                      {s.strategy ? ` · ${STRATEGY_LABELS[s.strategy.method].toLowerCase()} con ${formatMoney(s.strategy.extraMonthly)} al mes` : ""} · guardado el{" "}
                      {fullDate(s.updatedAt.slice(0, 10))}
                    </span>
                    {s.note && <span className="ff-row__meta">{s.note}</span>}
                  </div>
                  <span className="ff-actions">
                    <Button size="small" type={viewing === s.id ? "default" : "primary"} aria-expanded={viewing === s.id} onClick={() => setViewing((v) => (v === s.id ? null : s.id))}>
                      {viewing === s.id ? "Cerrar" : "Comparar"}
                    </Button>
                    <Button size="small" onClick={() => onOpenProjection(s.id)}>
                      Ver en la proyección
                    </Button>
                    <Button
                      size="small"
                      disabled={editing !== null}
                      onClick={() => {
                        setViewing(null);
                        setEditing(s);
                      }}
                    >
                      Cambiar
                    </Button>
                    <Popconfirm
                      title="¿Borrar este escenario?"
                      description="Solo se borra la simulación: tus datos no cambian."
                      okText="Borrar"
                      cancelText="Cancelar"
                      onConfirm={() => void remove(s)}
                    >
                      <Button size="small" danger>
                        Borrar
                      </Button>
                    </Popconfirm>
                  </span>
                </div>
                {viewing === s.id && <SavedCompare id={s.id} />}
              </li>
            ))}
          </ul>
        )}
        {list.length >= MAX_SCENARIOS && <p className="ff-hint">Llegaste a {MAX_SCENARIOS} escenarios: borra alguno para guardar otro.</p>}
      </section>
      {editing && (
        <div ref={editorRef} className="ff-scrollanchor">
          <ScenarioEditor
            key={editing === "new" ? "new" : editing.id}
            scenario={editing === "new" ? null : editing}
            debts={debts}
            onCancel={() => setEditing(null)}
            onSaved={(s) => {
              setEditing(null);
              setViewing(s.id);
              void load();
            }}
          />
        </div>
      )}
    </div>
  );
}
