"""Export a bounded, receipt-verified development fixture for the browser harness."""

import json
from ma1_models import series, load_manifest, ROOT, TF, CUTOFF
from insightaxis_api.ledger.development_models import status
from insightaxis_api.ledger.perp_models import EARLIEST

if __name__ == "__main__":
    doc = load_manifest()
    contract = "BTC/USDT:USDT"
    frame = status(ROOT.parent, contract, "5m")
    assert frame["report"] and len(frame["barriers"]) == 4
    frame.update(
        symbol=contract,
        timeframe="5m",
        observed=CUTOFF + 15000,
        series={},
        context={},
        offHours=None,
        calendar="development fixture",
    )
    for tf in TF:
        data = series(doc, "BTCUSDT", tf)[-(1000 if tf == "5m" else 300) :]
        data = data[data[:, 0] >= EARLIEST]
        frame["series"][tf] = {
            key: data[:, i].tolist()
            for i, key in enumerate(("ts", "o", "h", "l", "c", "v", "bv"))
        } | {"is_closed": [True] * len(data)}
    (ROOT / "seed.json").write_text(json.dumps(frame, allow_nan=False))
