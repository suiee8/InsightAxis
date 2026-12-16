"""Strict UTF-8 JSON for untrusted traffic. Never use for research fingerprints."""

import json
import math


class JSONDecodeError(ValueError):
    pass


def _number(value):
    result = float(value)
    if not math.isfinite(result):
        raise JSONDecodeError("Non-finite number")
    return result


def _object(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise JSONDecodeError("Duplicate object key")
    return result


def dumps(value, *, default=None):
    return json.dumps(
        value, ensure_ascii=False, separators=(",", ":"), allow_nan=False, default=default
    ).encode()


def loads(raw):
    try:
        text = raw if isinstance(raw, str) else raw.decode("utf-8")
        value = json.loads(text, object_pairs_hook=_object, parse_constant=_number, parse_float=_number)
        # Reject lone surrogates before a value reaches a logger, database or provider.
        if "\\u" in text:
            dumps(value)
        return value
    except (ValueError, TypeError, AttributeError, RecursionError):
        raise JSONDecodeError("Invalid JSON") from None
