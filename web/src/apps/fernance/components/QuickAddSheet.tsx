import { DeleteOutlined, PushpinOutlined } from "@ant-design/icons";
import { App, Button, Checkbox, DatePicker, Drawer, Input, Segmented } from "antd";
import dayjs from "dayjs";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useIsMobile } from "../../../hooks/useIsMobile";
import { todayKey } from "../../../utils/dates";
import { apiErrorMessage } from "../../habitfer/format";
import {
  createShortcut,
  createTransaction,
  deleteTransaction,
  fetchQuick,
  linkRecurring,
  parseMoneyText,
  teachKeyword,
  updateTransaction,
} from "../api";
import { useFinanceContext, type QuickAddRequest } from "../context/FinanceContext";
import { newPaymentKey } from "../credit-payments";
import { autoExtraMovement } from "../income";
import { currencyHasCents, formatCop, formatMoneyIn, formatThousands, fullDate } from "../money";
import { keypadAmount, keypadDigits, keypadPress } from "../movements";
import {
  ENTRY_TYPE_LABELS,
  type CreatedMovement,
  type EntryType,
  type FinanceAccount,
  type FinanceAccountType,
  type MovementItem,
  type ParseResult,
  type QuickData,
  type TransactionPayload,
} from "../types";
import { AccountChips } from "./AccountChips";
import { CategoryChips, CategoryPickerModal } from "./CategoryPicker";
import { Keypad } from "./Keypad";
import { MoneyInput } from "./MoneyInput";
import { useCreateTransaction } from "./useCreateTransaction";

type Draft = {
  type: EntryType;
  /** El monto en dígitos (sin puntos; con coma de centavos en dólares o euros). */
  digits: string;
  /** Transferencia entre monedas: lo que llegó, en la moneda de la cuenta de llegada. */
  toDigits: string;
  accountId: string | null;
  toAccountId: string | null;
  categoryId: string | null;
  date: string;
  note: string;
  merchant: string;
  /** Solo en ingresos: no es de cada mes. null = como diga la categoría. */
  extraordinary: boolean | null;
};

const lastKey = (t: EntryType) => `ff_last_account_${t}`;
function rememberAccount(t: EntryType, id: string) {
  try {
    localStorage.setItem(lastKey(t), id);
  } catch {
    /* sin almacenamiento: no pasa nada */
  }
}
function lastAccount(t: EntryType): string | null {
  try {
    return localStorage.getItem(lastKey(t));
  } catch {
    return null;
  }
}

/** Sin cuenta recordada: una del día a día (Nequi, ahorros, efectivo) del libro que se mira, o Personal. */
const DAILY_KINDS: FinanceAccount["kind"][] = ["WALLET", "SAVINGS", "CASH", "CHECKING", "CREDIT_CARD", "INVESTMENT", "OTHER"];

function defaultAccount(type: EntryType, accounts: FinanceAccount[], scope: { accountId: string | null; book: FinanceAccountType | null }) {
  const valid = (id: string | null | undefined) => (id && accounts.some((a) => a.id === id) ? id : null);
  const book = scope.book ?? "PERSONAL";
  const inBook = accounts.filter((a) => a.type === book);
  const pool = inBook.length ? inBook : accounts;
  const daily = [...pool].sort((a, b) => DAILY_KINDS.indexOf(a.kind) - DAILY_KINDS.indexOf(b.kind))[0];
  // Mirando todas (o un libro), manda la cuenta por defecto si está en lo que se mira.
  const mine = accounts.find((a) => a.isDefault && (!scope.book || a.type === scope.book));
  return valid(scope.accountId) ?? mine?.id ?? valid(lastAccount(type)) ?? daily?.id ?? null;
}

