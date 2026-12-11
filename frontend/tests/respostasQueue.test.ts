// A fila que a Revisão e os Baralhos passaram a usar (12/12): nota segurada, cancelada,
// recusada e retomada de outra aba. Sem dependência nova: `fetch` e `localStorage` falsos.
import assert from "node:assert/strict";
import { register } from "node:module";
import { after, beforeEach, test } from "node:test";

// O código do app importa sem extensão ("./api"), como o Vite aceita; o Node não.
register(
  "data:text/javascript," +
    encodeURIComponent(
      "export async function resolve(s, c, n) { try { return await n(s, c); } catch (e) {" +
        " if (s.startsWith('.') && !s.endsWith('.ts')) return n(s + '.ts', c); throw e; } }",
    ),
);

const armazenado = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => armazenado.get(k) ?? null,
    setItem: (k: string, v: string) => void armazenado.set(k, v),
    removeItem: (k: string) => void armazenado.delete(k),
  },
  window: { addEventListener() {}, removeEventListener() {} },
});

let enviados: { rota: string; corpo: Record<string, unknown> }[] = [];
let status = 200;
globalThis.fetch = (async (url: string, init: RequestInit) => {
  enviados.push({ rota: new URL(url).pathname, corpo: JSON.parse(String(init.body)) });
  return new Response(JSON.stringify(status === 200 ? { ok: true, ganho: null } : { detail: "Questão não encontrada." }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}) as typeof fetch;

const { queryClient } = await import("../src/lib/queryClient.ts");
const fila = await import("../src/lib/respostasQueue.ts");

const CHAVE = "conduta:respostas:1";
const guardados = () => JSON.parse(armazenado.get(CHAVE) ?? "[]");
const esperar = (ms = 20) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  armazenado.clear();
  enviados = [];
  status = 200;
  queryClient.setQueryData(["me"], { id: 1 });
});

test("nota segurada só vai quando é liberada, com o envio e a rota dela", async () => {
  const gravada = fila.enfileirarGravacao("/revisao/7/avaliar", { qualidade: 4 }, { envio: "a", segurarMs: 60_000 });
  await esperar();
  assert.equal(enviados.length, 0);
  assert.equal(guardados()[0].envio, "a");
  fila.liberarGravacao("a");
  assert.deepEqual(await gravada, { ok: true, ganho: null });
  assert.deepEqual(enviados, [{ rota: "/revisao/7/avaliar", corpo: { qualidade: 4, envio: "a" } }]);
  assert.equal(armazenado.has(CHAVE), false);
});

test("cancelar antes de ir tira da fila e do armazenamento; depois de ir, não dá", async () => {
  fila.enfileirarGravacao("/revisao/7/avaliar", { qualidade: 5 }, { envio: "b", segurarMs: 60_000 });
  assert.equal(fila.cancelarGravacao("b"), true);
  await esperar();
  assert.equal(enviados.length, 0);
  assert.equal(armazenado.has(CHAVE), false);

  await fila.enfileirarGravacao("/cartoes/3/avaliar", { qualidade: 1 }, { envio: "c" });
  assert.equal(fila.cancelarGravacao("c"), false);
  assert.equal(enviados.length, 1);
});

test("recusa do servidor rejeita a promessa e não fica guardada", async () => {
  status = 404;
  await assert.rejects(fila.enfileirarGravacao("/cartoes/9/avaliar", { qualidade: 4 }), /não encontrada/);
  assert.equal(armazenado.has(CHAVE), false);
});

test("resposta do Praticar guardada sem rota vai para /respostas", async () => {
  armazenado.set(CHAVE, JSON.stringify([{ envio: "d", payload: { questao_id: 1, alternativa: "A" } }]));
  fila.retomarRespostas();
  await esperar();
  assert.equal(enviados[0].rota, "/respostas");
});

test("ao abrir, nota que outra aba ainda segura espera o prazo dela passar", async () => {
  armazenado.set(
    CHAVE,
    JSON.stringify([{ envio: "e", rota: "/revisao/2/avaliar", payload: {}, seguradoAte: Date.now() + 100 }]),
  );
  fila.retomarRespostas();
  await esperar();
  assert.equal(enviados.length, 0);
  assert.equal(guardados().length, 1);
  await esperar(800);
  assert.equal(enviados.length, 1);
  assert.equal(armazenado.has(CHAVE), false);
});

// O cache do react-query deixa temporizadores de limpeza: sem isto o processo não acaba.
after(() => queryClient.clear());
