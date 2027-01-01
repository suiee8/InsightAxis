"""Provider eligibility shared by settings, streaming and request completion."""

from typing import Any

from .presets import BY_ID


def model_for(row: dict[str, Any], task: str) -> str:
    """The model a task uses on this provider: its own, else the provider's default."""
    return str((row.get("task_models") or {}).get(task) or row["model"] or "")


def usable(row: dict[str, Any], task: str = "verdict") -> bool:
    p = BY_ID.get(row["preset"])
    if not row["enabled"] or not model_for(row, task) or p is None:
        return False
    return not (p.key_required and row["key_enc"] is None)


def tools_ok(row: dict[str, Any]) -> bool:
    """Tool calling is for the verdict task. It counts only for the model the check passed on."""
    lt = row["last_test"]
    return bool(
        row["tool_calling"]
        and lt
        and lt.get("ok")
        and lt.get("tool_check_passed")
        and lt.get("model") == model_for(row, "verdict")
    )
