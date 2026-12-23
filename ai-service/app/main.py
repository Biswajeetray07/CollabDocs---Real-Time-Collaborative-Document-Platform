import logging
import secrets
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from functools import lru_cache
from typing import Annotated

import httpx
from fastapi import Depends, FastAPI, Header, HTTPException, status
from fastapi.responses import StreamingResponse

from app.cache import AnswerCache
from app.config import Settings, get_settings
from app.express_api import ExpressAPI
from app.graph.build import build_graph
from app.graph.tools import ToolContext
from app.llm import build_llms
from app.schemas import ChatRequest
from app.streaming import stream_chat, with_pings

# Run records and warnings from the "ai_service" logger go to the console with uvicorn's output.
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
# It logs the address of every request, and that of a search has the words searched for.
logging.getLogger("httpx").setLevel(logging.WARNING)


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    get_settings()  # A setting that is missing or wrong stops the start, not the first question.
    yield


# Internal service: reached only through the Express backend, so no public API docs.
app = FastAPI(
    title="CollabDocs AI service",
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
    lifespan=lifespan,
)


@lru_cache
def get_graph():
    return build_graph(build_llms(get_settings()))


@lru_cache
def get_cache() -> AnswerCache:
    return AnswerCache()


@lru_cache
def get_http() -> httpx.AsyncClient:
    """One shared connection pool to the Express backend, used by the agent's tools."""
    return httpx.AsyncClient(base_url=get_settings().express_api_url, timeout=15)


def require_internal_token(
    settings: Annotated[Settings, Depends(get_settings)],
    x_internal_token: Annotated[str | None, Header()] = None,
) -> None:
    expected = settings.ai_service_token.get_secret_value().encode()
    if x_internal_token is None or not secrets.compare_digest(x_internal_token.encode(), expected):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid internal token")


@app.get("/health")
def health() -> dict:
    return {"status": "ok"}


@app.post("/chat", dependencies=[Depends(require_internal_token)])
async def chat(
    request: ChatRequest,
    settings: Annotated[Settings, Depends(get_settings)],
    graph: Annotated[object, Depends(get_graph)],
    http: Annotated[httpx.AsyncClient, Depends(get_http)],
    cache: Annotated[AnswerCache, Depends(get_cache)],
    # The signed-in user's access token, forwarded by Express so the tools read as that user.
    x_user_token: Annotated[str | None, Header()] = None,
) -> StreamingResponse:
    tool_context = ToolContext(
        api=ExpressAPI(http, x_user_token),
        workspace_id=request.workspace_id,
        document=request.document,
        max_document_chars=settings.max_document_chars,
    )
    return StreamingResponse(
        with_pings(
            stream_chat(
                graph,
                request,
                max_document_chars=settings.max_document_chars,
                timeout_seconds=settings.request_timeout_seconds,
                tool_context=tool_context,
                cache=cache,
            )
        ),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
