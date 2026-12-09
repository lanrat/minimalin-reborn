#!/usr/bin/env bash
# Install the pinned pebble-tool and Pebble SDK (see pebble-versions.env).
# Needs uv. Safe to run again: anything already installed is kept.
set -euo pipefail

source "$(dirname "$0")/pebble-versions.env"

# uv's installer puts uv in ~/.local/bin without adding it to this shell's PATH.
export PATH="$HOME/.local/bin:$PATH"
uv tool install "pebble-tool==${PEBBLE_TOOL_VERSION}"
export PATH="$(uv tool dir --bin):$PATH"

# libpebble2 has invalid escape sequences that Python 3.12+ flags while
# byte-compiling it. Upstream's problem, not ours.
export PYTHONWARNINGS=ignore::SyntaxWarning
# `sdk install` fails when the SDK is already there; `sdk activate` succeeds
# only then, so it doubles as the check.
pebble sdk activate "${PEBBLE_SDK_VERSION}" 2>/dev/null || pebble sdk install "${PEBBLE_SDK_VERSION}"

# On GitHub Actions, put pebble on PATH for the steps that follow.
if [ -n "${GITHUB_PATH:-}" ]; then
  uv tool dir --bin >> "$GITHUB_PATH"
fi
