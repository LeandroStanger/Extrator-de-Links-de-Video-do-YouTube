#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
target_os="${1:-}"
target_arch="${2:-}"
php_version="8.5.14"
php_source_sha256="1aa2b57cb65747377cb76c54c21780b6fb5b1906af431f8e2812e5ab3435e17e"
yt_dlp_version="2026.12.12"
spc_version="3.0.1"
cache="$root/build/runtime/cache/${target_os}-${target_arch}"
work="${TMPDIR:-/tmp}/extrator-php-build-${target_os}-${target_arch}"
tools="$root/build/tools"

if [[ "$target_os" != linux && "$target_os" != windows && "$target_os" != macos ]]; then
  printf 'Sistema não suportado: %s\n' "$target_os" >&2
  exit 2
fi
if [[ "$target_arch" != x64 && "$target_arch" != arm64 ]]; then
  printf 'Arquitetura não suportada: %s\n' "$target_arch" >&2
  exit 2
fi

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    shasum -a 256 "$1" | awk '{print $1}'
  fi
}

verify_sha256() {
  local file="$1"
  local expected="$2"
  local actual
  actual="$(sha256 "$file")"
  if [[ "$actual" != "$expected" ]]; then
    printf 'Hash SHA-256 inválido para %s\nEsperado: %s\nRecebido: %s\n' \
      "$file" "$expected" "$actual" >&2
    exit 1
  fi
}

download() {
  curl --fail --location --retry 3 --retry-delay 2 --output "$2" "$1"
}

yt_dlp_asset() {
  case "$target_os:$target_arch" in
    linux:x64) printf 'yt-dlp_linux\n' ;;
    linux:arm64) printf 'yt-dlp_linux_aarch64\n' ;;
    windows:x64) printf 'yt-dlp.exe\n' ;;
    windows:arm64) printf 'yt-dlp_arm64.exe\n' ;;
    macos:*) printf 'yt-dlp_macos\n' ;;
  esac
}

build_php_from_source() {
  local host_arch spc_asset spc_sha target php_source_archive
  case "$(uname -s):$(uname -m)" in
    Linux:x86_64)
      host_arch="x86_64"
      spc_asset="spc-linux-x86_64.tar.gz"
      spc_sha="5997fa626bd625b48e677fce87e5be64183b53f3ac8cb3445c8fa187a47dbdc0"
      ;;
    Darwin:x86_64)
      host_arch="x86_64"
      spc_asset="spc-macos-x86_64.tar.gz"
      spc_sha="172cc20a4d24cb6a838d353394d8d514f278bf4a337e67692f10abb2f4bc04f2"
      ;;
    Darwin:arm64)
      host_arch="aarch64"
      spc_asset="spc-macos-aarch64.tar.gz"
      spc_sha="a69cdcfa0386dcc95e1899a9dcc35af5cb50ee520fc522f36886214efbdf4a47"
      ;;
    *)
      printf 'Build de PHP não suportado neste host: %s/%s\n' "$(uname -s)" "$(uname -m)" >&2
      exit 1
      ;;
  esac

  if [[ "$target_os" == linux ]]; then
    if [[ "$(uname -s)" != Linux || "$host_arch" != x86_64 ]]; then
      printf 'Os alvos Linux devem ser compilados em um host Linux x86_64.\n' >&2
      exit 1
    fi
    if [[ "$target_arch" == x64 ]]; then
      target="x86_64-linux-musl"
    else
      target="aarch64-linux-musl"
    fi
  else
    if [[ "$target_os" != macos || "$(uname -s)" != Darwin || \
      ( "$target_arch" == x64 && "$host_arch" != x86_64 ) || \
      ( "$target_arch" == arm64 && "$host_arch" != aarch64 ) ]]; then
      printf 'O PHP para macOS deve ser compilado em um runner Mac da mesma arquitetura.\n' >&2
      exit 1
    fi
    target=""
  fi

  mkdir -p "$cache/licenses/php"
  if [[ -x "$cache/php" ]]; then
    local cached_php_version
    if [[ "$target_os" == linux && "$target_arch" == arm64 ]]; then
      cached_php_version="$(qemu-aarch64-static "$cache/php" -v)"
    else
      cached_php_version="$("$cache/php" -v)"
    fi
    if ! grep -q "PHP ${php_version} " <<< "$cached_php_version"; then
      printf 'O PHP em cache não corresponde à versão %s.\n' "$php_version" >&2
      exit 1
    fi
    curl --fail --location --retry 3 --output "$cache/licenses/php/StaticPHP-LICENSE" \
      "https://raw.githubusercontent.com/crazywhalecc/static-php-cli/${spc_version}/LICENSE"
    return
  fi

  mkdir -p "$tools" "$work" "$cache/licenses/php"
  local spc_archive="$tools/$spc_asset"
  local spc_directory="$tools/spc-${spc_version}-${host_arch}"
  if [[ ! -x "$spc_directory/spc" ]]; then
    download "https://github.com/crazywhalecc/static-php-cli/releases/download/${spc_version}/${spc_asset}" \
      "$spc_archive"
    verify_sha256 "$spc_archive" "$spc_sha"
    mkdir -p "$spc_directory"
    tar -xzf "$spc_archive" -C "$spc_directory"
    chmod 755 "$spc_directory/spc"
  fi

  php_source_archive="$tools/php-${php_version}.tar.xz"
  if [[ ! -f "$php_source_archive" ]]; then
    download "https://www.php.net/distributions/php-${php_version}.tar.xz" "$php_source_archive"
  fi
  verify_sha256 "$php_source_archive" "$php_source_sha256"
  mkdir -p "$cache/licenses/php"
  tar -xJOf "$php_source_archive" "php-${php_version}/LICENSE" \
    > "$cache/licenses/php/LICENSE"

  local -a spc_command
  if [[ -n "$target" ]]; then
    spc_command=(env "SPC_TARGET=$target" "$spc_directory/spc")
  else
    spc_command=("$spc_directory/spc")
  fi
  if (
    cd "$work"
    "${spc_command[@]}" build:php sockets \
      --build-cli \
      --dl-with-php=8.5 \
      --dl-custom-url="php-src:https://www.php.net/distributions/php-${php_version}.tar.xz" \
      --dl-ignore-cache=php-src \
      --dl-parallel=8 \
      --dl-retry=5 \
      --no-interaction
  ); then
    :
  else
    local build_status=$?
    for build_log in "$work/log/spc.output.log" "$work/log/spc.shell.log"; do
      if [[ -f "$build_log" ]]; then
        printf 'Últimas linhas de %s:\n' "$build_log" >&2
        tail -n 120 "$build_log" >&2
      fi
    done
    exit "$build_status"
  fi

  local php_binary="$work/buildroot/bin/php"
  if [[ ! -x "$php_binary" ]]; then
    printf 'A compilação não gerou o PHP esperado: %s\n' "$php_binary" >&2
    exit 1
  fi
  local php_version_output
  if [[ "$target_os" == linux && "$target_arch" == arm64 ]]; then
    if ! command -v qemu-aarch64-static >/dev/null 2>&1; then
      printf 'A validação do PHP ARM64 requer qemu-aarch64-static.\n' >&2
      exit 1
    fi
    php_version_output="$(qemu-aarch64-static "$php_binary" -v)"
  else
    php_version_output="$("$php_binary" -v)"
  fi
  if ! grep -q "PHP ${php_version} " <<< "$php_version_output"; then
    printf 'A versão do PHP compilada não corresponde a %s.\n' "$php_version" >&2
    exit 1
  fi
  install -m755 "$php_binary" "$cache/php"
  if [[ -d "$work/buildroot/license" ]]; then
    cp -a "$work/buildroot/license/." "$cache/licenses/php/"
  fi
  curl --fail --location --retry 3 --output "$cache/licenses/php/StaticPHP-LICENSE" \
    "https://raw.githubusercontent.com/crazywhalecc/static-php-cli/${spc_version}/LICENSE"
}

