import { App, DatePicker, Form, Modal } from "antd";
import dayjs from "dayjs";
import { useEffect, useRef, useState } from "react";
import { todayKey } from "../../../utils/dates";
import { apiErrorMessage } from "../../habitfer/format";
import { reconcileAccount } from "../api";
import { keyFor } from "../credit-payments";
import { currencyHasCents, formatMoneyIn, formatMoneyInSigned } from "../money";
import type { FinanceAccount } from "../types";
import { MoneyInput } from "./MoneyInput";

type Props = {
  account: FinanceAccount | null;
  onClose: () => void;
  onDone: () => void;
};

/** Cuadrar con el banco: escribes el saldo que dice la app del banco y FerFinance crea el ajuste que falte. */
export function ReconcileModal({ account, onClose, onDone }: Props) {
  const { message } = App.useApp();
  const today = todayKey();
  const [value, setValue] = useState<number | null>(null);
  const [date, setDate] = useState(today);
  const [saving, setSaving] = useState(false);
  const last = useRef<{ body: string; key: string } | null>(null);
  const isCard = account?.kind === "CREDIT_CARD";
  const cur = account?.currency ?? "COP";
  const cents = currencyHasCents(cur);
  const round = (v: number) => (cents ? Math.round(v * 100) / 100 : Math.round(v));

  useEffect(() => {
    if (!account) return;
    last.current = null;
    setValue(null);
    setDate(todayKey());
  }, [account]);

  const current = account?.balance ?? 0;
  const bank = value === null ? null : isCard ? -value : value;
  const diff = bank === null ? null : round(bank - current);

  const submit = async () => {
    if (!account || bank === null) return;
    setSaving(true);
    try {
      const body = { balance: bank, ...(date === today ? {} : { date }) };
      last.current = keyFor(last.current, { id: account.id, ...body });
      const r = await reconcileAccount(account.id, { ...body, idempotencyKey: last.current.key });
      last.current = null;
      message.success(
        r.adjustment === 0
          ? `«${account.name}» ya cuadraba con el banco`
          : `«${account.name}» cuadrada: se anotó un ajuste de ${formatMoneyInSigned(r.adjustment, cur)}`,
        5,
      );
      onDone();
      onClose();
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo cuadrar"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={account !== null}
      title={account ? `Cuadrar ${account.name}` : "Cuadrar"}
      okText="Cuadrar"
      cancelText="Cancelar"
      okButtonProps={{ disabled: value === null }}
      confirmLoading={saving}
      onOk={() => void submit()}
      onCancel={onClose}
      destroyOnHidden
    >
      <p className="ff-hint" style={{ marginTop: 0 }}>
        Abre la app del banco y escribe el saldo que te muestra. FerFinance anota la diferencia como un ajuste y marca
        «revisado hasta aquí».
      </p>
      <Form layout="vertical" requiredMark={false}>
        <Form.Item label={isCard ? "Lo que debes según el banco" : "Saldo que dice el banco"}>
          <MoneyInput
            key={cents ? "c" : "p"}
            min={0}
            autoFocus
            cents={cents}
            allowZero
            prefix={cents ? cur : "$"}
            value={value ?? undefined}
            onChange={(v) => setValue(v === null || v === undefined ? null : round(Number(v)))}
            aria-label={isCard ? "Lo que debes según el banco" : "Saldo que dice el banco"}
          />
        </Form.Item>
        <Form.Item label="De qué día es ese saldo">
          <DatePicker
            style={{ width: "100%" }}
            value={dayjs(date)}
            onChange={(d) => d && setDate(d.format("YYYY-MM-DD"))}
            format="D MMM YYYY"
            allowClear={false}
            disabledDate={(d) => d.isAfter(dayjs(today), "day") || Boolean(account?.openingDate && d.isBefore(dayjs(account.openingDate), "day"))}
          />
        </Form.Item>
      </Form>
      {account && (
        <p className="ff-preview">
          Hoy FerFinance dice {formatMoneyIn(isCard ? -current : current, cur)}
          {isCard ? " de deuda" : ""}.
          {date === today && diff !== null && (
            <>
              {" "}
              {diff === 0 ? "Ya cuadra: no hay que ajustar nada." : `Se anotará un ajuste de ${formatMoneyInSigned(diff, cur)}.`}
            </>
          )}
        </p>
      )}
    </Modal>
  );
}
