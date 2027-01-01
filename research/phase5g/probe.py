from fetch import *

urls = [
    "https://api-pub.bitfinex.com/v2/candles/trade:1h:tBTCUSD/hist?start=1704067200000&end=1706659199999&limit=10000&sort=1",
    "https://api.bybit.com/v5/market/kline?category=linear&symbol=BTCUSDT&interval=60&start=1704067200000&end=1706659199999&limit=1000",
    "https://datasets.tardis.dev/v1/binance-futures/liquidations/2024/01/01/BTCUSDT.csv.gz",
    "https://datasets.tardis.dev/v1/binance-futures/liquidations/2024/01/02/BTCUSDT.csv.gz",
] + [
    "https://s3-ap-northeast-1.amazonaws.com/data.binance.vision?prefix=data/spot/monthly/klines/"
    + m
    + "USDT/1h/"
    for m in ["XAU", "XAG"]
]


def probe(url):
    try:
        r = requests.get(url, timeout=22)
        print(url, r.status_code, len(r.content), r.content[:290], flush=True)
    except Exception as e:
        print(e)


with c.ThreadPoolExecutor(6) as p:
    list(p.map(probe, urls))
