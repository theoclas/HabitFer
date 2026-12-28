import type { ReactNode } from "react";
import { keepMoneyTogether } from "../../money";
import { beforeAfterRows, CONCEPT_LABELS, rowDifference, rowsToShow, rowValue, STATUS_INFO } from "../../reconcile";
import type { CorrectionView, ReconcileCause, ReconcileRow, ReconcileStatus } from "../../types";

/** Las piezas de «Conciliar con el banco» que comparten la hoja y el historial. */

export function ReconcileChip({ status }: { status: ReconcileStatus }) {
  const s = STATUS_INFO[status];
  return <span className={`ff-chip ff-chip--${s.tone}`}>{s.label}</span>;
}

/** Concepto | FerFinance | Banco | Diferencia. En el teléfono cada concepto es un bloque. */
export function ReconcileTable({ rows, currency }: { rows: ReconcileRow[]; currency: string }) {
  return (
    <table className="ff-recon__table" role="table">
      <caption className="ff-sr">Lo que dice FerFinance frente a lo que dice el banco. La diferencia es banco menos FerFinance.</caption>
      <thead role="rowgroup">
        <tr role="row">
          <th scope="col" role="columnheader">
            Concepto
          </th>
          <th scope="col" role="columnheader">
            FerFinance
          </th>
          <th scope="col" role="columnheader">
            Banco
          </th>
          <th scope="col" role="columnheader">
            Diferencia
          </th>
        </tr>
      </thead>
      <tbody role="rowgroup">
        {rowsToShow(rows).map((r) => (
          <tr key={r.concept} role="row" className={`${r.concept === "TOTAL" ? "is-total" : ""}${r.matches === false ? " is-off" : ""}`}>
            <th scope="row" role="rowheader">
              {CONCEPT_LABELS[r.concept]}
            </th>
            <td role="cell" data-label="FerFinance">
              {rowValue(r, r.ours, currency)}
            </td>
            <td role="cell" data-label="Banco">
              {rowValue(r, r.bank, currency)}
              {r.derived && <span className="ff-compare__sub">sale del total</span>}
            </td>
            <td role="cell" data-label="Diferencia" className="ff-recon__diff">
              {r.matches === null ? "—" : rowDifference(r, currency)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const CERTAINTY: Record<ReconcileCause["certainty"], string> = {
  EXACT: "Da exacto",
  LIKELY: "Lo más probable",
  CHECK: "Por revisar",
};

/** De dónde sale cada diferencia. */
export function CauseList({ causes, action }: { causes: ReconcileCause[]; action?: (c: ReconcileCause) => ReactNode }) {
  if (!causes.length) return null;
  return (
    <ul className="ff-recon__causes">
      {causes.map((c, k) => (
        <li key={`${c.code}-${k}`} className={c.harmless ? "is-harmless" : undefined}>
          <span className="ff-recon__cause-head">
            <strong>{c.title}</strong>
            <span className={`ff-chip${c.harmless ? " ff-chip--ok" : c.certainty === "CHECK" ? " ff-chip--gold" : ""}`}>{c.harmless ? "Es normal" : CERTAINTY[c.certainty]}</span>
          </span>
          <p>{keepMoneyTogether(c.text)}</p>
          {action?.(c)}
        </li>
      ))}
    </ul>
  );
}

/** El crédito antes y después de la corrección, con lo que cambia resaltado. */
export function BeforeAfterTable({ before, after, currency }: { before: CorrectionView; after: CorrectionView; currency: string }) {
  return (
    <table className="ff-compare__table ff-recon__ba">
      <caption className="ff-sr">El crédito antes y después de la corrección</caption>
      <thead>
        <tr>
          <th scope="col">
            <span className="ff-sr">Dato</span>
          </th>
          <th scope="col">Antes</th>
          <th scope="col">Después</th>
        </tr>
      </thead>
      <tbody>
        {beforeAfterRows(before, after, currency).map((r) => (
          <tr key={r.key} className={`${r.strong ? "is-main" : ""}${r.changed ? " is-changed" : ""}`}>
            <th scope="row">{r.label}</th>
            <td>{r.before}</td>
            <td>
              {r.after}
              {r.changed && <span className="ff-sr"> (cambia)</span>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
