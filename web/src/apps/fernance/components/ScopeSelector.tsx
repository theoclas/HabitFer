import { StarFilled, StarOutlined } from "@ant-design/icons";
import { App, Select } from "antd";
import { useState } from "react";
import { apiErrorMessage } from "../../habitfer/format";
import { useFinanceContext } from "../context/FinanceContext";
import { decodeScope, encodeScope } from "../movements";
import { ACCOUNT_KIND_ICONS, ACCOUNT_TYPE_LABELS, type FinanceAccountType } from "../types";

const BOOK_ORDER: FinanceAccountType[] = ["PERSONAL", "BUSINESS", "OTHER"];

/**
 * Qué mirar en todas las pantallas: todo, un libro (Personal o Negocio) o una cuenta. La ★ de cada cuenta la deja
 * por defecto: con ella abre FerFinance en vez de con todas. Con el teclado, eso mismo está en el botón de abajo.
 */
export function ScopeSelector() {
  const { accountId, book, setScope, accounts, defaultAccountId, chooseDefaultAccount } = useFinanceContext();
  const { message } = App.useApp();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const current = accounts.find((a) => a.id === accountId) ?? null;
  const favorite = accounts.find((a) => a.id === defaultAccountId) ?? null;
  const books = BOOK_ORDER.filter((b) => accounts.some((a) => a.type === b));

  const options = [
    { value: "", label: "Todas mis cuentas" },
    ...(books.length > 1 ? books.map((b) => ({ value: `book:${b}`, label: `Todo el libro ${ACCOUNT_TYPE_LABELS[b]}` })) : []),
    ...books.map((b) => ({
      label: books.length > 1 ? ACCOUNT_TYPE_LABELS[b] : "Cuentas",
      title: ACCOUNT_TYPE_LABELS[b],
      options: accounts
        .filter((a) => a.type === b)
        .map((a) => ({
          value: `acc:${a.id}`,
          label: (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
              <span aria-hidden="true">{ACCOUNT_KIND_ICONS[a.kind]}</span>
              {a.name}
            </span>
          ),
        })),
    })),
  ];

  // Con una cuenta escogida se ofrece dejarla fija (o quitarla si ya lo es); mirando todas, solo quitar la que haya.
  const removes = favorite && (!current || current.id === favorite.id) ? favorite : null;
  const choose = async (id: string | null, name: string) => {
    setSaving(true);
    try {
      await chooseDefaultAccount(id);
      message.success(id ? `FerFinance abrirá con «${name}»` : "FerFinance abrirá con todas tus cuentas");
      setOpen(false);
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo cambiar la cuenta por defecto"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Select
      aria-label="Qué mirar"
      style={{ minWidth: 210 }}
      value={encodeScope({ accountId, book })}
      onChange={(v: string) => setScope(decodeScope(v))}
      options={options}
      popupMatchSelectWidth={false}
      optionRender={(option) => {
        const account = accounts.length > 1 ? accounts.find((a) => `acc:${a.id}` === option.value) : undefined;
        if (!account) return option.label;
        const on = Boolean(account.isDefault);
        return (
          <span className="ff-scope__opt">
            {option.label}
            {/* No escoge la opción: solo la deja (o la quita) por defecto. */}
            <button
              type="button"
              tabIndex={-1}
              className={`ff-scope__fav${on ? " is-on" : ""}`}
              disabled={saving}
              aria-label={on ? `Quitar «${account.name}» por defecto` : `Abrir siempre con «${account.name}»`}
              title={on ? "Quitar por defecto" : "Abrir siempre con esta cuenta"}
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onClick={(e) => {
                e.stopPropagation();
                void choose(on ? null : account.id, account.name);
              }}
            >
              {on ? <StarFilled /> : <StarOutlined />}
            </button>
          </span>
        );
      }}
      open={open}
      onOpenChange={setOpen}
      popupRender={(menu) => (
        <>
          {menu}
          {accounts.length > 1 && (
            <div className="ff-scope__foot" onMouseDown={(e) => e.preventDefault()}>
              {removes ? (
                <button type="button" className="ff-linkbtn" disabled={saving} onClick={() => void choose(null, removes.name)}>
                  <StarFilled aria-hidden="true" /> Quitar «{removes.name}» por defecto
                </button>
              ) : current ? (
                <button type="button" className="ff-linkbtn" disabled={saving} onClick={() => void choose(current.id, current.name)}>
                  <StarOutlined aria-hidden="true" /> Abrir siempre con «{current.name}»
                </button>
              ) : (
                <span className="ff-hint">Toca la ★ de una cuenta para abrir siempre con ella.</span>
              )}
            </div>
          )}
        </>
      )}
    />
  );
}
