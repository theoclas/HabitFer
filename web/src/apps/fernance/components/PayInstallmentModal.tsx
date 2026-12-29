import { App, DatePicker, Form, Modal, Select } from "antd";
import dayjs, { type Dayjs } from "dayjs";
import { useEffect, useState } from "react";
import { apiErrorMessage } from "../../habitfer/format";
import { payInstallment } from "../api";
import { useFinanceContext } from "../context/FinanceContext";
import { CurrencyProvider } from "../context/CurrencyContext";
import { formatMoneyIn } from "../money";
import type { Credit } from "../types";
import { longDate } from "./bits";
import { EMPTY_EXCHANGE, ExchangeFields, exchangePayload, exchangeReady, type ExchangeValue } from "./credit/ExchangeFields";
import { MoneyInput } from "./MoneyInput";

export type PayTarget = {
  id: string;
  creditName: string;
  dueDate: string;
  amount: number;
  /** Cuenta del crédito (la que se propone). */
  accountId: string;
  /** Si ya estaba pagada: los datos del pago, para cambiarlos. */
  paidDate?: string | null;
  paidAmount?: number | null;
  paidAccountId?: string | null;
  /** Crédito con tasa: sus cuotas tienen centavos. */
  cents?: boolean;
  /** La moneda del crédito (sin ella, pesos). */
  currency?: string;
  /** Si ya estaba pagada desde una cuenta en otra moneda: lo que salió de ella. */
  paidAccountAmount?: number | null;
};

type Props = {
  target: PayTarget | null;
  onClose: () => void;
  onDone: (credit: Credit) => void;
};

type Values = { paidDate: Dayjs; paidAmount: number; accountId: string };

/** Marcar una cuota pagada (o cambiar el pago) con el día, el valor y la cuenta de verdad. */
export function PayInstallmentModal({ target, onClose, onDone }: Props) {
  const { message } = App.useApp();
  const { accounts } = useFinanceContext();
  const [form] = Form.useForm<Values>();
  const [saving, setSaving] = useState(false);
  const [cambio, setCambio] = useState<ExchangeValue>(EMPTY_EXCHANGE);
  const accountId = Form.useWatch("accountId", form);
  const paidDate = Form.useWatch("paidDate", form);
  const paidAmount = Form.useWatch("paidAmount", form);
  const currency = target?.currency ?? "COP";
  // Mientras llegan las cuentas (o si la cuenta está archivada) no se pide el cambio: la API avisa si hace falta.
  const account = accounts.find((a) => a.id === accountId);
  const accountCurrency = account?.currency ?? currency;
  const crosses = accountCurrency !== currency;
  const editing = Boolean(target?.paidDate);

  useEffect(() => {
    if (!target) return;
    form.setFieldsValue({
      paidDate: dayjs(target.paidDate ?? undefined),
      paidAmount: target.paidAmount ?? target.amount,
      accountId: target.paidAccountId ?? target.accountId,
    });
    setCambio(target.paidAccountAmount ? { by: "AMOUNT", accountAmount: target.paidAccountAmount, fxRate: null } : EMPTY_EXCHANGE);
  }, [target, form]);

  const submit = async () => {
    if (!target) return;
    const values = await form.validateFields();
    setSaving(true);
    try {
      const credit = await payInstallment(target.id, {
        paidDate: values.paidDate.format("YYYY-MM-DD"),
        paidAmount: values.paidAmount,
        accountId: values.accountId,
        ...(crosses ? exchangePayload(cambio) : {}),
      });
      message.success(editing ? "Pago actualizado" : `Cuota de ${target.creditName} pagada`);
      onDone(credit);
      onClose();
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo guardar el pago"));
    } finally {
      setSaving(false);
    }
  };

  // La cuenta del crédito sale aunque esté archivada, para no perder el dato.
  const options = accounts.map((a) => ({ value: a.id, label: a.currency === currency ? a.name : `${a.name} (${a.currency})` }));
  if (target && !accounts.some((a) => a.id === target.accountId)) options.unshift({ value: target.accountId, label: "Cuenta del crédito" });

  return (
    <Modal
      open={Boolean(target)}
      title={editing ? "Cambiar el pago" : "Marcar la cuota pagada"}
      okText={editing ? "Guardar" : "Marcar pagada"}
      cancelText="Cancelar"
      confirmLoading={saving}
      okButtonProps={{ disabled: crosses && !exchangeReady(cambio) }}
      onOk={() => void submit()}
      onCancel={onClose}
      destroyOnHidden
    >
      {target && (
        <p className="ff-hint" style={{ marginBottom: 14 }}>
          {target.creditName}: cuota de {formatMoneyIn(target.amount, currency)} que vence el {longDate(target.dueDate)}.
        </p>
      )}
      <CurrencyProvider value={currency}>
      <Form
        form={form}
        layout="vertical"
        requiredMark={false}
        onValuesChange={(changed: Partial<Values>) => {
          // Otra cuenta en otra moneda: lo que salió se vuelve a escribir.
          if (changed.accountId && accounts.find((a) => a.id === changed.accountId)?.currency !== accountCurrency) setCambio(EMPTY_EXCHANGE);
        }}
      >
        <Form.Item name="paidDate" label="Día en que pagaste" rules={[{ required: true, message: "Elige el día" }]}>
          <DatePicker
            style={{ width: "100%" }}
            format="D MMM YYYY"
            allowClear={false}
            disabledDate={(d) => d.isAfter(dayjs().add(1, "day"), "day")}
          />
        </Form.Item>
        <Form.Item
          name="paidAmount"
          label="Lo que pagaste"
          extra="Si pagaste más o menos que la cuota, pon el valor real."
          rules={[{ required: true, message: "Escribe el valor" }]}
        >
          <MoneyInput cents={target?.cents} />
        </Form.Item>
        <Form.Item name="accountId" label="Salió de la cuenta" rules={[{ required: true, message: "Elige la cuenta" }]}>
          <Select options={options} />
        </Form.Item>
        {crosses && (
          <ExchangeFields
            creditCurrency={currency}
            accountCurrency={accountCurrency}
            accountName={account?.name ?? "la cuenta"}
            value={cambio}
            onChange={setCambio}
            date={(paidDate ?? dayjs()).format("YYYY-MM-DD")}
            amount={paidAmount}
            idPrefix="pay-inst-fx"
          />
        )}
      </Form>
      </CurrencyProvider>
    </Modal>
  );
}
