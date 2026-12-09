#!/bin/sh
# Installs or upgrades claude-constellation from a GitHub release, without cloning the repo:
#
#   curl -fsSL https://raw.githubusercontent.com/MrMichou/claude-constellation/main/bootstrap.sh | sh
#   curl -fsSL .../bootstrap.sh | sh -s -- [--version X.Y.Z] [options]
#
# It unpacks the release tarball into ${XDG_DATA_HOME:-~/.local/share}/claude-constellation-X.Y.Z,
# which must stay there (the hooks, the Awesome module and the commands link into it), then runs
# its install-arch.sh (Arch Linux: packages through sudo, rc.lua line) or else `node install.js`.
# An install found elsewhere (a git clone, an older release) is uninstalled first, with its own
# install.js, so the two never run side by side; the rc.lua line and your settings stay. Older
# release folders under the data dir are then deleted. A git clone is never deleted.
#
#   --version X.Y.Z   install this release instead of the latest
#   --uninstall       remove the hooks, links and commands (and the rc.lua line install-arch.sh
#                     added), then delete the release folder; packages stay
#   other options     passed to install-arch.sh: --lock-only --no-deps --no-rc --restart
#                     (only --lock-only is used without pacman)
#
# CONSTELLATION_REPO (owner/name) and CONSTELLATION_RELEASES (base URL, any curl URL) override
# where releases come from.
set -eu

REPO=${CONSTELLATION_REPO:-MrMichou/claude-constellation}
RELEASES=${CONSTELLATION_RELEASES:-https://github.com/$REPO/releases}
DATA=${XDG_DATA_HOME:-$HOME/.local/share}
SETTINGS=$HOME/.claude/settings.json
MODULE_LINK=$HOME/.config/awesome/ui/desktop/claude_constellation # where install.js links it

say() { printf '\033[1;34m::\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m::\033[0m %s\n' "$*" >&2; }
die() { printf 'bootstrap.sh: %s\n' "$*" >&2; exit 1; }

# The folder of the install in use, if any: from the module link, a command link, or the hook
# command in settings.json (the lock-only install has no module link).
current_root() {
  for l in "$MODULE_LINK" "$HOME/.local/bin/constellation-lock" "$HOME/.local/bin/constellation-layout"; do
    if [ -L "$l" ]; then
      t=$(readlink "$l")
      case "$t" in
        */awesome/claude_constellation) r=${t%/awesome/claude_constellation} ;;
        */bin/constellation-*) r=${t%/bin/constellation-*} ;;
        *) continue ;;
      esac
      [ -f "$r/install.js" ] && { printf '%s\n' "$r"; return; }
    fi
  done
  if [ -f "$SETTINGS" ]; then
    t=$(grep -o "/[^ '\"]*/hooks/track\.js" "$SETTINGS" | grep claude-constellation | head -n 1 || true)
    r=${t%/hooks/track.js}
    [ -n "$t" ] && [ -f "$r/install.js" ] && printf '%s\n' "$r"
  fi
  return 0
}

has_pacman() { command -v pacman >/dev/null 2>&1; }

# The installer of folder $1, with the options given ($2...).
run_installer() {
  dir=$1; shift
  if has_pacman; then
    bash "$dir/install-arch.sh" "$@"
  else
    command -v node >/dev/null 2>&1 || die "node is missing: install Node.js, then run this again"
    lock=
    for a in "$@"; do
      case "$a" in
        --lock-only) lock=--lock-only ;;
        --uninstall) lock=--uninstall ;;
      esac
    done
    node "$dir/install.js" $lock
    case "$lock" in
      --uninstall) ;;
      --lock-only) say "Lock screen installed. Lock with:  constellation-lock" ;;
      *) say 'Add to ~/.config/awesome/rc.lua, after beautiful.init(...) and before require("ui"):'
         say '  pcall(require, "ui.desktop.claude_constellation")' ;;
    esac
  fi
}

# Delete the release folders we unpacked, except $1 (never a git clone).
prune() {
  for d in "$DATA"/claude-constellation-*/; do
    d=${d%/}
    [ -d "$d" ] && [ "$d" != "${1:-}" ] && [ -f "$d/install.js" ] && [ ! -e "$d/.git" ] || continue
    rm -rf "$d"
    say "Deleted $d"
  done
}

