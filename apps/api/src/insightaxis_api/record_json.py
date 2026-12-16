"""UTF-8 storage format for existing records and deterministic JSON fingerprints."""

from pydantic_core import to_json

from .wire_json import loads as loads


def _normalize(value, sort_keys, numpy):
    if numpy:
        import numpy as np

        # The research CLI round-trips arrays to plain JSON before hashing.
        # Preserve short single-precision values before widening to Python floats.
        if isinstance(value, np.ndarray):
            if value.ndim:
                return [_normalize(item, sort_keys, numpy) for item in value]
            value = value[()]
        if isinstance(value, np.float32):
            value = float(str(value))
        elif isinstance(value, np.generic):
            value = value.item()
    if isinstance(value, dict):
        if any(not isinstance(key, str) for key in value):
            raise TypeError("Record keys must be strings")
        keys = sorted(value) if sort_keys else value
        return {key: _normalize(value[key], sort_keys, numpy) for key in keys}
    if isinstance(value, list | tuple):
        return [_normalize(item, sort_keys, numpy) for item in value]
    if isinstance(value, int) and not -(2**63) <= value < 2**64:
        raise TypeError("Record integer outside 64-bit range")
    if value is not None and not isinstance(value, str | int | float | bool):
        raise TypeError("Unsupported record value")
    return value


def dumps(value, *, sort_keys=False, numpy=False) -> bytes:
    # Keep the original shortest float notation, UTF-8 escaping and compact separators.
    # The network JSON encoder uses different exponents and must not hash these records.
    return to_json(_normalize(value, sort_keys, numpy), inf_nan_mode="null")
