from score import *

for s in M:
    for h in b.H:
        a = pd.read_parquet(f"../phase5e/local/{s}-{h}.parquet")
        d = pd.read_parquet(f"../phase5f/local/{s}-{h}.parquet")
        for col in [
            "t",
            "call",
            "ret",
            "funding",
            "tie",
            "barrier",
            "selective",
            "previous",
        ]:
            np.testing.assert_allclose(a[col], d[col], equal_nan=True)
print("All 12 panels matched Phase 5E")
