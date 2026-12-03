#!/usr/bin/env bash
# Instala dependencias y crea los accesos directos (menú de aplicaciones + escritorio)
set -euo pipefail
DIR="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)"
cd "$DIR"

echo "› Instalando dependencias (compila node-pty para Electron)…"
npm install

chmod +x bin/vectrix-console
ICON_DIR="$HOME/.local/share/icons/hicolor/512x512/apps"
APP_DIR="$HOME/.local/share/applications"
mkdir -p "$ICON_DIR" "$APP_DIR"
cp assets/icon.png "$ICON_DIR/vectrix-console.png"

entry() {
  cat <<DESK
[Desktop Entry]
Type=Application
Name=Vectrix Console
Comment=Sesiones de Claude Code
Exec=$DIR/bin/vectrix-console
Icon=$1
Terminal=false
Categories=Development;
StartupWMClass=Vectrix Console
DESK
}

entry vectrix-console > "$APP_DIR/vectrix-console.desktop"
update-desktop-database "$APP_DIR" 2>/dev/null || true
gtk-update-icon-cache "$HOME/.local/share/icons/hicolor" 2>/dev/null || true
echo "› Acceso agregado al menú de aplicaciones"

DESKTOP="$(xdg-user-dir DESKTOP 2>/dev/null || echo "$HOME/Desktop")"
if [ -d "$DESKTOP" ]; then
  F="$DESKTOP/vectrix-console.desktop"
  entry "$ICON_DIR/vectrix-console.png" > "$F"
  chmod +x "$F"
  gio set "$F" metadata::trusted true 2>/dev/null || true
  echo "› Acceso agregado al escritorio ($DESKTOP)"
fi

echo "✓ Listo. Abrí \"Vectrix Console\" desde el menú o el escritorio."
