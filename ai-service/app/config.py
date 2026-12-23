from functools import lru_cache

from pydantic import SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    # Errors name the setting that is wrong, never its value: they end up in the logs.
    model_config = SettingsConfigDict(env_file=".env", extra="ignore", hide_input_in_errors=True)

    nvidia_api_key: SecretStr
    nvidia_base_url: str | None = None

    # Without it, everything is answered by the NVIDIA models.
    groq_api_key: SecretStr | None = None

    ai_model: str
    ai_fallback_model: str | None = None
    ai_temperature: float = 0.3
    ai_max_output_tokens: int = 4096

    # Shared with the Express backend; every request must carry it.
    ai_service_token: SecretStr

    # The Express backend the agent's tools call, with the user's own login token.
    express_api_url: str = "http://127.0.0.1:5000"

    max_document_chars: int = 120_000
    # Drafting a large roadmap can take a minute or two.
    request_timeout_seconds: int = 240

    @field_validator("nvidia_base_url", "groq_api_key", "ai_fallback_model", mode="before")
    @classmethod
    def empty_as_none(cls, value: object) -> object:
        return None if value == "" else value

    @field_validator("ai_service_token")
    @classmethod
    def long_enough(cls, value: SecretStr) -> SecretStr:
        if len(value.get_secret_value()) < 32:
            raise ValueError("AI_SERVICE_TOKEN must be at least 32 characters long")
        return value


@lru_cache
def get_settings() -> Settings:
    return Settings()
