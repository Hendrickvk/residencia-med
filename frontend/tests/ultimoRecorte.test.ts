// Sem dependência nova: `node --test` lê o TypeScript direto (npm test).
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

const armazenado = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => armazenado.get(k) ?? null,
    setItem: (k: string, v: string) => void armazenado.set(k, v),
    removeItem: (k: string) => void armazenado.delete(k),
  },
});

const { guardarUltimoRecorte, lerUltimoRecorte } = await import("../src/lib/ultimoRecorte.ts");

const filtros = { area_id: 3, especialidade_id: 12, apenas_erros: true, excluir_respondidas: false, quantidade: 30 };

beforeEach(() => armazenado.clear());

test("devolve o recorte guardado para a mesma conta", () => {
  guardarUltimoRecorte("a@teste.local", filtros);
  assert.deepEqual(lerUltimoRecorte("a@teste.local"), filtros);
});

test("outra conta no mesmo navegador não vê o recorte", () => {
  guardarUltimoRecorte("a@teste.local", filtros);
  assert.equal(lerUltimoRecorte("b@teste.local"), null);
});

test("só as marcadas não fica guardado: é atalho do perfil", () => {
  guardarUltimoRecorte("a@teste.local", { ...filtros, apenas_marcadas: true });
  assert.equal(lerUltimoRecorte("a@teste.local")?.apenas_marcadas, undefined);
});

test("guardado estragado não quebra a tela", () => {
  armazenado.set("residencia-med:ultimo-recorte", "{não é json");
  assert.equal(lerUltimoRecorte("a@teste.local"), null);
});
