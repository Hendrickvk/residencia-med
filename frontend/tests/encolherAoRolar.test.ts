import assert from "node:assert/strict";
import { test } from "node:test";

import { aoRolar, estadoInicial, expandir, LIMIAR_ENCOLHER, type EstadoRolagem } from "../src/lib/encolherAoRolar.ts";

const FIM = 2000;

function rolar(posicoes: number[], e: EstadoRolagem = estadoInicial()): EstadoRolagem {
  return posicoes.reduce((s, y) => aoRolar(s, y, FIM), e);
}

test("só encolhe depois de 40px descendo", () => {
  assert.equal(rolar([10, 30, LIMIAR_ENCOLHER - 1]).encolhida, false);
  assert.equal(rolar([10, 30, LIMIAR_ENCOLHER]).encolhida, true);
});

test("os 40px contam desde o começo da descida, não desde o topo", () => {
  // Desce até 300, encolhe, sobe para 200 (volta), desce 30: ainda inteira.
  const e = rolar([100, 300, 200, 230]);
  assert.equal(e.encolhida, false);
  assert.equal(aoRolar(e, 241, FIM).encolhida, true);
});

test("qualquer subida traz a pílula de volta", () => {
  const e = rolar([100, 400]);
  assert.equal(e.encolhida, true);
  assert.equal(aoRolar(e, 398, FIM).encolhida, false);
});

test("tremida de subpixel não conta como subida", () => {
  const e = rolar([100, 400]);
  assert.equal(aoRolar(e, 399.7, FIM).encolhida, true);
});

test("no topo e no fim da página ela fica inteira", () => {
  const e = rolar([100, 400]);
  assert.equal(aoRolar(e, 0, FIM).encolhida, false);
  assert.equal(aoRolar(e, -30, FIM).encolhida, false);
  assert.equal(aoRolar(e, FIM, FIM).encolhida, false);
  assert.equal(aoRolar(e, FIM + 40, FIM).encolhida, false);
});

test("página curta demais nunca encolhe", () => {
  let e = estadoInicial();
  for (const y of [5, 15, 25, 30]) e = aoRolar(e, y, 34);
  assert.equal(e.encolhida, false);
});

test("o toque abre e a próxima descida recomeça a contar", () => {
  const aberta = expandir(rolar([100, 400]));
  assert.equal(aberta.encolhida, false);
  assert.equal(aoRolar(aberta, 430, FIM).encolhida, false);
  assert.equal(aoRolar(aoRolar(aberta, 430, FIM), 440, FIM).encolhida, true);
});
