import { InputNumber, type InputNumberProps } from "antd";
import { parsePercentInput } from "../../money";

type Props = Omit<InputNumberProps<number>, "formatter" | "parser" | "precision" | "suffix"> & { maxDecimals?: number };

/** Un porcentaje con coma decimal («29,25»). Acepta también el punto («29.25»). */
export function PercentInput({ maxDecimals = 6, ...props }: Props) {
  return (
    <InputNumber<number>
      min={0}
      max={1000}
      step={0.01}
      inputMode="decimal"
      suffix="%"
      style={{ width: "100%" }}
      {...props}
      formatter={(value, info) => {
        if (info.userTyping) return info.input;
        if (value === undefined || value === null || String(value) === "") return "";
        const n = Number(value);
        if (!Number.isFinite(n)) return "";
        return String(Math.round(n * 10 ** maxDecimals) / 10 ** maxDecimals).replace(".", ",");
      }}
      parser={(text) => {
        const n = parsePercentInput(text);
        return (n === null ? "" : n) as unknown as number;
      }}
    />
  );
}
