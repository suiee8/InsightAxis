"""Additive ledger migration. The down migration refuses to discard research data."""

from __future__ import annotations

import sqlite3

TABLES = ("learning_dossiers_v1", "learning_outcomes_v1", "learning_reviews_v1", "learning_theses_v1",
          "learning_replay_upload_v1", "learning_trials_v1", "learning_weekly_v1", "learning_shadow_studies_v1",
          "learning_shadow_v1", "learning_shadow_events_v1", "learning_provider_review_v1", "learning_hypotheses_v1",
          "learning_calibration_watch_v1", "learning_cycle_watch_v1")

UP = """
CREATE TABLE IF NOT EXISTS learning_dossiers_v1 (
    id TEXT PRIMARY KEY,
    stream TEXT NOT NULL CHECK (stream IN ('live', 'paper', 'replay')),
    created_at INTEGER NOT NULL,
    review_after INTEGER,
    sha256 TEXT NOT NULL,
    body BLOB NOT NULL
);
CREATE INDEX IF NOT EXISTS learning_dossiers_v1_review ON learning_dossiers_v1 (review_after, id)
    WHERE review_after IS NOT NULL;
CREATE INDEX IF NOT EXISTS learning_dossiers_v1_stream ON learning_dossiers_v1 (stream, created_at, id);
CREATE TABLE IF NOT EXISTS learning_outcomes_v1 (
    id TEXT PRIMARY KEY,
    sha256 TEXT NOT NULL,
    body BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS learning_reviews_v1 (
    id TEXT PRIMARY KEY,
    sha256 TEXT NOT NULL,
    body BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS learning_theses_v1 (
    id TEXT PRIMARY KEY,
    closed_at INTEGER NOT NULL,
    body BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS learning_replay_upload_v1 (
    upload_id TEXT NOT NULL,
    bar_at INTEGER NOT NULL,
    body BLOB NOT NULL,
    sha256 TEXT NOT NULL,
    stored_at INTEGER NOT NULL,
    PRIMARY KEY (upload_id, bar_at)
);
CREATE TABLE IF NOT EXISTS learning_trials_v1 (
    id TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL,
    request BLOB NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('registered','complete','failed')),
    result BLOB
);
CREATE TABLE IF NOT EXISTS learning_weekly_v1 (
    week_ended INTEGER PRIMARY KEY,
    body BLOB NOT NULL,
    sha256 TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS learning_shadow_studies_v1 (
    id TEXT PRIMARY KEY,
    engine TEXT NOT NULL,
    registered_at INTEGER NOT NULL,
    manifest BLOB NOT NULL,
    promotion BLOB
);
CREATE TABLE IF NOT EXISTS learning_shadow_v1 (
    id TEXT PRIMARY KEY,
    study TEXT NOT NULL,
    venue TEXT NOT NULL,
    symbol TEXT NOT NULL,
    bar_at INTEGER NOT NULL,
    seen_at INTEGER,
    starts_at INTEGER,
    settled_at INTEGER,
    eligible INTEGER NOT NULL DEFAULT 0,
    lease TEXT,
    retry_after INTEGER NOT NULL,
    detail TEXT,
    decision BLOB,
    result BLOB,
    UNIQUE (study, venue, symbol, bar_at)
);
CREATE INDEX IF NOT EXISTS learning_shadow_v1_due ON learning_shadow_v1 (retry_after) WHERE result IS NULL;
CREATE TABLE IF NOT EXISTS learning_shadow_events_v1 (
    id TEXT PRIMARY KEY,
    study TEXT NOT NULL,
    at INTEGER NOT NULL,
    kind TEXT NOT NULL,
    body BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS learning_provider_review_v1 (
    week_ended INTEGER PRIMARY KEY,
    started_at INTEGER NOT NULL,
    body BLOB
);
CREATE TABLE IF NOT EXISTS learning_hypotheses_v1 (
    id TEXT PRIMARY KEY,
    week_ended INTEGER NOT NULL,
    registered_at INTEGER NOT NULL,
    body BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS learning_calibration_watch_v1 (
    id TEXT PRIMARY KEY,
    study TEXT NOT NULL,
    symbol TEXT NOT NULL,
    next_check_at INTEGER NOT NULL,
    body BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS learning_cycle_watch_v1 (
    study TEXT NOT NULL,
    close_at INTEGER NOT NULL,
    registered_at INTEGER NOT NULL,
    completed_at INTEGER,
    status TEXT NOT NULL,
    PRIMARY KEY(study,close_at)
);
"""


def downgrade(db: sqlite3.Connection) -> None:
    with db:
        db.execute("BEGIN IMMEDIATE")
        for table in reversed(TABLES):
            if db.execute(f"SELECT 1 FROM {table} LIMIT 1").fetchone():  # noqa: S608 (constant names)
                raise ValueError("Export learning records before removing the dossier migration.")
            db.execute(f"DROP TABLE {table}")
