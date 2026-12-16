// Sem imports: os testes do `node --test` carregam este arquivo direto.

/** `detail` do FastAPI: texto, lista de erros de validação ou `{codigo, mensagem}`. */
export function lerDetalhe(detail: unknown): { mensagem: string; codigo: string | null } {
  if (Array.isArray(detail)) {
    return { mensagem: detail.map((d: { msg?: string }) => d.msg).join("; "), codigo: null };
  }
  if (detail && typeof detail === "object") {
    const d = detail as { mensagem?: unknown; codigo?: unknown };
    return {
      mensagem: typeof d.mensagem === "string" ? d.mensagem : "",
      codigo: typeof d.codigo === "string" ? d.codigo : null,
    };
  }
  return { mensagem: typeof detail === "string" ? detail : "", codigo: null };
}
