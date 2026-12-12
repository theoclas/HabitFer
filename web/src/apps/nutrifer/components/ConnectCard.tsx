import { ApiOutlined, CameraOutlined, CopyOutlined, DisconnectOutlined } from "@ant-design/icons";
import { Button, Modal, message } from "antd";
import dayjs from "dayjs";
import { useEffect, useState } from "react";
import { apiErrorMessage } from "../../habitfer/format";
import { disconnectApp, fetchConnections } from "../api";
import type { AppConnection } from "../types";
import { apiBase } from "./AssistantCard";

/** La dirección del servidor MCP: la que se pega en Claude (o en ChatGPT). */
export function mcpUrl() {
  return `${apiBase()}/mcp`;
}

async function copyText(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    message.success(`${what} copiada`);
  } catch {
    message.info("Mantén presionado el texto para copiarlo.");
  }
}

/**
 * Conecta Claude (o ChatGPT): con tu permiso, el asistente mira la foto del plato, busca cada cosa en tu base,
 * te muestra las calorías y, si le dices que sí, lo anota en tu diario. Aquí se ve qué apps están conectadas.
 */
export function ConnectCard() {
  const [list, setList] = useState<AppConnection[] | null>(null);
  const [modal, holder] = Modal.useModal();
  const url = mcpUrl();

  useEffect(() => {
    fetchConnections()
      .then(setList)
      .catch(() => setList([]));
  }, []);

  const disconnect = (c: AppConnection) =>
    modal.confirm({
      title: `¿Desconectar ${c.name}?`,
      content: "Ya no podrá ver ni anotar nada en NutriFer. Para usarlo otra vez, vuelve a darle permiso desde la app.",
      okText: "Desconectar",
      okButtonProps: { danger: true },
      cancelText: "Cancelar",
      onOk: async () => {
        try {
          await disconnectApp(c.id);
          setList((l) => (l ?? []).filter((x) => x.id !== c.id));
          message.success(`${c.name} desconectado`);
        } catch (err) {
          message.error(apiErrorMessage(err, "No se pudo desconectar"));
        }
      },
    });

  return (
    <section className="nf-card nf-assist nf-conn" aria-labelledby="nf-goal-connect">
      {holder}
      <h2 id="nf-goal-connect">Anotar con una foto (Claude)</h2>
      <p className="nf-hint" style={{ margin: 0 }}>
        Mándale a Claude la foto de tu plato: busca cada cosa en tu base, te muestra las calorías y, cuando le dices
        que sí, lo anota en tu diario. Solo con tu permiso, y lo quitas cuando quieras.
      </p>

      <div className="nf-assist__block">
        <h3 className="nf-assist__title">La dirección para conectarlo</h3>
        <div className="nf-codebox nf-conn__url">
          <code>{url}</code>
        </div>
        <div className="nf-assist__row">
          <Button type="primary" icon={<CopyOutlined />} onClick={() => void copyText(url, "Dirección")}>
            Copiar dirección
          </Button>
        </div>
      </div>

      <div className="nf-assist__block">
        <h3 className="nf-assist__title">Cómo conectarlo (una sola vez)</h3>
        <ol className="nf-steps nf-conn__steps">
          <li>
            En el computador entra a <b>claude.ai</b> › Configuración › <b>Conectores</b> y toca «Agregar conector
            personalizado».
          </li>
          <li>
            Ponle de nombre <b>HabitFer</b>, pega la dirección y agrégalo. Luego toca <b>Conectar</b>.
          </li>
          <li>
            Se abre HabitFer: revisa lo que pide y toca <b>Permitir</b>.
          </li>
          <li>
            <CameraOutlined aria-hidden="true" /> Listo, también en el celular: en un chat con Claude manda la foto y
            dile «anótalo en el almuerzo».
          </li>
        </ol>
        <span className="nf-hint">
          ¿ChatGPT? Desde el 11 de diciembre de 2026 ya no hay GPT personalizados, y conectar un servidor propio solo
          se puede en ChatGPT Business, Enterprise o Edu (con esta misma dirección).
        </span>
      </div>

      <div className="nf-assist__block">
        <h3 className="nf-assist__title">Apps conectadas</h3>
        {list === null ? (
          <span className="nf-hint">Cargando…</span>
        ) : list.length === 0 ? (
          <span className="nf-hint">Todavía no hay ninguna.</span>
        ) : (
          <ul className="nf-assist__keys">
            {list.map((c) => (
              <li key={c.id} className="nf-assist__key">
                <span className="nf-assist__icon" aria-hidden="true">
                  <ApiOutlined />
                </span>
                <div className="nf-assist__keybody">
                  <b>{c.name}</b>
                  <small>
                    {c.returnTo} · conectada el {dayjs(c.createdAt).format("D [de] MMMM")} ·{" "}
                    {c.lastUsedAt
                      ? `la usó el ${dayjs(c.lastUsedAt).format("D [de] MMMM, h:mm a")}`
                      : "aún no la ha usado"}
                  </small>
                </div>
                <Button
                  type="text"
                  danger
                  icon={<DisconnectOutlined />}
                  aria-label={`Desconectar ${c.name}`}
                  onClick={() => disconnect(c)}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
