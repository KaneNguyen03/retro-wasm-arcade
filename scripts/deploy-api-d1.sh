#!/usr/bin/env bash
# Sourced by scripts/deploy-api.sh and scripts/deploy-api-poc.sh, from
# server/: how a deploy takes its D1 database id from the environment, so
# that server/wrangler.toml holds only placeholders (docs/backend.md,
# "Provisioning and deploy").
#
#   d1_deploy_config <script> <variable> <other variable> <placeholder> <database name> <docs> [wrangler option...]
#
# Stops the script before anything is deployed unless:
# - <variable> holds a D1 database id, and not the one in <other variable>;
# - wrangler.toml holds <placeholder> on exactly one line, a database_id line;
# - Cloudflare says that id is the account's database named <database name>
#   (`wrangler d1 list --json` with the options given; its answer is read
#   and never shown).
# Then `config` is a copy of wrangler.toml with the id in the placeholder's
# place, for --config on every wrangler call: a file with a name of its own
# in server/ (git-ignored), readable by its owner only. `logs` is a
# temporary folder that wrangler's log file goes to (WRANGLER_LOG_PATH):
# wrangler logs the id when it applies migrations, by default under its own
# config folder. Both are removed on exit. Sets WRANGLER_CMD; WRANGLER
# replaces the wrangler command (tests use a fake).
d1_deploy_config() {
  local script="$1" variable="$2" other="$3" placeholder="$4" name="$5" docs="$6"
  shift 6
  local id="${!variable:-}"
  if [[ ! "$id" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ || "$id" == 00000000-0000-0000-0000-* ]]; then
    echo "$script: $variable is missing or is not a D1 database id." >&2
    echo "Set it to the id of the database named $name ($docs): the repository holds only a placeholder. Nothing was deployed." >&2
    exit 1
  fi
  if [[ "$id" == "${!other:-}" ]]; then
    echo "$script: $variable and $other hold the same id. Production and the PoC each have a database of their own. Nothing was deployed." >&2
    exit 1
  fi
  if [[ "$(grep -cF -- "\"$placeholder\"" wrangler.toml)" != 1 ]] || ! grep -qxF -- "database_id = \"$placeholder\"" wrangler.toml; then
    echo "$script: server/wrangler.toml must hold the placeholder database id ($placeholder) on exactly one line, a database_id line. Nothing was deployed." >&2
    exit 1
  fi
  logs="$(mktemp -d)"
  local made
  made="$(mktemp wrangler.deploy.XXXXXX)"
  config="$made.toml"
  trap 'rm -rf "$logs" "$config" "${config%.toml}"' EXIT
  sed "s/^database_id = \"$placeholder\"\$/database_id = \"$id\"/" wrangler.toml >"$made"
  mv "$made" "$config"

  if [[ -z "${WRANGLER:-}" ]]; then
    [[ -x node_modules/.bin/wrangler ]] || npm ci --no-audit --no-fund
    WRANGLER=node_modules/.bin/wrangler
  fi
  read -r -a WRANGLER_CMD <<<"$WRANGLER"
  export WRANGLER_SEND_METRICS=false WRANGLER_LOG_PATH="$logs/wrangler.log"

  local found
  if ! "${WRANGLER_CMD[@]}" d1 list --json "$@" --config "$config" >"$logs/databases.json" 2>/dev/null \
    || ! found="$(node -e 'const all = JSON.parse(require("fs").readFileSync(0, "utf8")); const db = all.find((d) => d.uuid === process.argv[1]); process.stdout.write(db ? String(db.name) : "");' "$id" <"$logs/databases.json" 2>/dev/null)"; then
    echo "$script: could not read the account's D1 databases from Cloudflare. Nothing was deployed." >&2
    echo "Run \`WRANGLER_WRITE_LOGS=false npx wrangler d1 list\` in server/ to see why. Its output names every database of the account: keep it to yourself, and without that variable wrangler also keeps it in a log file." >&2
    exit 1
  fi
  if [[ "$found" != "$name" ]]; then
    echo "$script: $variable is not the id of the database named $name in this Cloudflare account. Nothing was deployed." >&2
    exit 1
  fi
}
