from pathlib import Path
import pandas as pd

sources = ["flow", "venue", "imbalance", "liquidity"]
markets = ["BTCUSDT", "ETHUSDT", "XAUUSDT", "XAGUSDT"]
states = ["low_range", "low_trend", "high_range", "high_trend"]
tests = ["original", "aged", "decay"] + states
grid = pd.MultiIndex.from_product(
    [sources, [60, 240, 1440], markets + ["Pooled"], tests],
    names=["rule", "h", "market", "scenario"],
).to_frame(index=False)
grid["trial"] = range(424, 844)
grid["lead"] = 60
if __name__ == "__main__":
    grid.to_csv("registration.csv", index=False)
