import { useEffect, useState } from "react";
import { ApiError, api, esperarOuConexao, recusaDefinitiva } from "./api";
import { registrarGanho } from "./ganhos";
import { queryClient } from "./queryClient";
import type { Ganho, Me, RespostaPayload } from "./types";

/**
 * MIGRACAO.md §2: "POST /respostas é fire-and-forget do ponto de vista da
 * interface: o cliente não espera a resposta para mostrar o feedback.
 * Enfileire as gravações e trate falha com retry silencioso e um aviso
 * discreto se a fila não drenar." O feedback em si nunca depende desta
 * fila — ele já foi mostrado localmente comparando com o gabarito embutido
 * na sessão, antes desta função sequer ser chamada.
 *
 * Até 31/10 a fila vivia só na memória e desistia depois de 6 tentativas: uns minutos
 * sem sinal, ou a aba fechada, e a resposta sumia sem aviso. Agora fica no `localStorage`
 * até o servidor confirmar, por conta (o navegador entra em mais de uma), e só sai antes
 * disso se o servidor recusar de vez. Cada resposta leva um `envio`: se a volta se
 * perdeu com a resposta já gravada, repetir não grava de novo.
 */

const ESPERA_MAXIMA_MS = 30_000;

/**
 * Desde 12/12 a Revisão e os Baralhos usam a mesma fila: a nota passa ao próximo caso na
 * hora, e a gravação vai por trás, com as mesmas tentativas e o mesmo aviso discreto se
 * não drenar. Item guardado antes disso não tem `rota`: é uma resposta do Praticar.
 */
interface ItemFila {
  envio: string;
  rota?: string;
  payload: unknown;
  // Consultas que a gravação muda além do `/me`: contagens do Painel, dos baralhos.
  invalidar?: string[][];
  // Até quando a gravação espera antes de ir. A Revisão segura a última nota um pouco,
  // para "Desfazer" não precisar de uma volta no servidor (desfazer uma avaliação de
  // caso mexeria em XP, meta do dia e histórico). Guardado, para outra aba que abrir
  // nesse meio-tempo não mandar uma nota que ainda pode ser desfeita.
  seguradoAte?: number;
}

const fila: ItemFila[] = [];
let processando = false;
// A gravação que está indo agora: essa já não dá para cancelar.
let emVoo: string | null = null;
const ouvintes = new Set<(pendentes: number) => void>();
// Quem espera o resultado de cada gravação, só nesta aba e só enquanto ela está aberta.
const esperas = new Map<string, { resolve: (valor: unknown) => void; reject: (erro: unknown) => void }>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

const chave = (usuarioId: number) => `conduta:respostas:${usuarioId}`;

function contaAtual() {
  return queryClient.getQueryData<Me>(["me"])?.id;
}

function lerGuardados(usuarioId: number): ItemFila[] {
  try {
    return JSON.parse(localStorage.getItem(chave(usuarioId)) ?? "[]");
  } catch {
    return [];
  }
}

// Sempre relê antes de escrever: outra aba pode ter guardado as dela.
function alterarGuardados(usuarioId: number | undefined, mudar: (itens: ItemFila[]) => ItemFila[]) {
  if (usuarioId === undefined) return;
  try {
    const itens = mudar(lerGuardados(usuarioId));
    if (itens.length) localStorage.setItem(chave(usuarioId), JSON.stringify(itens));
    else localStorage.removeItem(chave(usuarioId));
  } catch {
    // Sem armazenamento (janela privada), segue só na memória.
  }
}

function notificar() {
  ouvintes.forEach((ouvinte) => ouvinte(fila.length));
}

const segurado = (item: ItemFila) => item.seguradoAte !== undefined && item.seguradoAte > Date.now();

async function processar() {
  if (processando) return;
  processando = true;
  const usuarioId = contaAtual();
  // Em ordem: uma nota segurada na frente segura as que vêm depois. Numa sessão isso não
  // acontece (a próxima nota solta a anterior antes de entrar), e assim a ordem do
  // servidor é sempre a da tela.
  while (fila.length > 0 && !segurado(fila[0])) {
    const item = fila[0];
    emVoo = item.envio;
    let tentativas = 0;
    let resultado: unknown;
    let recusa: unknown = null;
    for (;;) {
      try {
        resultado = await api.post<{ ganho?: Ganho | null }>(item.rota ?? "/respostas", {
          ...(item.payload as object),
          envio: item.envio,
        });
        registrarGanho((resultado as { ganho?: Ganho | null } | undefined)?.ganho);
        // Ofensiva/contadores no topbar (`/me`) dependem de respostas
        // recém-gravadas — sem isso ficam presos ao valor de antes da sessão
        // até o staleTime da query expirar por conta própria.
        void queryClient.invalidateQueries({ queryKey: ["me"] });
        item.invalidar?.forEach((queryKey) => void queryClient.invalidateQueries({ queryKey }));
        break;
      } catch (erro) {
        if (recusaDefinitiva(erro)) {
          recusa = erro;
          break;
        }
        // Sessão vencida: repetir não adianta. Fica guardada para quando ela entrar.
        if (erro instanceof ApiError && erro.status === 401) {
          fila.length = 0;
          emVoo = null;
          processando = false;
          notificar();
          return;
        }
        tentativas += 1;
        await esperarOuConexao(Math.min(2 ** tentativas * 500, ESPERA_MAXIMA_MS));
      }
    }
    emVoo = null;
    fila.shift();
    alterarGuardados(usuarioId, (itens) => itens.filter((i) => i.envio !== item.envio));
    notificar();
    const espera = esperas.get(item.envio);
    esperas.delete(item.envio);
    if (recusa) espera?.reject(recusa);
    else espera?.resolve(resultado);
  }
  processando = false;
}

