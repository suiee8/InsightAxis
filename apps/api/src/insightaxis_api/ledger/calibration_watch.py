"""Run bounded offline trials once all three chronological folds are ready."""

from __future__ import annotations

import threading
import time
from typing import Any

from ..feed_integrity import HOLDOUT_END_MS
from ..market_scope import MARKETS
from ..provenance import json_sha256
from .learning_calibration import (
    EMBARGO_MS,
    MAX_ROWS,
    PROTOCOL_HASH,
    CalibrationTrial,
    calibration_report,
    eligible_rows,
)
from .shadow_policy import STUDY_HASH, TF
from .stats import MIN_SAMPLES
from .store import LedgerStore

CHECK_INTERVAL_MS = 15 * 60_000
PAPER_WATCH_PROTOCOL = json_sha256({
    "version": 1, "calibration": PROTOCOL_HASH, "study": STUDY_HASH,
    "cutoff": "earliest causal independent cohort with enough labels in each fold",
    "windows": ["fit", "calibration", "validation"], "ridge": 1.0,
})
FOLDS = ("fit", "calibration", "validation")
_lock = threading.Lock()


class CalibrationBusy(Exception):
    """Another local trial owns the fitting slot."""


def evaluate_trial(store: LedgerStore, spec: CalibrationTrial, shadow_study: str | None = None) -> str:
    manifest = spec.model_dump() | {"protocol_sha256": PROTOCOL_HASH}
    if shadow_study:
        manifest |= {"shadow_study": shadow_study, "watch_protocol_sha256": PAPER_WATCH_PROTOCOL}
    trial_id = json_sha256(manifest)
    if not _lock.acquire(blocking=False):
        raise CalibrationBusy
    try:
        store.register_learning_trial(trial_id, manifest)
        if store.learning_trial_status(trial_id) != "registered":
            return trial_id
        try:
            started = time.perf_counter()
            folds = [eligible_rows(store.calibration_rows(manifest, lo, hi, MAX_ROWS), lo, hi)
                     for lo, hi in spec.windows()]
            result = calibration_report(*folds, spec.ridge)
            result["input_receipts_sha256"] = [json_sha256([row["receipts"] for row in fold]) for fold in folds]
            result["duration_ms"] = round(1000 * (time.perf_counter() - started))
            store.finish_learning_trial(trial_id, result)
        except (ValueError, KeyError) as exc:
            store.finish_learning_trial(trial_id, {"error_type": type(exc).__name__}, "failed")
            raise
        return trial_id
    finally:
        _lock.release()


def _first_boundary(rows: list[dict[str, Any]], require_both: bool) -> tuple[int | None, int]:
    labels = set()
    for n, row in enumerate(rows, 1):
        labels.add(row["y"])
        if n >= MIN_SAMPLES and (not require_both or len(labels) == 2):
            return row["label_available_at"], n
    return None, len(rows)


def check_calibration(store: LedgerStore, now: int) -> None:
    study = store.shadow_study()
    if not study or study["manifest"].get("protocol_sha256") != STUDY_HASH or store.shadow_health()["capture_paused"]:
        return
    cursors = {row["symbol"]: row for row in store.calibration_watch(study["id"])}
    for market in MARKETS:
        venue, symbol = market["venue"], market["symbol"]
        id_ = json_sha256([PAPER_WATCH_PROTOCOL, study["id"], venue, symbol])
        cursor = cursors.get(symbol)
        previous = cursor["body"] if cursor and cursor["id"] == id_ else {}
        if previous and (cursor["next_check_at"] > now or previous.get("trial_id")):
            continue
        scope = {"venue": venue, "symbol": symbol, "stream": "paper", "timeframe": TF.value,
                 "engine_fingerprint": study["engine"], "shadow_study": study["id"]}
        start = HOLDOUT_END_MS
        cutoffs = previous.get("cutoffs", {}).copy()
        counts = previous.get("counts", {}).copy()
        checkpoint = {"status": "collecting", "cutoffs": cutoffs, "counts": counts, "minimum_per_fold": MIN_SAMPLES}
        for fold in FOLDS:
            if fold not in cutoffs:
                rows = eligible_rows(store.calibration_rows(scope, start, now, MAX_ROWS), start, now)
                cutoff, counts[fold] = _first_boundary(rows, require_both=fold != "validation")
                if cutoff is None:
                    checkpoint["waiting_for"] = fold
                    break
                cutoffs[fold] = cutoff
            start = cutoffs[fold] + EMBARGO_MS
        else:
            checkpoint["status"] = "ready"
            # Save the frozen boundaries before computing. A restart retries this exact manifest.
            store.save_calibration_watch(id_, study["id"], symbol, now, checkpoint)
            spec = CalibrationTrial(**{k: v for k, v in scope.items() if k != "shadow_study"},
                                    start=HOLDOUT_END_MS, fit_end=cutoffs["fit"], calibration_end=cutoffs["calibration"],
                                    validation_end=cutoffs["validation"])
            try:
                trial_id = evaluate_trial(store, spec, study["id"])
            except CalibrationBusy:
                return
            except (ValueError, KeyError):
                checkpoint["status"] = "evaluation_failed"
            else:
                checkpoint["trial_id"] = trial_id
                trial = store.learning_trial(trial_id)
                checkpoint["status"] = (trial[1] or {}).get("status", "evaluation_failed") if trial else "evaluation_failed"
        store.save_calibration_watch(id_, study["id"], symbol, now + CHECK_INTERVAL_MS, checkpoint)
        # Reuse the existing single worker and give the next market the next tick.
        return
