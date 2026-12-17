# Sourced by shells and UWSM. Keep scratch files on the workstation volume.
if [ -d /w/tmp ] && [ -w /w/tmp ] && [ -x /w/tmp ]; then
  case "${TMPDIR:-}" in
    ''|/tmp|/tmp/) export TMPDIR=/w/tmp ;;
  esac
  case "${CLAUDE_CODE_TMPDIR:-}" in
    ''|/tmp|/tmp/) export CLAUDE_CODE_TMPDIR=/w/tmp ;;
  esac
elif [ -d /srv/workstation/tmp ] && [ -w /srv/workstation/tmp ] &&
     [ -x /srv/workstation/tmp ]; then
  export TMPDIR="${TMPDIR:-/srv/workstation/tmp}"
  export CLAUDE_CODE_TMPDIR=/srv/workstation/tmp
fi
