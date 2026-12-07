#!/bin/sh
# Installs a release of the server on the Pi, with rollback (card 1.41, ADR-0013)
# [PROPOSED, ADR-0018, rows "Installation layout", "update.sh" and "Migration step of update.sh"].
#
#   sudo sh update.sh /path/to/magicdashboard-<version>-armv7.tar.gz
#
# The admin runs it over SSH, as root, for the first installation and for each update. The
# `.sha256` file must be next to the tarball. The server never runs this script: an update that
# the editor starts waits for ADR-0006 and ADR-0007 (Pending), AGENTS.md rule 10.
#
# Layout:
#   /opt/magicdashboard/releases/<name>/   one folder for each release (the top folder of the tarball)
#   /opt/magicdashboard/current            symlink to releases/<name>, switched atomically (rename)
#   /opt/magicdashboard/backups/<name>-<time>/data/
#                                          the copy of the data folder before the update of <name>
#   /etc/systemd/system/magicdashboard.service   the unit of the installed release
#   /etc/systemd/journald.conf.d/magicdashboard.conf   the journal size limit (card 2.2); a
#                                          rollback keeps it (it is a limit, not a part of a release)
# The script keeps the 3 newest releases (always `current` and the release before it) and the 3
# newest backups.
#
# Steps: verify the checksum, extract, stop the service, copy the data folder, run the migration of
# the new release (`node app/dist/migrate.js`) as the service user, switch `current`, start the
# service, wait for `GET /api/health` = 200.
# Failure found from the exit code of the migration, or because the health check does not
# respond in 60 s (or the service stops): the script stops the service, puts `current` back to
# the previous release and its unit, puts the copy of the data folder back, and starts the
# previous release again.
#
# After the stop of the service, each failure goes to the rollback (or, before the migration,
# starts the previous release again). A lost SSH connection cannot stop the script half-way: it
# ignores SIGHUP, SIGINT and SIGPIPE, the output of the script and of its child processes goes to
# /opt/magicdashboard/update.log (mode 0600), and a message that cannot go to the terminal is not
# an error. Before the stop, a failure removes the extracted release.
#
# Exit codes:
#   0  the release is installed and healthy
#   1  nothing changed (bad argument, checksum, missing user group, config, data folder of another
#      owner, another update runs)
#   2  the migration failed: rolled back (previous release and data folder restored)
#   3  the health check failed (or the unit, the switch or the start of the new release):
#      rolled back (previous release and data folder restored)
#   4  the rollback did not complete: the admin must repair the device (see the messages)
#
# Test-only overrides (pnpm install:check under emulation; never set them on the Pi):
#   MAGICDASHBOARD_HEALTH_TIMEOUT            seconds for the new release (default 60)
#   MAGICDASHBOARD_ROLLBACK_HEALTH_TIMEOUT   seconds for the previous release after a rollback (default 60)
#
# POSIX sh (dash on Debian). Needs coreutils, util-linux (runuser, flock), passwd (useradd) and
# systemd: all are in Raspberry Pi OS.

set -eu

PREFIX=/opt/magicdashboard
SERVICE=magicdashboard
SERVICE_USER=magicdashboard
SERVICE_GROUPS=spi,gpio
UNIT_PATH=/etc/systemd/system/magicdashboard.service
JOURNALD_DROPIN=/etc/systemd/journald.conf.d/magicdashboard.conf
LOG_FILE=$PREFIX/update.log
CONFIG_PATH=/etc/magicdashboard/config.json
LOCK_DIR=/run/magicdashboard
NODE=/usr/local/bin/node
KEEP=3
HEALTH_TIMEOUT=${MAGICDASHBOARD_HEALTH_TIMEOUT:-60}
ROLLBACK_HEALTH_TIMEOUT=${MAGICDASHBOARD_ROLLBACK_HEALTH_TIMEOUT:-60}

# A message that cannot be written (the SSH connection is lost: EIO or EPIPE) is not an error: with
# `set -e`, a failed printf would stop the script after the stop of the service.
TERMINAL=
log() {
  printf 'update.sh: %s\n' "$*" >&2 2>/dev/null || true
  if [ -n "$TERMINAL" ]; then printf 'update.sh: %s\n' "$*" >&8 2>/dev/null || true; fi
}
die() { log "$*"; exit 1; }

# ---- Arguments and checks: nothing changes before they pass ----