function initialDraft(req: QuickAddRequest, accounts: FinanceAccount[], scope: { accountId: string | null; book: FinanceAccountType | null }): Draft {
  const edit = req.edit;
  if (edit && edit.kind === "tx") {
    return {
      type: edit.type === "INCOME" || edit.type === "TRANSFER" ? edit.type : "EXPENSE",
      digits: keypadDigits(Math.abs(edit.amount), currencyHasCents(edit.currency)),
      toDigits: edit.toAmount ? keypadDigits(edit.toAmount, currencyHasCents(edit.toCurrency)) : "",
      accountId: edit.accountId,
      toAccountId: edit.toAccountId,
      categoryId: edit.categoryId,
      date: edit.date,
      note: edit.note ?? "",
      merchant: edit.merchant ?? "",
      extraordinary: edit.extraordinaryChoice ?? null,
    };
  }
  const type = req.type ?? "EXPENSE";
  const accountId = req.accountId ?? defaultAccount(type, accounts, scope);
  return {
    type,
    digits: "",
    toDigits: "",
    accountId,
    toAccountId: req.toAccountId ?? (type === "TRANSFER" ? (accounts.find((a) => a.id !== accountId)?.id ?? null) : null),
    categoryId: null,
    date: todayKey(),
    note: "",
    merchant: "",
    extraordinary: null,
  };
}

/** Lo que se dice al anotar: «en Almuerzo, desde Nequi». */
function describe(item: MovementItem): string {
  if (item.type === "TRANSFER") return `De ${item.accountName} a ${item.toAccountName ?? "otra cuenta"}.`;
  if (item.type === "INCOME") return `${item.categoryName ? `${item.categoryName}, ` : ""}en ${item.accountName}.`;
  return `${item.categoryName ? `En ${item.categoryName}, d` : "D"}esde ${item.accountName}.`;
}

/** La hoja de «Anotar»: gasto, ingreso o transferencia en segundos. También edita un movimiento. */
export function QuickAddSheet() {
  const { quickAdd, closeQuickAdd } = useFinanceContext();
  const isMobile = useIsMobile();
  const edit = quickAdd?.edit ?? null;
  const title = edit ? (edit.type === "ADJUSTMENT" ? "Ajuste de saldo" : "Editar movimiento") : "Anotar";

  return (
    <Drawer
      title={title}
      open={quickAdd !== null}
      onClose={closeQuickAdd}
      placement={isMobile ? "bottom" : "right"}
      size={isMobile ? "92dvh" : 500}
      rootClassName="ff-drawer"
      destroyOnHidden
      styles={{
        // La hoja no se desliza entera: arriba se desliza lo que se escoge y abajo queda fijo el monto, el
        // teclado y el botón de guardar.
        body: {
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          padding: 0,
        },
        wrapper: isMobile ? { maxWidth: "100vw" } : undefined,
      }}
    >
      {quickAdd && <QuickAddBody request={quickAdd} />}
    </Drawer>
  );
}

