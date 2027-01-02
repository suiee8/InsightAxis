"""Channel-independent PatchTST with shared patch encoder and a joint readout."""

from dataclasses import dataclass

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F
from torch.utils.data import DataLoader, Dataset

LEVELS = (0.10, 0.25, 0.50, 0.75, 0.90)
HORIZONS = (1, 6, 12)
WINDOW = 48
PATTERNS = (
    "",
    "double_top",
    "double_bottom",
    "head_shoulders",
    "inverse_head_shoulders",
    "triangle",
    "flag",
    "wedge",
)


@dataclass
class Tape:
    asset: str
    asset_class: int
    values: np.ndarray
    pattern: np.ndarray
    close: np.ndarray
    sigma: np.ndarray
    swing: np.ndarray

    def targets(self, i):
        future = self.close[i + np.array(HORIZONS)]
        changes = np.log(future / self.close[i]) / self.sigma[i]
        # First newly confirmed high in the horizon before any confirmed low.
        window = self.swing[i + 1 : i + 1 + max(HORIZONS)]
        first = np.flatnonzero(window)
        return np.float32(changes), np.float32(bool(len(first)) and window[first[0]] == 1)


class Windows(Dataset):
    """Index windows lazily. Never concatenate overlapping sequences in memory."""

    def __init__(self, tapes, keys, train=False):
        self.tapes, self.keys, self.train = tapes, keys, train

    def __len__(self):
        return len(self.keys)

    def __getitem__(self, index):
        asset, i = self.keys[index]
        tape = self.tapes[asset]
        if i < WINDOW - 1:
            raise IndexError("insufficient history")
        values = torch.tensor(tape.values[i - WINDOW + 1 : i + 1], dtype=torch.float32)
        inputs = (values, int(asset), tape.asset_class, int(tape.pattern[i]))
        return (*inputs, *tape.targets(i)) if self.train else inputs


class PatchTST(nn.Module):
    def __init__(self, channels, assets, classes, patch=8, width=16):
        super().__init__()
        self.patch = patch
        self.project = nn.Linear(patch, width)
        self.position = nn.Parameter(torch.randn(WINDOW // patch, width) * 0.02)
        layer = nn.TransformerEncoderLayer(width, 4, 2 * width, 0.1, batch_first=True, activation="gelu")
        self.encoder = nn.TransformerEncoder(layer, 2, enable_nested_tensor=False)
        self.asset = nn.Embedding(assets, 8)
        self.category = nn.Embedding(classes, 4)
        self.pattern = nn.Embedding(len(PATTERNS), 4)
        self.head = nn.Sequential(
            nn.Linear(channels * width + 16, 64),
            nn.GELU(),
            nn.Dropout(0.1),
            nn.Linear(64, len(HORIZONS) * len(LEVELS) + 1),
        )

    def forward(self, x, asset, category, pattern):
        b, _, channels = x.shape
        patches = x.transpose(1, 2).unfold(-1, self.patch, self.patch).reshape(b * channels, -1, self.patch)
        z = self.encoder(self.project(patches) + self.position)[:, -1].reshape(b, -1)
        result = self.head(
            torch.cat([z, self.asset(asset), self.category(category), self.pattern(pattern)], 1)
        )
        raw = result[:, :-1].reshape(b, len(HORIZONS), len(LEVELS))
        # Positive successive distances guarantee non-crossing quantiles.
        increments = F.softplus(raw).cumsum(-1)
        q = raw[:, :, 2:3] + (increments - increments[:, :, 2:3])
        return q, result[:, -1]


def pinball(q, y):
    error = y.unsqueeze(-1) - q
    levels = q.new_tensor(LEVELS)
    return torch.maximum(levels * error, (levels - 1) * error).mean()


def train(tapes, keys, epochs=3, seed=17):
    torch.manual_seed(seed)
    net = PatchTST(tapes[0].values.shape[1], len(tapes), max(t.asset_class for t in tapes) + 1)
    optimizer = torch.optim.AdamW(net.parameters(), lr=0.001, weight_decay=0.01)
    loader = DataLoader(Windows(tapes, keys, True), batch_size=128, shuffle=True)
    for _ in range(epochs):
        for x, a, c, p, y, swing in loader:
            optimizer.zero_grad()
            q, logit = net(x, a, c, p)
            loss = pinball(q, y) + 0.1 * F.binary_cross_entropy_with_logits(logit, swing)
            loss.backward()
            nn.utils.clip_grad_norm_(net.parameters(), 1.0, error_if_nonfinite=True)
            optimizer.step()
    return net.eval()


class ChronosMacro:
    """Optional injected Chronos2Pipeline. Caller must check checkpoint provenance."""

    def __init__(self, pipeline, weight=0.2):
        if not 0 <= weight <= 1:
            raise ValueError("invalid blend")
        self.pipeline, self.weight = pipeline, weight

    def blend(self, tape, i, q):
        # Anchor log levels to today's close before forecasting.
        context = np.log(tape.close[max(0, i - 511) : i + 1] / tape.close[i]) / tape.sigma[i]
        outputs, _ = self.pipeline.predict_quantiles(
            inputs=[torch.tensor(context[None, :], dtype=torch.float32)],
            prediction_length=max(HORIZONS),
            quantile_levels=list(LEVELS),
        )
        q = q.copy()
        macro = outputs[0][0, -1].cpu().numpy()
        q[-1] = (1 - self.weight) * q[-1] + self.weight * np.sort(macro)
        return q


@torch.inference_mode()
def predict(net, tapes, keys, adapter=None):
    net.eval()
    results = []
    for batch in DataLoader(Windows(tapes, keys), batch_size=128):
        q, logit = net(*batch)
        results.append((q.numpy(), logit.sigmoid().numpy()))
    q, prob = map(np.concatenate, zip(*results, strict=True))
    if adapter:
        q = np.stack([adapter.blend(tapes[a], i, row) for (a, i), row in zip(keys, q, strict=True)])
    return q, prob


def corridors(spot, sigma, q):
    return spot * np.exp(sigma * q)