build_windows_php() {
  local archive="$tools/php-${php_version}-windows-x64.zip"
  mkdir -p "$tools" "$cache" "$cache/licenses/php"
  download "https://windows.php.net/downloads/releases/php-${php_version}-Win32-vs17-x64.zip" "$archive"
  if command -v unzip >/dev/null 2>&1; then
    unzip -oq "$archive" -d "$cache"
  elif command -v powershell.exe >/dev/null 2>&1 && command -v cygpath >/dev/null 2>&1; then
    local archive_windows cache_windows
    archive_windows="$(cygpath -w "$archive")"
    cache_windows="$(cygpath -w "$cache")"
    PHP_ARCHIVE="$archive_windows" PHP_CACHE="$cache_windows" powershell.exe \
      -NoProfile -NonInteractive -Command \
      '$ErrorActionPreference = "Stop"; Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory($env:PHP_ARCHIVE, $env:PHP_CACHE)'
  else
    printf 'A extração do PHP requer unzip ou PowerShell com cygpath.\n' >&2
    exit 1
  fi
  if [[ ! -f "$cache/php.exe" ]]; then
    printf 'O ZIP oficial do PHP não contém php.exe.\n' >&2
    exit 1
  fi
  if [[ -f "$cache/license.txt" ]]; then
    cp "$cache/license.txt" "$cache/licenses/php/LICENSE"
  fi
}

if [[ ! -f "$cache/runtime-versions.txt" ]]; then
  mkdir -p "$cache" "$work" "$tools"
  case "$target_os" in
    linux|macos) build_php_from_source ;;
    windows) build_windows_php ;;
  esac

  asset="$(yt_dlp_asset)"
  checksums="$tools/yt-dlp-${yt_dlp_version}-SHA2-256SUMS"
  binary="$tools/$asset"
  if [[ ! -f "$checksums" ]]; then
    download "https://github.com/yt-dlp/yt-dlp/releases/download/${yt_dlp_version}/SHA2-256SUMS" "$checksums"
  fi
  if [[ ! -f "$binary" ]]; then
    download "https://github.com/yt-dlp/yt-dlp/releases/download/${yt_dlp_version}/${asset}" "$binary"
  fi
  expected="$(awk -v asset="$asset" '$2 == asset { print $1; exit }' "$checksums")"
  if [[ -z "$expected" ]]; then
    printf 'Hash oficial não encontrado para o yt-dlp: %s\n' "$asset" >&2
    exit 1
  fi
  verify_sha256 "$binary" "$expected"

  executable="yt-dlp"
  [[ "$target_os" != windows ]] || executable="yt-dlp.exe"
  install -m755 "$binary" "$cache/$executable"
  mkdir -p "$cache/licenses/yt-dlp"
  for license_file in LICENSE THIRD_PARTY_LICENSES.txt; do
    download "https://raw.githubusercontent.com/yt-dlp/yt-dlp/${yt_dlp_version}/${license_file}" \
      "$cache/licenses/yt-dlp/$license_file"
  done
  printf 'PHP %s (fonte oficial); yt-dlp %s\n' "$php_version" "$yt_dlp_version" \
    > "$cache/runtime-versions.txt"
fi

current="$root/build/runtime/current"
rm -rf "$current"
mkdir -p "$current"
cp -a "$cache/." "$current/"
printf 'Runtimes preparados: %s/%s\n' "$target_os" "$target_arch"
