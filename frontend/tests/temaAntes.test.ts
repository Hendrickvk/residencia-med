import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// public/tema.js repete a regra de src/lib/theme.ts e as cores do theme.css
// porque roda antes do bundle. Este teste pega quando um lado muda sem o outro.
const raiz = new URL("../", import.meta.url);
const ler = (caminho: string) => readFileSync(new URL(caminho, raiz), "utf8");

const temaJs = ler("public/tema.js");
const themeTs = ler("src/lib/theme.ts");
const themeCss = ler("src/styles/theme.css");

test("tema.js usa a mesma chave do localStorage que theme.ts", () => {
  const chave = themeTs.match(/STORAGE_KEY = "([^"]+)"/)?.[1];
  assert.ok(chave);
  assert.ok(temaJs.includes(`"${chave}"`));
});

test("tema.js pinta a barra com o --ground claro e o escuro do theme.css", () => {
  const grounds = [...themeCss.matchAll(/--ground:\s*(#[0-9a-f]{6})/gi)].map((m) => m[1].toLowerCase());
  assert.equal(grounds.length, 2);
  for (const cor of grounds) assert.ok(temaJs.toLowerCase().includes(`"${cor}"`), cor);
});

test("index.html carrega tema.js como script comum, depois das metas da barra", () => {
  const html = ler("index.html");
  const script = html.indexOf('<script src="/tema.js"></script>');
  assert.ok(script > 0);
  assert.ok(html.lastIndexOf('name="theme-color"') < script);
});