function QuickAddBody({ request }: { request: QuickAddRequest }) {
  const { message, modal, notification } = App.useApp();
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const { accounts, categories, accountId: scopeAccount, book, closeQuickAdd, bumpData } = useFinanceContext();
  const edit = request.edit?.kind === "tx" ? request.edit : null;
  const isAdjustment = edit?.type === "ADJUSTMENT";
  const [draft, setDraft] = useState<Draft>(() => initialDraft(request, accounts, { accountId: scopeAccount, book }));
  const [adjustSign, setAdjustSign] = useState<1 | -1>(edit && edit.amount < 0 ? -1 : 1);
  const [text, setText] = useState("");
  const [textFocused, setTextFocused] = useState(false);
  const [parsed, setParsed] = useState<ParseResult | null>(null);
  const [parseNonce, setParseNonce] = useState(0);
  const [teachWord, setTeachWord] = useState<string | null>(null);
  const [quick, setQuick] = useState<QuickData | null>(null);
  const [showMerchant, setShowMerchant] = useState(Boolean(edit?.merchant));
  const [saving, setSaving] = useState(false);
  const create = useCreateTransaction();
  const today = todayKey();

  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const amount = keypadAmount(draft.digits);
  const transfer = draft.type === "TRANSFER";
  // Monedas: la de la cuenta de salida y, en una transferencia, la de llegada. Si son distintas, se pide lo que llegó.
  const currencyOf = (id: string | null) => accounts.find((a) => a.id === id)?.currency ?? "COP";
  const fromCur = currencyOf(draft.accountId);
  const toCur = transfer && draft.toAccountId ? currencyOf(draft.toAccountId) : null;
  const crossCurrency = Boolean(transfer && toCur && toCur !== fromCur);
  const toCard = accounts.find((a) => a.id === draft.toAccountId)?.kind === "CREDIT_CARD";
  const cents = currencyHasCents(fromCur);
  const toAmount = crossCurrency ? keypadAmount(draft.toDigits) : 0;
  const kind = draft.type === "INCOME" ? "INCOME" : "EXPENSE";
  // De antes del saldo inicial: queda como historia (ese saldo ya lo tiene en cuenta).
  const beforeOpening = [draft.accountId, transfer ? draft.toAccountId : null]
    .map((id) => accounts.find((a) => a.id === id))
    .filter((a) => a?.openingDate && draft.date < a.openingDate);

  // «Lo de siempre» (solo al anotar algo nuevo).
  useEffect(() => {
    if (edit) return;
    let alive = true;
    fetchQuick()
      .then((q) => alive && setQuick(q))
      .catch(() => alive && setQuick({ shortcuts: [], suggestions: [] }));
    return () => {
      alive = false;
    };
  }, [edit]);

  // «Escribe como hablas»: se entiende mientras se escribe.
  useEffect(() => {
    if (edit) return;
    const t = text.trim();
    if (t.length < 2) {
      setParsed(null);
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      parseMoneyText(t, ctrl.signal)
        .then((r) => {
          setParsed(r);
          setDraft((d) => {
            const type = r.type;
            const accountId = r.accountId ?? d.accountId;
            return {
              ...d,
              type,
              digits: r.amount ? String(r.amount).replace(".", ",") : d.digits,
              accountId,
              toAccountId: type === "TRANSFER" ? (r.toAccountId ?? (d.toAccountId !== accountId ? d.toAccountId : null)) : null,
              categoryId: r.categoryId ?? (type === d.type ? d.categoryId : null),
              date: r.date,
              note: r.note ?? "",
              merchant: r.merchant ?? "",
            };
          });
          if (r.merchant) setShowMerchant(true);
        })
        .catch(() => {
          /* se canceló o falló: el formulario sigue a mano */
        });
    }, 350);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [text, edit, parseNonce]);

  const close = () => closeQuickAdd();

  const afterCreate = (item: CreatedMovement) => {
    close();
    bumpData();
    const key = `tx-${item.id}`;
    const duty = item.responsibility;
    notification.open({
      key,
      title: item.duplicate ? "Ya estaba anotado: no se repitió" : `Anotado: ${formatMoneyIn(item.amount, item.currency)}`,
      description: duty ? (
        <>
          {describe(item)} ¿Es el pago de «{duty.name}» del {fullDate(duty.dueDate)}? Márcalo para que no salga como pendiente.
        </>
      ) : (
        describe(item)
      ),
      placement: isMobile ? "top" : "bottomRight",
      duration: duty ? 15 : 6,
      actions: (
        <div className="ff-actions" style={{ justifyContent: "flex-end" }}>
          <Button
            size="small"
            onClick={() => {
              notification.destroy(key);
              void deleteTransaction(item.id)
                .then(() => {
                  bumpData();
                  message.success("Listo, se quitó");
                })
                .catch((err: unknown) => message.error(apiErrorMessage(err, "No se pudo deshacer")));
            }}
          >
            Deshacer
          </Button>
          {duty && (
            <Button
              size="small"
              type="primary"
              onClick={() => {
                notification.destroy(key);
                void linkRecurring(duty.recurringId, duty.dueDate, item.id)
                  .then((r) => {
                    bumpData();
                    if (r.alreadyConfirmed) message.info(`«${duty.name}» ya estaba pagada`);
                    else message.success(`«${duty.name}» quedó pagada con este gasto`);
                  })
                  .catch((err: unknown) => message.error(apiErrorMessage(err, "No se pudo marcar")));
              }}
            >
              Sí, marcarla pagada
            </Button>
          )}
        </div>
      ),
    });
  };

  const canSave =
    amount >= 1 &&
    Boolean(draft.accountId) &&
    (!transfer || (Boolean(draft.toAccountId) && draft.toAccountId !== draft.accountId)) &&
    (!crossCurrency || toAmount >= 1);

  const save = async () => {
    if (!canSave || !draft.accountId) return;
    setSaving(true);
    try {
      if (edit) {
        await updateTransaction(
          edit.id,
          isAdjustment
            ? { amount: adjustSign * amount, date: draft.date, note: draft.note.trim() }
            : {
                type: draft.type,
                accountId: draft.accountId,
                toAccountId: transfer ? draft.toAccountId : null,
                amount,
                ...(crossCurrency ? { toAmount } : {}),
                date: draft.date,
                categoryId: transfer ? null : draft.categoryId,
                note: draft.note.trim(),
                ...(transfer ? {} : { merchant: draft.merchant.trim() }),
                ...(draft.type === "INCOME" ? { extraordinary: draft.extraordinary } : {}),
              },
        );
        message.success("Movimiento actualizado");
        bumpData();
        close();
      } else {
        const raw = text.trim();
        const payload: TransactionPayload = {
          type: draft.type,
          accountId: draft.accountId,
          ...(transfer && draft.toAccountId ? { toAccountId: draft.toAccountId } : {}),
          amount,
          ...(crossCurrency ? { toAmount } : {}),
          date: draft.date,
          ...(transfer ? {} : { categoryId: draft.categoryId }),
          ...(draft.note.trim() ? { note: draft.note.trim() } : {}),
          ...(!transfer && draft.merchant.trim() ? { merchant: draft.merchant.trim() } : {}),
          ...(draft.type === "INCOME" && draft.extraordinary !== null ? { extraordinary: draft.extraordinary } : {}),
          source: raw ? "TEXT" : "MANUAL",
          ...(raw ? { rawText: raw } : {}),
        };
        const item = await create(payload);
        if (!item) return;
        rememberAccount(draft.type, draft.accountId);
        afterCreate(item);
      }
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo guardar"));
    } finally {
      setSaving(false);
    }
  };

  const saveShortcut = async (s: { type: "INCOME" | "EXPENSE"; accountId: string; amount: number; categoryId: string | null; merchant: string | null; label: string | null }) => {
    setSaving(true);
    try {
      const item = await create({
        type: s.type,
        accountId: s.accountId,
        amount: s.amount,
        date: today,
        categoryId: s.categoryId,
        ...(s.label ? { note: s.label } : {}),
        ...(s.merchant ? { merchant: s.merchant } : {}),
        source: "SHORTCUT",
      });
      if (item) afterCreate(item);
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo anotar"));
    } finally {
      setSaving(false);
    }
  };

  const pinSuggestion = async (s: QuickData["suggestions"][number]) => {
    const name = s.label ?? categories.find((c) => c.id === s.categoryId)?.name ?? "Lo de siempre";
    try {
      await createShortcut({
        label: name.slice(0, 40),
        type: s.type,
        amount: s.amount,
        accountId: s.accountId,
        categoryId: s.categoryId,
        ...(s.merchant ? { merchant: s.merchant } : {}),
      });
      setQuick(await fetchQuick());
      message.success(`«${name}» quedó en lo de siempre`);
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo guardar"));
    }
  };

  const saveAsShortcut = async () => {
    if (!edit || !draft.accountId || transfer || amount < 1) return;
    const name = (draft.note.trim() || draft.merchant.trim() || categories.find((c) => c.id === draft.categoryId)?.name || "Lo de siempre").slice(0, 40);
    try {
      await createShortcut({
        label: name,
        type: kind,
        amount,
        accountId: draft.accountId,
        categoryId: draft.categoryId,
        ...(draft.merchant.trim() ? { merchant: draft.merchant.trim() } : {}),
      });
      message.success(`«${name}» quedó en lo de siempre: la próxima vez es un toque`);
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo guardar"));
    }
  };

  const remove = () => {
    if (!edit) return;
    modal.confirm({
      title: "¿Borrar este movimiento?",
      content: `${edit.title} por ${formatMoneyIn(Math.abs(edit.amount), edit.currency)}.`,
      okText: "Borrar",
      okType: "danger",
      cancelText: "Cancelar",
      onOk: async () => {
        try {
          await deleteTransaction(edit.id);
          close();
          bumpData();
          if (edit.type === "ADJUSTMENT") {
            message.success("Ajuste borrado");
            return;
          }
          const key = `del-${edit.id}`;
          const undoKey = newPaymentKey();
          notification.open({
            key,
            title: "Movimiento borrado",
            description: `${edit.title} por ${formatMoneyIn(edit.amount, edit.currency)}.`,
            placement: isMobile ? "top" : "bottomRight",
            duration: 6,
            actions: (
              <Button
                size="small"
                onClick={() => {
                  notification.destroy(key);
                  void createTransaction({
                    type: edit.type as EntryType,
                    accountId: edit.accountId,
                    ...(edit.toAccountId ? { toAccountId: edit.toAccountId } : {}),
                    amount: edit.amount,
                    ...(edit.toAmount ? { toAmount: edit.toAmount } : {}),
                    date: edit.date,
                    idempotencyKey: undoKey,
                    confirmDuplicate: true,
                    ...(edit.type === "TRANSFER" ? {} : { categoryId: edit.categoryId }),
                    ...(edit.note ? { note: edit.note } : {}),
                    ...(edit.merchant && edit.type !== "TRANSFER" ? { merchant: edit.merchant } : {}),
                    ...(edit.type === "INCOME" ? { extraordinary: edit.extraordinaryChoice ?? null } : {}),
                  })
                    .then(() => {
                      bumpData();
                      message.success("Listo, volvió");
                    })
                    .catch((err: unknown) => message.error(apiErrorMessage(err, "No se pudo deshacer")));
                }}
              >
                Deshacer
              </Button>
            ),
          });
        } catch (err) {
          message.error(apiErrorMessage(err, "No se pudo borrar"));
        }
      },
    });
  };

  const shortcutChips = useMemo(() => {
    if (!quick) return [];
    return [
      ...quick.shortcuts.map((s) => ({ key: s.id, pinned: true as const, s: { ...s, label: s.label }, icon: s.icon })),
      ...quick.suggestions.map((s, i) => ({ key: `sug-${i}`, pinned: false as const, s, icon: null as string | null })),
    ];
  }, [quick]);

  if (!accounts.length) {
    return (
      <div className="ff-empty">
        <h3>Primero crea una cuenta</h3>
        <p>Por ejemplo tu cuenta de ahorros, Nequi o el efectivo. Ahí se anotan tus gastos e ingresos.</p>
        <Button
          type="primary"
          onClick={() => {
            close();
            navigate("/app/fernance/accounts");
          }}
        >
          Ir a mis cuentas
        </Button>
      </div>
    );
  }

  // Mientras se escribe con coma («12,») se muestra tal cual; si no, con su formato.
  const [intDigits, decDigits] = draft.digits.split(",");
  const amountText =
    cents && decDigits !== undefined ? `${fromCur} ${formatThousands(intDigits || "0") || "0"},${decDigits}` : formatMoneyIn(amount, fromCur);
  // La tasa que resulta de lo que salió y lo que llegó (pesos por unidad de la otra moneda).
  const impliedRate =
    crossCurrency && amount >= 1 && toAmount >= 1
      ? fromCur === "COP"
        ? `${formatMoneyIn(amount / toAmount)} por ${toCur === "USD" ? "dólar" : toCur === "EUR" ? "euro" : toCur}`
        : toCur === "COP"
          ? `${formatMoneyIn(toAmount / amount)} por ${fromCur === "USD" ? "dólar" : fromCur === "EUR" ? "euro" : fromCur}`
          : `${(toAmount / amount).toFixed(4).replace(".", ",")} ${toCur} por cada ${fromCur}`
      : null;

  const adjustToggle = isAdjustment && (
    <Segmented
      aria-label="El ajuste subió o bajó el saldo"
      value={adjustSign}
      onChange={(v) => setAdjustSign(v as 1 | -1)}
      options={[
        { value: 1, label: "Subió" },
        { value: -1, label: "Bajó" },
      ]}
    />
  );

  return (
    <div className="ff-qa">
      <div className="ff-qa__scroll">
        {!isAdjustment && (
          <Segmented
            block
            aria-label="Qué vas a anotar"
            value={draft.type}
            onChange={(v) => {
              const type = v as EntryType;
              set({
                type,
                categoryId: null,
                extraordinary: null,
                toAccountId: type === "TRANSFER" ? (accounts.find((a) => a.id !== draft.accountId)?.id ?? null) : null,
              });
            }}
            options={(["EXPENSE", "INCOME", "TRANSFER"] as EntryType[]).map((t) => ({ value: t, label: ENTRY_TYPE_LABELS[t] }))}
          />
        )}

        {!edit && (
          <div className="ff-qa__speak">
            <Input
              size="large"
              allowClear
              value={text}
              onChange={(e) => setText(e.target.value)}
              onFocus={() => setTextFocused(true)}
              onBlur={() => setTextFocused(false)}
              onPressEnter={() => void save()}
              placeholder="Escribe como hablas: almuerzo 18 lucas nequi"
              aria-label="Escribe como hablas"
              maxLength={300}
            />
            {parsed && (parsed.hints.length > 0 || parsed.unknown.length > 0) && (
              <div className="ff-qa__hints">
                {parsed.hints.map((h) => (
                  <p key={h} className="ff-hint">
                    {h}
                  </p>
                ))}
                {parsed.unknown.length > 0 && (
                  <div className="ff-chips" role="group" aria-label="Palabras para enseñar">
                    <span className="ff-hint">¿No entendí? Enséñame:</span>
                    {parsed.unknown.map((w) => (
                      <button key={w} type="button" className="ff-pick ff-pick--teach" onClick={() => setTeachWord(w)}>
                        «{w}» es…
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {!edit && !text && shortcutChips.length > 0 && (
          <section aria-label="Lo de siempre" className="ff-qa__section">
            <span className="ff-qa__label">Lo de siempre</span>
            <div className="ff-chips">
              {shortcutChips.map(({ key, pinned, s, icon }) => {
                const cat = categories.find((c) => c.id === s.categoryId);
                const label = s.label ?? cat?.name ?? "Lo de siempre";
                return (
                  <span key={key} className={`ff-shortcut${pinned ? "" : " is-suggested"}`}>
                    <button
                      type="button"
                      className="ff-shortcut__use"
                      disabled={saving}
                      onClick={() => void saveShortcut(s)}
                      aria-label={`Anotar ${label} por ${formatCop(s.amount)}`}
                    >
                      <span aria-hidden="true">{icon ?? cat?.icon ?? "⭐"}</span>
                      {label} · {formatCop(s.amount)}
                    </button>
                    {!pinned && (
                      <button
                        type="button"
                        className="ff-shortcut__pin"
                        onClick={() => void pinSuggestion(s)}
                        aria-label={`Guardar ${label} en lo de siempre`}
                        title="Guardar en lo de siempre"
                      >
                        <PushpinOutlined />
                      </button>
                    )}
                  </span>
                );
              })}
            </div>
          </section>
        )}

        {!isMobile && (
          <div className="ff-qa__amount">
            {adjustToggle}
            <MoneyInput
              key={cents ? "cents" : "pesos"}
              size="large"
              aria-label={`Monto${cents ? ` en ${fromCur}` : ""}`}
              placeholder={cents ? `Monto en ${fromCur}` : "Monto"}
              cents={cents}
              prefix={cents ? fromCur : "$"}
              value={amount || undefined}
              onChange={(v) => set({ digits: v ? keypadDigits(Number(v), cents) : "" })}
              autoFocus={Boolean(edit)}
            />
          </div>
        )}

        {!transfer && !isAdjustment && (
          <section className="ff-qa__section" aria-label="Categoría">
            <span className="ff-qa__label">Categoría</span>
            <CategoryChips kind={kind} value={draft.categoryId} onChange={(id) => set({ categoryId: id })} />
            {draft.type === "INCOME" && (
              <Checkbox
                checked={draft.extraordinary ?? autoExtraMovement(categories.find((c) => c.id === draft.categoryId)?.systemKey)}
                onChange={(e) => set({ extraordinary: e.target.checked })}
              >
                Es extraordinario: no llega todos los meses
              </Checkbox>
            )}
          </section>
        )}

        {!isAdjustment && (
          <section className="ff-qa__section">
            <span className="ff-qa__label">{draft.type === "INCOME" ? "Entra a" : "Sale de"}</span>
            <AccountChips
              label={transfer ? "Cuenta de salida" : "Cuenta"}
              value={draft.accountId}
              onChange={(id) =>
                set({
                  accountId: id,
                  ...(draft.toAccountId === id ? { toAccountId: null } : {}),
                  // En pesos no hay centavos: si venía de una cuenta en dólares, se quitan.
                  ...(!currencyHasCents(currencyOf(id)) ? { digits: draft.digits.split(",")[0] } : {}),
                })
              }
            />
            {transfer && (
              <>
                <span className="ff-qa__label">Llega a</span>
                <AccountChips label="Cuenta de llegada" value={draft.toAccountId} exclude={draft.accountId} onChange={(id) => set({ toAccountId: id })} />
                {crossCurrency && toCur && (
                  <div className="ff-qa__fx">
                    <span className="ff-qa__label">{toCard ? `Bajó la deuda en (${toCur})` : `Llegaron (${toCur})`}</span>
                    <MoneyInput
                      key={toCur}
                      aria-label={`Lo que llegó en ${toCur}`}
                      placeholder={`Lo que llegó en ${toCur}`}
                      cents={currencyHasCents(toCur)}
                      prefix={toCur === "COP" ? "$" : toCur}
                      value={toAmount || undefined}
                      onChange={(v) => set({ toDigits: v ? keypadDigits(Number(v), currencyHasCents(toCur)) : "" })}
                    />
                    <span className="ff-hint">
                      {impliedRate
                        ? `Tasa de esta transferencia: ${impliedRate}. Queda guardada con el movimiento.`
                        : `Las cuentas tienen monedas distintas: escribe lo que llegó, tal como lo dice el banco.`}
                    </span>
                  </div>
                )}
              </>
            )}
          </section>
        )}

        <section className="ff-qa__section" aria-label="Fecha">
          <span className="ff-qa__label">Fecha</span>
          <div className="ff-chips">
            <button type="button" className="ff-pick" aria-pressed={draft.date === today} onClick={() => set({ date: today })}>
              Hoy
            </button>
            <button
              type="button"
              className="ff-pick"
              aria-pressed={draft.date === dayjs(today).subtract(1, "day").format("YYYY-MM-DD")}
              onClick={() => set({ date: dayjs(today).subtract(1, "day").format("YYYY-MM-DD") })}
            >
              Ayer
            </button>
            <DatePicker
              aria-label="Otra fecha"
              value={dayjs(draft.date)}
              onChange={(d) => d && set({ date: d.format("YYYY-MM-DD") })}
              format="D MMM YYYY"
              allowClear={false}
              inputReadOnly={isMobile}
              disabledDate={(d) => d.isAfter(dayjs(today), "day")}
              style={{ width: 150 }}
            />
          </div>
          {beforeOpening.map(
            (a) =>
              a && (
                <p key={a.id} className="ff-note ff-note--info">
                  El saldo inicial de {a.name} es del {fullDate(a.openingDate!)}: esto queda como historia y no cambia su saldo.
                </p>
              ),
          )}
        </section>

        <section className="ff-qa__section">
          <Input
            value={draft.note}
            onChange={(e) => set({ note: e.target.value })}
            onFocus={() => setTextFocused(true)}
            onBlur={() => setTextFocused(false)}
            placeholder={transfer ? "Nota (opcional)" : "Nota (opcional): almuerzo con Juan…"}
            aria-label="Nota"
            maxLength={300}
          />
          {!transfer &&
            !isAdjustment &&
            (showMerchant ? (
              <Input
                value={draft.merchant}
                onChange={(e) => set({ merchant: e.target.value })}
                onFocus={() => setTextFocused(true)}
                onBlur={() => setTextFocused(false)}
                placeholder="Comercio (D1, Rappi, Terpel…)"
                aria-label="Comercio"
                maxLength={120}
              />
            ) : (
              <Button type="link" size="small" className="ff-more" onClick={() => setShowMerchant(true)}>
                + Comercio
              </Button>
            ))}
        </section>

        {edit && (
          <div className="ff-actions" style={{ justifyContent: "space-between" }}>
            <Button danger icon={<DeleteOutlined />} onClick={remove}>
              Borrar
            </Button>
            {!transfer && !isAdjustment && (
              <Button icon={<PushpinOutlined />} onClick={() => void saveAsShortcut()} disabled={amount < 1}>
                Guardar como «lo de siempre»
              </Button>
            )}
          </div>
        )}
      </div>

      <div className="ff-qa__dock">
        {isMobile && (
          <>
            {adjustToggle}
            <output className={`ff-qa__display${amount ? "" : " is-empty"}`} aria-live="polite" aria-label={`Monto: ${amountText}`}>
              {amountText}
            </output>
            {!textFocused && <Keypad decimal={cents} onKey={(k) => set({ digits: keypadPress(draft.digits, k, cents) })} />}
          </>
        )}
        <Button type="primary" size="large" block disabled={!canSave} loading={saving} onClick={() => void save()}>
          {edit
            ? "Guardar cambios"
            : canSave
              ? `Anotar ${formatMoneyIn(amount, fromCur)}`
              : crossCurrency && amount >= 1
                ? "Falta lo que llegó"
                : transfer
                  ? "Falta el monto o las cuentas"
                  : "Escribe el monto"}
        </Button>
      </div>

      <CategoryPickerModal
        open={teachWord !== null}
        kind={kind}
        title={teachWord ? `¿Qué es «${teachWord}»?` : undefined}
        intro="Lo recuerdo para la próxima vez que lo escribas."
        onClose={() => setTeachWord(null)}
        onPick={(categoryId) => {
          const word = teachWord;
          setTeachWord(null);
          if (!word) return;
          const cat = categories.find((c) => c.id === categoryId);
          void teachKeyword({ keyword: word, categoryId })
            .then(() => {
              message.success(`Listo: «${word}» es ${cat?.name ?? "esa categoría"}`);
              setParseNonce((n) => n + 1);
            })
            .catch((err: unknown) => message.error(apiErrorMessage(err, "No se pudo enseñar la palabra")));
        }}
      />
    </div>
  );
}
