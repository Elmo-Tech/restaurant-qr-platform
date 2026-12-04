#!/usr/bin/env bash
# Onboarding V2 REAL-mode browser journey: reproducible end to end from a checkout with installed dependencies.
#
#   UX_PLAYWRIGHT_MODULE=/abs/path/to/node_modules/playwright-core scripts/release/onboarding-v2-browser-journey.sh
#
# What it does (details and assertions: docs/02-technical/ONBOARDING_V2_BROWSER_JOURNEY.md):
#   1. starts a disposable PostgreSQL 18 container (unique name, random loopback port, integration-sandbox marker),
#   2. applies the committed migrations with `prisma migrate deploy` (never `db push`),
#   3. creates a disposable Platform operator with the documented provisioning script,
#   4. builds and starts the API and the Platform on loopback ports with a temporary upload directory,
#   5. runs tests/release/onboarding-v2-real-journey-browser.mjs for every variant (en/ar x desktop/mobile),
#   6. ALWAYS tears down (processes, container, temporary directories), whatever happened.
#
# Everything secret is a throwaway value generated here. The API, Prisma and Next.js processes run with an EMPTY
# environment plus the variables below, so nothing from your shell is inherited. The only way a real configuration
# could still leak in is a `.env*` file next to the code; the script refuses to run when one exists (see
# ONBOARDING_JOURNEY_ALLOW_DOTENV). Your own Postgres, Docker containers and dev servers are never touched.
#
# Optional environment:
#   UX_PLAYWRIGHT_MODULE               absolute path of an isolated Playwright package (required; see the doc)
#   UX_BROWSER_CHANNEL                 browser channel; default "chrome". Set it empty to use Playwright's own Chromium.
#   ONBOARDING_JOURNEY_NODE            Node 24 binary to use (default: `node` on PATH, which must be v24)
#   ONBOARDING_JOURNEY_VARIANTS        space-separated subset of "en-desktop ar-desktop ar-mobile en-mobile"
#   ONBOARDING_JOURNEY_OUT             directory for screenshots and logs (default: a new directory under $TMPDIR;
#                                      refused when it is inside this repository)
#   ONBOARDING_JOURNEY_PG_IMAGE        PostgreSQL image (default postgres:18)
#   ONBOARDING_JOURNEY_STACK_ONLY=1    start the stack, print how to point the journey at it, and wait (Ctrl-C tears down)
#   ONBOARDING_JOURNEY_ALLOW_DOTENV=1  run although a .env file exists (explicit variables still take precedence)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"

# Never build over a developer's ignored dist/.next/generated files. The outer invocation snapshots the tracked
# working tree to a new temporary directory and runs this script there. Dependencies are shared read-only by convention;
# Prisma's generated client, Next build output, and every server-side write stay inside the disposable snapshot.
if [ "${ONBOARDING_JOURNEY_ISOLATED:-0}" != 1 ]; then
  command -v git >/dev/null 2>&1 || { echo '[journey] ERROR: git is required to create an isolated snapshot.' >&2; exit 2; }
  SNAPSHOT_NODE="${ONBOARDING_JOURNEY_NODE:-$(command -v node || true)}"
  [ -n "$SNAPSHOT_NODE" ] && [ -x "$SNAPSHOT_NODE" ] || { echo '[journey] ERROR: Node 24 is required.' >&2; exit 2; }
  TEMP_ROOT="$(cd "${TMPDIR:-/tmp}" && pwd -P)"
  SNAPSHOT="$(mktemp -d "$TEMP_ROOT/onboarding-v2-snapshot.XXXXXX")"
  cleanup_snapshot() {
    local code=$?
    trap - EXIT
    case "$SNAPSHOT" in "$TEMP_ROOT"/onboarding-v2-snapshot.*) rm -rf -- "$SNAPSHOT" ;; esac
    exit "$code"
  }
  trap cleanup_snapshot EXIT
  SNAPSHOT_ROOT="$ROOT" SNAPSHOT_DEST="$SNAPSHOT" "$SNAPSHOT_NODE" <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = process.env.SNAPSHOT_ROOT;
