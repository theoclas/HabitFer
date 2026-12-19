import assert from "node:assert/strict";
import { test } from "node:test";
import {
  axisLabel,
  bucketTitle,
  datesText,
  flowScale,
  isWholeMonth,
  labelEvery,
  lineScale,
  glueMoney,
  moneyText,
  niceStep,
  pctText,
  per100Text,
  ribbonPath,
  shortMoneyText,
  showsLabel,
  signedMoneyText,
  signedShortMoneyText,
  splitShortUnit,
  spanLabel,
  spreadLabels,
  stackNodes,
} from "./balance.ts";
import type { BalanceBucket } from "./types";

const bucket = (key: string, from: string, to: string): BalanceBucket => ({
  key,
  from,
  to,
  income: 0,
  outflow: 0,
  groups: { fixed: 0, capital: 0, costs: 0, unsplit: 0, daily: 0 },
  transfers: 0,
  adjustments: 0,
  count: 0,
  projectedIncome: 0,
  projectedOutflow: 0,
  projectedGroups: { fixed: 0, capital: 0, costs: 0, unsplit: 0, daily: 0 },
  projectedCount: 0,
  balance: null,
  projectedBalance: null,
});

test("textos de fechas: periodos, tramos y días en que llegó la plata", () => {
  assert.equal(spanLabel("2026-12-01", "2026-12-19"), "Del 1 al 19 de diciembre");
  assert.equal(spanLabel("2026-11-28", "2026-12-04"), "Del 28 de noviembre al 4 de diciembre");
  assert.equal(spanLabel("2026-12-28", "2027-01-03"), "Del 28 de diciembre de 2026 al 3 de enero de 2027");
  assert.equal(spanLabel("2026-12-19", "2026-12-19"), "El 19 de diciembre");
  assert.equal(isWholeMonth("2026-12-01", "2026-12-31"), true);
  assert.equal(isWholeMonth("2027-02-01", "2027-02-28"), true);
  assert.equal(isWholeMonth("2026-12-01", "2026-12-30"), false);

  const day = bucket("2026-12-19", "2026-12-19", "2026-12-19");
  assert.equal(axisLabel(day, "day"), "19");
  assert.equal(bucketTitle(day, "day", 2026), "Sábado 19 de diciembre");
  assert.equal(bucketTitle(day, "day", 2027), "Sábado 19 de diciembre de 2026");
  const week = bucket("2026-12-14", "2026-12-14", "2026-12-20");
  assert.equal(axisLabel(week, "week"), "14 dic");
  assert.equal(bucketTitle(week, "week"), "Semana del 14 al 20 de diciembre");
  const month = bucket("2026-12", "2026-12-01", "2026-12-31");
  assert.equal(axisLabel(month, "month"), "dic");
  assert.equal(bucketTitle(month, "month"), "Diciembre de 2026");

  assert.equal(datesText(["2026-12-15"]), "el 15");
  assert.equal(datesText(["2026-12-05", "2026-12-18"]), "el 5 y el 18");
  assert.equal(datesText(["2026-12-05", "2026-12-12", "2026-12-18"]), "el 5, el 12 y el 18");
  assert.equal(datesText(["2026-12-02", "2026-12-09", "2026-12-16", "2026-12-28"]), "4 veces, del 2 al 28");
  assert.equal(datesText(["2026-11-30", "2026-12-15"]), "el 30 nov y el 15 dic");
});

test("escala de las barras: un solo eje, con pasos redondos arriba y abajo", () => {
  assert.equal(niceStep(4_000_000, 4), 1_000_000);
  assert.equal(niceStep(9_000_000, 4), 2_500_000);
  assert.equal(niceStep(0), 1);
  const s = flowScale(2_600_000, 1_135_000);
  assert.equal(s.step, 1_000_000);
  assert.equal(s.top, 3_000_000);
  assert.equal(s.bottom, 2_000_000);
  assert.deepEqual(s.ticks, [3_000_000, 2_000_000, 1_000_000, 0, -1_000_000, -2_000_000]);
  // Solo salidas: el 0 arriba.
  assert.deepEqual(flowScale(0, 300_000).ticks.slice(0, 2), [0, -100_000]);
  // Justo en un paso redondo, no agrega uno de más.
  assert.equal(flowScale(2_000_000, 0).top, 2_000_000);
});

