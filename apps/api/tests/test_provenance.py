import subprocess
from unittest.mock import Mock

import pytest
from fastapi import HTTPException

from insightaxis_api import provenance


def test_revision_recovers_after_timeout_without_accepting_an_unstamped_run(monkeypatch):
    monkeypatch.delenv("IA_CODE_COMMIT", raising=False)
    monkeypatch.delenv("GITHUB_SHA", raising=False)
    revision = "b" * 40
    lookup = Mock(side_effect=[subprocess.TimeoutExpired("git", 2), Mock(stdout=revision + "\n")])
    monkeypatch.setattr(provenance.subprocess, "run", lookup)
    provenance._git_head.cache_clear()
    try:
        with pytest.raises(HTTPException) as error:
            provenance.require_code_commit()
        assert error.value.status_code == 503
        assert provenance.require_code_commit() == revision
        assert provenance.require_code_commit() == revision
        assert lookup.call_count == 2
    finally:
        provenance._git_head.cache_clear()
