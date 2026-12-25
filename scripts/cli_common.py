"""Shared CLI argument parsing and output mirroring helpers for build scripts.

Pure Python stdlib utilities used by build_catalog.py and build_epg.py so both
builders expose consistent flags (--out-dir, --sync-web-dir, --timeout) and
web/data mirroring without duplicated parser boilerplate.
"""

from __future__ import annotations

import argparse
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass
import math
from pathlib import Path
import shutil
import sys
from typing import Any

sys.dont_write_bytecode = True


def positive_int(raw: str) -> int:
    """Parse a strictly positive integer CLI argument."""
    try:
        value = int(raw)
    except ValueError as exc:
        raise argparse.ArgumentTypeError(f"invalid integer value: {raw!r}") from exc
    if value < 1:
        raise argparse.ArgumentTypeError(f"must be >= 1, got {value}")
    return value


def positive_float(raw: str) -> float:
    """Parse a strictly positive finite float CLI argument."""
    try:
        value = float(raw)
    except ValueError as exc:
        raise argparse.ArgumentTypeError(f"invalid float value: {raw!r}") from exc
    if not math.isfinite(value) or value <= 0:
        raise argparse.ArgumentTypeError(f"must be a positive finite number, got {raw!r}")
    return value


@dataclass(frozen=True)
class FlagSpec:
    """Declarative specification for a script-specific CLI argument."""

    name: str
    help: str
    arg_type: Callable[[str], Any] | None = None
    default: Any = None
    action: str | None = None

    def register(self, parser: argparse.ArgumentParser) -> None:
        """Register this flag on an ArgumentParser instance."""
        kwargs: dict[str, Any] = {"help": self.help}
        default_val = list(self.default) if isinstance(self.default, list) else self.default
        if self.action is not None:
            kwargs["action"] = self.action
            if default_val is not None:
                kwargs["default"] = default_val
        else:
            kwargs["default"] = default_val
        if self.arg_type is not None:
            kwargs["type"] = self.arg_type
        parser.add_argument(self.name, **kwargs)


@dataclass(frozen=True)
class BuilderCliSpec:
    """Declarative CLI schema shared by catalog and EPG builder scripts."""

    description: str
    config_flag: str
    default_config: Path
    default_timeout: float
    timeout_help: str = "HTTP timeout in seconds"
    extra_flags: tuple[FlagSpec, ...] = ()

    def build_parser(self) -> argparse.ArgumentParser:
        """Construct an ArgumentParser with shared builder flags and extras."""
        parser = argparse.ArgumentParser(description=self.description)
        parser.add_argument(self.config_flag, type=Path, default=self.default_config)
        parser.add_argument("--out-dir", type=Path, default=Path("dist"))
        parser.add_argument("--sync-web-dir", type=Path, default=None, help="Optional directory to mirror outputs")
        parser.add_argument("--timeout", type=positive_float, default=self.default_timeout, help=self.timeout_help)
        for spec in self.extra_flags:
            spec.register(parser)
        return parser

    def parse(self, argv: Sequence[str] | None = None) -> argparse.Namespace:
        """Parse CLI arguments according to this builder specification."""
        return self.build_parser().parse_args(list(argv) if argv is not None else None)


def mirror_outputs(paths: Iterable[Path], target_dir: Path | None) -> None:
    """Copy generated output files into an optional mirror directory (e.g. web/data)."""
    if target_dir is None:
        return
    target_dir.mkdir(parents=True, exist_ok=True)
    for src in paths:
        dst = target_dir / src.name
        if dst.exists() and src.samefile(dst):
            continue
        shutil.copy2(src, dst)
