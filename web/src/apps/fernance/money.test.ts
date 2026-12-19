import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addMonthsKey,
  dueLabel,
  formatCop,
  formatCopSigned,
  formatMoney,
  formatMoneyShort,
  formatPercent,
  formatRateInput,
  keepMoneyTogether,
  currencyHasCents,
  formatMoneyIn,
  formatMoneyInSigned,
  formatThousands,
  formatThousandsCents,
  fullDate,
  monthYear,
  shortDate,
  parseMoneyCents,
  parseMoneyInput,
  parsePercentInput,
  previewInstallments,
} from "./money.ts";

test("formatCop: pesos sin centavos y con punto de miles", () => {
  assert.equal(formatCop(1500000), "$ 1.500.000");
  assert.equal(formatCop(333333.33), "$ 333.333");
  assert.equal(formatCopSigned(-300000), "−$ 300.000");
  assert.equal(formatCopSigned(850000), "+$ 850.000");
});

test("formatThousands: lo que se ve en el campo", () => {
  assert.equal(formatThousands(1500900), "1.500.900");
  assert.equal(formatThousands("1500900"), "1.500.900");
  assert.equal(formatThousands(""), "");
  assert.equal(formatThousands(undefined), "");
  assert.equal(formatThousands("007"), "7");
});

test("parseMoneyInput: editar 1.500.000 a 1.500.900 guarda 1.500.900 (la falla de antes)", () => {
  assert.equal(parseMoneyInput("1.500.900"), 1500900);
  // A mitad de edición (borrando un dígito) tampoco se vuelve decimal.
  assert.equal(parseMoneyInput("1.500.90"), 150090);
  assert.equal(parseMoneyInput("1.500.9000"), 15009000);
});

test("parseMoneyInput: formatos que alguien puede pegar", () => {
  assert.equal(parseMoneyInput("1500000"), 1500000);
  assert.equal(parseMoneyInput("$ 1.500.000"), 1500000);
  assert.equal(parseMoneyInput("1.500.000,50"), 1500000);
  assert.equal(parseMoneyInput("1,500,000.00"), 1500000);
  assert.equal(parseMoneyInput("18,5"), 18);
  assert.equal(parseMoneyInput(""), null);
  assert.equal(parseMoneyInput("abc"), null);
  assert.equal(parseMoneyInput(1234.6), 1235);
});

test("addMonthsKey: del 31 al último día del mes, sin saltarse meses", () => {
  assert.equal(addMonthsKey("2026-10-31", 1), "2026-11-30");
  assert.equal(addMonthsKey("2027-01-31", 1), "2027-02-28");
  assert.equal(addMonthsKey("2028-01-31", 1), "2028-02-29");
  assert.equal(addMonthsKey("2026-12-15", 2), "2027-02-15");
});

test("previewInstallments: igual que la API", () => {
  assert.deepEqual(previewInstallments(1000000, 333333, "2026-12-05"), { count: 4, last: 1, lastKey: "2027-03-05" });
  assert.deepEqual(previewInstallments(1200000, 300000, "2026-10-31"), { count: 4, last: 300000, lastKey: "2027-01-31" });
  assert.equal(previewInstallments(100, 200, "2026-01-01"), null);
});

test("dueLabel", () => {
  assert.equal(dueLabel("2026-11-09", "2026-11-09"), "vence hoy");
  assert.equal(dueLabel("2026-11-10", "2026-11-09"), "vence mañana");
  assert.equal(dueLabel("2026-11-14", "2026-11-09"), "en 5 días");
  assert.equal(dueLabel("2026-10-31", "2026-11-09"), "vencida hace 9 días");
});

test("formatMoney: centavos solo si los hay (igual que la API)", () => {
  assert.equal(formatMoney(1500000), "$ 1.500.000");
  assert.equal(formatMoney("6426566.62"), "$ 6.426.566,62");
  assert.equal(formatMoney("299015.00"), "$ 299.015");
  assert.equal(formatMoney(0.5), "$ 0,50");
  assert.equal(formatMoney(-1647.65), "−$ 1.647,65");
  assert.equal(formatMoney(null), "$ 0");
});

