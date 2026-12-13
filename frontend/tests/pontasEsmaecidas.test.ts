import assert from "node:assert/strict";
import { test } from "node:test";

import { LARGURA_PONTA, medirPontas } from "../src/lib/pontasEsmaecidas.ts";

test("fileira que cabe na caixa não esmaece", () => {
  assert.deepEqual(medirPontas(0, 400, 400), { rola: false, inicio: 0, fim: 0 });
  assert.deepEqual(medirPontas(0, 401, 400), { rola: false, inicio: 0, fim: 0 });
});

test("no começo só a ponta direita esmaece", () => {
  assert.deepEqual(medirPontas(0, 1000, 400), { rola: true, inicio: 0, fim: LARGURA_PONTA });
});

test("no fim só a ponta esquerda esmaece", () => {
  assert.deepEqual(medirPontas(600, 1000, 400), { rola: true, inicio: LARGURA_PONTA, fim: 0 });
});

test("perto das pontas o esmaecido acompanha o que falta rolar", () => {
  assert.deepEqual(medirPontas(10, 1000, 400), { rola: true, inicio: 10, fim: LARGURA_PONTA });
  assert.deepEqual(medirPontas(590, 1000, 400), { rola: true, inicio: LARGURA_PONTA, fim: 10 });
});

test("a banda elástica do iOS não passa do limite", () => {
  assert.deepEqual(medirPontas(-40, 1000, 400), { rola: true, inicio: 0, fim: LARGURA_PONTA });
  assert.deepEqual(medirPontas(650, 1000, 400), { rola: true, inicio: LARGURA_PONTA, fim: 0 });
});
