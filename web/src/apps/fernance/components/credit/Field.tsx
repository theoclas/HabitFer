import type { ReactNode } from "react";
import { FfHelp, type GlossaryKey } from "../FfHelp";

type Props = {
  id: string;
  label: ReactNode;
  /** Un término del glosario: pone su «?» junto a la etiqueta (fuera de ella, para no alargar el nombre del campo). */
  help?: GlossaryKey;
  /** Una ayuda corta debajo del campo. */
  extra?: ReactNode;
  /** El error de este campo (reemplaza la ayuda). */
  error?: string | null;
  children: ReactNode;
};

/** Un campo con su etiqueta (asociada por `id`, sin envolver el control) y su ayuda o su error. */
export function Field({ id, label, help, extra, error, children }: Props) {
  return (
    <div className={`ff-field${error ? " has-error" : ""}`}>
      <div className="ff-field__head">
        <label htmlFor={id} className="ff-field__label">
          {label}
        </label>
        {help && <FfHelp term={help} />}
      </div>
      {children}
      {error ? (
        <p className="ff-field__error" role="alert">
          {error}
        </p>
      ) : extra ? (
        <p className="ff-field__extra">{extra}</p>
      ) : null}
    </div>
  );
}
