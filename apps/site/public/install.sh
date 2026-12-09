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
    *) fail "unsupported system $(uname -s). On Windows, run in PowerShell: irm https://usescuttle.com/install.ps1 | iex" ;;
  esac
}

detect_arch() {
  case "$(uname -m)" in
    arm64 | aarch64) echo arm64 ;;
    x86_64 | amd64) echo x64 ;;
    *) uname -m ;;
  esac
}

# Releases ship Apple Silicon macOS, x64 Linux, and x64 Windows; other systems build from source.
asset_pattern() {
  case "$1-$2" in
    darwin-arm64) echo '/Scuttle_[^/]*_(aarch64|arm64)\.dmg$' ;;
    linux-x64) echo '/Scuttle_[^/]*_amd64\.AppImage$' ;;
    wsl-x64) echo '/Scuttle_[^/]*_x64-setup\.exe$' ;;
    *) echo '^$' ;;
  esac
}

find_asset() {
  os="$1"
  arch="$2"
  has curl || return 1
  if ! json=$(curl -fsSL -H "Accept: application/vnd.github+json" "$API_URL" 2>/dev/null); then
    return 1
  fi
  match=$(printf '%s\n' "$json" | grep -o '"browser_download_url": *"[^"]*"' | sed 's/.*"\(https:[^"]*\)"$/\1/' | grep -Ei "$(asset_pattern "$os" "$arch")" | head -n 1 || true)
  [ -n "$match" ] || return 1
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
  mount="$tmp/mount"
  mkdir -p "$mount"
  hdiutil attach -nobrowse -quiet -readonly -mountpoint "$mount" "$file"
  app=$(find "$mount" -maxdepth 1 -name '*.app' | head -n 1)
  [ -n "$app" ] || { hdiutil detach -quiet "$mount"; fail "no .app found in $(basename "$url")"; }
  rm -rf "$target/$(basename "$app")"
  ditto "$app" "$target/$(basename "$app")"
  hdiutil detach -quiet "$mount"
  rm -rf "$tmp"
  say "installed Scuttle into $target"
}

# AppImages mount themselves with FUSE 2, which Ubuntu 24.04 and later leave out.
has_fuse2() {
  if { ldconfig -p || /sbin/ldconfig -p; } 2>/dev/null | grep -q 'libfuse\.so\.2'; then
    return 0
  fi
  for lib in /lib*/libfuse.so.2 /lib/*/libfuse.so.2 \
    /usr/lib*/libfuse.so.2 /usr/lib/*/libfuse.so.2; do
    [ ! -e "$lib" ] || return 0
  done
  return 1
}

# The AppImage carries its own hicolor icons, and extracting them needs no FUSE.
install_linux_icons() {
  appimage="$1"
  data_dir="$2"
  extract_dir=$(mktemp -d)
  bundled="$extract_dir/squashfs-root/usr/share"
  (cd "$extract_dir" && "$appimage" --appimage-extract 'usr/share/icons/hicolor/*' </dev/null >/dev/null 2>&1) || true
  found=""
  for icon in "$bundled"/icons/hicolor/*/apps/scuttle.png; do
    [ -f "$icon" ] || continue
    dest="$data_dir/${icon#"$bundled"/}"
    mkdir -p "$(dirname "$dest")"
    cp "$icon" "$dest"
    found=yes
  done
  rm -rf "$extract_dir"
  [ -n "$found" ] || say "note: could not extract the Scuttle icon, so your app launcher may show a generic one"
}

# The in-app updater replaces the AppImage in place, so it lives in a folder the user owns.
# ~/.local/bin/scuttle stays free for the scuttle CLI.
install_linux_asset() {
  url="$1"
  app_dir="$HOME/.local/share/scuttle/desktop"
  app="$app_dir/scuttle.AppImage"
  data_dir="${XDG_DATA_HOME:-$HOME/.local/share}"
  entry_dir="$data_dir/applications"
  mkdir -p "$app_dir" "$entry_dir"
  say "downloading $(basename "$url")"
  curl -fL --progress-bar -o "$app.download" "$url"
  chmod +x "$app.download"
  mv "$app.download" "$app"
  install_linux_icons "$app" "$data_dir"
  cat >"$entry_dir/dev.scuttle.app.desktop" <<ENTRY
[Desktop Entry]
Type=Application
Name=Scuttle
Exec="$app"
Icon=scuttle
Terminal=false
Categories=Development;
StartupWMClass=scuttle
ENTRY
  say "installed $app and added Scuttle to your app launcher"
  has_fuse2 || say "note: libfuse.so.2 was not found, and the AppImage may not start without it. On Ubuntu 24.04+ run: sudo apt install libfuse2 (or install the .deb from ${REPO_URL}/releases/latest)"
}

install_windows_from_wsl() {
  say "WSL detected; running the Windows installer through PowerShell"
  powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "irm https://usescuttle.com/install.ps1 | iex" </dev/null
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
