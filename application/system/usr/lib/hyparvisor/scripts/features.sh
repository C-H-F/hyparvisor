#!/bin/bash
# Installs and removes the features of Hyparvisor: packages that only pull
# in other packages, built from the PKGBUILDs in FEATURES.
#
# Hyparvisor may run this with sudo. Everything that pacman installs from
# the local repository is built here, from root-owned PKGBUILDs, by the
# unprivileged user nobody, and checked to contain nothing but its package
# metadata. The repository belongs to root, so Hyparvisor cannot put
# packages of its own into it.
set -euo pipefail
shopt -s nullglob

FEATURES=/usr/share/hyparvisor/features
PREFIX=hyparvisor-feature-
REPO_DIR=/var/lib/hyparvisor/repo
REPO_DB="$REPO_DIR/hyparvisor-local.db.tar.gz"
REPO_CONF=/etc/pacman.d/hyparvisor-repo.conf

die() {
  echo >&2 "features: $1"
  exit 1
}

usage() {
  echo "Usage: $0 install <feature>... | remove <feature>..."
  exit 2
}

# A feature name, and only one whose PKGBUILD comes with Hyparvisor.
check_name() {
  [[ "$1" =~ ^hyparvisor-feature-[a-z0-9]+(-[a-z0-9]+)*$ ]] \
    || die "$1 is not a feature name."
  [ -f "$FEATURES/$1/PKGBUILD" ] || die "There is no feature $1."
}

# An empty repository owned by root, and its entry in pacman.conf. Nothing
# of an earlier build is kept: older versions let Hyparvisor build into the
# repository itself. Installed features do not need it. pacman-repo.sh
# refuses, with its reason, if pacman.conf has a section of that name that
# Hyparvisor did not write.
prepare_repo() {
  rm -rf -- "$REPO_DIR"
  install -d -m 755 -o root -g root "$REPO_DIR"
  /usr/lib/hyparvisor/scripts/pacman-repo.sh add hyparvisor-local "$REPO_CONF" \
    || die "Could not add the repository of the features to pacman.conf."
}

# The features a feature depends on, from its PKGBUILD.
feature_depends() {
  (
    # shellcheck disable=SC1091
    source "$FEATURES/$1/PKGBUILD"
    for dep in "${depends[@]}"; do
      [[ "$dep" != "$PREFIX"* ]] || echo "$dep"
    done
  )
}

# Builds a feature as nobody and adds it to the repository.
build() {
  local name="$1" work pkg entry
  check_name "$name"
  [ ! -e "$WORK/$name" ] || return 0
  work="$WORK/$name"
  install -d -m 700 -o nobody -g nobody "$work"
  install -m 644 -o nobody -g nobody "$FEATURES/$name/PKGBUILD" "$work/"
  echo "Building $name"
  # -d: a feature has no files, its dependencies come with pacman later.
  (cd "$work" && runuser -u nobody -- env -i PATH=/usr/bin HOME="$work" \
    PKGDEST="$work" BUILDDIR="$work/build" SRCDEST="$work" LANG=C \
    makepkg -d --noconfirm --nocolor)
  pkg=("$work"/"$name"-*.pkg.tar.zst)
  [ ${#pkg[@]} = 1 ] || die "Building $name gave no single package."
  # Nothing but metadata, especially no install script.
  while IFS= read -r entry; do
    case "$entry" in
    .PKGINFO | .BUILDINFO | .MTREE) ;;
    *) die "$name contains $entry, a feature may only contain metadata." ;;
    esac
  done < <(bsdtar -tf "${pkg[0]}")
  install -m 644 -o root -g root "${pkg[0]}" "$REPO_DIR/"
  repo-add -q "$REPO_DB" "$REPO_DIR/$(basename "${pkg[0]}")"
}

# A feature and the features it depends on, those first.
build_with_depends() {
  local dep
  for dep in $(feature_depends "$1"); do
    build_with_depends "$dep"
  done
  build "$1"
}

[ "$(id -u)" = 0 ] || die "Must be run as root."
[ $# -ge 2 ] || usage
command="$1"
shift
for name in "$@"; do check_name "$name"; done

case "$command" in
install)
  WORK="$(mktemp -d /tmp/hyparvisor-features.XXXXXX)"
  chmod 755 "$WORK"
  trap 'rm -rf -- "$WORK"' EXIT
  prepare_repo
  for name in "$@"; do build_with_depends "$name"; done
  pacman -Sy --noconfirm
  pacman -S --needed --noconfirm -- "$@"
  ;;
remove)
  pacman -Rns --noconfirm -- "$@"
  ;;
*)
  usage
  ;;
esac