const dest = process.env.SNAPSHOT_DEST;
const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root }).toString().split('\0').filter(Boolean);
// These new files may still be untracked while the journey is being prepared; after commit they are in tracked.
const added = [
  'apps/api/src/platform/onboarding/onboarding-publication-receipts.ts',
  'apps/api/src/platform/onboarding/onboarding-staging-guard.ts',
  'apps/api/test/onboarding-v2-migration.e2e-spec.ts',
  'apps/platform/src/app/(console)/onboarding/[caseId]/MenuImageRecovery.tsx',
  'tests/release/onboarding-v2-real-journey-browser.mjs',
  'scripts/release/onboarding-v2-browser-journey.sh',
];
for (const relative of new Set([...tracked, ...added])) {
  const src = path.join(root, relative);
  if (!fs.existsSync(src)) continue;
  const out = path.join(dest, relative);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  if (fs.lstatSync(src).isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(src), out);
  else fs.copyFileSync(src, out);
}
for (const relative of ['node_modules', 'apps/api/node_modules', 'apps/platform/node_modules', 'apps/web/node_modules']) {
  const src = path.join(root, relative);
  const out = path.join(dest, relative);
  if (!fs.existsSync(src) || fs.existsSync(out)) continue;
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.symlinkSync(fs.realpathSync(src), out, 'dir');
}
NODE
  : > "$SNAPSHOT/.onboarding-journey-snapshot"
  ONBOARDING_JOURNEY_ISOLATED=1 bash "$SNAPSHOT/scripts/release/onboarding-v2-browser-journey.sh"
  exit $?
fi
case "$ROOT" in
  */onboarding-v2-snapshot.*) [ -f "$ROOT/.onboarding-journey-snapshot" ] || { echo '[journey] ERROR: isolated snapshot marker missing.' >&2; exit 2; } ;;
  *) echo '[journey] ERROR: isolated mode may only run inside the disposable snapshot.' >&2; exit 2 ;;
esac

JOURNEY="$ROOT/tests/release/onboarding-v2-real-journey-browser.mjs"
ALL_VARIANTS="en-desktop ar-desktop ar-mobile en-mobile"
VARIANTS="${ONBOARDING_JOURNEY_VARIANTS:-$ALL_VARIANTS}"
PG_IMAGE="${ONBOARDING_JOURNEY_PG_IMAGE:-postgres:18}"
BROWSER_CHANNEL="${UX_BROWSER_CHANNEL-chrome}"

say() { printf '[journey] %s\n' "$*"; }
die() { printf '[journey] ERROR: %s\n' "$*" >&2; exit 2; }

WORK_DIR=""
OUT_DIR=""
CONTAINER=""
PIDS=""
CREATED_API_DIST=0
CREATED_PLATFORM_NEXT=0
STARTED_AT=$SECONDS

# ---------------------------------------------------------------- teardown (registered before anything is created)
kill_tree() {
  local pid="$1" child
  for child in $(pgrep -P "$pid" 2>/dev/null || true); do kill_tree "$child"; done
  kill -TERM "$pid" 2>/dev/null || true
}
cleanup() {
  local status=$?
  trap - EXIT INT TERM HUP
  set +e
  local pid
  for pid in $PIDS; do kill_tree "$pid"; done
  for pid in $PIDS; do
    local n=0
    while kill -0 "$pid" 2>/dev/null && [ $n -lt 50 ]; do sleep 0.1; n=$((n + 1)); done
    kill -KILL "$pid" 2>/dev/null
    { wait "$pid"; } 2>/dev/null
  done
  if [ -n "$CONTAINER" ]; then
    docker rm -f -v "$CONTAINER" >/dev/null 2>&1 && say "removed container $CONTAINER" || say "WARNING: could not remove container $CONTAINER (remove it manually: docker rm -f -v $CONTAINER)"
  fi
  if [ "$CREATED_API_DIST" = 1 ]; then rm -rf -- "${ROOT:?}/apps/api/dist"; fi
  if [ "$CREATED_PLATFORM_NEXT" = 1 ]; then rm -rf -- "${ROOT:?}/apps/platform/.next"; fi
  if [ -n "$WORK_DIR" ] && [ -d "$WORK_DIR" ]; then
    case "$(basename "$WORK_DIR")" in
      onboarding-v2-journey.*) rm -rf -- "$WORK_DIR" && say "removed temporary directory $WORK_DIR" ;;
    esac
  fi
  [ -n "$OUT_DIR" ] && say "screenshots and logs kept in: $OUT_DIR"
  say "total time $((SECONDS - STARTED_AT)) s, exit status $status"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP

