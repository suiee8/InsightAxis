from calendar_weights import calendar
import numpy as np


def test_shared_calendar():
    spans = [(1, 100), (70, 100), (75, 88), (101, 102)]
    first, w = calendar(spans, 3000, 531907)
    assert first == 1 and w.shape == (3000, 101)
    assert (w[:, 99] == 0).all() and (w[:, 100] == 1).all()
    assert (w[:, 69:99].sum(1) == 30).all()
    assert (w[:, 74:87].sum(1) == 13).all()
    assert np.std(w[:, 75]) > 0
    np.testing.assert_array_equal(w, calendar(spans[::-1], 3000, 531907)[1])
    # An identical event on an overlapping date contributes identically.
    np.testing.assert_array_equal(w[:, :99] @ np.eye(99)[75],
                                  w[:, 69:99] @ np.eye(30)[6])


if __name__ == "__main__":
    test_shared_calendar()
    print("Shared calendar passed")
