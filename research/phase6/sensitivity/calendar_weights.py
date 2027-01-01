"""Shared calendar weights for the registered sensitivity."""
import numpy as np


def calendar(spans, draws, seed):
    edges = sorted({v for start, end in spans for v in (start, end)})
    first = edges[0]
    weights = np.zeros((draws, edges[-1] - first), dtype=float)
    rng = np.random.default_rng(seed)
    for start, end in zip(edges, edges[1:]):
        if not any(a <= start < b for a, b in spans):
            continue
        n = end - start
        for row in weights:
            starts = rng.integers(0, n, (n + 6) // 7)
            days = ((starts[:, None] + np.arange(7)) % n).ravel()[:n]
            row[start-first:end-first] = np.bincount(days, minlength=n)
    for a, b in spans:
        assert (weights[:, a-first:b-first].sum(1) == b-a).all()
    return first, weights
