import { useNavigate } from "react-router-dom";

const BASE = "/app/fernance";

/** En el teléfono, Balance y Movimientos comparten el botón de abajo: arriba se escoge cuál ver. */
export function BalanceTabs({ current }: { current: "balance" | "movements" }) {
  const navigate = useNavigate();
  return (
    <nav className="ff-bal-tabs" aria-label="Balance o movimientos">
      <button type="button" aria-current={current === "balance" ? "page" : undefined} onClick={() => navigate(`${BASE}/balance`)}>
        Balance
      </button>
      <button type="button" aria-current={current === "movements" ? "page" : undefined} onClick={() => navigate(`${BASE}/movements`)}>
        Movimientos
      </button>
    </nav>
  );
}
