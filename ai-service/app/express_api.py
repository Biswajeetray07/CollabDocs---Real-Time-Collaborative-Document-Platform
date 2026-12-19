from typing import Any

import httpx
from langchain_core.tools import ToolException


class ToolUnavailable(ToolException):
    """A lookup the agent asked for could not be done; the message is passed to the model."""


class ExpressAPI:
    """
    Reads from the Express backend as the user who asked: every call carries their own login
    token, so the backend's normal permission checks decide what the agent may see.
    """

    def __init__(self, http: httpx.AsyncClient, user_token: str | None) -> None:
        self._http = http
        self._token = user_token

    async def get(self, path: str, params: dict[str, Any] | None = None) -> Any:
        if not self._token:
            raise ToolUnavailable("Workspace tools are unavailable for this request.")
        try:
            response = await self._http.get(
                path, params=params, headers={"Authorization": f"Bearer {self._token}"}
            )
        except httpx.HTTPError as error:
            raise ToolUnavailable("The workspace could not be reached.") from error

        if response.status_code in (403, 404):
            raise ToolUnavailable("Not found, or the user has no access to it.")
        if response.status_code == 429:
            raise ToolUnavailable("Too many lookups just now; answer with what you have.")
        if response.status_code >= 400:
            raise ToolUnavailable("The workspace could not answer this lookup.")
        return response.json()["data"]
