"""Predeclared per-side, past-month calibration for hourly predictions."""

import numpy as np


class Calibration:
    def __init__(self, n):
        self.count = np.zeros((2, n, 6))
        self.total = np.zeros_like(self.count)
        self.months = 0

    def forecast(self, long, short):
        keys = []
        estimates = []
        for j, values in enumerate([long, short]):
            idx = np.searchsorted([-25.0, -12.0, 0.0, 5.0, 15.0], values, side="right")
            keys.append(idx)
            n = np.take_along_axis(self.count[j], idx, axis=1)
            amount = np.take_along_axis(self.total[j], idx, axis=1)
            estimates.append(
                np.where(
                    (self.months >= 3) & (n >= 50), amount / (50 + n) - 12, -np.inf
                )
            )
        up, down = estimates
        choice = np.where(
            (up > 0) & (up > down), 1, np.where((down > 0) & (down > up), -1, 0)
        ).astype(np.int8)
        return choice, keys, estimates

    def update(self, keys, terms):
        move, friction, known = terms
        for j, side in enumerate([1, -1]):
            net = side * move + friction + 12 * known
            for k in range(6):
                mask = (keys[j] == k) & known
                self.total[j, :, k] += (net * mask).sum(1)
                self.count[j, :, k] += mask.sum(1)
        self.months += 1
