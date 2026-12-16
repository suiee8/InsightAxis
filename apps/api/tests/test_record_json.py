"""Synthetic compatibility vectors. No stored observations are needed."""

import numpy as np
import pytest

from insightaxis_api import record_json


def test_canonical_bytes():
    row = {"z": [0.00001, 1e20, -0.0, 1e-9, True, "\u03c0\n", None], "a": {"b": 2, "a": 1}}
    expected = b'{"a":{"a":1,"b":2},"z":[0.00001,1e+20,-0.0,1e-9,true,"\xcf\x80\\n",null]}'
    assert record_json.dumps(row, sort_keys=True) == expected
    assert record_json.loads(expected) == row
    assert record_json.dumps(row).startswith(b'{"z":')
    assert record_json.dumps((float("nan"), float("inf"))) == b"[null,null]"


def test_numpy_round_trip():
    row = [np.float32(1.123), np.array([[1.2, 2.3]], dtype="float32"), np.int32(3), np.bool_(True)]
    assert record_json.loads(record_json.dumps(row, numpy=True)) == [1.123, [[1.2, 2.3]], 3, True]


@pytest.mark.parametrize("raw", [b'{"a":1,"a":2}', b'"\xff"', b"NaN", b"1e400"])
def test_invalid_records(raw):
    with pytest.raises(ValueError):
        record_json.loads(raw)


@pytest.mark.parametrize("value", [{1: "key"}, 2**64, -(2**63) - 1, object()])
def test_unsupported_output(value):
    with pytest.raises(TypeError):
        record_json.dumps(value)
