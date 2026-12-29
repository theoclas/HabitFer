import { InputNumber, type InputNumberProps } from "antd";
import { useCurrency } from "../context/CurrencyContext";
import { formatThousands, formatThousandsCents, parseMoneyCents, parseMoneyInput } from "../money";

const MAX = 999_999_999_999;

type Props = Omit<InputNumberProps<number>, "formatter" | "parser" | "precision"> & {
  /** Acepta centavos («6.426.566,62»): para los valores de un crédito con tasa. */
  cents?: boolean;
  /** Acepta cero (por ejemplo, intereses ya causados en $ 0). */
  allowZero?: boolean;
  /** La moneda del valor. Sin esto, la del crédito que se mira (o pesos). En dólares y euros siempre hay centavos. */
  currency?: string;
};

/**
 * Campo de plata, en pesos si no se dice otra moneda: muestra 1.500.000 y guarda exactamente lo que se ve. Antes el formato con puntos no
 * tenía su lector y, al editar, se guardaba el valor viejo sin avisar. Con `cents`, la coma separa los centavos.
 */
export function MoneyInput({ cents = false, allowZero = false, currency, ...props }: Props) {
  const around = useCurrency();
  const cur = currency ?? around;
  const foreign = cur !== "COP";
  if (cents || foreign) {
    return (
      <InputNumber<number>
        key="cents"
        min={allowZero ? 0 : 0.01}
        max={MAX}
        step={foreign ? 10 : 1000}
        prefix={foreign ? cur : "$"}
        inputMode="decimal"
        style={{ width: "100%" }}
        {...props}
        precision={2}
        // Mientras se escribe se deja el texto tal cual (si no, la coma de los centavos se perdería).
        formatter={(value, info) => (info.userTyping ? info.input : formatThousandsCents(value))}
        parser={(text) => {
          const n = parseMoneyCents(text);
          return (n === null ? "" : n) as unknown as number;
        }}
      />
    );
  }
  return (
    <InputNumber<number>
      key="pesos"
      min={allowZero ? 0 : 1}
      max={MAX}
      step={1000}
      prefix="$"
      inputMode="numeric"
      style={{ width: "100%" }}
      {...props}
      precision={0}
      formatter={(value) => formatThousands(value)}
      // Vacío = sin valor (no cero), para que el campo obligatorio avise.
      parser={(text) => {
        const n = parseMoneyInput(text);
        return (n === null ? "" : n) as unknown as number;
      }}
    />
  );
}
