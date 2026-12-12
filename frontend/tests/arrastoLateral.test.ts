import assert from "node:assert/strict";
import { test } from "node:test";

import { decidirTroca, eixoDoGesto, posicaoArrastada } from "../src/lib/arrastoLateral.ts";

const SO_FRENTE = { frente: true, tras: false };
const AMBOS = { frente: true, tras: true };

test("toque parado não é gesto; para baixo é rolagem; para o lado é arrasto", () => {
  assert.equal(eixoDoGesto(3, 4), null);
  assert.equal(eixoDoGesto(4, 30), "y");
  assert.equal(eixoDoGesto(-30, 6), "x");
  assert.equal(eixoDoGesto(20, 19), "y", "na diagonal, quem decide é a rolagem");
});

test("para onde dá para ir o cartão acompanha o dedo; para onde não dá, endurece", () => {
  assert.equal(posicaoArrastada(-120, 400, SO_FRENTE), -120);
  const contra = posicaoArrastada(120, 400, SO_FRENTE);
  assert.ok(contra > 0 && contra < 120, `120 px para trás viram ${contra}`);
});

test("solta devagar no começo, volta", () => {
  assert.equal(decidirTroca(-60, 0, 400, AMBOS), null);
});

test("arrastado além de um terço, troca no sentido do arrasto", () => {
  assert.equal(decidirTroca(-160, 0, 400, AMBOS), "frente");
  assert.equal(decidirTroca(160, 0, 400, AMBOS), "tras");
});

test("um peteleco curto no mesmo sentido troca", () => {
  assert.equal(decidirTroca(-30, -900, 400, AMBOS), "frente");
});

test("um peteleco de volta desiste, mesmo depois de arrastar longe", () => {
  assert.equal(decidirTroca(-200, 600, 400, AMBOS), null);
});

test("sentido que não está liberado nunca troca", () => {
  assert.equal(decidirTroca(300, 1200, 400, SO_FRENTE), null);
  assert.equal(decidirTroca(-300, -1200, 400, { frente: false, tras: false }), null);
});
