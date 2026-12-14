#!/usr/bin/env bash
# Build + páginas das provas + sitemap + pacote, sempre juntos. O `npm run build`
# apaga o dist/ e copia o public/sitemap.xml (só home e /experimentar); sem o
# gerador depois, o sitemap e as páginas saem de rodadas diferentes.
# Uso: bash scripts/empacotar_front.sh   (não envia nada; o scp é o README)
set -euo pipefail
cd "$(dirname "$0")/.."
(cd frontend && npm run build)
python scripts/gerar_paginas_publicas.py
# O sitemap tem de listar as provas: se só tem o do public/, o gerador não rodou.
grep -q "/provas/" frontend/dist/sitemap.xml || { echo "sitemap sem /provas/" >&2; exit 1; }
# tar escreve em /tmp: um caminho C:/ seria lido como host remoto.
tar -czf /tmp/dist.tgz -C frontend dist
echo "pronto: /tmp/dist.tgz"
