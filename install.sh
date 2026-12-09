#!/bin/sh
# Install pippy-factory from a GitHub release tarball. No npm account needed.
# Usage: curl -fsSL https://raw.githubusercontent.com/ChindanaiNaKub/pippy-factory/main/install.sh | sh
# Pin a version with PIPPY_VERSION=0.5.0. Override the prefix with PIPPY_PREFIX.
set -eu

REPO="ChindanaiNaKub/pippy-factory"
PREFIX="${PIPPY_PREFIX:-$HOME/.local}"
DEST="$PREFIX/share/pippy-factory"

command -v node >/dev/null 2>&1 || { echo "pippy: Node >= 22 is required (https://nodejs.org)" >&2; exit 1; }
NODE_MAJOR=$(node -p "process.versions.node.split('.')[0]")
[ "$NODE_MAJOR" -ge 22 ] || { echo "pippy: Node >= 22 is required, found $(node --version)" >&2; exit 1; }
command -v curl >/dev/null 2>&1 || { echo "pippy: curl is required" >&2; exit 1; }

if [ -n "${PIPPY_BASE_URL:-}" ]; then
  BASE="$PIPPY_BASE_URL"
elif [ -n "${PIPPY_VERSION:-}" ]; then
  BASE="https://github.com/$REPO/releases/download/v$PIPPY_VERSION"
else
  BASE="https://github.com/$REPO/releases/latest/download"
fi

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

curl -fsSL "$BASE/pippy-factory.tgz" -o "$WORK/pippy-factory.tgz"
curl -fsSL "$BASE/pippy-factory.tgz.sha256" -o "$WORK/pippy-factory.tgz.sha256"

if command -v sha256sum >/dev/null 2>&1; then
  (cd "$WORK" && sha256sum -c pippy-factory.tgz.sha256 >/dev/null)
elif command -v shasum >/dev/null 2>&1; then
  (cd "$WORK" && shasum -a 256 -c pippy-factory.tgz.sha256 >/dev/null)
else
  echo "pippy: sha256sum or shasum is required to verify the download" >&2
  exit 1
fi

mkdir -p "$DEST" "$PREFIX/bin"
rm -rf "$DEST/package" "$PREFIX/bin/pippy"
tar -xzf "$WORK/pippy-factory.tgz" -C "$DEST"
printf '#!/bin/sh\nexec node "%s/package/dist/src/cli/main.js" "$@"\n' "$DEST" > "$PREFIX/bin/pippy"
chmod +x "$PREFIX/bin/pippy"

echo "pippy installed to $PREFIX/bin/pippy"
case ":$PATH:" in
  *":$PREFIX/bin:"*) ;;
  *) echo "Add $PREFIX/bin to your PATH, then run: pippy init" ;;
esac
