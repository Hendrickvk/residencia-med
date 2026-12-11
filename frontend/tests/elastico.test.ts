import assert from "node:assert/strict";
import { test } from "node:test";

import { bandaElastica, naBorda } from "../src/lib/bandaElastica.ts";

test("a banda começa perto do dedo e endurece", () => {
  assert.equal(bandaElastica(0, 400), 0);
  const pouco = bandaElastica(10, 400);
  assert.ok(pouco > 5 && pouco < 10, `10px de puxão viram ${pouco}`);
  const muito = bandaElastica(400, 400);
  assert.ok(muito < 400 * 0.4, `um puxão do tamanho da faixa anda ${muito}`);
  assert.ok(bandaElastica(10_000, 400) < 400);
});

test("a banda respeita o lado e uma faixa sem largura", () => {
  assert.equal(bandaElastica(-30, 400), -bandaElastica(30, 400));
  assert.equal(bandaElastica(30, 0), 0);
});

test("a borda tem folga de 1px", () => {
  assert.deepEqual(naBorda(0, 800, 400), { inicio: true, fim: false });
  assert.deepEqual(naBorda(399.5, 800, 400), { inicio: false, fim: true });
  assert.deepEqual(naBorda(200, 800, 400), { inicio: false, fim: false });
  assert.deepEqual(naBorda(0, 400, 400), { inicio: true, fim: true });
});
