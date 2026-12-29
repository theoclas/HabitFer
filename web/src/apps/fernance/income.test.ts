import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { healthLimitsProblem, coverageText } from "./forecast.ts";
import { autoExtraMovement, autoExtraRecurring } from "./income.ts";

describe("ingresos extraordinarios", () => {
  it("sin tocar la casilla, sigue la regla automática", () => {
    assert.equal(autoExtraRecurring("SEMIMONTHLY", "salario"), false);
    assert.equal(autoExtraRecurring("YEARLY", "salario"), true);
    assert.equal(autoExtraRecurring("ONCE", null), true);
    assert.equal(autoExtraRecurring("MONTHLY", "cesantias"), true);
    assert.equal(autoExtraRecurring("MONTHLY", "reembolsos"), false);
    assert.equal(autoExtraMovement("reembolsos"), true);
    assert.equal(autoExtraMovement("salario"), false);
    assert.equal(autoExtraMovement(undefined), false);
  });
});

describe("salud financiera", () => {
  it("los umbrales nuevos se revisan antes de guardar", () => {
    assert.equal(healthLimitsProblem({ effort: 50, free: 10, coverage: 3 }), null);
    assert.equal(healthLimitsProblem({ effort: 50, free: 0, coverage: 0 }), null);
    assert.match(healthLimitsProblem({ effort: 0, free: 10, coverage: 3 }) ?? "", /1 % a 100 %/);
    assert.match(healthLimitsProblem({ effort: 50, free: 101, coverage: 3 }) ?? "", /0 % a 100 %/);
    assert.match(healthLimitsProblem({ effort: 50, free: 10, coverage: 13 }) ?? "", /0 a 12/);
    assert.match(healthLimitsProblem({ effort: null, free: 10, coverage: 3 }) ?? "", /Escribe/);
  });

  it("la cobertura se dice en meses", () => {
    assert.equal(coverageText({ months: "2.5", atLeast: false }), "2,5 meses");
    assert.equal(coverageText({ months: "1.0", atLeast: false }), "1 mes");
    assert.equal(coverageText({ months: "0.0", atLeast: false }), "0 meses");
    assert.equal(coverageText({ months: "12.0", atLeast: true }), "12 meses o más");
    assert.equal(coverageText({ months: null, atLeast: false }), "—");
  });
});
