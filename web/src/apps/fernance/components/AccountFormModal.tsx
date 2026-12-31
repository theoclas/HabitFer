import { App, AutoComplete, DatePicker, Form, Input, Modal, Segmented } from "antd";
import dayjs, { type Dayjs } from "dayjs";
import { useEffect, useState } from "react";
import { todayKey } from "../../../utils/dates";
import { apiErrorMessage } from "../../habitfer/format";
import { conflictOf, createFinanceAccount, fetchOpeningChanges, updateFinanceAccount } from "../api";
import {
  ACCOUNT_KIND_ICONS,
  ACCOUNT_KIND_LABELS,
  ACCOUNT_TYPE_LABELS,
  CURRENCIES,
  INSTITUTIONS,
  type Currency,
  type FinanceAccount,
  type FinanceAccountKind,
  type FinanceAccountType,
  type OpeningChange,
} from "../types";
import { currencyHasCents, formatMoneyIn, fullDate } from "../money";
import { MoneyInput } from "./MoneyInput";

const COLORS = ["#D4AF37", "#0D6E4C", "#2F7FB5", "#A64A22", "#8E4FB0", "#C2185B", "#5A6860"];
const KINDS: FinanceAccountKind[] = ["SAVINGS", "WALLET", "CASH", "CREDIT_CARD", "CHECKING", "INVESTMENT", "OTHER"];

type Props = {
  open: boolean;
  account?: FinanceAccount | null;
  /** Al crear: con qué tipo abre (ahorros si no se dice). */
  initialKind?: FinanceAccountKind;
  onClose: () => void;
  onDone: () => void;
};

type Values = {
  name: string;
  type: FinanceAccountType;
  kind: FinanceAccountKind;
  color: string;
  institution?: string;
  last4?: string;
  opening?: number;
  openingDate?: Dayjs | null;
  currency: Currency;
};

const openingText = (balance: number, date: string | null, currency: string) =>
  `${formatMoneyIn(balance, currency)}${date ? ` del ${fullDate(date)}` : " sin fecha"}`;

