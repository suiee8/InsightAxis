"""Numerical inference for the one reviewed 60-tree checkpoint. No native parser."""

from hashlib import sha256

import numpy as np

CHECKPOINT = "9f1eac7061e3a87eac2fd201ef19c615f4deb1cf287b78d888054fafe72c818f"


class SealedTrees:
    def __init__(self, data, columns):
        if sha256(data).hexdigest() != CHECKPOINT:
            raise ValueError("unrecognized checkpoint")
        self.columns = tuple(columns)
        header, *blocks = data.decode("ascii").split("\nTree=")
        if (
            len(blocks) != 60
            or "feature_names=" + " ".join(columns) not in header.splitlines()
        ):
            raise ValueError("unexpected tree count or feature order")
        self.trees = []
        for block in blocks:
            fields = dict(
                line.split("=", 1)
                for line in block.split("\n\n", 1)[0].splitlines()
                if "=" in line
            )
            if fields["decision_type"] != "2 2 2" or fields["num_cat"] != "0":
                raise ValueError("expected numerical splits")

            def values(key, dtype, fields=fields):
                return np.array(fields[key].split(), dtype=dtype)

            self.trees.append(
                (
                    values("split_feature", int),
                    values("threshold", float),
                    values("left_child", int),
                    values("right_child", int),
                    values("leaf_value", float),
                )
            )

    def predict(self, rows):
        if tuple(rows.columns) != self.columns:
            raise ValueError("incorrect model feature order")
        x = rows.to_numpy(dtype=float)
        if not np.isfinite(x).all():
            raise ValueError("non-finite model input")
        result = np.zeros(len(x))
        for feature, threshold, left, right, leaves in self.trees:
            nodes = np.zeros(len(x), dtype=int)
            for _ in range(len(feature)):
                active = np.flatnonzero(nodes >= 0)
                index = nodes[active]
                nodes[active] = np.where(
                    x[active, feature[index]] <= threshold[index],
                    left[index],
                    right[index],
                )
            if (nodes >= 0).any():
                raise ValueError("invalid tree depth")
            result += leaves[-1 - nodes]
        return result
