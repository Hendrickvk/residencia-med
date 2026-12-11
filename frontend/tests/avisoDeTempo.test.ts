import assert from "node:assert/strict";
import { test } from "node:test";

import { avisoDaFaixa, avisoUrgente, faixaDoTempo } from "../src/pages/simulado/avisoDeTempo.ts";

test("as faixas seguem as cores do cronômetro", () => {
  assert.equal(faixaDoTempo(3600), "normal");
  assert.equal(faixaDoTempo(600), "normal");
  assert.equal(faixaDoTempo(599), "dez");
  assert.equal(faixaDoTempo(60), "dez");
  assert.equal(faixaDoTempo(59), "ultimo");
  assert.equal(faixaDoTempo(1), "ultimo");
  assert.equal(faixaDoTempo(0), "fim");
  assert.equal(faixaDoTempo(-5), "fim");
});

test("avisa só quando a faixa aperta", () => {
  assert.equal(avisoDaFaixa("normal", "normal"), null);
  assert.match(avisoDaFaixa("normal", "dez") ?? "", /10 minutos/);
  assert.equal(avisoDaFaixa("dez", "dez"), null);
  assert.match(avisoDaFaixa("dez", "ultimo") ?? "", /1 minuto/);
  assert.match(avisoDaFaixa("ultimo", "fim") ?? "", /acabou/);
  // O relógio do aparelho acertou para trás: nada a dizer.
  assert.equal(avisoDaFaixa("ultimo", "dez"), null);
});

test("ao abrir a prova, avisa a faixa em que ela já está", () => {
  assert.equal(avisoDaFaixa(null, "normal"), null);
  assert.match(avisoDaFaixa(null, "dez") ?? "", /10 minutos/);
  assert.match(avisoDaFaixa(null, "ultimo") ?? "", /1 minuto/);
});

test("só o último minuto e o fim interrompem", () => {
  assert.equal(avisoUrgente("dez"), false);
  assert.equal(avisoUrgente("ultimo"), true);
  assert.equal(avisoUrgente("fim"), true);
});
