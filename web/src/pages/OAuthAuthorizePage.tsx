import { CheckCircleFilled, LoadingOutlined, SafetyCertificateOutlined } from "@ant-design/icons";
import { Button, message } from "antd";
import { isAxiosError } from "axios";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api/client";
import { apiErrorMessage } from "../apps/habitfer/format";
import { AuthLayout } from "../components/AuthLayout";
import { useAuth } from "../contexts/AuthContext";
import { rememberAfterLogin } from "../utils/afterLogin";
import "./oauth-page.css";

type Info =
  | { ok: true; client: string; returnTo: string; scopes: string[] }
  | { ok: false; problem: string }
  | { ok: false; client: string; returnTo: string; errorUrl: string };

/** Qué podrá hacer la app con cada permiso. */
const ABILITIES: Record<string, string[]> = {
  nutrifer: [
    "Buscar alimentos en tu base de NutriFer.",
    "Ver tu diario, tus metas y tu informe de la dieta.",
    "Anotar comidas en tu diario, y borrar anotaciones si se lo pides.",
  ],
  offline_access: ["Seguir conectada sin pedirte permiso cada vez, hasta que la desconectes."],
};

/**
 * /oauth/autorizar: la pantalla de permiso. Claude (o ChatGPT) manda aquí a la persona para conectarse a su cuenta;
 * con «Permitir» vuelve a la app con un código de un solo uso. Nunca da permiso sola: siempre pide el toque.
 */
export function OAuthAuthorizePage() {
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const search = window.location.search;
  const params = useMemo(() => Object.fromEntries(new URLSearchParams(search)), [search]);
  const [info, setInfo] = useState<Info | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState<"allow" | "deny" | null>(null);

  useEffect(() => {
    let alive = true;
    api
      .get<Info>("/oauth/authorize", { params })
      .then(({ data }) => alive && setInfo(data))
      .catch((err) => alive && setFailed(apiErrorMessage(err, "No se pudo revisar la conexión. Intenta otra vez.")));
    return () => {
      alive = false;
    };
  }, [params]);

  useEffect(() => {
    const previous = document.title;
    document.title = "Dar permiso · HabitFer";
    return () => {
      document.title = previous;
    };
  }, []);

  const login = () => {
    rememberAfterLogin(`${window.location.pathname}${window.location.search}`);
    navigate("/login");
  };

  const decide = async (allow: boolean) => {
    if (busy) return;
    setBusy(allow ? "allow" : "deny");
    try {
      const { data } = await api.post<{ redirectTo: string }>("/oauth/authorize", { params, allow });
      window.location.assign(data.redirectTo);
    } catch (err) {
      setBusy(null);
      if (isAxiosError(err) && err.response?.status === 401) {
        message.info("Tu sesión venció: inicia sesión otra vez.");
        login();
        return;
      }
      message.error(apiErrorMessage(err, "No se pudo dar el permiso. Intenta otra vez."));
    }
  };

  if (failed) {
    return (
      <AuthLayout title="No se pudo seguir" subtitle={failed}>
        <Button block size="large" onClick={() => window.location.reload()}>
          Intentar otra vez
        </Button>
      </AuthLayout>
    );
  }

  if (!info || loading) {
    return (
      <AuthLayout title="Dar permiso" subtitle="Revisando la conexión…">
        <div className="oauth-wait">
          <LoadingOutlined />
        </div>
      </AuthLayout>
    );
  }

  if (!info.ok && "problem" in info) {
    return (
      <AuthLayout title="No se puede conectar" subtitle={info.problem}>
        <p className="oauth-note">Si lo estabas conectando desde Claude o ChatGPT, quita el conector y agrégalo otra vez.</p>
      </AuthLayout>
    );
  }

  if (!info.ok) {
    return (
      <AuthLayout title="No se puede conectar" subtitle={`${info.client} pidió el permiso de una forma que HabitFer no acepta.`}>
        <Button block size="large" onClick={() => window.location.assign(info.errorUrl)}>
          Volver a {info.returnTo}
        </Button>
      </AuthLayout>
    );
  }

  const abilities = info.scopes.flatMap((s) => ABILITIES[s] ?? []);

  return (
    <AuthLayout title={`Conectar ${info.client}`} subtitle={`${info.client} quiere usar tu cuenta de HabitFer.`}>
      <div className="oauth-box">
        <p className="oauth-lead">
          <SafetyCertificateOutlined /> Si das permiso, podrá:
        </p>
        <ul className="oauth-list">
          {abilities.map((a) => (
            <li key={a}>
              <CheckCircleFilled aria-hidden="true" />
              <span>{a}</span>
            </li>
          ))}
        </ul>
        <p className="oauth-return">
          Al terminar vuelves a <b>{info.returnTo}</b>.
        </p>
      </div>

      {user ? (
        <>
          <p className="oauth-user">
            Con tu cuenta <b>{user.fullName || user.username}</b> (@{user.username}).
          </p>
          <div className="oauth-actions">
            <Button
              type="primary"
              size="large"
              block
              loading={busy === "allow"}
              disabled={busy !== null}
              onClick={() => void decide(true)}
            >
              Permitir
            </Button>
            <Button size="large" block loading={busy === "deny"} disabled={busy !== null} onClick={() => void decide(false)}>
              No permitir
            </Button>
          </div>
        </>
      ) : (
        <div className="oauth-actions">
          <p className="oauth-user">Para dar el permiso, primero inicia sesión en HabitFer.</p>
          <Button type="primary" size="large" block onClick={login}>
            Iniciar sesión
          </Button>
        </div>
      )}

      <p className="oauth-note">
        Antes de anotar o borrar, {info.client} normalmente te pide confirmación. Puedes desconectarlo cuando quieras en
        NutriFer › Meta.
      </p>
    </AuthLayout>
  );
}
