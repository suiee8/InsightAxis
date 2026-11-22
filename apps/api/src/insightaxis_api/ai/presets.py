"""Provider presets for Settings > AI Models.

Every preset records, per attribute, whether it was checked against the provider's own current documentation
(``verified``) or not (``unverified``). A preset is "verified" only when all four checks are. That is a documentation
check. It never means the preset works: only a successful *Test connection* with the user's own key shows that,
and the service stores that result per provider, not per preset.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Literal

DOCS_CHECKED = "2026-11-22"
Status = Literal["verified", "unverified"]
CHECKS = ("base_url", "auth", "models", "chat")


@dataclass(frozen=True)
class Check:
    status: Status
    source: str
    note: str = ""


@dataclass(frozen=True)
class Field_:
    id: str
    label: str
    required: bool = True
    placeholder: str = ""
    help: str = ""
    default: str = ""


@dataclass(frozen=True)
class Preset:
    id: str
    name: str
    #: "openai": POST {base}/chat/completions. "anthropic": POST {base}/v1/messages.
    protocol: Literal["openai", "anthropic"]
    #: May contain {field_id} placeholders filled from ``fields``.
    base_url: str
    #: bearer: Authorization: Bearer KEY. api-key: api-key: KEY. none: no key is sent.
    auth: Literal["bearer", "api-key", "none"]
    #: Absolute URL template of the model list; None when the preset has no verified list endpoint.
    models_url: str | None
    models_parser: Literal["openai", "cloudflare", "anthropic"]
    checks: dict[str, Check]
    fields: tuple[Field_, ...] = ()
    #: Extra static headers; values may use {field_id}.
    headers: dict[str, str] = field(default_factory=dict)
    key_required: bool = True
    local: bool = False
    notes: str = ""

    @property
    def verified(self) -> bool:
        return all(self.checks[c].status == "verified" for c in CHECKS)

    @property
    def unverified_checks(self) -> list[str]:
        return [c for c in CHECKS if self.checks[c].status != "verified"]

    def public(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "name": self.name,
            "protocol": self.protocol,
            "base_url": self.base_url,
            "auth": self.auth,
            "models_url": self.models_url,
            "key_required": self.key_required,
            "local": self.local,
            "fields": [vars(f) for f in self.fields],
            "headers": self.headers,
            "notes": self.notes,
            "verified": self.verified,
            "unverified_checks": self.unverified_checks,
            "checks": {
                k: {"status": v.status, "source": v.source, "note": v.note} for k, v in self.checks.items()
            },
            "docs_checked": DOCS_CHECKED,
        }


def _v(source: str, note: str = "") -> Check:
    return Check("verified", source, note)


def _u(note: str, source: str = "") -> Check:
    return Check("unverified", source, note)


def _all(source: str, **overrides: Check) -> dict[str, Check]:
    base = {c: _v(source) for c in CHECKS}
    base.update(overrides)
    return base


PRESETS: tuple[Preset, ...] = (
    Preset(
        id="openai",
        name="OpenAI",
        protocol="openai",
        base_url="https://api.openai.com/v1",
        auth="bearer",
        models_url="https://api.openai.com/v1/models",
        models_parser="openai",
        checks=_all(
            "https://platform.openai.com/docs/api-reference (OpenAPI spec: GET /models, POST /chat/completions)"
        ),
    ),
    Preset(
        id="gemini",
        name="Google Gemini (OpenAI-compatible)",
        protocol="openai",
        base_url="https://generativelanguage.googleapis.com/v1beta/openai",
        auth="bearer",
        models_url="https://generativelanguage.googleapis.com/v1beta/openai/models",
        models_parser="openai",
        checks=_all("https://ai.google.dev/gemini-api/docs/openai"),
        notes="Uses Google's OpenAI-compatibility layer. Create the key in Google AI Studio.",
    ),
    Preset(
        id="mistral",
        name="Mistral",
        protocol="openai",
        base_url="https://api.mistral.ai/v1",
        auth="bearer",
        models_url="https://api.mistral.ai/v1/models",
        models_parser="openai",
        checks=_all("https://docs.mistral.ai/api/"),
    ),
    Preset(
        id="groq",
        name="Groq",
        protocol="openai",
        base_url="https://api.groq.com/openai/v1",
        auth="bearer",
        models_url="https://api.groq.com/openai/v1/models",
        models_parser="openai",
        checks=_all("https://console.groq.com/docs/api-reference"),
    ),
    Preset(
        id="together",
        name="Together AI",
        protocol="openai",
        base_url="https://api.together.ai/v1",
        auth="bearer",
        models_url="https://api.together.ai/v1/models",
        models_parser="openai",
        checks=_all(
            "https://docs.together.ai/reference",
            base_url=_v(
                "https://docs.together.ai/reference",
                "api.together.xyz is the old host; the docs use api.together.ai.",
            ),
        ),
    ),
    Preset(
        id="openrouter",
        name="OpenRouter",
        protocol="openai",
        base_url="https://openrouter.ai/api/v1",
        auth="bearer",
        models_url="https://openrouter.ai/api/v1/models",
        models_parser="openai",
        checks=_all("https://openrouter.ai/docs/api-reference/overview"),
        notes="The model list is public; the key is needed only to chat.",
    ),
    Preset(
        id="cloudflare",
        name="Cloudflare Workers AI",
        protocol="openai",
        base_url="https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1",
        auth="bearer",
        models_url="https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/models/search",
        models_parser="cloudflare",
        fields=(
            Field_(
                "account_id",
                "Cloudflare account ID",
                True,
                "32 hex characters",
                "Dashboard > Workers AI, or the account home URL.",
            ),
        ),
        checks=_all("https://developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility/"),
        notes="The key is a Cloudflare API token with Workers AI permission.",
    ),
    Preset(
        id="anthropic",
        name="Anthropic (optional, not a default)",
        protocol="anthropic",
        base_url="https://api.anthropic.com",
        auth="bearer",
        models_url="https://api.anthropic.com/v1/models",
        models_parser="anthropic",
        fields=(
            Field_(
                "anthropic_version",
                "anthropic-version header",
                True,
                "",
                "Sent as the anthropic-version header. Change it if Anthropic's docs list a newer value.",
                "2026-10-21",
            ),
        ),
        headers={"anthropic-version": "{anthropic_version}"},
        checks=_all(
            "https://docs.anthropic.com/en/api/overview",
            auth=_v(
                "https://docs.anthropic.com/en/api/overview",
                "Docs show Authorization: Bearer; the older x-api-key header is documented as still accepted.",
            ),
        ),
        notes="Available because you asked for it. InsightAxis never picks it for you.",
    ),
    Preset(
        id="ollama",
        name="Ollama (local)",
        protocol="openai",
        base_url="http://localhost:11434/v1",
        auth="none",
        models_url="http://localhost:11434/v1/models",
        models_parser="openai",
        key_required=False,
        local=True,
        checks=_all("https://docs.ollama.com/api/openai-compatibility"),
        notes=(
            "Runs on your machine, no key. From Docker use http://host.docker.internal:11434/v1 "
            "and set IA_AI_ALLOW_PRIVATE_URLS if the host is not on the loopback list. The model must support tools for the tool-calling check."
        ),
    ),
    Preset(
        id="deepseek",
        name="DeepSeek",
        protocol="openai",
        base_url="https://api.deepseek.com",
        auth="bearer",
        models_url="https://api.deepseek.com/models",
        models_parser="openai",
        checks=_all(
            "https://api-docs.deepseek.com",
            models=_u("The docs show the model-list response but not the request path. /models is assumed."),
        ),
    ),
    Preset(
        id="xai",
        name="xAI",
        protocol="openai",
        base_url="https://api.x.ai/v1",
        auth="bearer",
        models_url="https://api.x.ai/v1/models",
        models_parser="openai",
        checks=_all(
            "https://docs.x.ai",
            models=_u("The model-list path was not found in the docs pages checked."),
            chat=_u("The docs pages checked document /responses; /chat/completions was not seen."),
        ),
    ),
    Preset(
        id="fireworks",
        name="Fireworks AI",
        protocol="openai",
        base_url="https://api.fireworks.ai/inference/v1",
        auth="bearer",
        models_url="https://api.fireworks.ai/inference/v1/models",
        models_parser="openai",
        checks=_all(
            "https://docs.fireworks.ai/tools-sdks/openai-compatibility",
            models=_u("The OpenAI-compatibility page does not document a model list."),
        ),
    ),
    Preset(
        id="azure",
        name="Azure OpenAI",
        protocol="openai",
        base_url="https://{resource}.openai.azure.com/openai/v1",
        auth="api-key",
        models_url=None,
        models_parser="openai",
        fields=(
            Field_(
                "resource", "Azure resource name", True, "my-resource", "The part before .openai.azure.com."
            ),
        ),
        checks=_all(
            "https://learn.microsoft.com/azure/ai-foundry/openai/api-version-lifecycle",
            models=_u("No model-list request was verified. The model field is your deployment name."),
        ),
        notes="Uses the api-key header. Entra ID tokens (Bearer) are not supported here.",
    ),
    Preset(
        id="custom",
        name="Custom OpenAI-compatible endpoint",
        protocol="openai",
        base_url="",
        auth="bearer",
        models_url="{base_url}/models",
        models_parser="openai",
        key_required=False,
        checks={c: _u("Your own endpoint: nothing here was checked against documentation.") for c in CHECKS},
        notes="Any server that speaks POST /chat/completions. The key is optional.",
    ),
)

BY_ID: dict[str, Preset] = {p.id: p for p in PRESETS}