[ "$#" -eq 1 ] || die "usage: sudo sh update.sh <magicdashboard-<version>-armv7.tar.gz>"
[ "$(id -u)" -eq 0 ] || die "run it as root (sudo)"
case $HEALTH_TIMEOUT$ROLLBACK_HEALTH_TIMEOUT in *[!0-9]*) die "the health timeouts must be whole seconds" ;; esac

TARBALL=$1
[ -f "$TARBALL" ] || die "$TARBALL does not exist"
TARBALL_DIR=$(cd "$(dirname "$TARBALL")" && pwd)
TARBALL_FILE=$(basename "$TARBALL")
case $TARBALL_FILE in
  magicdashboard-*.tar.gz) NAME=${TARBALL_FILE%.tar.gz} ;;
  *) die "$TARBALL_FILE is not a magicdashboard-<version>-<arch>.tar.gz file" ;;
esac
case $NAME in *[!A-Za-z0-9._+-]*) die "$NAME has a character that is not permitted in a release name" ;; esac
[ -f "$TARBALL_DIR/$TARBALL_FILE.sha256" ] || die "$TARBALL_FILE.sha256 is missing next to the tarball"
(cd "$TARBALL_DIR" && sha256sum --check --strict --quiet "$TARBALL_FILE.sha256") || die "the SHA-256 of $TARBALL_FILE is not correct"

[ -x "$NODE" ] || die "$NODE is missing: install the official Node 22 linux-armv7l binary in /usr/local (card 0.1)"
for group in $(printf '%s' "$SERVICE_GROUPS" | tr ',' ' '); do
  getent group "$group" >/dev/null || die "the group $group does not exist (Raspberry Pi OS has it)"
done
[ -f "$CONFIG_PATH" ] || die "$CONFIG_PATH is missing: write it first (docs/hardware/checklist.md)"

mkdir -p "$PREFIX/releases" "$PREFIX/backups"
chmod 0700 "$PREFIX/backups"
# One update at a time. The lock goes with the process.
exec 9>"$PREFIX/.update.lock"
flock --nonblock 9 || die "another update runs now"

RELEASE=$PREFIX/releases/$NAME
OLD=
if [ -L "$PREFIX/current" ]; then
  OLD=$(basename "$(readlink "$PREFIX/current")")
  [ -d "$PREFIX/releases/$OLD" ] || die "current points to $OLD, which is not in $PREFIX/releases: repair it first"
fi
[ "$OLD" != "$NAME" ] || die "$NAME is already the current release"

# ---- Extract the new release (next to the others, then one rename) ----

STAGING=$PREFIX/releases/.staging.$$
rm -rf "$STAGING" "$RELEASE"
mkdir "$STAGING"
if ! tar -xzf "$TARBALL_DIR/$TARBALL_FILE" -C "$STAGING" --no-same-owner; then
  rm -rf "$STAGING"
  die "the extraction of $TARBALL_FILE failed"
fi
for file in app/dist/main.js app/dist/migrate.js infra/systemd/magicdashboard.service; do
  if [ ! -f "$STAGING/$NAME/$file" ]; then
    rm -rf "$STAGING"
    die "$TARBALL_FILE has no $NAME/$file"
  fi
done
mv "$STAGING/$NAME" "$RELEASE"
rm -rf "$STAGING"
# Until the stop of the service, each exit (also a failed command under `set -e`) removes the
# extracted release: nothing else changed.
trap 'rm -rf "$RELEASE"' EXIT
# The modification time orders the releases for the clean-up (tar keeps the build time).
touch "$RELEASE"
log "extracted $NAME"

# ---- The service user ----

if id -u "$SERVICE_USER" >/dev/null 2>&1; then
  usermod --append --groups "$SERVICE_GROUPS" "$SERVICE_USER"
else
  useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin --groups "$SERVICE_GROUPS" "$SERVICE_USER"
  log "made the user $SERVICE_USER (groups $SERVICE_GROUPS)"
fi

# Runs `node app/dist/migrate.js [args]` of the release folder $1 as the service user, with the
# environment of the unit.
migrate_js() {
  dir=$1
  shift
  (cd "$dir" && runuser -u "$SERVICE_USER" -- env NODE_ENV=production "$NODE" app/dist/migrate.js "$@")
}

