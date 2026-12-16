import assert from "node:assert/strict";
import { test } from "node:test";

import { lerDetalhe } from "../src/lib/detalhe.ts";
import { contaGratis, formatarPreco, mensalNoAnual, soLivre } from "../src/lib/plano.ts";

test("o detalhe do servidor vira mensagem e código, nos três formatos", () => {
  assert.deepEqual(lerDetalhe("Sessão expirada."), { mensagem: "Sessão expirada.", codigo: null });
  assert.deepEqual(lerDetalhe([{ msg: "campo a" }, { msg: "campo b" }]), { mensagem: "campo a; campo b", codigo: null });
  assert.deepEqual(lerDetalhe({ codigo: "conduta_mais", mensagem: "É do Conduta+." }), {
    mensagem: "É do Conduta+.",
    codigo: "conduta_mais",
  });
  assert.deepEqual(lerDetalhe(undefined), { mensagem: "", codigo: null });
});

test("preço em reais e o mensal do anual", () => {
  assert.equal(formatarPreco(1990).replace(/\s/g, " "), "R$ 19,90");
  assert.equal(mensalNoAnual(14990), 1249);
});

test("conta grátis só com a cobrança ligada e sem acesso", () => {
  const base = {
    cobranca: true,
    assinante: false,
    ate: null,
    origem: null,
    teste_usado: true,
    limites: { casos_por_dia: 20, questoes_simulado: 25, simulados_por_semana: 1 },
    precos: { mensal: 1990, anual: 14990 },
    dias_teste: 7,
  };
  assert.equal(contaGratis(base), true);
  assert.equal(contaGratis({ ...base, assinante: true }), false);
  assert.equal(contaGratis({ ...base, cobranca: false, assinante: true }), false);
  assert.equal(contaGratis(undefined), false);
});

test("o recorte grátis guarda área, banca e quantidade", () => {
  const livre = soLivre({
    area_id: 3,
    especialidade_id: 9,
    subtopico_id: 12,
    tipo_pergunta: "Conduta",
    banca: "INEP",
    ano: 2024,
    apenas_erros: true,
    excluir_respondidas: false,
    apenas_marcadas: true,
    quantidade: 20,
  });
  assert.deepEqual(
    { area_id: livre.area_id, banca: livre.banca, quantidade: livre.quantidade },
    { area_id: 3, banca: "INEP", quantidade: 20 },
  );
  assert.equal(livre.especialidade_id ?? livre.subtopico_id ?? livre.tipo_pergunta ?? livre.ano, undefined);
  assert.equal(livre.apenas_erros || livre.excluir_respondidas || !!livre.apenas_marcadas, false);
});