export function AccountFormModal({ open, account, initialKind, onClose, onDone }: Props) {
  const { message, modal } = App.useApp();
  const [form] = Form.useForm<Values>();
  const [saving, setSaving] = useState(false);
  const [changes, setChanges] = useState<OpeningChange[]>([]);
  const color = Form.useWatch("color", form);
  const kind = Form.useWatch("kind", form) as FinanceAccountKind | undefined;
  const isCard = kind === "CREDIT_CARD";
  const isCash = kind === "CASH";
  const currency = (Form.useWatch("currency", form) as Currency | undefined) ?? "COP";
  const cents = currencyHasCents(currency);

  useEffect(() => {
    if (!open) return;
    if (account)
      form.setFieldsValue({
        name: account.name,
        type: account.type,
        kind: account.kind,
        color: account.color ?? COLORS[0],
        institution: account.institution ?? "",
        last4: account.last4 ?? "",
        opening: Math.abs(account.openingBalance) || undefined,
        openingDate: account.openingDate ? dayjs(account.openingDate) : null,
        currency: (account.currency as Currency) ?? "COP",
      });
    else {
      form.resetFields();
      form.setFieldsValue({ type: "PERSONAL", kind: initialKind ?? "SAVINGS", color: COLORS[0], currency: "COP", openingDate: dayjs(todayKey()) });
    }
  }, [open, account, initialKind, form]);

  useEffect(() => {
    setChanges([]);
    if (!open || !account) return undefined;
    let alive = true;
    fetchOpeningChanges(account.id)
      .then((rows) => alive && setChanges(rows))
      .catch(() => {
        /* el historial es una ayuda: sin él, el formulario funciona igual */
      });
    return () => {
      alive = false;
    };
  }, [open, account]);

  const submit = async () => {
    const v = await form.validateFields();
    setSaving(true);
    try {
      const wasCard = account?.kind === "CREDIT_CARD";
      const opening = v.opening ? (currencyHasCents(v.currency) ? Math.round(v.opening * 100) / 100 : Math.round(v.opening)) : 0;
      const payload = {
        name: v.name.trim(),
        type: v.type,
        kind: v.kind,
        color: v.color,
        institution: v.kind === "CASH" ? "" : (v.institution ?? "").trim(),
        last4: v.kind === "CASH" || v.kind === "OTHER" ? "" : (v.last4 ?? "").trim(),
        // En una tarjeta, lo que se debía al empezar es un saldo negativo. Al editar, solo va si cambió.
        ...(!account || opening !== Math.abs(account.openingBalance) || wasCard !== (v.kind === "CREDIT_CARD")
          ? { openingBalance: v.kind === "CREDIT_CARD" ? -opening : opening }
          : {}),
        openingDate: v.openingDate ? v.openingDate.format("YYYY-MM-DD") : null,
        // La moneda solo se manda si cambió (la API la rechaza si la cuenta ya tiene movimientos).
        ...(!account || account.currency !== v.currency ? { currency: v.currency } : {}),
      };
      if (account) {
        try {
          await updateFinanceAccount(account.id, payload);
        } catch (err) {
          const conflict = conflictOf(err, "OPENING_CHANGE");
          if (!conflict) throw err;
          const accepted = await new Promise<boolean>((resolve) => {
            modal.confirm({
              title: "Esto cambia el saldo de la cuenta",
              content: `${conflict.message} El cambio queda en el historial de la cuenta.`,
              okText: "Sí, cambiarlo",
              cancelText: "Dejarlo como estaba",
              onOk: () => resolve(true),
              onCancel: () => resolve(false),
            });
          });
          if (!accepted) return;
          await updateFinanceAccount(account.id, { ...payload, confirmOpening: true });
        }
      } else await createFinanceAccount(payload);
      message.success(account ? "Cuenta actualizada" : "Cuenta creada");
      onDone();
      onClose();
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo guardar la cuenta"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      title={account ? "Editar cuenta" : "Nueva cuenta"}
      okText="Guardar"
      cancelText="Cancelar"
      confirmLoading={saving}
      onOk={() => void submit()}
      onCancel={onClose}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" requiredMark={false}>
        <Form.Item name="kind" label="¿Qué es?">
          <div className="ff-chips" role="radiogroup" aria-label="Tipo de cuenta">
            {KINDS.map((k) => (
              <button key={k} type="button" role="radio" aria-checked={kind === k} className="ff-pick" onClick={() => form.setFieldValue("kind", k)}>
                <span aria-hidden="true">{ACCOUNT_KIND_ICONS[k]}</span>
                {ACCOUNT_KIND_LABELS[k]}
              </button>
            ))}
          </div>
        </Form.Item>
        {!isCash && (
          <Form.Item name="institution" label="Banco o entidad">
            <AutoComplete
              options={INSTITUTIONS.map((i) => ({ value: i }))}
              placeholder="Bancolombia, Nequi, Nu…"
              filterOption={(input, option) => (option?.value ?? "").toLowerCase().includes(input.toLowerCase())}
              onSelect={(value: string) => {
                if (!form.getFieldValue("name")) form.setFieldValue("name", value);
              }}
              maxLength={60}
            />
          </Form.Item>
        )}
        {isCard && !account && (
          <p className="ff-note ff-note--info" style={{ marginBottom: 16 }}>
            Si esta tarjeta ya la llevas como crédito, después de crearla cancela allá ese crédito: así la deuda no suma dos veces y tus pagos se quedan en la historia. ¿En pesos y en
            dólares? Crea una para cada moneda.
          </p>
        )}
        <Form.Item name="name" label="Nombre" rules={[{ required: true, whitespace: true, message: "Ponle un nombre" }]}>
          <Input placeholder={isCash ? "Efectivo, billetera…" : "Bancolombia ahorros, Nequi, Tarjeta Nu…"} maxLength={120} />
        </Form.Item>
        <Form.Item name="type" label="Libro" extra="Personal y Negocio se llevan separados.">
          <Segmented block options={(Object.keys(ACCOUNT_TYPE_LABELS) as FinanceAccountType[]).map((k) => ({ value: k, label: ACCOUNT_TYPE_LABELS[k] }))} />
        </Form.Item>
        {!isCash && kind !== "OTHER" && (
          <Form.Item name="last4" label="Últimos 4 dígitos (opcional)" rules={[{ pattern: /^\d{4}$/, message: "Son cuatro números" }]}>
            <Input inputMode="numeric" maxLength={4} placeholder="1234" style={{ maxWidth: 140 }} />
          </Form.Item>
        )}
        <Form.Item
          name="currency"
          label="Moneda"
          extra={
            account
              ? "Solo se puede cambiar si la cuenta todavía no tiene movimientos ni créditos."
              : currency === "COP"
                ? "Casi todas tus cuentas van en pesos. Una cuenta en dólares o euros guarda sus valores en esa moneda."
                : `Esta cuenta lleva todo en ${currency}. Para pasarle plata desde una cuenta en pesos, anota una transferencia y escribe lo que llegó.`
          }
        >
          <Segmented block options={CURRENCIES.map((c) => ({ value: c, label: c === "COP" ? "Pesos" : c === "USD" ? "Dólares" : "Euros" }))} />
        </Form.Item>
        <Form.Item
          name="opening"
          label={isCard ? (account ? "Lo que debías al empezar" : "Lo que debes en ella") : "Saldo al empezar"}
          extra={
            account
              ? "Cambiarlo mueve el saldo de hoy. Para corregir el saldo de hoy, mejor usa «Cuadrar»."
              : isCard
                ? "Lo que debías en la tarjeta antes de lo que anotes aquí. Después la cuadras con el banco."
                : "Lo que tenía antes de lo que anotes aquí. Después la puedes cuadrar con el banco."
          }
        >
          <MoneyInput key={cents ? "cents" : "pesos"} min={0} placeholder="0" cents={cents} allowZero prefix={cents ? currency : "$"} />
        </Form.Item>
        <Form.Item
          name="openingDate"
          label="¿De qué día es ese saldo?"
          extra="Es el que tenías al empezar ese día. Lo que anotes de antes queda como historia y no lo cambia. Sin fecha, todo lo anotado cuenta."
        >
          <DatePicker style={{ width: "100%" }} format="D MMM YYYY" placeholder="Sin fecha" disabledDate={(d) => d.isAfter(dayjs(todayKey()), "day")} />
        </Form.Item>
        {account && changes.length > 0 && (
          <details className="ff-changes">
            <summary>Cambios del saldo inicial ({changes.length})</summary>
            <ul>
              {changes.map((c) => (
                <li key={c.id}>
                  {fullDate(dayjs(c.createdAt).format("YYYY-MM-DD"))}: de{" "}
                  {c.previousDate === c.newDate
                    ? `${formatMoneyIn(c.previousBalance, account.currency)} a ${formatMoneyIn(c.newBalance, account.currency)}`
                    : `${openingText(c.previousBalance, c.previousDate, account.currency)} a ${openingText(c.newBalance, c.newDate, account.currency)}`}. El saldo de ese día pasó de {formatMoneyIn(c.todayBefore, account.currency)} a{" "}
                  {formatMoneyIn(c.todayAfter, account.currency)}.
                </li>
              ))}
            </ul>
          </details>
        )}
        <Form.Item name="color" label="Color">
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }} role="radiogroup" aria-label="Color de la cuenta">
            {COLORS.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={color === c}
                aria-label={`Color ${c}`}
                onClick={() => form.setFieldValue("color", c)}
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: "50%",
                  background: c,
                  cursor: "pointer",
                  border: color === c ? "3px solid var(--ff-ink)" : "3px solid transparent",
                  boxShadow: "inset 0 0 0 2px rgba(255,255,255,0.35)",
                }}
              />
            ))}
          </div>
        </Form.Item>
      </Form>
    </Modal>
  );
}
