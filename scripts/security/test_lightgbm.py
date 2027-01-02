"""Regression checks for GHSA-fhjh-xqqj-cjf5. Never import the optional library."""

import ast
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TRAINING = "research/quant/training.py"
REPLAY = "research/phase5/replay_source.py"
METALS = "scripts/research/metals_boosting.py"


def test_no_lightgbm_in_default_environments():
    for path in [*ROOT.glob("research/**/requirements.txt"), ROOT / "apps/api/uv.lock"]:
        assert "lightgbm" not in path.read_text(encoding="utf-8").lower(), path


def test_only_reviewed_offline_scripts_import_lightgbm():
    files = subprocess.check_output(["git", "ls-files", "-z", "*.py"], cwd=ROOT)
    found = set()
    for name in files.decode().split("\0"):
        if not name:
            continue
        source = (ROOT / name).read_bytes()
        if b"lightgbm" not in source:
            continue
        for node in ast.walk(ast.parse(source, filename=name)):
            if isinstance(node, ast.Import):
                modules = [alias.name for alias in node.names]
            elif isinstance(node, ast.ImportFrom):
                modules = [node.module or ""]
            else:
                continue
            if any(module.split(".")[0] == "lightgbm" for module in modules):
                found.add(name)
    assert found == {REPLAY, METALS, TRAINING}


def test_offline_models_are_fit_in_memory_without_contributions():
    # Review any changed training or prediction signature before widening this list.
    expected = {
        TRAINING: {
            "self._model.fit(rows, labels, sample_weight=sample_weight)",
            "self._model.predict(rows, raw_score=raw_score)",
        },
        REPLAY: {
            "lgb.Booster(params=PARAM, train_set=dataset)",
            "tree.predict(test, num_threads=1)",
        },
        METALS: {
            "model.fit(rows[:, :-1], rows[:, -1], sample_weight=weights)",
            "models['lightgbm'].booster_.predict(x, num_threads=2)",
            "models['xgboost'].predict(x)",
        },
    }
    forbidden = {
        "init_model",
        "model_file",
        "model_str",
        "pred_contrib",
        "predict_contrib",
        "model_from_string",
        "load_model",
    }
    for name, allowed in expected.items():
        tree = ast.parse((ROOT / name).read_bytes(), filename=name)
        calls = set()
        for node in ast.walk(tree):
            if isinstance(node, ast.keyword):
                assert node.arg not in forbidden
            if isinstance(node, ast.Constant) and isinstance(node.value, str):
                assert node.value not in forbidden
            if isinstance(node, ast.Attribute):
                assert node.attr not in forbidden
            if (
                isinstance(node, ast.Call)
                and isinstance(node.func, ast.Attribute)
                and node.func.attr in {"Booster", "fit", "predict"}
            ):
                calls.add(ast.unparse(node))
        assert calls == allowed, name
