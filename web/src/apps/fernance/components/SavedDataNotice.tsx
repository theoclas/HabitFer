import { useEffect, useSyncExternalStore } from "react";
import { useLocation } from "react-router-dom";
import { forgetSaved, oldestSaved, savedLabel, subscribeSaved } from "../../../api/savedData";
import { useFinanceContext } from "../context/FinanceContext";

const oldest = () => oldestSaved("/fernance");

/** «Sin conexión, datos de las 3:45 p. m.»: cuando lo que se ve salió de la copia guardada y no del servidor. */
export function SavedDataNotice() {
  const { bumpData } = useFinanceContext();
  const { pathname } = useLocation();
  const at = useSyncExternalStore(subscribeSaved, oldest);

  useEffect(() => forgetSaved(), [pathname]);

  // Al volver la señal, se piden los datos de verdad.
  useEffect(() => {
    const onOnline = () => {
      if (oldest() !== null) bumpData();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [bumpData]);

  if (at === null) return null;
  return (
    <div className="ff-saved" role="status">
      <span>
        {navigator.onLine ? "El servidor no respondió" : "Sin conexión"}: ves datos guardados {savedLabel(at).replace(/\.$/, "")}.
      </span>
      <button type="button" className="ff-linkbtn" onClick={bumpData}>
        Actualizar
      </button>
    </div>
  );
}
