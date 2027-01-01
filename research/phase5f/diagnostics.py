"""Fixed forecast bands and year-by-year checks. Excludes no opportunities by confidence."""

import numpy as np
import pandas as pd

from refit import HERE, LOCAL, b


def panel(s, h):
    d = pd.read_parquet(LOCAL / f"{s}-{h}.parquet")
    assert (d.market == s).all() and (d.h == h).all()
    assert (d.t - d.call == 60).all() and (d.t + h <= b.STOP).all()
    assert (d.t.diff().dropna() >= h).all()
    return d


def sides(d):
    out = []
    for v, side in [(1, "long"), (-1, "short")]:
        x = d[["market", "h", "month", "t"]].copy()
        x["side"] = side
        x["selected"] = d.selective == v
        x["forecast"] = d[side + "_bp"]
        x["band"] = pd.cut(
            x.forecast, [-np.inf, -25, -12, 0, 5, 15, np.inf], right=False
        )
        x["win"] = np.where(d.y == v, d.barrier, 0.0)
        x["loss"] = np.where(d.y == -v, -d.barrier, 0.0)
        x["double"] = np.where(d.tie, -d.barrier, 0.0)
        x["timeout"] = np.where(d.timeout, v * d.ret, 0.0)
        x["funding"] = v * d.funding
        x["gross"] = x.win + x.loss + x.double + x.timeout
        np.testing.assert_allclose(x.gross, np.where(d.tie, -d.barrier, v * d.ret))
        x["before_cost"] = x.gross - x.funding
        x["year"] = x.month.str[:4]
        out.append(x)
    return pd.concat(out, ignore_index=True)


def diagnostics(costs):
    ranks = []
    bins = []
    attribution = []
    for h in b.H:
        frames = [panel(s, h) for s in b.MARKETS]
        for s, d in zip(
            [*b.MARKETS, "Pooled"], frames + [pd.concat(frames, ignore_index=True)]
        ):
            x = sides(d)
            valid = x.dropna(subset=["before_cost"])
            for (year, side), g in valid.groupby(["year", "side"]):
                ranks.append(
                    dict(
                        market=s,
                        h=h,
                        side=side,
                        year=year,
                        n=len(g),
                        rho=g.forecast.corr(g.before_cost, method="spearman"),
                    )
                )
            for (side, band), g in x.groupby(["side", "band"], observed=True):
                v = g.dropna(subset=["before_cost"])
                bins.append(
                    dict(
                        market=s,
                        h=h,
                        side=side,
                        band=str(band),
                        n=len(g),
                        priced=len(v),
                        forecast12=v.forecast.mean(),
                        before_cost=v.before_cost.mean(),
                        gross=v.gross.mean(),
                        funding=v.funding.mean(),
                        selected=g.selected.sum(),
                    )
                )
            for label, g in [
                ("issued", valid[valid.selected]),
                ("all_long", valid[valid.side == "long"]),
                ("all_short", valid[valid.side == "short"]),
            ]:
                attribution.append(
                    dict(
                        market=s,
                        h=h,
                        group=label,
                        priced=len(g),
                        forecast12=g.forecast.mean(),
                        **g[
                            [
                                "win",
                                "loss",
                                "double",
                                "timeout",
                                "gross",
                                "funding",
                                "before_cost",
                            ]
                        ]
                        .mean()
                        .to_dict(),
                    )
                )
    annual = pd.DataFrame(ranks)
    annual.to_csv(HERE / "annual_rank.csv", index=False)
    result = (
        annual.groupby(["market", "h", "side"])
        .rho.agg(years="size", positive=lambda v: (v > 0).sum(), median="median")
        .reset_index()
    )
    result.to_csv(HERE / "ranking.csv", index=False)
    screen = (
        result[result.market.isin(b.MARKETS[:2])]
        .groupby("h")
        .agg(
            min_positive=("positive", "min"),
            series=("side", "size"),
            years=("years", "min"),
        )
    )
    assert (screen.series == 4).all() and (screen.years == 7).all()
    screen["eligible_for_recalibration"] = screen.min_positive >= 5
    screen.to_csv(HERE / "screen.csv")
    for name, table in [("bands", bins), ("attribution", attribution)]:
        frames = []
        for scenario, (fee, slip, cost) in costs.items():
            q = pd.DataFrame(table).assign(
                scenario=scenario, fee_bp=fee, slippage_bp=slip, cost_bp=cost
            )
            q["forecast_bp"] = q.forecast12 + 12 - cost
            q["net_bp"] = q.before_cost - cost
            q["error_bp"] = q.forecast_bp - q.net_bp
            frames.append(q)
        pd.concat(frames, ignore_index=True).to_csv(HERE / (name + ".csv"), index=False)
    print(result[result.market.isin(b.MARKETS[:2])].to_string(index=False))
    print(screen)


if __name__ == "__main__":
    diagnostics({"primary": (10, 2, 12), "zero_bound": (0, 0, 0)})
