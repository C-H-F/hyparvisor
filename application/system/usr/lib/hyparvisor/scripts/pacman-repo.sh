#!/bin/bash
# Adds and removes a repository of Hyparvisor in pacman.conf, which belongs
# to the administrator of the host. Hyparvisor writes a repository as a
# block of exactly two lines,
#
#   [<name>]
#   Include = <file>
#
# and keeps everything else in the file as it is. It never changes a
# section it did not write:
#
#   pacman-repo.sh add <name> <file>     adds the block, unless there is one
#   pacman-repo.sh remove <name> <file>  removes the block, if it is ours
#
# Exit codes: 0 done or nothing to do, 1 failure, 3 a section of that name
# is not as Hyparvisor writes it and was left alone. Every refusal says why
# on stderr. The new file is checked with pacman-conf before it replaces the
# old one, keeps its owner and mode, and replaces it as a whole.
#
# Not for sudo: only scripts of Hyparvisor that run as root call it.
# PACMAN_CONF selects another file, for tests.
set -euo pipefail

CONF="${PACMAN_CONF:-/etc/pacman.conf}"

warn() {
  echo >&2 "pacman-repo: $1"
}

die() {
  warn "$1"
  exit 1
}

usage() {
  echo >&2 "Usage: $0 add|remove <name> <include file>"
  exit 2
}

[ $# = 3 ] || usage
command="$1"
name="$2"
include="$3"
[[ "$name" =~ ^[a-z0-9][a-z0-9-]*$ ]] || die "$name is not a repository name."
[[ "$include" =~ ^/[A-Za-z0-9._/-]+$ ]] || die "$include is not a file name."

# A link is followed, so it stays a link to the changed file.
target="$(readlink -f -- "$CONF")"
[ -f "$target" ] || die "$CONF does not exist."

header="[$name]"
include_line="Include = $include"

# Where the section starts and ends, and whether it is exactly our block:
#   none | ours <first> <last> | foreign <first> <reason>
# Lines are compared without surrounding spaces. <last> is the last line
# before the next section, so empty lines after the block go with it.
inspect() {
  awk -v header="$header" -v inc="$include_line" '
    function trim(s) { gsub(/^[ \t]+|[ \t\r]+$/, "", s); return s }
    {
      line = trim($0)
      if (line ~ /^\[.*\]$/) {
        if (inside) { last = NR - 1; inside = 0 }
        if (line == header) {
          count++
          if (count == 1) { first = NR; inside = 1 }
        }
        next
      }
      if (inside && line != "") {
        if (line == inc && !includes) includes = 1
        else other = other ? other : line
      }
      # The include line anywhere else is no block of ours either.
      if (!inside && line == inc) stray = NR
    }
    END {
      if (inside) last = NR
      if (count == 0 && stray) { print "foreign", stray, "the line \"" inc "\" is outside of a section " header; exit }
      if (count == 0) { print "none"; exit }
      if (count > 1) { print "foreign", first, "the section " header " appears " count " times"; exit }
      if (stray) { print "foreign", first, "the line \"" inc "\" also appears in line " stray; exit }
      if (other != "") { print "foreign", first, "the section also contains \"" other "\""; exit }
      if (!includes) { print "foreign", first, "the section does not include " substr(inc, 11); exit }
      print "ours", first, last
    }
  ' "$target"
}

# Replaces the file with the one the arguments write to stdout, if pacman
# can read it.
replace_with() {
  local tmp
  tmp="$(mktemp "$target.hyparvisor.XXXXXX")"
  if ! "$@" <"$target" >"$tmp"; then
    rm -f -- "$tmp"
    die "Could not write the new $CONF, it is unchanged."
  fi
  chown --reference="$target" -- "$tmp"
  chmod --reference="$target" -- "$tmp"
  if ! pacman-conf --config "$tmp" >/dev/null 2>"$tmp.err"; then
    warn "pacman could not read $CONF with this change, it is unchanged: $(head -n 3 "$tmp.err" | sed "s#$tmp#$CONF#g" | tr '\n' ' ')"
    rm -f -- "$tmp" "$tmp.err"
    exit 1
  fi
  rm -f -- "$tmp.err"
  mv -f -- "$tmp" "$target"
}

# The file without lines <first> to <last>, and without empty lines that
# are left at its end.
without_lines() {
  awk -v first="$1" -v last="$2" '
    NR >= first && NR <= last { next }
    /^[ \t\r]*$/ { blank++; next }
    { while (blank > 0) { print ""; blank-- } print }
  '
}

# The file with the block at its end, after one empty line.
with_block() {
  local content
  content="$(cat)"
  # $(...) drops the newlines at the end, so there is exactly one.
  if [ -n "$content" ]; then printf '%s\n\n' "$content"; fi
  printf '%s\n%s\n' "$header" "$include_line"
}

read -r state first last <<<"$(inspect)" || true
case "$command" in
add)
  case "$state" in
  ours) exit 0 ;;
  none)
    [ -f "$include" ] || die "$include does not exist, pacman could not read the repository."
    replace_with with_block
    ;;
  foreign)
    warn "Did not add $header to $CONF: $(inspect | cut -d' ' -f3-) (line $first). Hyparvisor does not change a section it did not write."
    exit 3
    ;;
  esac
  ;;
remove)
  case "$state" in
  none) exit 0 ;;
  ours) replace_with without_lines "$first" "$last" ;;
  foreign)
    warn "Left $header in $CONF as it is: $(inspect | cut -d' ' -f3-) (line $first). Hyparvisor only removes the two lines it wrote; remove the section by hand if it is no longer needed."
    exit 3
    ;;
  esac
  ;;
*)
  usage
  ;;
esac