/**
 * Põe uma gravação na fila e devolve a promessa do que o servidor respondeu. Ela só falha
 * se o servidor recusar de vez (cota, caso apagado): erro de rede é tentado de novo sem
 * avisar ninguém. `segurarMs` atrasa o envio, para a nota poder ser desfeita sem ir ao
 * servidor (`cancelarGravacao`); `liberarGravacao` manda antes do prazo.
 */
export function enfileirarGravacao<T>(
  rota: string,
  payload: unknown,
  opcoes: { envio?: string; invalidar?: string[][]; segurarMs?: number } = {},
): Promise<T> {
  const envio = opcoes.envio ?? crypto.randomUUID();
  const item: ItemFila = { envio, rota, payload };
  if (opcoes.invalidar) item.invalidar = opcoes.invalidar;
  if (opcoes.segurarMs) {
    item.seguradoAte = Date.now() + opcoes.segurarMs;
    timers.set(envio, setTimeout(() => liberarGravacao(envio), opcoes.segurarMs));
  }
  const promessa = new Promise<T>((resolve, reject) => {
    esperas.set(envio, { resolve: resolve as (valor: unknown) => void, reject });
  });
  fila.push(item);
  alterarGuardados(contaAtual(), (itens) => [...itens, item]);
  notificar();
  void processar();
  return promessa;
}

export function enfileirarResposta(payload: RespostaPayload, envio: string = crypto.randomUUID()) {
  // Quem responde no Praticar não espera o resultado: o feedback já foi mostrado.
  enfileirarGravacao("/respostas", payload, { envio }).catch(() => {});
}

/** Manda já uma gravação segurada. Sem efeito se ela já foi ou não existe. */
export function liberarGravacao(envio: string) {
  clearTimeout(timers.get(envio));
  timers.delete(envio);
  const item = fila.find((i) => i.envio === envio);
  if (!item || item.seguradoAte === undefined) return;
  delete item.seguradoAte;
  alterarGuardados(contaAtual(), (itens) =>
    itens.map((i) => (i.envio === envio ? { ...i, seguradoAte: undefined } : i)),
  );
  void processar();
}

/** Tira da fila uma gravação que ainda não foi. Devolve false se ela já está indo ou já
 * foi: aí quem desfaz precisa do servidor. A promessa dela não se resolve mais. */
export function cancelarGravacao(envio: string): boolean {
  const pos = fila.findIndex((i) => i.envio === envio);
  if (pos === -1 || emVoo === envio) return false;
  clearTimeout(timers.get(envio));
  timers.delete(envio);
  esperas.delete(envio);
  fila.splice(pos, 1);
  alterarGuardados(contaAtual(), (itens) => itens.filter((i) => i.envio !== envio));
  notificar();
  // Ela podia estar segurando as de trás.
  void processar();
  return true;
}

/** Ao abrir o app: o que ficou de uma aba fechada ou de antes de a sessão vencer. Se outra
 * aba estiver enviando o mesmo item, o `envio` impede a gravação dobrada. Uma nota ainda
 * segurada é de uma aba que pode desfazê-la: essa fica para quando o prazo dela passar. */
export function retomarRespostas() {
  const usuarioId = contaAtual();
  if (usuarioId === undefined) return;
  const naFila = new Set(fila.map((i) => i.envio));
  const guardados = lerGuardados(usuarioId).filter((i) => !naFila.has(i.envio));
  const novos = guardados.filter((i) => !segurado(i));
  const proximoPrazo = Math.min(...guardados.filter(segurado).map((i) => i.seguradoAte!));
  if (Number.isFinite(proximoPrazo)) setTimeout(retomarRespostas, proximoPrazo - Date.now() + 500);
  if (!novos.length) return;
  // O prazo já passou: no array da memória ela não segura nada.
  novos.forEach((item) => delete item.seguradoAte);
  fila.push(...novos);
  notificar();
  void processar();
}

export function useRespostasPendentes(): number {
  const [pendentes, setPendentes] = useState(fila.length);
  useEffect(() => {
    ouvintes.add(setPendentes);
    return () => {
      ouvintes.delete(setPendentes);
    };
  }, []);
  return pendentes;
}
