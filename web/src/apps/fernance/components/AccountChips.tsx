import { Segmented } from "antd";
import { cardFamily, currencyTitle } from "../card-currencies";
import { useFinanceContext } from "../context/FinanceContext";
import { ACCOUNT_KIND_ICONS } from "../types";

type Props = {
  value: string | null;
  onChange: (id: string) => void;
  label: string;
  /** Una cuenta que no se puede elegir (la de salida en una transferencia). */
  exclude?: string | null;
};

/** Tus cuentas activas en botones, con su ícono. Una tarjeta en dos monedas es un botón, y al escogerla se dice cuál. */
export function AccountChips({ value, onChange, label, exclude }: Props) {
  const { accounts } = useFinanceContext();
  const family = cardFamily(accounts, value);
  return (
    <>
      <div className="ff-chips" role="radiogroup" aria-label={label}>
        {accounts
          .filter((a) => a.id !== exclude && !a.partOfId)
          .map((a) => (
            <button
              key={a.id}
              type="button"
              role="radio"
              aria-checked={family[0]?.id === a.id}
              className="ff-pick"
              onClick={() => {
                if (family[0]?.id !== a.id) onChange(a.id);
              }}
              style={{ ["--ff-account" as string]: a.color ?? undefined }}
            >
              <span aria-hidden="true">{ACCOUNT_KIND_ICONS[a.kind]}</span>
              {a.name}
            </button>
          ))}
      </div>
      {family.length > 1 && (
        <Segmented
          block
          aria-label={`Moneda de ${family[0].name}`}
          value={value ?? undefined}
          onChange={(v) => onChange(String(v))}
          options={family.filter((a) => a.id !== exclude).map((a) => ({ value: a.id, label: `En ${currencyTitle(a.currency).toLowerCase()}` }))}
        />
      )}
    </>
  );
}