# ---------------------------------------------------------------- preflight (fail early, with a clear message)
command -v docker >/dev/null 2>&1 || die "Docker is not installed or not on PATH (a disposable PostgreSQL 18 container is required)."
docker info >/dev/null 2>&1 || die "The Docker daemon is not reachable. Start Docker and try again."
NODE_BIN="${ONBOARDING_JOURNEY_NODE:-$(command -v node || true)}"
[ -n "$NODE_BIN" ] && [ -x "$NODE_BIN" ] || die "Node was not found. Install Node 24 or set ONBOARDING_JOURNEY_NODE to a Node 24 binary."
NODE_VERSION="$("$NODE_BIN" -p 'process.versions.node')"
case "$NODE_VERSION" in
  24.*) ;;
  *) die "Node 24 is required (repository engines: >=24 <25); $NODE_BIN is v$NODE_VERSION. Set ONBOARDING_JOURNEY_NODE to a Node 24 binary." ;;
esac
NODE_DIR="$(dirname "$NODE_BIN")"
[ -d "$ROOT/node_modules/prisma" ] && [ -d "$ROOT/node_modules/next" ] && [ -d "$ROOT/node_modules/@nestjs/cli" ] \
  || die "Dependencies are not installed. Run 'npm ci' in $ROOT with Node 24 first."
[ -f "$JOURNEY" ] || die "Missing $JOURNEY"
for variant in $VARIANTS; do
  case " $ALL_VARIANTS " in *" $variant "*) ;; *) die "Unknown variant '$variant'. Allowed: $ALL_VARIANTS" ;; esac
done

PLAYWRIGHT_MODULE="${UX_PLAYWRIGHT_MODULE:-}"
[ -n "$PLAYWRIGHT_MODULE" ] || die "UX_PLAYWRIGHT_MODULE is not set. Install an isolated Playwright (do not add it to the workspace):
    npm install --prefix /tmp/pw-iso playwright-core@1.63.0   # then: export UX_PLAYWRIGHT_MODULE=/tmp/pw-iso/node_modules/playwright-core
  and make sure the browser exists (Google Chrome for the default channel 'chrome', or 'npm exec --prefix /tmp/pw-iso -- playwright install chromium' with UX_BROWSER_CHANNEL= empty)."
