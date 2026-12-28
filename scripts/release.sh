#!/usr/bin/env bash
# The only CI entry point. The server owns selection, recovery and publication.
set -euo pipefail
umask 077
# One clock covers both SSH sessions, rendering, transfer and server recovery.
if [ "${1:-}" != --timed ]; then
  exec python3 -I -c '
import os, signal, subprocess, sys, time
if sys.version_info < (3, 12):
    sys.exit("Python 3.12 required")
budget = 600 if sys.argv[2:3] == ["rollback"] else 1200
end = int(time.time()) + budget - 60
with subprocess.Popen(["/bin/bash", sys.argv[1], "--timed", str(end), *sys.argv[2:]], start_new_session=True) as job:
    try:
        sys.exit(job.wait(timeout=budget - 30))
    except subprocess.TimeoutExpired:
        os.killpg(job.pid, signal.SIGTERM)
        sys.exit("release transport timeout")
' "$0" "$@"
fi
until_epoch=$2
[[ $until_epoch =~ ^[0-9]+$ ]] || exit 1
shift 2
cd "$(dirname "$0")/.."
: "${HOST:?}" "${HOST_KEY:?}" "${SSH_KEY:?}"
dir=$(mktemp -d); trap 'rm -rf "$dir"' EXIT
printf '%s\n' "$SSH_KEY" > "$dir/key"
printf '%s\n' "$HOST_KEY" > "$dir/hosts"
unset SSH_KEY
guard='
    verify() {
      python3 -I -c "import os,stat,sys
if sys.version_info < (3,12):
    sys.exit(\"Python 3.12 required\")
for path in sys.argv[1:]:
    info = os.lstat(path)
    directory = path in (\".\", \".release.tools\")
    valid = stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode)
    if not valid or info.st_uid != os.getuid() or info.st_mode & 0o022:
        sys.exit(\"unsafe release installation\")
" "$@"
    }
    verify .
    if [ -e release ] || [ -L release ]; then verify release; fi
    if [ -e .release.tools ] || [ -L .release.tools ]; then verify .release.tools; fi
'
on() {
  ssh -i "$dir/key" -o IdentitiesOnly=yes -o UserKnownHostsFile="$dir/hosts" -o StrictHostKeyChecking=yes \
    -o ConnectTimeout=15 -o ServerAliveInterval=30 -o ServerAliveCountMax=2 "deploy@$HOST" "set -eu; test ! -L /opt/qr-album; cd /opt/qr-album; export RELEASE_UNTIL=$until_epoch; $guard $1"
}

# Install the permanent driver and its operational helpers once, without touching live scripts.
COPYFILE_DISABLE=1 tar cf - scripts/{release-driver.py,release_checks.py,deploy.sh,rollback.sh,clean-images.sh,_prod.sh,preflight.sh,creem-products.sh,restore-check.sh} |
  on 'umask 077
    d=$(mktemp -d .incoming.XXXXXXXX)
    trap '\''rm -rf "$d"'\'' EXIT
    tar xf - -C "$d"
    python3 -I -c "import os,sys
src = sys.argv[1] + \"/scripts\"
if not os.path.lexists(\".release.tools\"):
    os.rename(src, \".release.tools\")
" "$d"
    verify .release.tools .release.tools/release-driver.py .release.tools/release_checks.py
    python3 -I -c "import os
if not os.path.lexists(\"release\"):
    os.link(\".release.tools/release-driver.py\", \"release\")
"
    verify release
    test -x release
    ./release recover </dev/null'

TAG=${TAG:-}
[[ -z $TAG || $TAG =~ ^[0-9a-f]{12}$ ]] || exit 1
mkdir "$dir/send"
if python3 scripts/env-render.py --out "$dir/send/settings" --tag "${1:-release}${TAG:+-$TAG}"; then
  rendered=yes
else
  rendered=no
fi
unset SECRETS_JSON VARS_JSON
if [ "${1:-}" = rollback ]; then
  if [ -z "$TAG" ] || [ "$rendered" = no ]; then
    on "./release rollback $TAG" </dev/null
    exit
  fi
  mkdir "$dir/send/infra"
  action="rollback $TAG"
  TOKEN=
else
  [ "$rendered" = yes ] && [ -n "$TAG" ] || exit 1
  [[ ${PG_TAG:?} =~ ^17-[0-9a-f]{12}$ && ${IMAGE_PREFIX:?} =~ ^ghcr\.io/[a-z0-9._-]+/$ ]] || exit 1
  : "${TOKEN:?}"
  git archive HEAD infra scripts .env.example | tar xf - -C "$dir/send"
  action="activate $TAG $IMAGE_PREFIX $PG_TAG"
fi
COPYFILE_DISABLE=1 tar cf "$dir/archive" -C "$dir/send" .
size=$(wc -c < "$dir/archive" | tr -d ' ')
{ printf '%s\n' "$TOKEN"; cat "$dir/archive"; } | on 'umask 077
  IFS= read -r token
  d=$(mktemp -d .incoming.XXXXXXXX)
  trap '\''rm -rf "$d"'\'' EXIT
  cat > "$d/archive"
  test "$(wc -c < "$d/archive" | tr -d " ")" = '"$size"'
  tar xf "$d/archive" -C "$d"
  find "$d" -type d -exec chmod 700 {} +
  find "$d" -type f -exec chmod go-rwx {} +
  chmod 600 "$d/settings"
  trap - EXIT
  printf "%s\n" "$token" | ./release '"$action"' "$d"'
