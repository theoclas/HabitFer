import { BellOutlined } from "@ant-design/icons";
import { App, Button, InputNumber, Modal, Skeleton, Switch, TimePicker } from "antd";
import dayjs from "dayjs";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { apiErrorMessage } from "../../../habitfer/format";
import { isIos, isStandalone } from "../../../habitfer/pwa";
import { enablePush, pushState, pushSupported, type PushState } from "../../../habitfer/push";
import { dismissAlert, fetchAlerts, restoreAlert, saveAlertSettings, testAlerts } from "../../api";
import { useFinanceContext } from "../../context/FinanceContext";
import { keepMoneyTogether } from "../../money";
import type { AlertLevel, AlertSettings, AlertsResponse, FinanceAlert } from "../../types";

const BASE = "/app/fernance";
/** Cuántos avisos se ven sin abrir «Ver todos». */
const FIRST = 3;

const LEVEL: Record<AlertLevel, { icon: string; label: string }> = {
  critical: { icon: "⛔", label: "Urgente" },
  warning: { icon: "⚠️", label: "Atención" },
  info: { icon: "💡", label: "Para tener en cuenta" },
  good: { icon: "🎉", label: "Buena noticia" },
};

function AlertItem({ alert, busy, action }: { alert: FinanceAlert; busy: boolean; action: { label: string; run: () => void } }) {
  const level = LEVEL[alert.level];
  return (
    <li className={`ff-alert is-${alert.level}`}>
      <span className="ff-alert__icon" role="img" aria-label={level.label}>
        {level.icon}
      </span>
      <div className="ff-alert__main">
        <b className="ff-alert__title">{keepMoneyTogether(alert.title)}</b>
        <span className="ff-alert__text">{keepMoneyTogether(alert.text)}</span>
        <span className="ff-alert__actions">
          {alert.link && (
            <Link to={`${BASE}${alert.link}`} className="ff-linkbtn">
              {alert.link.includes("confirmar=") ? "Marcar" : alert.link.includes("pagar=abono") ? "Abonar" : alert.link.includes("pagar=") ? "Pagar" : "Ver"}
            </Link>
          )}
          <button type="button" className="ff-linkbtn" disabled={busy} onClick={action.run}>
            {action.label}
          </button>
        </span>
      </div>
    </li>
  );
}

/**
 * Los avisos de FerFinance (sección 26): cada uno sale de un cálculo real (cuotas, proyección, tarjetas, planes, metas).
 * Se pueden ocultar (vuelven si cambian) y escoger por dónde llegan cada día.
 */
export function AlertsCard() {
  const { dataVersion } = useFinanceContext();
  const { message } = App.useApp();
  const [data, setData] = useState<AlertsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      setError(null);
      setData(await fetchAlerts());
    } catch (err) {
      setError(apiErrorMessage(err, "No se pudieron revisar los avisos."));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, dataVersion]);

  const act = async (key: string, run: () => Promise<void>, ok: string) => {
    setBusy(key);
    try {
      await run();
      await load();
      message.success(ok);
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo hacer el cambio."));
    } finally {
      setBusy(null);
    }
  };

  const alerts = data?.alerts ?? [];
  const shown = all ? alerts : alerts.slice(0, FIRST);
  const on = data ? [data.settings.push && "notificación", data.settings.email && "correo", data.settings.whatsapp && "WhatsApp"].filter(Boolean) : [];

  return (
    <section className="ff-card ff-alerts" aria-labelledby="ff-alerts-title">
      <div className="ff-card__head">
        <h2 id="ff-alerts-title" className="ff-section-title">
          Avisos{alerts.length > 0 ? ` (${alerts.length})` : ""}
        </h2>
        <Button size="small" icon={<BellOutlined />} onClick={() => setSettingsOpen(true)} disabled={!data}>
          Cómo te aviso
        </Button>
      </div>

      {error ? (
        <p className="ff-note ff-note--error" role="alert">
          {error}{" "}
          <button type="button" className="ff-linkbtn" onClick={() => void load()}>
            Reintentar
          </button>
        </p>
      ) : !data ? (
        <Skeleton active title={false} paragraph={{ rows: 2 }} />
      ) : alerts.length === 0 ? (
        <p className="ff-hint">Nada pendiente por ahora: cuando una cuota esté por vencer o tu saldo vaya a quedar en rojo, te aviso aquí.</p>
      ) : (
        <>
          <ul className="ff-alerts__list">
            {shown.map((a) => (
              <AlertItem
                key={a.key}
                alert={a}
                busy={busy === a.key}
                action={{ label: "Ocultar", run: () => void act(a.key, () => dismissAlert(a.key, a.fingerprint), "Aviso oculto: vuelve si algo cambia.") }}
              />
            ))}
          </ul>
          {alerts.length > FIRST && (
            <button type="button" className="ff-linkbtn" aria-expanded={all} onClick={() => setAll((v) => !v)}>
              {all ? "Ver menos" : `Ver los ${alerts.length} avisos`}
            </button>
          )}
        </>
      )}

      {data && data.hidden.length > 0 && (
        <details className="ff-alerts__hidden">
          <summary>{data.hidden.length === 1 ? "1 aviso oculto" : `${data.hidden.length} avisos ocultos`}</summary>
          <ul className="ff-alerts__list">
            {data.hidden.map((a) => (
              <AlertItem
                key={a.key}
                alert={a}
                busy={busy === a.key}
                action={{ label: "Volver a mostrar", run: () => void act(a.key, () => restoreAlert(a.key), "Aviso de vuelta.") }}
              />
            ))}
          </ul>
        </details>
      )}

      {data && (
        <p className="ff-hint">
          {on.length ? `Te llegan cada día por ${on.join(", ").replace(/, ([^,]*)$/, " y $1")} a las ${data.settings.time}.` : "Por ahora solo los ves aquí."} {data.rules}
        </p>
      )}

      {data && (
        <AlertSettingsModal
          open={settingsOpen}
          data={data}
          onClose={() => setSettingsOpen(false)}
          onSaved={(next) => setData((d) => (d ? { ...d, ...next } : d))}
        />
      )}
    </section>
  );
}