test("formatMoney con centavos fijos: para alinear columnas de una tabla", () => {
  assert.equal(formatMoney(28364, true), "$ 28.364,00");
  assert.equal(formatMoney("37144.04", true), "$ 37.144,04");
  assert.equal(formatMoney(0, true), "$ 0,00");
});

test("formatMoneyShort: para el eje", () => {
  assert.equal(formatMoneyShort(6_426_566), "$ 6,4 M");
  assert.equal(formatMoneyShort(10_000_000), "$ 10 M");
  assert.equal(formatMoneyShort(850_000), "$ 850 mil");
  assert.equal(formatMoneyShort(0), "$ 0");
});

test("tasas: como se escribieron y normalizadas", () => {
  assert.equal(formatPercent("0.2925"), "29,25%");
  assert.equal(formatPercent("0.021612", 4), "2,1612%");
  assert.equal(formatRateInput(29.25, "EA"), "29,25% E.A.");
  assert.equal(formatRateInput(2.16, "EM"), "2,16% M.V.");
  assert.equal(formatRateInput(24, "NOMINAL", 4), "24% N.T.V.");
  assert.equal(formatRateInput(24, "NOMINAL", 12, "ANTICIPADA"), "24% N.M.A.");
});

test("fullDate y monthYear: fechas de calendario sin correrse por la zona horaria", () => {
  assert.equal(fullDate("2027-01-13"), "13 de enero de 2027");
  assert.equal(fullDate("2026-12-31"), "31 de diciembre de 2026");
  assert.equal(monthYear("2027-01-13"), "ene 2027");
  assert.equal(shortDate("2027-01-13"), "13 ene 2027");
  assert.equal(shortDate("2026-12-01"), "1 dic 2026");
});

test("parseMoneyCents: centavos a la colombiana", () => {
  assert.equal(parseMoneyCents("1.500.000,50"), 1500000.5);
  assert.equal(parseMoneyCents("1.500.000"), 1500000);
  assert.equal(parseMoneyCents("6.426.566,62"), 6426566.62);
  assert.equal(parseMoneyCents("1,500,000.50"), 1500000.5);
  assert.equal(parseMoneyCents("1.500,"), 1500);
  assert.equal(parseMoneyCents("0,5"), 0.5);
  assert.equal(parseMoneyCents(""), null);
  assert.equal(parseMoneyCents(1647.654), 1647.65);
});

test("formatThousandsCents: lo que se ve en el campo con centavos", () => {
  assert.equal(formatThousandsCents(1500000.5), "1.500.000,50");
  assert.equal(formatThousandsCents("1500000"), "1.500.000");
  assert.equal(formatThousandsCents(""), "");
});

test("parsePercentInput: punto o coma decimal", () => {
  assert.equal(parsePercentInput("29,25"), 29.25);
  assert.equal(parsePercentInput("29.25"), 29.25);
  assert.equal(parsePercentInput("2,1612 %"), 2.1612);
  assert.equal(parsePercentInput("abc"), null);
  assert.equal(parsePercentInput(""), null);
});

test("formatMoneyIn: cada moneda con su forma", () => {
  assert.equal(formatMoneyIn(1500000, "COP"), "$ 1.500.000");
  assert.equal(formatMoneyIn("6426566.62"), "$ 6.426.566,62");
  assert.equal(formatMoneyIn(1234.5, "USD"), "USD 1.234,50");
  assert.equal(formatMoneyIn(80, "EUR"), "EUR 80,00");
  assert.equal(formatMoneyIn(-12.5, "USD"), "−USD 12,50");
  assert.equal(formatMoneyInSigned(12.5, "USD"), "+USD 12,50");
  assert.equal(formatMoneyInSigned(-300000), "−$ 300.000");
  assert.equal(currencyHasCents("USD"), true);
  assert.equal(currencyHasCents("COP"), false);
});

test("keepMoneyTogether: el signo de pesos no se separa de su número", () => {
  assert.equal(keepMoneyTogether("Usas $ 1.500.000 de $ 1.000.000."), "Usas $\u00a01.500.000 de $\u00a01.000.000.");
  assert.equal(keepMoneyTogether("Te quedan $ −20.000"), "Te quedan $\u00a0−20.000");
  // Un «$» suelto o sin número después se deja como está.
  assert.equal(keepMoneyTogether("Precio en $ o en USD"), "Precio en $ o en USD");
});
