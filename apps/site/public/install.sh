#!/bin/sh
set -eu

REPO="aidan-neel/scuttle"
REPO_URL="https://github.com/${REPO}"
API_URL="https://api.github.com/repos/${REPO}/releases/latest"
BUN_MIN_MAJOR=1
BUN_MIN_MINOR=4

say() {
  printf '%s\n' "scuttle: $*"
}

fail() {
  printf '%s\n' "scuttle: error: $*" >&2
  exit 1
}

has() {
  command -v "$1" >/dev/null 2>&1
}

detect_os() {
  case "$(uname -s)" in
    Darwin) echo darwin ;;
    Linux)
      if [ -n "${WSL_DISTRO_NAME:-}" ] || [ -n "${WSL_INTEROP:-}" ] || grep -qi microsoft /proc/version 2>/dev/null; then
        echo wsl
      else
        echo linux
      fi
      ;;
    *) fail "unsupported system $(uname -s). On Windows, run in PowerShell: irm https://scuttle.dev/install.ps1 | iex" ;;
  esac
}

detect_arch() {
  case "$(uname -m)" in
    arm64 | aarch64) echo arm64 ;;
    x86_64 | amd64) echo x64 ;;
    *) uname -m ;;
  esac
}

asset_pattern() {
  case "$1" in
    darwin) echo '(mac|darwin|osx)[^/]*\.(dmg|zip)$' ;;
    linux) echo 'linux[^/]*\.(AppImage|tar\.gz)$' ;;
    wsl) echo '/win-x64-Scuttle-Setup\.zip$' ;;
  esac
}

find_asset() {
  os="$1"
  arch="$2"
  has curl || return 1
  if ! json=$(curl -fsSL -H "Accept: application/vnd.github+json" "$API_URL" 2>/dev/null); then
    return 1
  fi
  urls=$(printf '%s\n' "$json" | grep -o '"browser_download_url": *"[^"]*"' | sed 's/.*"\(https:[^"]*\)"$/\1/' | grep -Ei "$(asset_pattern "$os")" || true)
  [ -n "$urls" ] || return 1
  match=$(printf '%s\n' "$urls" | grep -i "$arch" | head -n 1 || true)
  [ -n "$match" ] || match=$(printf '%s\n' "$urls" | head -n 1)
  printf '%s\n' "$match"
}

install_darwin_asset() {
  url="$1"
  tmp=$(mktemp -d)
  file="$tmp/$(basename "$url")"
  say "downloading $(basename "$url")"
  curl -fL --progress-bar -o "$file" "$url"
  target="/Applications"
  [ -w "$target" ] || target="$HOME/Applications"
  mkdir -p "$target"
  case "$file" in
    *.dmg)
      mount="$tmp/mount"
      mkdir -p "$mount"
      hdiutil attach -nobrowse -quiet -mountpoint "$mount" "$file"
      app=$(find "$mount" -maxdepth 1 -name '*.app' | head -n 1)
      [ -n "$app" ] || { hdiutil detach -quiet "$mount"; fail "no .app found in $(basename "$url")"; }
      rm -rf "$target/$(basename "$app")"
      cp -R "$app" "$target/"
      hdiutil detach -quiet "$mount"
      ;;
    *.zip)
      ditto -x -k "$file" "$tmp/unzipped"
      app=$(find "$tmp/unzipped" -maxdepth 2 -name '*.app' | head -n 1)
      [ -n "$app" ] || fail "no .app found in $(basename "$url")"
      rm -rf "$target/$(basename "$app")"
      cp -R "$app" "$target/"
      ;;
  esac
  rm -rf "$tmp"
  say "installed Scuttle into $target"
}

install_linux_asset() {
  url="$1"
  tmp=$(mktemp -d)
  file="$tmp/$(basename "$url")"
  say "downloading $(basename "$url")"
  curl -fL --progress-bar -o "$file" "$url"
  case "$file" in
    *.AppImage)
      mkdir -p "$HOME/.local/bin"
      mv "$file" "$HOME/.local/bin/scuttle"
      chmod +x "$HOME/.local/bin/scuttle"
      say "installed $HOME/.local/bin/scuttle"
      ;;
    *.tar.gz)
      app_dir="$HOME/.local/share/scuttle/app"
      rm -rf "$app_dir"
      mkdir -p "$app_dir"
      tar -xzf "$file" -C "$app_dir"
      say "installed Scuttle into $app_dir"
      ;;
  esac
  rm -rf "$tmp"
}

install_windows_from_wsl() {
  say "WSL detected; running the Windows installer through PowerShell"
  powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "irm https://scuttle.dev/install.ps1 | iex" </dev/null
}

bun_is_recent() {
  version=$(bun --version 2>/dev/null || echo 0.0.0)
  major=$(printf '%s' "$version" | cut -d. -f1)
  minor=$(printf '%s' "$version" | cut -d. -f2)
  case "$major$minor" in
    *[!0-9]* | '') return 1 ;;
  esac
  [ "$major" -gt "$BUN_MIN_MAJOR" ] || { [ "$major" -eq "$BUN_MIN_MAJOR" ] && [ "$minor" -ge "$BUN_MIN_MINOR" ]; }
}

install_from_source() {
  src="${SCUTTLE_DIR:-$HOME/.local/share/scuttle/src}"
  missing=""
  has git || missing="$missing git (https://git-scm.com/downloads)"
  if ! has bun; then
    missing="$missing bun>=${BUN_MIN_MAJOR}.${BUN_MIN_MINOR} (curl -fsSL https://bun.sh/install | bash)"
  elif ! bun_is_recent; then
    missing="$missing bun>=${BUN_MIN_MAJOR}.${BUN_MIN_MINOR} (found $(bun --version); run: bun upgrade)"
  fi
  has cargo || missing="$missing cargo (https://rustup.rs)"
  [ -z "$missing" ] || fail "no prebuilt release for this system yet, and a source build needs:$missing"

  if [ -d "$src/.git" ]; then
    say "updating $src"
    git -C "$src" pull --ff-only </dev/null
  else
    say "cloning $REPO_URL into $src"
    mkdir -p "$(dirname "$src")"
    git clone --depth 1 "$REPO_URL" "$src" </dev/null
  fi
  cd "$src"
  say "installing dependencies"
  bun install </dev/null
  say "preparing the desktop shell"
  bun run desktop:prepare </dev/null
  say "building and installing the desktop app"
  bun run desktop:install </dev/null
  say "done. Source lives in $src; rerun this installer to update."
}

main() {
  os=$(detect_os)
  arch=$(detect_arch)
  if asset=$(find_asset "$os" "$arch"); then
    case "$os" in
      darwin)
        install_darwin_asset "$asset"
        return
        ;;
      linux)
        install_linux_asset "$asset"
        return
        ;;
      wsl)
        if has powershell.exe; then
          install_windows_from_wsl
          return
        fi
        ;;
    esac
  fi
  say "no prebuilt release for $os-$arch yet; building from source"
  install_from_source
}

main "$@"
