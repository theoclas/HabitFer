import { ReloadOutlined } from "@ant-design/icons";
import { App, Button } from "antd";
import { useState } from "react";
import { apiErrorMessage } from "../../habitfer/format";
import { fetchTrm } from "../api";
import { useFinanceContext } from "../context/FinanceContext";
import { dollarOrigin, dollarUpdateText } from "../fx-rates";
import { formatMoney } from "../money";
import { FfHelp } from "./FfHelp";
import { useFxRates } from "./useReferenceRate";

/** Un clic: trae la TRM oficial que rige hoy, la guarda y recalcula todo lo que está en dólares. */
export function UpdateDollarButton({ onDone }: { onDone?: () => void | Promise<void> }) {
  const { message } = App.useApp();
  const { bumpData } = useFinanceContext();
  const [busy, setBusy] = useState(false);

  const update = async () => {
    setBusy(true);
    try {
      message.success(dollarUpdateText(await fetchTrm()));
      await onDone?.();
      bumpData();
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo consultar el dólar. Tu tasa sigue igual: intenta en un rato."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button size="small" icon={<ReloadOutlined />} loading={busy} onClick={() => void update()}>
      Actualizar dólar
    </Button>
  );
}

/** A cuánto está el dólar en FerFinance y el botón para ponerlo al día. Sale si tienes algo en dólares. */
export function DollarRate() {
  const data = useFxRates(true);
  if (!data || !data.currenciesInUse.includes("USD")) return null;
  const reference = data.summary.find((s) => s.currency === "USD")?.reference ?? null;
  return (
    <div className="ff-dollar" role="group" aria-label="Precio del dólar">
      <span className="ff-dollar__text">
        <span className="ff-help-label">
          Dólar <FfHelp term="trm" />
        </span>
        <b>{reference ? formatMoney(reference.rate, true) : "Sin tasa"}</b>
        {reference && <span className="ff-hint">{dollarOrigin(reference, data.today)}</span>}
      </span>
      <UpdateDollarButton />
    </div>
  );
}
