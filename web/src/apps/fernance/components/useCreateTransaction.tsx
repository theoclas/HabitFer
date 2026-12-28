import { App } from "antd";
import { useCallback, useRef } from "react";
import { conflictOf, createTransaction } from "../api";
import { keyFor } from "../credit-payments";
import type { CreatedMovement, TransactionPayload } from "../types";

/**
 * Anotar un movimiento una sola vez. Si se envía lo mismo otra vez (doble toque, reintento porque se cayó la señal) va
 * con la misma clave y la API no lo repite. Si parece un pago que ya está registrado, pregunta antes de guardarlo.
 * Devuelve null si la persona decide no anotarlo.
 */
export function useCreateTransaction() {
  const { modal } = App.useApp();
  const last = useRef<{ body: string; key: string } | null>(null);

  return useCallback(
    async (payload: TransactionPayload): Promise<CreatedMovement | null> => {
      last.current = keyFor(last.current, payload);
      const body = { ...payload, idempotencyKey: last.current.key };
      let item: CreatedMovement;
      try {
        item = await createTransaction(body);
      } catch (err) {
        const conflict = conflictOf(err, "LOOKS_REPEATED");
        if (!conflict) throw err;
        const other = await new Promise<boolean>((resolve) => {
          modal.confirm({
            title: "Parece que ya lo registraste",
            content: conflict.message,
            okText: "Es otro, anotarlo",
            cancelText: "No anotarlo",
            onOk: () => resolve(true),
            onCancel: () => resolve(false),
          });
        });
        if (!other) return null;
        item = await createTransaction({ ...body, confirmDuplicate: true });
      }
      // Guardado: si después se anota otro igual, es otro de verdad.
      last.current = null;
      return item;
    },
    [modal],
  );
}