main() {
  version= uninstall=0
  pass=
  while [ $# -gt 0 ]; do
    case "$1" in
      --version) [ $# -ge 2 ] || die "--version needs X.Y.Z"; version=${2#v}; shift ;;
      --version=*) version=${1#--version=}; version=${version#v} ;;
      --uninstall) uninstall=1 ;;
      --lock-only|--no-deps|--no-rc|--restart) pass="$pass $1" ;;
      -h|--help) sed -n '2,21s/^# \{0,1\}//p' "$0" 2>/dev/null || true; exit 0 ;;
      *) die "unknown option '$1'" ;;
    esac
    shift
  done
  [ "$(id -u)" -ne 0 ] || die "run it as your user, not root (it installs into your \$HOME)"

  prev=$(current_root)

  if [ "$uninstall" -eq 1 ]; then
    [ -n "$prev" ] || { say "Nothing installed."; prune; exit 0; }
    run_installer "$prev" --uninstall
    prune
    say "Uninstalled. Your settings in ~/.config/claude-constellation stay."
    exit 0
  fi

  command -v curl >/dev/null 2>&1 || die "curl is missing"
  command -v tar >/dev/null 2>&1 || die "tar is missing"

  if [ -z "$version" ]; then
    url=$(curl -fsSLI -o /dev/null -w '%{url_effective}' "$RELEASES/latest") ||
      die "cannot reach $RELEASES/latest"
    version=${url##*/tag/v}
    case "$version" in
      [0-9]*.[0-9]*.[0-9]*) ;;
      *) die "no release found at $RELEASES/latest" ;;
    esac
  fi
  name=claude-constellation-$version
  dest=$DATA/$name

  if [ -f "$dest/install.js" ]; then
    say "$name is already unpacked in $dest"
  else
    mkdir -p "$DATA"
    tmp=$(mktemp -d "$DATA/.claude-constellation-dl.XXXXXX")
    trap 'rm -rf "$tmp"' EXIT
    say "Downloading $name"
    curl -fsSL -o "$tmp/$name.tar.gz" "$RELEASES/download/v$version/$name.tar.gz" ||
      die "cannot download release v$version"
    if curl -fsSL -o "$tmp/SHA256SUMS" "$RELEASES/download/v$version/SHA256SUMS" 2>/dev/null; then
      sum=$(grep " \*\{0,1\}$name.tar.gz\$" "$tmp/SHA256SUMS" | cut -d' ' -f1)
      [ -n "$sum" ] || die "SHA256SUMS of v$version does not list $name.tar.gz"
      if command -v sha256sum >/dev/null 2>&1; then
        got=$(sha256sum "$tmp/$name.tar.gz" | cut -d' ' -f1)
      else
        got=$(shasum -a 256 "$tmp/$name.tar.gz" | cut -d' ' -f1)
      fi
      [ "$got" = "$sum" ] || die "checksum mismatch for $name.tar.gz"
      say "Checksum OK"
    else
      warn "v$version publishes no SHA256SUMS: the tarball is not checked"
    fi
    tar -xzf "$tmp/$name.tar.gz" -C "$tmp"
    [ -f "$tmp/$name/install.js" ] || die "$name.tar.gz has no $name/install.js"
    mv "$tmp/$name" "$dest"
    rm -rf "$tmp"
    trap - EXIT
    say "Unpacked into $dest"
  fi

  # Another install's command links are not replaced by the new install.js (they are not its
  # own), and its hooks would run next to the new ones: uninstall it with its own installer.
  # install.js only, so the rc.lua line and the packages stay.
  if [ -n "$prev" ] && [ "$prev" != "$dest" ]; then
    say "Uninstalling the previous install in $prev"
    if command -v node >/dev/null 2>&1; then
      node "$prev/install.js" --uninstall >/dev/null ||
        warn "could not uninstall $prev: run  node $prev/install.js --uninstall"
    else
      warn "node is missing: cannot uninstall $prev first"
    fi
  fi

  # shellcheck disable=SC2086 # $pass holds whole words, no spaces inside
  if ! run_installer "$dest" $pass; then
    [ -n "$prev" ] && [ "$prev" != "$dest" ] &&
      warn "Install failed. To go back to the previous one:  node $prev/install.js"
    exit 1
  fi
  prune "$dest"
  say "claude-constellation $version installed from $dest (keep that folder)."
  say "Upgrade later by running this script again."
}

# Everything runs from main, called once the whole script is read: piped into sh, nothing a
# command run here reads from stdin can eat the rest of the script.
main "$@"