case "$PLAYWRIGHT_MODULE" in /*) ;; *) die "UX_PLAYWRIGHT_MODULE must be an absolute path (got '$PLAYWRIGHT_MODULE')." ;; esac
UX_PLAYWRIGHT_MODULE="$PLAYWRIGHT_MODULE" UX_BROWSER_CHANNEL="$BROWSER_CHANNEL" "$NODE_BIN" -e '
const { createRequire } = require("node:module");
(async () => {
  const { chromium } = createRequire(process.cwd() + "/")(process.env.UX_PLAYWRIGHT_MODULE);
  const browser = await chromium.launch({ channel: process.env.UX_BROWSER_CHANNEL || undefined });
  await browser.close();
})().catch((error) => { console.error(String(error.message || error).split("\n")[0]); process.exit(1); });
' || die "Playwright could not launch the browser (channel '${BROWSER_CHANNEL:-bundled chromium}') from $PLAYWRIGHT_MODULE. Install Google Chrome, or install Playwright's Chromium and set UX_BROWSER_CHANNEL= (empty)."

if [ "${ONBOARDING_JOURNEY_ALLOW_DOTENV:-0}" != 1 ]; then
  for candidate in "$ROOT"/.env "$ROOT"/.env.local "$ROOT"/.env.development "$ROOT"/.env.production "$ROOT"/.env.test \
    "$ROOT"/apps/api/.env "$ROOT"/apps/api/.env.local "$ROOT"/apps/platform/.env "$ROOT"/apps/platform/.env.local \
    "$ROOT"/apps/platform/.env.development "$ROOT"/apps/platform/.env.production; do
    [ -e "$candidate" ] && die "$candidate exists. The API, Prisma and Next.js read it for any variable this script does not set, and this run must never touch real configuration. Move it away, or set ONBOARDING_JOURNEY_ALLOW_DOTENV=1 to accept that risk."
  done
fi
# A running `next dev` of the Platform owns .next; building over it would break it.
[ -e "$ROOT/apps/platform/.next/dev/lock" ] && die "A Platform dev server seems to be running ($ROOT/apps/platform/.next/dev/lock). Stop it first: this script runs 'next build' in the same directory."
# Build outputs (gitignored) that did not exist before this run are removed again at teardown.
[ -d "$ROOT/apps/api/dist" ] || CREATED_API_DIST=1
[ -d "$ROOT/apps/platform/.next" ] || CREATED_PLATFORM_NEXT=1
say "build outputs created by this run (removed at teardown): api dist=$CREATED_API_DIST, platform .next=$CREATED_PLATFORM_NEXT (1 = yes)"

# ---------------------------------------------------------------- directories
TMP_BASE="$(cd "${TMPDIR:-/tmp}" && pwd -P)"
WORK_DIR="$(mktemp -d "$TMP_BASE/onboarding-v2-journey.XXXXXX")"
mkdir -p "$WORK_DIR/uploads" "$WORK_DIR/home"
if [ -n "${ONBOARDING_JOURNEY_OUT:-}" ]; then
  mkdir -p "$ONBOARDING_JOURNEY_OUT"
  OUT_DIR="$(cd "$ONBOARDING_JOURNEY_OUT" && pwd -P)"
else
  OUT_DIR="$(mktemp -d "$TMP_BASE/onboarding-v2-journey-out.XXXXXX")"
fi
case "$OUT_DIR/" in "$ROOT"/*) die "ONBOARDING_JOURNEY_OUT must not be inside the repository ($OUT_DIR)." ;; esac
mkdir -p "$OUT_DIR/screenshots" "$OUT_DIR/logs"

# ---------------------------------------------------------------- throwaway values and free ports
rand() { "$NODE_BIN" -e 'process.stdout.write(require("node:crypto").randomBytes(Number(process.argv[1])).toString("hex"))' "$1"; }
PORTS="$("$NODE_BIN" -e '
const net = require("node:net");
const servers = Array.from({ length: 4 }, () => net.createServer());
let ready = 0; const ports = [];
servers.forEach((server, index) => server.listen(0, "127.0.0.1", () => {
  ports[index] = server.address().port;
  if (++ready === servers.length) { console.log(ports.join(" ")); servers.forEach((s) => s.close()); }
}));
')"
set -- $PORTS
PG_PORT="$1"; API_PORT="$2"; PLATFORM_PORT="$3"; WEB_PORT="$4"
API_ORIGIN="http://127.0.0.1:$API_PORT"
PLATFORM_ORIGIN="http://127.0.0.1:$PLATFORM_PORT"
WEB_ORIGIN="http://127.0.0.1:$WEB_PORT"   # nothing listens here: the Guest web app is not part of this journey
SUFFIX="$(rand 4)"
CONTAINER="onboarding-v2-journey-pg-$SUFFIX"
DB_NAME="restaurant_qr_journey_${SUFFIX}_test"
DB_USER="restaurant_qr_it"
DB_PASSWORD="ci_disposable_only"
DATABASE_URL="postgresql://$DB_USER:$DB_PASSWORD@127.0.0.1:$PG_PORT/$DB_NAME?schema=public"
ADMIN_EMAIL="operator@example.test"
ADMIN_PASSWORD="Op-$(rand 12)"
say "ports: postgres $PG_PORT, api $API_PORT, platform $PLATFORM_PORT (loopback only); node v$NODE_VERSION"

# The environment every server-side process gets: EMPTY plus this list.
run_clean() {
  env -i PATH="$NODE_DIR:/usr/bin:/bin:/usr/sbin:/sbin" HOME="$WORK_DIR/home" TMPDIR="$WORK_DIR" TZ=UTC LANG=C.UTF-8 \
    NEXT_TELEMETRY_DISABLED=1 \
    DATABASE_URL="$DATABASE_URL" \
    API_HOST=127.0.0.1 API_PORT="$API_PORT" API_PREFIX=/api/v1 \
    CORS_ORIGIN="$WEB_ORIGIN" WEB_URL="$WEB_ORIGIN" PUBLIC_APP_URL="$WEB_ORIGIN" API_URL="$API_ORIGIN" \
    PLATFORM_ORIGIN="$PLATFORM_ORIGIN" PLATFORM_SESSION_COOKIE_NAME=platform_session AUTH_COOKIE_SECURE=false \
    UPLOAD_STORAGE_DRIVER=local UPLOAD_LOCAL_DIR="$WORK_DIR/uploads" \
    RATE_LIMIT_ENABLED=false AI_ENABLED=false AI_GUEST_ENABLED=false REALTIME_ENABLED=false \
    N8N_BACKEND_WEBHOOK_SECRET="disposable-$(rand 16)" N8N_BACKEND_TOOL_SECRET="disposable-$(rand 16)" \
    NEXT_PUBLIC_API_URL="$API_ORIGIN" NEXT_PUBLIC_API_BASE_PATH=/api/v1 API_INTERNAL_URL="$API_ORIGIN" \
    UX_ADMIN_PASSWORD="$ADMIN_PASSWORD" \
    "$@"
}
start_bg() { # name, directory, command...
  local name="$1" dir="$2"; shift 2
  ( cd "$dir" && "$@" ) >"$OUT_DIR/logs/$name.log" 2>&1 &
  PIDS="$PIDS $!"
  disown "$!" 2>/dev/null || true # no "Terminated" job notice at teardown; the pid is still killed by cleanup
  say "started $name (pid $!)"
}
wait_http() { # url, label, seconds
  local url="$1" label="$2" limit="$3" n=0
  until "$NODE_BIN" -e 'fetch(process.argv[1]).then((r)=>process.exit(r.status<500?0:1),()=>process.exit(1))' "$url" 2>/dev/null; do
    n=$((n + 1)); [ $n -ge $((limit * 2)) ] && { tail -n 40 "$OUT_DIR/logs/$label.log" >&2 || true; die "$label did not become ready at $url within $limit s"; }
    sleep 0.5
  done
  say "$label ready ($url)"
}

# ---------------------------------------------------------------- 1. disposable PostgreSQL 18
say "starting $PG_IMAGE as $CONTAINER on 127.0.0.1:$PG_PORT (database $DB_NAME)"
docker run -d --name "$CONTAINER" --label onboarding-v2-journey=1 \
  -e POSTGRES_USER="$DB_USER" -e POSTGRES_PASSWORD="$DB_PASSWORD" -e POSTGRES_DB="$DB_NAME" -e TZ=UTC \
  -p "127.0.0.1:$PG_PORT:5432" "$PG_IMAGE" >"$OUT_DIR/logs/docker-run.log" 2>&1 \
  || { cat "$OUT_DIR/logs/docker-run.log" >&2; die "could not start the PostgreSQL container (is $PG_IMAGE available? it is pulled on first use)"; }
n=0
# The image restarts once after initialising; only the final server accepts TCP connections.
until docker exec "$CONTAINER" pg_isready -h 127.0.0.1 -U "$DB_USER" -d "$DB_NAME" >/dev/null 2>&1; do
  n=$((n + 1)); [ $n -ge 120 ] && { docker logs --tail 30 "$CONTAINER" >&2 || true; die "PostgreSQL did not become ready within 60 s"; }
  sleep 0.5
done
n=0
until docker exec -e PGPASSWORD="$DB_PASSWORD" "$CONTAINER" psql -h 127.0.0.1 -U "$DB_USER" -d "$DB_NAME" -v ON_ERROR_STOP=1 -qtAc "SELECT 1" >/dev/null 2>&1; do
  n=$((n + 1)); [ $n -ge 40 ] && die "PostgreSQL accepts connections but the sandbox role cannot log in"
  sleep 0.5
done
docker exec -e PGPASSWORD="$DB_PASSWORD" "$CONTAINER" psql -h 127.0.0.1 -U "$DB_USER" -d "$DB_NAME" -v ON_ERROR_STOP=1 -qtA \
  -c "COMMENT ON DATABASE $DB_NAME IS 'restaurant-qr-integration-sandbox'" >/dev/null
SERVER_VERSION="$(docker exec -e PGPASSWORD="$DB_PASSWORD" "$CONTAINER" psql -h 127.0.0.1 -U "$DB_USER" -d "$DB_NAME" -qtA -c "SHOW server_version")"
case "$SERVER_VERSION" in 18.*) ;; *) die "expected PostgreSQL 18, got $SERVER_VERSION" ;; esac
say "PostgreSQL $SERVER_VERSION ready and marked as integration sandbox"

# ---------------------------------------------------------------- 2. schema (committed migrations only), 3. operator
in_dir() { local dir="$1"; shift; run_clean bash -c 'cd "$0" && exec "$@"' "$dir" "$@"; }
# step LABEL LOG DIR CMD...: runs CMD cleanly in DIR, logs to LOG, reports the duration, dies with the log tail on failure.
step() {
  local label="$1" log="$OUT_DIR/logs/$2.log" dir="$3" began=$SECONDS; shift 3
  if in_dir "$dir" "$@" >"$log" 2>&1; then say "$label: $((SECONDS - began)) s"; else tail -n 40 "$log" >&2; die "$label failed (full log: $log)"; fi
}
step "prisma generate" prisma-generate "$ROOT/apps/api" "$NODE_BIN" "$ROOT/node_modules/prisma/build/index.js" generate
step "prisma migrate deploy" prisma-migrate "$ROOT/apps/api" "$NODE_BIN" "$ROOT/node_modules/prisma/build/index.js" migrate deploy
say "committed migrations on disk: $(find "$ROOT/apps/api/prisma/migrations" -mindepth 1 -maxdepth 1 -type d | wc -l | tr -d ' ') (all applied; see logs/prisma-migrate.log)"
step "create disposable Platform operator $ADMIN_EMAIL" provision-admin "$ROOT/apps/api" "$NODE_BIN" -r ts-node/register -r ./scripts/nodenext-require-shim.js \
  scripts/provision-platform-admin.ts --email "$ADMIN_EMAIL" --name "Journey operator" --password-env UX_ADMIN_PASSWORD

# ---------------------------------------------------------------- 4. build and start API + Platform
step "api build" api-build "$ROOT/apps/api" "$NODE_BIN" "$ROOT/node_modules/@nestjs/cli/bin/nest.js" build
[ -f "$ROOT/apps/api/dist/main.js" ] || die "API build produced no apps/api/dist/main.js"
# Production images use the default bundler (Turbopack). It refuses a node_modules that is a symlink to somewhere
# outside the repository (typical of a git worktree sharing the main checkout's dependencies); webpack builds the
# same app there. Override with ONBOARDING_JOURNEY_NEXT_BUNDLER=turbopack|webpack.
BUNDLER="${ONBOARDING_JOURNEY_NEXT_BUNDLER:-}"
if [ -z "$BUNDLER" ]; then
  if [ -L "$ROOT/node_modules" ]; then BUNDLER=webpack; else BUNDLER=turbopack; fi
fi
case "$BUNDLER" in turbopack) NEXT_BUNDLER_FLAG="" ;; webpack) NEXT_BUNDLER_FLAG="--webpack" ;; *) die "ONBOARDING_JOURNEY_NEXT_BUNDLER must be turbopack or webpack" ;; esac
say "platform bundler: $BUNDLER"
# The journey looks UI labels up in the console's own i18n tables. Snapshot them now, next to the build, so they
# always match the Platform under test even if the sources change while the run is going.
mkdir -p "$WORK_DIR/i18n"
cp "$ROOT"/apps/platform/src/lib/i18n/*.ts "$WORK_DIR/i18n/"
step "platform build" platform-build "$ROOT/apps/platform" "$NODE_BIN" "$ROOT/node_modules/next/dist/bin/next" build $NEXT_BUNDLER_FLAG

start_bg api "$ROOT/apps/api" run_clean "$NODE_BIN" dist/main.js
start_bg platform "$ROOT/apps/platform" run_clean "$NODE_BIN" "$ROOT/node_modules/next/dist/bin/next" start -H 127.0.0.1 -p "$PLATFORM_PORT"
wait_http "$API_ORIGIN/ready" api 60
wait_http "$PLATFORM_ORIGIN/login" platform 60

UX_ENV=(UX_API_ORIGIN="$API_ORIGIN" UX_PLATFORM_ORIGIN="$PLATFORM_ORIGIN" UX_ADMIN_EMAIL="$ADMIN_EMAIL" UX_ADMIN_PASSWORD="$ADMIN_PASSWORD"
  UX_PLAYWRIGHT_MODULE="$PLAYWRIGHT_MODULE" UX_BROWSER_CHANNEL="$BROWSER_CHANNEL" UX_JOURNEY_OUT="$OUT_DIR/screenshots" UX_I18N_DIR="$WORK_DIR/i18n"
  UX_SKIP_INACTIVE_LABEL_UI=0)

if [ "${ONBOARDING_JOURNEY_STACK_ONLY:-0}" = 1 ]; then
  say "stack is up (STACK_ONLY). In another shell:"
  printf '  UX_API_ORIGIN=%s UX_PLATFORM_ORIGIN=%s UX_ADMIN_EMAIL=%s UX_ADMIN_PASSWORD=%s \\\n  UX_PLAYWRIGHT_MODULE=%s UX_BROWSER_CHANNEL=%s UX_LANG=en UX_VIEWPORT=desktop \\\n  %s %s\n' \
    "$API_ORIGIN" "$PLATFORM_ORIGIN" "$ADMIN_EMAIL" "$ADMIN_PASSWORD" "$PLAYWRIGHT_MODULE" "$BROWSER_CHANNEL" "$NODE_BIN" "$JOURNEY"
  say "waiting; press Ctrl-C (or kill this script) to tear everything down"
  while true; do sleep 3600 & wait $!; done
fi

# ---------------------------------------------------------------- 5. the journey, every variant
FAILED=""
SUMMARY=""
for variant in $VARIANTS; do
  lang="${variant%%-*}"; viewport="${variant#*-}"
  say "=== variant $variant ==="
  t=$SECONDS
  if env PATH="$NODE_DIR:/usr/bin:/bin" HOME="${HOME:-$WORK_DIR/home}" TMPDIR="$TMP_BASE" "${UX_ENV[@]}" UX_LANG="$lang" UX_VIEWPORT="$viewport" \
      "$NODE_BIN" "$JOURNEY" 2>&1 | tee "$OUT_DIR/logs/journey-$variant.log"; then
    SUMMARY="$SUMMARY
  PASS $variant ($((SECONDS - t)) s)"
  else
    FAILED="$FAILED $variant"
    SUMMARY="$SUMMARY
  FAIL $variant ($((SECONDS - t)) s)  -> $OUT_DIR/logs/journey-$variant.log"
  fi
done
say "summary:$SUMMARY"
if [ -n "$FAILED" ]; then
  say "FAILED variants:$FAILED (server logs: $OUT_DIR/logs/api.log, platform.log)"
  exit 1
fi
say "ALL VARIANTS PASSED: $VARIANTS"
