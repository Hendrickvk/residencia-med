import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from conduta import db
from api.routers import (
    admin, areas, auth, busca, cartoes, google, me, painel, praticar, progresso, publico, questoes, revisao, simulados,
)


@asynccontextmanager
async def _lifespan(app: FastAPI):
    db.init_db()
    yield


app = FastAPI(title="Conduta API", lifespan=_lifespan)

_origens = [o.strip() for o in os.environ.get("CORS_ORIGENS", "http://localhost:5173").split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_origens,
    allow_credentials=True,  # necessário para o cookie httpOnly de sessão
    allow_methods=["*"],
    allow_headers=["*"],
)


for router in (auth.router, me.router, painel.router, praticar.router, questoes.router,
               revisao.router, areas.router, simulados.router, busca.router,
               cartoes.router, progresso.router, publico.router, google.router, admin.router):
    app.include_router(router)


@app.get("/health")
def health():
    return {"ok": True}