test("escala de la línea del saldo (también si es plana o negativa)", () => {
  const s = lineScale([900_000, -1_135_000, 2_275_000, 4_065_000]);
  assert.equal(s.lo, -2_000_000);
  assert.equal(s.hi, 6_000_000);
  assert.deepEqual(s.ticks, [-2_000_000, 0, 2_000_000, 4_000_000, 6_000_000]);
  const flat = lineScale([48_488_000, 48_488_000]);
  assert.ok(flat.lo < 48_488_000 && flat.hi > 48_488_000);
  assert.deepEqual(lineScale([]), { lo: 0, hi: 1, ticks: [0, 1] });
});

test("etiquetas del eje que no se tocan", () => {
  assert.equal(labelEvery(31, 1000), 1);
  assert.equal(labelEvery(31, 450), 2);
  assert.equal(labelEvery(31, 300), 5);
  assert.equal(labelEvery(31, 230), 5);
  const days = Array.from({ length: 31 }, (_, i) => {
    const key = `2026-12-${String(i + 1).padStart(2, "0")}`;
    return bucket(key, key, key);
  });
  const shown = days.filter((b, i) => showsLabel(i, 5, "day", b)).map((b) => axisLabel(b, "day"));
  assert.deepEqual(shown, ["1", "5", "10", "15", "20", "25", "30"]);
  assert.deepEqual(
    days.filter((b, i) => showsLabel(i, 2, "day", b)).map((b) => axisLabel(b, "day")).slice(0, 3),
    ["2", "4", "6"],
  );
});

test("plata y porcentajes como se leen en Colombia", () => {
  // Entre la moneda y la cifra va un espacio que no parte el renglón (\u00a0).
  assert.equal(moneyText(1_500_000, "COP"), "$\u00a01.500.000");
  assert.equal(moneyText(-1_135_000, "COP"), "−$\u00a01.135.000");
  assert.equal(moneyText(-0.2, "COP"), "$\u00a00");
  assert.equal(moneyText(1234.5, "USD"), "USD\u00a01.234,50");
  assert.equal(signedMoneyText(540_000, "COP"), "+$\u00a0540.000");
  assert.equal(signedMoneyText(-164_880.89, "COP"), "−$\u00a0164.881");
  assert.equal(signedMoneyText(0.3, "COP"), "$\u00a00");
  assert.equal(
    glueMoney("Faltan $ 785.500 y entran USD 3.000 (13,4 % del mes)."),
    "Faltan $\u00a0785.500 y entran USD\u00a03.000 (13,4\u00a0% del mes).",
  );
  assert.equal(pctText(35.4), "35,4\u00a0%");
  assert.equal(pctText(80), "80\u00a0%");
  assert.equal(per100Text(28.2), "$ 28");
  assert.equal(per100Text(0.3), "menos de $ 1");
  // Cortos, para los ejes y el teléfono.
  assert.equal(shortMoneyText(1_250_000, "COP"), "$ 1,3 M");
  assert.equal(shortMoneyText(-300_000, "COP"), "−$ 300 mil");
  assert.equal(shortMoneyText(3_000, "USD"), "USD 3 mil");
  assert.equal(signedShortMoneyText(540_000, "COP"), "+$ 540 mil");
  assert.equal(signedShortMoneyText(-1_500_000, "COP"), "−$ 1,5 M");
  assert.equal(signedShortMoneyText(0.3, "COP"), "$ 0");
  assert.deepEqual(splitShortUnit("−$ 200 mil"), ["−$ 200", "mil"]);
  assert.deepEqual(splitShortUnit("+$ 1,8 M"), ["+$ 1,8", "M"]);
  assert.deepEqual(splitShortUnit("$ 850"), ["$ 850", ""]);
});

test("el mapa: nodos apilados, etiquetas separadas y cintas", () => {
  const nodes = stackNodes([{ value: 100 }, { value: 50 }, { value: 0.1 }], 1, 200, 10, 2);
  assert.deepEqual(
    nodes.map((n) => [n.y, n.h]),
    [
      [14, 100],
      [124, 50],
      [184, 2],
    ],
  );
  assert.deepEqual(spreadLabels([10, 12, 40], 20, 0, 100), [10, 30, 50]);
  assert.deepEqual(spreadLabels([80, 90, 95], 20, 0, 100), [60, 80, 100]);
  assert.equal(ribbonPath(0, 0, 10, 100, 20, 30), "M0 0 C50 0 50 20 100 20 L100 30 C50 30 50 10 0 10 Z");
});
