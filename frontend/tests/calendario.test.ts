import assert from "node:assert/strict";
import { test } from "node:test";

import { SEMANAS, descreverData, descreverDia, montarGrade } from "../src/lib/calendario.ts";

test("a grade fecha no sábado da semana de hoje e marca o futuro", () => {
  // 2026-12-10 é uma quinta.
  const { celulas, indiceHoje } = montarGrade("2026-12-10", []);
  assert.equal(celulas.length, SEMANAS * 7);
  assert.equal(celulas.at(-1)!.iso, "2026-12-12");
  assert.equal(celulas[0].data.getDay(), 0);
  assert.equal(celulas[indiceHoje].iso, "2026-12-10");
  assert.deepEqual(
    celulas.slice(indiceHoje).map((c) => c.futuro),
    [false, true, true],
  );
});

test("o mês aparece só na primeira semana em que entra", () => {
  const { meses } = montarGrade("2026-12-10", []);
  assert.equal(meses.length, SEMANAS);
  assert.equal(meses[0], "jun");
  assert.equal(meses.filter((m) => m === "dez").length, 1);
  assert.equal(meses.filter(Boolean).length, 7);
});

test("cada dia leva o registro do servidor", () => {
  const { celulas } = montarGrade("2026-12-10", [{ dia: "2026-12-09", xp: 80 }]);
  assert.equal(celulas.find((c) => c.iso === "2026-12-09")!.registro!.xp, 80);
});

test("a descrição do dia usa o que o servidor mandou", () => {
  assert.equal(descreverDia(undefined), "Sem estudo");
  assert.equal(descreverDia({ dia: "x", xp: 40 }), "40 XP");
  assert.equal(
    descreverDia({ dia: "x", xp: 120, casos: 3, acertos: 1, cartoes: 12, meta: true }),
    "120 XP · 3 casos, 1 certo · 12 cartões · meta da revisão cumprida",
  );
  assert.equal(descreverData(new Date("2026-12-10T12:00:00"), "2026-12-10"), "Hoje");
  assert.equal(descreverData(new Date("2026-12-09T12:00:00"), "2026-12-10"), "Ontem");
});