# The paths of the device, from the config, as the new release reads it.
PATHS=$(migrate_js "$RELEASE" --print-paths) || die "the new release cannot read $CONFIG_PATH (see the message above); nothing changed"
DATA_DIR=$(printf '%s\n' "$PATHS" | sed -n 1p)
HEALTH_URL=$(printf '%s\n' "$PATHS" | sed -n 2p)
case $DATA_DIR in /?*) ;; *) die "the data folder \"$DATA_DIR\" is not an absolute path; nothing changed" ;; esac
[ "$DATA_DIR" != / ] || die "the data folder cannot be /; nothing changed"
# The script makes the data folder for the service user, and never changes the owner or the mode
# of a folder that exists: the copy and the rollback (`rm -rf`, `cp -a`) act on the whole folder,
# so a folder of another owner (for example a wrong dataDir such as /var/lib) stops the update.
if [ -e "$DATA_DIR" ] || [ -L "$DATA_DIR" ]; then
  owner=$(stat -c %U "$DATA_DIR")
  if [ -L "$DATA_DIR" ] || [ ! -d "$DATA_DIR" ] || [ "$owner" != "$SERVICE_USER" ]; then
    die "the data folder $DATA_DIR must be a folder of the user $SERVICE_USER (owner now: $owner): correct dataDir in $CONFIG_PATH or the folder; nothing changed"
  fi
else
  install -d -o "$SERVICE_USER" -g "$SERVICE_USER" -m 0750 "$DATA_DIR"
fi

# ---- Health check (monotonic time: the Pi has no hardware clock) ----

uptime_s() { cut -d. -f1 /proc/uptime; }

# Waits until GET /api/health answers 200, at most $1 seconds. Stops early if the service stops.
wait_healthy() {
  deadline=$(($(uptime_s) + $1))
  while [ "$(uptime_s)" -lt "$deadline" ]; do
    if "$NODE" -e 'fetch(process.argv[1], { signal: AbortSignal.timeout(5000) }).then((r) => process.exit(r.status === 200 ? 0 : 1), () => process.exit(1))' "$HEALTH_URL"; then
      return 0
    fi
    systemctl is-active --quiet "$SERVICE" || return 1
    sleep 1
  done
  return 1
}

# ---- Stop, copy the data folder, migrate ----

# From the stop to the end, a lost SSH connection (SIGHUP, then EIO or EPIPE on each write to the
# terminal) or Ctrl+C (SIGINT) does not stop the script half-way: the update or the rollback
# completes (the health timeouts limit the time). The output of the script and of its child
# processes (the migration) goes to the log file; the messages of `log` also go to the terminal
# (fd 8) while it is there.
trap '' HUP INT PIPE
log "the messages from here on are also in $LOG_FILE"
(umask 077 && : >>"$LOG_FILE")
exec 8>&2
TERMINAL=8
exec >>"$LOG_FILE" 2>&1
log "---- $(date -u +%Y-%m-%dT%H:%M:%SZ) install $NAME (previous: ${OLD:-none})"
# From here on, abort_before_migration and rollback remove the new release.
trap - EXIT

# Starts the previous release again after a failure before the migration (the data did not
# change), then exits with 1.
abort_before_migration() {
  log "$1; nothing changed"
  rm -rf "$RELEASE"
  if [ -n "$OLD" ]; then systemctl start "$SERVICE" || log "the start of $OLD failed: see journalctl -u $SERVICE"; fi
  exit 1
}

if systemctl is-active --quiet "$SERVICE"; then
  log "stop $SERVICE"
  systemctl stop "$SERVICE" || abort_before_migration "the stop of $SERVICE failed"
fi

BACKUP=$PREFIX/backups/$NAME-$(date -u +%Y%m%dT%H%M%SZ)
{ mkdir -p "$BACKUP" && cp -a "$DATA_DIR" "$BACKUP/data.partial" && mv "$BACKUP/data.partial" "$BACKUP/data" && sync; } || {
  rm -rf "$BACKUP"
  abort_before_migration "the copy of $DATA_DIR to $BACKUP failed"
}
log "copied $DATA_DIR to $BACKUP/data"

# Puts the data folder back as it was before the update.
restore_data() {
  rm -rf "$DATA_DIR" && cp -a "$BACKUP/data" "$DATA_DIR" && sync && log "restored $DATA_DIR from $BACKUP/data"
}

# Points `current` to releases/$1, in one rename.
switch_current() {
  rm -f "$PREFIX/current.new" && ln -s "releases/$1" "$PREFIX/current.new" && mv -T "$PREFIX/current.new" "$PREFIX/current"
}

install_unit() {
  install -m 0644 "$PREFIX/releases/$1/infra/systemd/magicdashboard.service" "$UNIT_PATH" && systemctl daemon-reload && systemctl enable --quiet "$SERVICE"
}

