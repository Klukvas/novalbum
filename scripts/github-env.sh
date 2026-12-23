#!/usr/bin/env bash
# Puts the production settings into the GitHub environment "production". Runs on the owner's computer, needs gh.
#   scripts/github-env.sh                 creates our own secrets that are missing, asks for the missing keys, lists optional ones
#   scripts/github-env.sh NAME ...        asks for these names: a replaced key, or a later value such as CREEM_PRODUCTS
#   pbpaste | scripts/github-env.sh NAME  takes the value from stdin: long values, JSON
# Values reach gh only on stdin and are never printed. GitHub never shows them back, and this script never asks.
set -euo pipefail
cd "$(dirname "$0")/.."
environment=production
launch="docs/LAUNCH.md, step 5"
failed=0

say() { echo "$*" >&2; }
die() { say "$*"; exit 1; }
render() { python3 scripts/env-render.py "$@"; }
in_list() { printf '%s\n' "$2" | grep -qxF -- "$1"; }
spec_field() { printf '%s\n' "$spec" | awk -F'\t' -v name="$1" -v col="$2" '$1 == name { print $col }'; }
is_terminal() { [ -t 0 ]; }
words() { printf '%s' "$1" | tr '\n' ' '; }

command -v gh > /dev/null || die "gh is not installed: brew install gh, then gh auth login ($launch)"
gh auth status > /dev/null 2>&1 || die "gh is not signed in: run gh auth login ($launch)"
for what in secret variable; do
  gh "$what" list --help 2>&1 | grep -q -- '--json' || die "this gh is too old for $what list --json: brew upgrade gh"
done
policy=$(gh api "repos/{owner}/{repo}/environments/$environment" --jq '.deployment_branch_policy' 2> /dev/null) ||
  die "the environment $environment is missing or cannot be read. Create it first: $launch"
if [ -z "$policy" ] || [ "$policy" = null ]; then
  say "warning: environment $environment accepts every branch; limit it to main ($launch)"
fi

spec=$(render --spec)
secrets=$(gh secret list --env "$environment" --json name --jq '.[].name')
variables=$(gh variable list --env "$environment" --json name --jq '.[].name')

# Sets $value: hidden typing for secrets, open typing for variables, or the whole of stdin.
read_value() { # NAME KIND
  value=
  if is_terminal; then
    printf '  %s: ' "$1" >&2
    if [ "$2" = var ]; then IFS= read -r value || true; else IFS= read -rs value || true; say; fi
  else
    value=$(cat)
  fi
  value=${value#"${value%%[![:space:]]*}"}
  value=${value%"${value##*[![:space:]]}"}
  value=${value#"$1="} # a whole NAME=value line pasted from a script's output
}

# The check and the upload are separate commands: a rejected value never reaches gh.
store() { # NAME secret|variable
  printf '%s' "$value" | render --check "$1" || { value=; failed=1; return 0; }
  printf '%s' "$value" | gh "$2" set "$1" --env "$environment" > /dev/null || { value=; failed=1; say "  gh could not save $1"; return 0; }
  say "  saved $1 as a $2, ${#value} characters"
  value=
  if [ "$2" = secret ]; then secrets=$secrets$'\n'$1; else variables=$variables$'\n'$1; fi
}

offer_copy() { # NAME
  is_terminal && command -v pbcopy > /dev/null || return 0
  local answer
  printf '  copy %s to the clipboard for your password manager? [y/N] ' "$1" >&2
  IFS= read -r answer || true
  if [ "$answer" = y ] || [ "$answer" = Y ]; then printf '%s' "$value" | pbcopy; say "  copied; clear the clipboard once it is saved"; fi
}

generate() { # NAME
  value=$(openssl rand -hex 32)
  case $1 in POSTGRES_PASSWORD | BACKUP_PASSPHRASE) offer_copy "$1" ;; esac
  store "$1" secret
}

ask() { # NAME, the value is typed or piped
  local name=$1 kind
  kind=$(spec_field "$name" 2)
  if [ -z "$kind" ]; then say "$name is not in .env.example or scripts/env-prod.spec"; failed=1; return 0; fi
  case $name in NEXT_PUBLIC_*) say "$name is baked into the pages at build time: change it in .env.example"; failed=1; return 0 ;; esac
  if [ "$kind" = generated ] && in_list "$name" "$secrets"; then
    say "$name is already set and is never replaced: the database, backups or signed links use it. See docs/RUNBOOK.md, \"Настройки\"."
    failed=1; return 0
  fi
  read_value "$name" "$kind"
  if [ -z "$value" ]; then say "  skipped $name"; return 0; fi
  # Untagged names may live in either store; an existing secret stays a secret.
  if [ "$kind" = var ] && ! in_list "$name" "$secrets"; then store "$name" variable; else store "$name" secret; fi
  if [ "$kind" != var ] && in_list "$name" "$variables"; then
    say "  $name is also a variable, which stops the rollout: gh variable delete $name --env $environment"
  fi
}

names_where() { # KIND REQUIRED: names of that kind not yet in the secret store
  local name kind required
  while IFS=$'\t' read -r name kind required; do
    [ "$kind" = "$1" ] && [ "$required" = "$2" ] && ! in_list "$name" "$secrets" && printf '%s\n' "$name"
  done <<< "$spec"
  return 0
}

if [ $# -gt 0 ]; then
  is_terminal || [ $# -eq 1 ] || die "stdin carries one value: name exactly one NAME"
  for name in "$@"; do ask "$name"; done
  exit $failed
fi

for name in $(names_where generated yes); do generate "$name"; done
missing=$(names_where secret yes)
if [ -n "$missing" ] && is_terminal; then
  say "Keys of the services. Typing is hidden; Enter skips one for now."
  for name in $missing; do ask "$name"; done
  missing=$(names_where secret yes)
fi
[ -z "$missing" ] || say "still missing, the rollout stops until they are set: scripts/github-env.sh $(words "$missing")"
optional=$(names_where secret no)
[ -z "$optional" ] || say "optional keys still empty: $(words "$optional")"
say "Later values (CREEM_PRODUCTS, LEGAL_ADDRESS, DEMO_ALBUM_TOKEN ...): scripts/github-env.sh NAME. scripts/preflight.sh says what each one blocks."
exit $failed