const PUSH_TEXT: Record<PushState, string> = {
  on: "Este dispositivo ya recibe notificaciones.",
  off: "Este dispositivo todavía no recibe notificaciones.",
  denied: "Bloqueaste las notificaciones en este navegador: actívalas en los permisos del sitio.",
  "needs-install": "En iPhone, primero agrega la app a la pantalla de inicio.",
  unsupported: "Este navegador no recibe notificaciones.",
};

function AlertSettingsModal({
  open,
  data,
  onClose,
  onSaved,
}: {
  open: boolean;
  data: AlertsResponse;
  onClose: () => void;
  onSaved: (next: Pick<AlertsResponse, "settings" | "channels">) => void;
}) {
  const { message } = App.useApp();
  const [form, setForm] = useState<AlertSettings>(data.settings);
  const [saving, setSaving] = useState<"save" | "test" | "push" | null>(null);
  const [push, setPush] = useState<PushState | null>(null);
  const { channels } = data;

  useEffect(() => {
    if (!open) return undefined;
    setForm(data.settings);
    let alive = true;
    void pushState(isIos() && !isStandalone()).then((s) => alive && setPush(s));
    return () => {
      alive = false;
    };
  }, [open, data.settings]);

  const set = <K extends keyof AlertSettings>(key: K, value: AlertSettings[K]) => setForm((f) => ({ ...f, [key]: value }));

  const save = async () => {
    const next = await saveAlertSettings({
      push: form.push,
      email: form.email,
      whatsapp: form.whatsapp,
      detail: form.detail,
      insist: form.insist,
      daysBefore: form.daysBefore,
      time: form.time,
    });
    onSaved(next);
    return next;
  };

  const run = async (kind: "save" | "test") => {
    setSaving(kind);
    try {
      await save();
      if (kind === "save") {
        message.success("Listo: así te aviso.");
        onClose();
      } else {
        const result = await testAlerts();
        if (result.ok) message.success(result.message);
        else message.warning(result.message);
      }
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo guardar."));
    } finally {
      setSaving(null);
    }
  };

  const turnOnPush = async () => {
    setSaving("push");
    try {
      const state = await enablePush();
      setPush(state);
      if (state === "on") {
        set("push", true);
        message.success("Listo: este dispositivo recibe notificaciones.");
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : "No se pudieron activar las notificaciones.");
    } finally {
      setSaving(null);
    }
  };

  const anyOn = form.push || form.email || form.whatsapp;

  return (
    <Modal
      open={open}
      onCancel={onClose}
      title="Cómo te aviso"
      centered
      width={480}
      destroyOnHidden
      footer={[
        <Button key="test" onClick={() => void run("test")} loading={saving === "test"} disabled={!anyOn || saving !== null}>
          Guardar y enviar una prueba
        </Button>,
        <Button key="save" type="primary" onClick={() => void run("save")} loading={saving === "save"} disabled={saving !== null}>
          Guardar
        </Button>,
      ]}
    >
      <div className="ff-alertset">
        <p className="ff-hint">Una vez al día, a la hora que escojas, te llega un resumen con los avisos nuevos. Lo que ya te llegó no se repite mientras siga igual{form.insist ? ", menos lo que te falta marcar" : ""}.</p>

        <div className="ff-alertset__row">
          <div>
            <b>Notificación</b>
            <span className="ff-hint">
              {channels.push.available
                ? `${channels.push.devices === 0 ? "Ningún dispositivo la recibe todavía" : channels.push.devices === 1 ? "1 dispositivo la recibe" : `${channels.push.devices} dispositivos la reciben`}. ${push ? PUSH_TEXT[push] : ""}`
                : "El servidor todavía no tiene activadas las notificaciones."}
            </span>
            {channels.push.available && push === "off" && pushSupported() && (
              <Button size="small" onClick={() => void turnOnPush()} loading={saving === "push"} style={{ justifySelf: "start" }}>
                Activar en este dispositivo
              </Button>
            )}
          </div>
          <Switch aria-label="Avisos por notificación" checked={form.push} disabled={!channels.push.available} onChange={(v) => set("push", v)} />
        </div>

        <div className="ff-alertset__row">
          <div>
            <b>Correo</b>
            <span className="ff-hint">{channels.email.available ? "Al correo de tu cuenta." : "El correo no está configurado en el servidor."}</span>
          </div>
          <Switch aria-label="Avisos por correo" checked={form.email} disabled={!channels.email.available} onChange={(v) => set("email", v)} />
        </div>

        <div className="ff-alertset__row">
          <div>
            <b>WhatsApp</b>
            <span className="ff-hint">
              {!channels.whatsapp.available
                ? "WhatsApp no está configurado en el servidor."
                : channels.whatsapp.numbers === 0
                  ? "Primero agrega tu número en HabitFer › Notificaciones."
                  : channels.whatsapp.numbers === 1
                    ? "A tu número de WhatsApp."
                    : `A tus ${channels.whatsapp.numbers} números de WhatsApp.`}
            </span>
          </div>
          <Switch
            aria-label="Avisos por WhatsApp"
            checked={form.whatsapp}
            disabled={!channels.whatsapp.available || channels.whatsapp.numbers === 0}
            onChange={(v) => set("whatsapp", v)}
          />
        </div>

        <div className="ff-alertset__row">
          <div>
            <b>Con cifras y nombres</b>
            <span className="ff-hint">
              Apagado (lo normal), el mensaje solo dice cuántos avisos tienes y de qué tipo: tus cifras no salen de la app. Encendido, lleva los valores y los nombres de tus
              créditos y tarjetas.
            </span>
          </div>
          <Switch aria-label="Mensajes con cifras y nombres" checked={form.detail} onChange={(v) => set("detail", v)} />
        </div>

        <div className="ff-alertset__row">
          <div>
            <b>Insistir hasta que lo marque</b>
            <span className="ff-hint">
              Cada día te repito lo que ya tocaba y sigue sin marcar como pagado o recibido. Se calla cuando lo marcas, lo saltas o lo ocultas.
            </span>
          </div>
          <Switch aria-label="Insistir hasta que lo marque" checked={form.insist} onChange={(v) => set("insist", v)} />
        </div>

        <div className="ff-alertset__grid">
          <label className="ff-alertset__field">
            <span>Avisarme de un vencimiento</span>
            <span className="ff-alertset__inline">
              <InputNumber aria-label="Días antes de un vencimiento" min={1} max={30} precision={0} inputMode="numeric" value={form.daysBefore} onChange={(v) => set("daysBefore", typeof v === "number" ? v : 5)} style={{ width: 80 }} />
              días antes
            </span>
          </label>
          <label className="ff-alertset__field">
            <span>Hora del resumen</span>
            <TimePicker
              format="HH:mm"
              minuteStep={10}
              inputReadOnly
              allowClear={false}
              value={dayjs(`2000-01-01T${form.time}`)}
              onChange={(v) => v && set("time", v.format("HH:mm"))}
              style={{ width: 120 }}
              aria-label="Hora del resumen"
            />
          </label>
        </div>
      </div>
    </Modal>
  );
}
