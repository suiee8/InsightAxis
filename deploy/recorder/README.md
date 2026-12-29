# Private recorder deployment

This bundle runs the evidence collector every minute, the market context pulse every minute and the learning batch every five minutes. It serves no HTTP endpoints and needs no exchange keys. Use one Linux systemd host with persistent storage, UTC time synchronization, Node 24 on the system PATH, Python 3.13, uv and access to Binance public USD-M and daily archive endpoints. No daemon depends on the laptop after cutover.

## Migration

The local archive in `artifacts/recorder.tar.gz` is a rehearsal snapshot. It contains private research data. Keep it out of Git. For the final cutover disable the three InsightAxis Phase 25 and 28 scheduled tasks on Windows, let running jobs finish, then run the following from the repository root. Leave P1 disabled.

```powershell
apps/api/.venv/Scripts/python.exe deploy/recorder/package.py
Get-FileHash artifacts/recorder.tar.gz
```

Transfer the new file privately and verify its SHA-256 before extracting. On a fresh server run the following with administrative privileges from the directory containing the bundle. Use an empty destination to avoid merging journals. The code and registered inputs must keep their original bytes.

```sh
set -eu
id insightaxis >/dev/null 2>&1 || useradd --system --home-dir /opt/insightaxis --shell /usr/sbin/nologin insightaxis
mkdir /opt/insightaxis
tar -xzf recorder.tar.gz --no-same-owner -C /opt/insightaxis
cd /opt/insightaxis
uv sync --project apps/api --frozen --no-dev --group research --python 3.13 --no-editable
chown -R insightaxis:insightaxis data/quant-research/phase25 data/quant-research/phase28
chmod -R go-rwx data
chgrp -R insightaxis data
chmod -R g+rX data
runuser -u insightaxis -- apps/api/.venv/bin/python deploy/recorder/check.py
install -m 644 deploy/recorder/insightaxis@.service deploy/recorder/insightaxis@.timer /etc/systemd/system/
install -m 644 deploy/recorder/insightaxis-health.service deploy/recorder/insightaxis-health.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now insightaxis@evidence.timer insightaxis@pulse.timer insightaxis@batch.timer
systemctl enable --now insightaxis-health.timer
systemctl list-timers 'insightaxis*'
```

Ensure the interpreter installed by uv is accessible to the service account outside a private home directory. Prefer a system Python installation. After one full batch interval check the jobs with `apps/api/.venv/bin/python deploy/recorder/check.py --live --daily` and `journalctl -u 'insightaxis@*'`. Confirm a new eligible decision arrived on the host before considering the cutover complete. Power off the laptop and check again. Retain private backups of the research folder. Monitor the existing 512 MiB research limits and available disk. Move a fresh consistent copy back before switching writers if rollback is necessary. Never run two evidence writers or backfill missed decisions.

A clean check reports zero blocked studies, gaps and worker issues. The two loss values compare published probabilities against the fixed baseline for the same resolved outcomes. Lower Brier loss is better. These are descriptive diagnostics and never change trial eligibility. Server snapshots remain on the host until separately synchronized to the application.

## Health and recovery

The health timer runs five minutes apart, offset from the capture jobs. A failed check is visible in `systemctl --failed` and `journalctl -u insightaxis-health.service`. This is local monitoring on the host. It cannot detect loss of the entire host from outside. The daily check requires a restored backup, the same UTC cutoff as the published snapshot and a nonempty [forecast evaluation](../../docs/HOURLY-RESEARCH.md).

Before cutover, verify provider capacity, private persistent storage, outbound market access and backup retention within free limits. Rehearse on a disposable copy with timers disabled. Retain the laptop as the fallback. If an instance is unavailable or reclaimed, confirm the previous writer has stopped before resuming from a verified backup. Record missing intervals as gaps.
