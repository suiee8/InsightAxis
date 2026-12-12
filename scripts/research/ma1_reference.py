"""Reference OHLC has the Binance kline wire format but a separate receipt namespace."""

from dataclasses import replace

from ma1_data import EXTRA, a, old


def save_reference(p, payload):
    if p.dataset not in EXTRA:
        raise ValueError("reference contract required")
    # The isolated importer runs one converter. Keep the original dataset in
    # source, path, receipt and inventory. Never attach reference rows to prices.
    convert = a.convert
    try:
        a.convert = lambda archive, stage, item: old.convert(
            archive, stage, replace(item, dataset="klines")
        )
        return a.save(p, payload, 8 * 1024**2)
    finally:
        a.convert = convert
