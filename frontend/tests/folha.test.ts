import assert from "node:assert/strict";
import { test } from "node:test";

import { deveFechar, posicaoArrastada, projetar } from "../src/lib/folha.ts";

test("parada no lugar não projeta nada", () => {
  assert.equal(projetar(0), 0);
  assert.ok(projetar(1000) > 400, "um puxão de 1000 px/s anda bastante");
  assert.equal(projetar(-800), -projetar(800));
});

test("acima do topo a folha endurece; abaixo acompanha o dedo", () => {
  assert.equal(posicaoArrastada(120, 400), 120);
  const acima = posicaoArrastada(-120, 400);
  assert.ok(acima < 0 && acima > -120, `120 px acima viram ${acima}`);
});

test("solta devagar perto do topo, volta", () => {
  assert.equal(deveFechar(40, 0, 400), false);
  assert.equal(deveFechar(150, 50, 400), false);
});

test("arrastada além da metade, fecha", () => {
  assert.equal(deveFechar(260, 0, 400), true);
});

test("um puxão rápido para baixo fecha mesmo curto", () => {
  assert.equal(deveFechar(30, 900, 400), true);
});

test("jogada para cima, fica aberta mesmo funda", () => {
  assert.equal(deveFechar(300, -600, 400), false);
});