# The journal size limit of the release $1 (card 2.2), if it has one and it is different. A failure
# is only a message: the limit must not stop an update after the stop of the service. journald
# reads its drop-ins only at its start, so a changed limit restarts it (the streams of the
# services stay open: journald keeps them in its file descriptor store).
install_journald_limit() {
  src=$PREFIX/releases/$1/infra/journald/magicdashboard.conf
  [ -f "$src" ] || return 0
  if [ -f "$JOURNALD_DROPIN" ] && cmp -s "$src" "$JOURNALD_DROPIN"; then return 0; fi
  if mkdir -p "$(dirname "$JOURNALD_DROPIN")" && install -m 0644 "$src" "$JOURNALD_DROPIN"; then
    log "installed the journal limit $JOURNALD_DROPIN"
    systemctl try-restart systemd-journald 2>/dev/null || log "the restart of systemd-journald failed: the limit applies at the next boot"
  else
    log "the journal limit $JOURNALD_DROPIN cannot be installed: the update goes on without it"
  fi
}

# Back to the previous release with the data of before the update, then exit with $1.
rollback() {
  code=$1
  systemctl stop "$SERVICE" 2>/dev/null || true
  restore_data || { log "the restore of $DATA_DIR failed: copy $BACKUP/data back by hand"; exit 4; }
  if [ -z "$OLD" ]; then
    rm -f "$PREFIX/current"
    systemctl disable --quiet "$SERVICE" 2>/dev/null || true
    rm -rf "$RELEASE"
    log "rolled back: there was no previous release; the service stays stopped"
    exit "$code"
  fi
  switch_current "$OLD" || { log "the switch of current back to $OLD failed"; exit 4; }
  if [ -f "$PREFIX/releases/$OLD/infra/systemd/magicdashboard.service" ]; then
    install_unit "$OLD" || { log "the installation of the unit of $OLD failed"; exit 4; }
  fi
  rm -rf "$RELEASE"
  systemctl start "$SERVICE" || true
  if wait_healthy "$ROLLBACK_HEALTH_TIMEOUT"; then
    log "rolled back to $OLD; it is healthy"
    exit "$code"
  fi
  log "rolled back to $OLD, but it does not respond on $HEALTH_URL: see journalctl -u $SERVICE"
  exit 4
}

# The SPI lock folder (systemd makes it only while the service runs); the migration takes the lock.
install -d -o "$SERVICE_USER" -g "$SERVICE_USER" -m 0750 "$LOCK_DIR" || {
  log "the lock folder $LOCK_DIR cannot be made: roll back"
  rollback 2
}
log "migrate the data with $NAME"
if ! migrate_js "$RELEASE"; then
  log "the migration of $NAME failed (its messages are in $LOG_FILE): roll back"
  # The `current` symlink did not change: only the data goes back.
  rollback 2
fi

# ---- Switch and start ----

install_unit "$NAME" || { log "the installation of the unit of $NAME failed: roll back"; rollback 3; }
install_journald_limit "$NAME"
switch_current "$NAME" || { log "the switch of current to $NAME failed: roll back"; rollback 3; }
log "current -> releases/$NAME; start $SERVICE"
systemctl start "$SERVICE" || { log "the start of $NAME failed: roll back"; rollback 3; }
if ! wait_healthy "$HEALTH_TIMEOUT"; then
  log "$NAME does not respond 200 on $HEALTH_URL in $HEALTH_TIMEOUT s: roll back"
  rollback 3
fi
log "$NAME is installed and healthy"

# ---- Clean-up: keep the $KEEP newest releases (always current and $OLD) and backups ----

# `ls -t` gives the order by time; the names have no space (the check of NAME above).
count=0
# shellcheck disable=SC2045
for dir in $(ls -1t "$PREFIX/releases"); do
  count=$((count + 1))
  if [ "$count" -gt "$KEEP" ] && [ "$dir" != "$NAME" ] && [ "$dir" != "$OLD" ]; then
    rm -rf "${PREFIX:?}/releases/$dir"
    log "removed the old release $dir"
  fi
done
count=0
# shellcheck disable=SC2045
for dir in $(ls -1t "$PREFIX/backups"); do
  count=$((count + 1))
  if [ "$count" -gt "$KEEP" ]; then
    rm -rf "${PREFIX:?}/backups/$dir"
  fi
done
exit 0
