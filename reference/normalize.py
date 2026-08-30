"""
Reference normalisation for POS <-> settlement reconciliation.

The settlement side rewrites POS references in one of three styles per case.
Crucially the `suffixed` style REVERSES field order (sequence before year),
so naive punctuation-stripping silently fails on those cases.

We parse every reference into a structured RefKey (year, sequence) so that
comparison is semantic rather than textual, and expose a set of fuzzy
variants that tolerate the single-digit corruption present in the data.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Optional

# Ordered most-specific first. Each entry: (compiled pattern, style, group order)
# group order "ys" = (year, seq); "sy" = (seq, year)
_PATTERNS = [
    (re.compile(r"^INV[-_](\d{4})[-_](\d+)$", re.I), "pos_canonical", "ys"),
    (re.compile(r"^(\d+)\s*/\s*(\d{4})\s*/\s*INV$", re.I), "suffixed", "sy"),
    (re.compile(r"^INV(\d{4})(\d+)$", re.I), "concat_prefixed", "ys"),
    (re.compile(r"^(\d{4})(\d{6})$"), "digits", "ys"),
]

# Plausible invoice years. Guards the bare-digits branch from splitting a
# 10-digit string in the wrong place if the generator ever changes width.
_YEAR_LO, _YEAR_HI = 2000, 2099


@dataclass(frozen=True)
class RefKey:
    """Structured form of a reference."""

    year: Optional[int]
    seq: Optional[int]
    style: str
    raw: str

    @property
    def parsed(self) -> bool:
        return self.year is not None and self.seq is not None

    @property
    def exact(self) -> str:
        """Canonical key. Equal across styles for an uncorrupted pair."""
        if not self.parsed:
            return f"RAW:{self.raw.strip().lower()}"
        return f"{self.year}-{self.seq}"

    @property
    def seq_str(self) -> str:
        """Sequence as digits, zero-padded to 6 (the generator's native width)."""
        return "" if self.seq is None else str(self.seq).zfill(6)

    def blocking_keys(self) -> set[str]:
        """
        Cheap candidate-generation keys. Two references that differ by a single
        digit substitution will always share at least one of these, because
        masking each position in turn is guaranteed to mask the corrupt digit.

        Used to avoid an O(n^2) all-pairs comparison.
        """
        if not self.parsed:
            return {self.exact}
        s = self.seq_str
        keys = {f"E:{self.year}-{self.seq}"}
        for i in range(len(s)):
            keys.add(f"M{i}:{self.year}-{s[:i]}_{s[i + 1:]}")
        return keys


def parse_reference(ref: str) -> RefKey:
    """Parse a reference of any known style into a RefKey."""
    s = (ref or "").strip()
    for pattern, style, order in _PATTERNS:
        m = pattern.match(s)
        if not m:
            continue
        a, b = m.group(1), m.group(2)
        year_s, seq_s = (a, b) if order == "ys" else (b, a)
        try:
            year, seq = int(year_s), int(seq_s)
        except ValueError:
            continue
        if not (_YEAR_LO <= year <= _YEAR_HI):
            continue
        return RefKey(year=year, seq=seq, style=style, raw=s)

    # Last resort: pull any 4-digit year-looking run plus the longest digit run.
    digits = re.sub(r"\D", "", s)
    if len(digits) >= 8:
        year = int(digits[:4])
        if _YEAR_LO <= year <= _YEAR_HI:
            return RefKey(year=year, seq=int(digits[4:]), style="salvaged", raw=s)
    return RefKey(year=None, seq=None, style="unparsed", raw=s)


def digit_distance(a: RefKey, b: RefKey) -> Optional[int]:
    """
    Number of differing digit positions between two sequences of equal width,
    or None if they aren't comparable. Returns a large number for differing
    widths so callers can treat it as 'far'.
    """
    if not (a.parsed and b.parsed):
        return None
    if a.year != b.year:
        return None
    x, y = a.seq_str, b.seq_str
    if len(x) != len(y):
        return 99
    return sum(1 for p, q in zip(x, y) if p != q)


def reference_similarity(a: RefKey, b: RefKey) -> float:
    """
    Reference signal in [0, 1].

    Exact structured equality scores 1.0. A single corrupted digit still
    carries real evidence, so it scores well above zero rather than being
    discarded -- this is what lets amount and time confirm a true match whose
    reference was damaged in transit.
    """
    if not (a.parsed and b.parsed):
        return 1.0 if a.exact == b.exact else 0.0
    if a.year != b.year:
        return 0.0
    d = digit_distance(a, b)
    if d is None or d >= 99:
        return 0.0
    return {0: 1.0, 1: 0.62, 2: 0.22}.get(d, 0.0)


def detect_style(references) -> str:
    """Modal style across a list of raw reference strings."""
    from collections import Counter

    c = Counter(parse_reference(r).style for r in references)
    return c.most_common(1)[0][0] if c else "unknown"
