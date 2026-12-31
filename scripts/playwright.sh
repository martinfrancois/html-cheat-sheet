#!/bin/sh
# Runs the Playwright tests inside the official Playwright image whose tag matches the
# installed @playwright/test, so browsers and fonts, and with them the screenshots, are the
# same on every machine and in CI. Arguments go to `playwright test`, for example
# `pnpm run test:e2e --update-snapshots`. Uses podman when there is no docker.
# The run gets the lowest CPU priority, so a laptop or shared machine stays responsive;
# PLAYWRIGHT_WORKERS sets how many browsers run at once (default in playwright.config.ts).
set -eu

# pnpm hands a "--" separator to the script as an argument, and Playwright ignores everything after
# it, so `pnpm run test:e2e -- --update-snapshots` would silently run without updating.
if [ "${1:-}" = "--" ]; then shift; fi

version=$(node -p 'require("@playwright/test/package.json").version')
image="mcr.microsoft.com/playwright:v${version}-noble"
engine=$(command -v docker || command -v podman || true)
if [ -z "$engine" ]; then
  echo "pnpm run test:e2e requires Docker or Podman. Install one and see docs/agents/testing.md for setup." >&2
  exit 1
fi
root=$(pwd)

# :Z gives the container access on SELinux hosts; it is ignored elsewhere. Podman's default limit
# of 2048 processes and threads per container is below what more than two WebKit workers use, and
# WebKit aborts when it can't start a thread; --pids-limit=-1 lifts the limit. DEBUG=pw:browser
# prints the browsers' own output.
exec nice -n 19 "$engine" run --rm --init --ipc=host --pids-limit=-1 \
  --volume "$root:/work:Z" --workdir /work \
  --env CI="${CI:-}" --env PLAYWRIGHT_WORKERS="${PLAYWRIGHT_WORKERS:-}" --env DEBUG="${DEBUG:-}" \
  "$image" ./node_modules/.bin/playwright test "$@"
