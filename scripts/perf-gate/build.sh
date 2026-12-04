#!/usr/bin/env bash
# Run on an ephemeral benchmark worker. The source tree never executes on the host.
set -euo pipefail
repo=$1
sha=$2
out=$3
[[ $sha =~ ^[0-9a-f]{40}$ ]]
stub_dir="$(cd "$(dirname "$0")/qa-stubs" && pwd -P)"
: "${GLOL_PERF_QA_MODULES:=$stub_dir}"
# Only the fixed, public fixture may be given to a PR-controlled build.
[[ "$(cd "$GLOL_PERF_QA_MODULES" && pwd -P)" == "$stub_dir" ]]
: "${GLOL_PERF_WORLD:?set to the installed, pinned development world directory}"
image=node:22-bookworm
volume=$(docker volume create)
container=
cleanup() {
  if [[ -n $container ]]; then docker rm -f "$container" >/dev/null; fi
  docker volume rm "$volume" >/dev/null
}
trap cleanup EXIT
git -C "$repo" archive "$sha" | docker run --rm -i -v "$volume:/src" -w /src "$image" tar xf -
# No credentials or overlay in the networked dependency install.
docker run --rm -v "$volume:/src" -w /src "$image" npm ci --ignore-scripts --no-audit --no-fund > /dev/null 2>&1
container=$(docker create --network none --cap-drop ALL --security-opt no-new-privileges \
  -v "$volume:/src" -v "$GLOL_PERF_QA_MODULES:/overlay:ro" -v "$GLOL_PERF_WORLD:/world:ro" \
  -w /src "$image" bash -euc '
    cp -R /overlay/web/. web/
    mkdir -p rt
    cp /overlay/rt/*.json rt/
    cp -R /world public/world
    git init -q
    # Vite only needs the revision for version.json.
    mkdir -p .git/refs/heads
    echo "$1" > .git/refs/heads/perf
    git symbolic-ref HEAD refs/heads/perf
    node scripts/basis.mjs
    ./node_modules/.bin/vite build web --config web/vite.config.ts
  ' bash "$sha")
docker start "$container" >/dev/null
test "$(docker wait "$container")" = 0
mkdir -p "$out"
docker cp "$container:/src/dist/." "$out/"
python3 - "$out" "$sha" <<'PY'
import json, pathlib, sys
root = pathlib.Path(sys.argv[1]).resolve()
for path in root.rglob('*'):
    if not path.resolve(strict=True).is_relative_to(root) or not (path.is_file() or path.is_dir()):
        raise SystemExit('Invalid build output')
if json.loads((root / 'version.json').read_text())['sha'] != sys.argv[2]:
    raise SystemExit('Unexpected build SHA')
PY
