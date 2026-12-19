import {
  BulbOutlined,
  CalendarOutlined,
  CheckCircleOutlined,
  EditOutlined,
  FallOutlined,
  QuestionCircleOutlined,
  RiseOutlined,
  ShoppingCartOutlined,
  WarningOutlined,
} from "@ant-design/icons";
import { Button } from "antd";
import type { ReactNode } from "react";
import { glueMoney } from "../../balance";
import type { BalanceInsight, FinanceBalance } from "../../types";

const BASE = "/app/fernance";

function iconOf(i: BalanceInsight): ReactNode {
  switch (i.key) {
    case "shortfall":
    case "projected-low":
      return <WarningOutlined />;
    case "unsplit":
      return <QuestionCircleOutlined />;
    case "daily-top":
      return <ShoppingCartOutlined />;
    case "no-daily":
      return <EditOutlined />;
    case "lowest":
      return <FallOutlined />;
    case "coming":
      return <CalendarOutlined />;
    case "costs-trend":
      return i.tone === "good" ? <FallOutlined /> : <RiseOutlined />;
    case "left-vs-previous":
      return i.tone === "good" ? <RiseOutlined /> : <FallOutlined />;
    default:
      return i.tone === "good" ? <CheckCircleOutlined /> : i.tone === "warn" ? <WarningOutlined /> : <BulbOutlined />;
  }
}

const TONE_LABEL: Record<BalanceInsight["tone"], string> = { good: "Bien", warn: "Ojo", info: "Dato" };

/** «Lo que te dice tu balance»: frases que salen de tus movimientos con reglas fijas (sin inteligencia artificial). */
export function BalanceInsights({ data, go, onAddExpense }: { data: FinanceBalance; go: (path: string) => void; onAddExpense: () => void }) {
  if (!data.insights.length) return null;
  const act = (a: NonNullable<BalanceInsight["action"]>) => {
    if (a.kind === "add") onAddExpense();
    else if (a.kind === "credit" && a.id) go(`${BASE}/credits/${a.id}`);
    else if (a.kind === "credits") go(`${BASE}/credits`);
    else if (a.kind === "responsibilities") go(`${BASE}/responsibilities`);
  };
  return (
    <section className="ff-card ff-bal-section" aria-labelledby="ff-bal-insights">
      <h2 id="ff-bal-insights" className="ff-section-title">
        Lo que te dice tu balance
      </h2>
      <ul className="ff-bal-insights">
        {data.insights.map((i) => (
          <li key={i.key} className={`ff-bal-insight is-${i.tone}`}>
            <span className="ff-bal-insight__icon" aria-hidden="true">
              {iconOf(i)}
            </span>
            <p>
              <span className="ff-sr-only">{TONE_LABEL[i.tone]}: </span>
              {glueMoney(i.text)}
            </p>
            {i.action && (i.action.kind !== "credit" || i.action.id) && (
              <Button size="small" onClick={() => act(i.action!)}>
                {i.action.label}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <p className="ff-hint">Cada frase sale de tus propios movimientos con reglas fijas, sin inteligencia artificial.</p>
    </section>
  );
}
