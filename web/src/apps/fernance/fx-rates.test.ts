import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { dollarOrigin, dollarUpdateText, exchangeGuide, referenceOn } from "./fx-rates.ts";
import { formatMoneyShort, unitWord } from "./money.ts";

const rate = (date: string, value: number, source: "MANUAL" | "TRM" | "BUDGET" = "TRM", currency = "USD") => ({ currency, date, rate: value, source });

describe("referenceOn: la tasa que regía un día", () => {
  const rates = [rate("2027-02-01", 4200), rate("2027-01-10", 4000), rate("2027-01-20", 4100, "MANUAL"), rate("2027-01-25", 5000, "BUDGET"), rate("2027-01-05", 4500, "TRM", "EUR")];
  it("la última hasta ese día, sin la de presupuesto ni la de otra moneda", () => {
    assert.equal(referenceOn(rates, "USD", "2027-01-31")?.rate, 4100);
    assert.equal(referenceOn(rates, "USD", "2027-01-20")?.rate, 4100);
    assert.equal(referenceOn(rates, "USD", "2027-03-01")?.rate, 4200);
    assert.equal(referenceOn(rates, "EUR", "2027-03-01")?.rate, 4500);
  });
  it("si todas son de después, la más cercana; sin ninguna, null", () => {
    assert.equal(referenceOn(rates, "USD", "2026-12-01")?.rate, 4000);
    assert.equal(referenceOn([], "USD", "2027-01-01"), null);
    assert.equal(referenceOn([rate("2027-01-01", 4100, "BUDGET")], "USD", "2027-01-01"), null);
  });
  it("el mismo día gana la escrita a mano (igual que la API)", () => {
    const same = [rate("2027-01-10", 4050, "MANUAL"), rate("2027-01-10", 4000)];
    assert.equal(referenceOn(same, "USD", "2027-01-10")?.rate, 4050);
    assert.equal(referenceOn([...same].reverse(), "USD", "2027-01-10")?.rate, 4050);
  });
});

describe("actualizar el dólar con un clic", () => {
  it("el mismo día manda la última guardada, sea la escrita o la TRM", () => {
    const manual = { ...rate("2027-01-10", 4050, "MANUAL"), updatedAt: "2027-01-10T14:00:00.000Z" };
    const trm = { ...rate("2027-01-10", 4000), updatedAt: "2027-01-10T15:00:00.000Z" };
    assert.equal(referenceOn([manual, trm], "USD", "2027-01-10")?.rate, 4000);
    assert.equal(referenceOn([trm, { ...manual, updatedAt: "2027-01-10T16:00:00.000Z" }], "USD", "2027-01-10")?.rate, 4050);
  });
  it("dice de dónde sale y de cuándo es", () => {
    assert.equal(dollarOrigin({ date: "2027-01-10", source: "TRM" }, "2027-01-10"), "TRM oficial de hoy");
    assert.match(dollarOrigin({ date: "2027-01-09", source: "MANUAL" }, "2027-01-10"), /^Escrita por ti del 9 de enero/);
  });
  it("dice el valor nuevo y el de antes, o que ya estaba al día", () => {
    const text = (previous: number | null) => dollarUpdateText({ rate: 4000.5, date: "2027-01-10", previous: previous === null ? null : { rate: previous, date: "2027-01-09", source: "TRM" } });
    assert.match(text(4050), /^Dólar actualizado: .*4\.000,50 \(antes .*4\.050/);
    assert.match(text(4000.5), /^El dólar ya estaba al día/);
    assert.match(text(null), /^Dólar guardado/);
  });
});

describe("exchangeGuide: a cuánto sale el cambio mientras se escribe", () => {
  it("deuda en dólares pagada en pesos: con lo que salió y con la tasa", () => {
    assert.deepEqual(exchangeGuide({ amount: 50, creditCurrency: "USD", accountCurrency: "COP", accountAmount: 205_000, reference: 4000 }), { rate: 4100, out: 205_000, far: false });
    assert.deepEqual(exchangeGuide({ amount: 50, creditCurrency: "USD", accountCurrency: "COP", rate: 4100 }), { rate: 4100, out: 205_000, far: false });
  });
  it("deuda en pesos pagada desde una cuenta en dólares", () => {
    assert.deepEqual(exchangeGuide({ amount: 410_000, creditCurrency: "COP", accountCurrency: "USD", accountAmount: 100 }), { rate: 4100, out: 100, far: false });
    assert.deepEqual(exchangeGuide({ amount: 410_000, creditCurrency: "COP", accountCurrency: "USD", rate: 4100 }), { rate: 4100, out: 100, far: false });
  });
  it("un cero de más se nota", () => {
    assert.equal(exchangeGuide({ amount: 50, creditCurrency: "USD", accountCurrency: "COP", accountAmount: 2_050_000, reference: 4000 })?.far, true);
  });
  it("misma moneda, sin pesos o sin datos: nada", () => {
    assert.equal(exchangeGuide({ amount: 50, creditCurrency: "USD", accountCurrency: "USD", accountAmount: 50 }), null);
    assert.equal(exchangeGuide({ amount: 50, creditCurrency: "USD", accountCurrency: "EUR", accountAmount: 45 }), null);
    assert.equal(exchangeGuide({ amount: 50, creditCurrency: "USD", accountCurrency: "COP" }), null);
    assert.equal(exchangeGuide({ amount: null, creditCurrency: "USD", accountCurrency: "COP", rate: 4100 }), null);
  });
});

describe("el eje y las palabras de cada moneda", () => {
  it("en dólares no dice pesos ni pierde los valores chicos", () => {
    assert.equal(formatMoneyShort(1250, "USD"), "1,3 mil USD");
    assert.equal(formatMoneyShort(80, "USD"), "80 USD");
    assert.equal(formatMoneyShort(850_000, "COP"), "$ 850 mil");
    assert.equal(unitWord("USD"), "dólar");
    assert.equal(unitWord("EUR"), "euro");
  });
});
