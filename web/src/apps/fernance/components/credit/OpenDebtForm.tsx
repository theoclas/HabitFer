import { ArrowLeftOutlined, DownOutlined, UpOutlined } from "@ant-design/icons";
import { App, Button, Input, Segmented, Select } from "antd";
import { useState } from "react";
import { todayKey } from "../../../../utils/dates";
import { apiErrorMessage } from "../../../habitfer/format";
import { createOpenCredit } from "../../api";
import { CurrencyProvider } from "../../context/CurrencyContext";
import { useFinanceContext } from "../../context/FinanceContext";
import { generalPayload, type GeneralForm } from "../../credit-form";
import { CURRENCY_WORDS, formatMoneyIn, fullDate, unitWord } from "../../money";
import { monthlyReminder, reminderPayload, type ReminderForm } from "../../open-credit";
import { CURRENCIES, type Credit } from "../../types";
import { MoneyInput } from "../MoneyInput";
import { useReferenceRate } from "../useReferenceRate";
import { Field } from "./Field";
import { GeneralFields, referenceError } from "./GeneralFields";
import { ReminderFields } from "./ReminderFields";

type Props = { onBack: () => void; onClose: () => void; onDone: (credit: Credit) => void };

/** Una deuda «sin fecha fija»: a quién le debes y cuánto. Sin cuotas, sin vencimientos y sin pago obligatorio. */
export function OpenDebtForm({ onBack, onClose, onDone }: Props) {
  const { message } = App.useApp();
  const { accounts, accountId, bumpData } = useFinanceContext();
  const [name, setName] = useState("");
  const [owed, setOwed] = useState<number | null>(null);
  const [account, setAccount] = useState<string | undefined>(
    () => (accounts.find((a) => a.id === accountId) ?? accounts.find((a) => a.isDefault) ?? accounts[0])?.id,
  );
  const [picked, setPicked] = useState<string | null>(null);
  const [baseRate, setBaseRate] = useState<number | null>(null);
  const [planned, setPlanned] = useState<number | null>(null);
  const [reminder, setReminder] = useState<ReminderForm>(() => monthlyReminder(todayKey()));
  const [general, setGeneral] = useState<GeneralForm>({ ownership: "OWN", kind: "PRIVATE_LOAN", lenderType: "PERSON" });
  const [advanced, setAdvanced] = useState(false);
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);

  const accountCurrency = accounts.find((a) => a.id === account)?.currency ?? "COP";
  const currency = picked ?? accountCurrency;
  const foreign = currency !== "COP";
  const reference = useReferenceRate(currency, todayKey());

  const nameError = tried && !name.trim() ? "Escribe a quién le debes." : null;
  const owedError = tried && !owed ? "Escribe cuánto debes." : null;
  const accountError = tried && !account ? (accounts.length ? "Elige la cuenta desde la que pagas." : "Primero crea una cuenta en «Cuentas».") : null;

  const save = async () => {
    setTried(true);
    if (!name.trim() || !owed || !account || referenceError(general.reference)) return;
    setSaving(true);
    try {
      const saved = await createOpenCredit({
        ...generalPayload({ ...general, plannedPayment: planned }),
        ...(reminder.every ? reminderPayload(reminder) : {}),
        mode: "OPEN",
        accountId: account,
        name: name.trim(),
        owed,
        currency,
        ...(foreign && baseRate ? { fxBaseRate: baseRate } : {}),
      });
      message.success("Deuda anotada. Abona lo que quieras, cuando quieras.");
      bumpData();
      onDone(saved);
      onClose();
    } catch (err) {
      message.error(apiErrorMessage(err, "No se pudo guardar la deuda"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <CurrencyProvider value={currency}>
      <div className="ff-wizard__scroll">
        <section className="ff-wizard__form" aria-label="Deuda sin fecha fija">
          <p className="ff-hint">Cuenta en lo que debes, pero no tiene cuotas ni se vence. No mueve plata de tus cuentas: solo la mueven tus abonos.</p>
          <Field id="od-name" label="¿A quién le debes?" error={nameError}>
            <Input id="od-name" maxLength={120} value={name} placeholder="Mi hermano, un amigo…" status={nameError ? "error" : undefined} onChange={(e) => setName(e.target.value)} />
          </Field>
          <div className="ff-grid2">
            <Field id="od-owed" label="¿Cuánto debes hoy?" error={owedError}>
              <MoneyInput id="od-owed" cents value={owed ?? undefined} status={owedError ? "error" : undefined} onChange={(v) => setOwed(v ?? null)} />
            </Field>
            <Field id="od-account" label="Cuenta desde la que pagas" error={accountError}>
              <Select
                id="od-account"
                value={account}
                status={accountError ? "error" : undefined}
                placeholder={accounts.length ? "Elige la cuenta" : "Primero crea una cuenta"}
                onChange={(v: string) => setAccount(v)}
                options={accounts.map((a) => ({ value: a.id, label: a.currency === "COP" ? a.name : `${a.name} (${a.currency})` }))}
              />
            </Field>
          </div>
          <Field id="od-planned" label="Pago sugerido al mes (opcional)" extra="Con él puedo calcular cuándo terminas. Si un mes no lo pagas, no pasa nada.">
            <MoneyInput id="od-planned" cents value={planned ?? undefined} onChange={(v) => setPlanned(v ?? null)} />
          </Field>
          <ReminderFields idPrefix="od-rem" value={reminder} onChange={setReminder} />

          <Button type="link" className="ff-more" icon={advanced ? <UpOutlined /> : <DownOutlined />} aria-expanded={advanced} onClick={() => setAdvanced((a) => !a)}>
            {advanced ? "Menos detalles" : "Más detalles"}
          </Button>
          {advanced && (
            <>
              <div className="ff-field">
                <div className="ff-field__head">
                  <span className="ff-field__label" aria-hidden="true">
                    ¿En qué moneda está la deuda?
                  </span>
                </div>
                <Segmented
                  aria-label="¿En qué moneda está la deuda?"
                  block
                  value={currency}
                  onChange={(v) => setPicked(v as string)}
                  options={CURRENCIES.map((c) => ({ value: c, label: CURRENCY_WORDS[c].replace(/^./, (l) => l.toUpperCase()) }))}
                />
                {currency !== accountCurrency && (
                  <p className="ff-field__extra">La pagas desde una cuenta en {CURRENCY_WORDS[accountCurrency]}: en cada abono escribes cuánto salió.</p>
                )}
              </div>
              {foreign && (
                <Field
                  id="od-fx"
                  label={`Tasa con que la anotas, en pesos por ${unitWord(currency)} (opcional)`}
                  help="trm"
                  extra={
                    reference
                      ? `Si la dejas vacía uso la de referencia: ${formatMoneyIn(reference.rate)}, del ${fullDate(reference.date)}.`
                      : "No hay una tasa guardada: escríbela aquí o toca «Actualizar dólar» en Cuentas › Dólares y euros."
                  }
                >
                  <MoneyInput id="od-fx" cents currency="COP" value={baseRate ?? undefined} onChange={(v) => setBaseRate(v ?? null)} />
                </Field>
              )}
              <GeneralFields value={general} onChange={(patch) => setGeneral((g) => ({ ...g, ...patch }))} idPrefix="od-g" showKind open />
            </>
          )}
        </section>
      </div>
      <footer className="ff-wizard__foot">
        <Button size="large" icon={<ArrowLeftOutlined />} onClick={onBack}>
          Atrás
        </Button>
        <Button size="large" type="primary" loading={saving} onClick={() => void save()}>
          Guardar deuda
        </Button>
      </footer>
    </CurrencyProvider>
  );
}
