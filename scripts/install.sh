#!/bin/sh
# Installs the standalone scuttle CLI. Usage: curl -fsSL https://api.usescuttle.com/install.sh | sh
# Overrides: SCUTTLE_INSTALL_DIR, SCUTTLE_INSTALL_BASE_URL, SCUTTLE_CONNECT_URL (or SCUTTLE_CLOUD_URL).
set -eu

SCUTTLE_CONNECT_URL="${SCUTTLE_CONNECT_URL:-${SCUTTLE_CLOUD_URL:-https://api.usescuttle.com}}"
DEFAULT_CONNECT_URL="https://api.usescuttle.com"
BASE_URL="${SCUTTLE_INSTALL_BASE_URL:-https://github.com/aidan-neel/scuttle/releases/latest/download}"

TMP_DIR=""

fail() {
  printf 'scuttle install: %s\n' "$1" >&2
  exit 1
}

cleanup() {
  if [ -n "$TMP_DIR" ] && [ -d "$TMP_DIR" ]; then
    rm -rf "$TMP_DIR"
  fi
}

detect_os() {
  case "$(uname -s)" in
    Darwin) echo darwin ;;
    Linux) echo linux ;;
    *) fail "unsupported OS $(uname -s). Scuttle supports macOS and Linux." ;;
  esac
}

detect_arch() {
  os="$1"
  case "$(uname -m)" in
    x86_64 | amd64) arch=x64 ;;
    arm64 | aarch64) arch=arm64 ;;
    *) fail "unsupported CPU $(uname -m). Scuttle supports x64 and arm64." ;;
  esac
  if [ "$os" = darwin ] && [ "$arch" = x64 ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = 1 ]; then
    arch=arm64
  fi
  echo "$arch"
}

download() {
  url="$1"
  out="$2"
  if command -v curl >/dev/null 2>&1; then
    case "$url" in
      https://*) curl --proto '=https' --tlsv1.2 -fsSL "$url" -o "$out" ;;
      *) curl -fsSL "$url" -o "$out" ;;
    esac || fail "could not download $url. Check your network, or set SCUTTLE_INSTALL_BASE_URL."
  elif command -v wget >/dev/null 2>&1; then
    wget -qO "$out" "$url" || fail "could not download $url. Check your network, or set SCUTTLE_INSTALL_BASE_URL."
  else
    fail "curl or wget is required to download scuttle."
  fi
}

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d ' ' -f 1
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | cut -d ' ' -f 1
  else
    fail "sha256sum or shasum is required to verify the download."
  fi
}

on_path() {
  case ":$PATH:" in
    *":$1:"*) return 0 ;;
    *) return 1 ;;
  esac
}

pick_install_dir() {
  if [ -n "${SCUTTLE_INSTALL_DIR:-}" ]; then
    echo "$SCUTTLE_INSTALL_DIR"
    return
  fi
  for candidate in "$HOME/.local/bin" "$HOME/bin"; do
    if on_path "$candidate"; then
      echo "$candidate"
      return
    fi
  done
  echo "$HOME/.local/bin"
}

main() {
  trap cleanup EXIT
  trap 'cleanup; exit 130' INT TERM

  os="$(detect_os)"
  arch="$(detect_arch "$os")"
  asset="scuttle-$os-$arch"
  TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/scuttle-install.XXXXXX")"

  printf 'Downloading %s...\n' "$asset"
  download "$BASE_URL/$asset" "$TMP_DIR/$asset"
  download "$BASE_URL/SHA256SUMS" "$TMP_DIR/SHA256SUMS"

  expected="$(awk -v name="$asset" '$2 == name { print $1 }' "$TMP_DIR/SHA256SUMS")"
  [ -n "$expected" ] || fail "SHA256SUMS has no entry for $asset."
  actual="$(sha256_of "$TMP_DIR/$asset")"
  [ "$expected" = "$actual" ] || fail "checksum mismatch for $asset (expected $expected, got $actual). Nothing was installed."

  dir="$(pick_install_dir)"
  mkdir -p "$dir" || fail "cannot create $dir. Set SCUTTLE_INSTALL_DIR to a writable directory."
  staged="$dir/.scuttle.$$"
  if ! cp "$TMP_DIR/$asset" "$staged"; then
    rm -f "$staged"
    fail "cannot write to $dir. Set SCUTTLE_INSTALL_DIR to a writable directory."
  fi
  chmod 755 "$staged"
  mv -f "$staged" "$dir/scuttle"

  printf 'Installed scuttle to %s/scuttle\n' "$dir"

  command_path="scuttle"
  if ! on_path "$dir"; then
    command_path="$dir/scuttle"
    printf '\n%s is not on your PATH. Add it with:\n  export PATH="%s:$PATH"\n' "$dir" "$dir"
  fi

  pair="$command_path pair"
  if [ "$SCUTTLE_CONNECT_URL" != "$DEFAULT_CONNECT_URL" ]; then
    pair="$pair --server $SCUTTLE_CONNECT_URL"
  fi
  printf '\nStart Scuttle in your browser:\n  %s serve\n' "$command_path"
  printf '\nLink this machine to Scuttle Connect (optional):\n  %s\n' "$pair"
}

main "$@"
