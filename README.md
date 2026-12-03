# vectrix-terminal-swarm

**Consola de escritorio para orquestar múltiples sesiones de Claude Code en paralelo.**

App de escritorio (Electron + xterm.js + node-pty) con un listado de sesiones de `claude` a la izquierda y la terminal activa a la derecha. Son terminales reales: Claude Code corre igual que en tu consola.

## Features

- **Listado de sesiones**: creá, renombrá, detené y saltá entre sesiones de Claude Code.
- **Estado en vivo** por sesión — trabajando / esperando input / lista / cerrada — leído del título que emite Claude Code.
- **Notificaciones** de escritorio cuando una sesión termina o necesita tu atención.
- **Persistencia y resume**: al reabrir la app las sesiones quedan listadas y se reanudan con un click (`claude --resume`).
- **Rama git** de cada sesión (soporta worktrees).
- **Carpetas sugeridas**: detecta repos y worktrees en `~/repositories`.
- Dark mode con branding Vectrix, fuentes Roboto + JetBrains Mono.

## Requisitos

- Linux (probado en Ubuntu + GNOME/Wayland)
- Node.js 20+ y npm
- Toolchain para compilar `node-pty`: `sudo apt install build-essential python3`
- [Claude Code](https://docs.claude.com/en/docs/claude-code) instalado y logueado (`claude` en el `PATH`)

## Instalación

```bash
git clone https://github.com/BrianTurin/vectrix-terminal-swarm.git
cd vectrix-terminal-swarm
./scripts/install.sh
```

El script instala dependencias, compila `node-pty` para Electron y crea el acceso **Vectrix Console** en el menú de aplicaciones y en el escritorio.

Para correrla sin instalar accesos: `npm install && npm start`.

## Atajos

| Atajo | Acción |
|---|---|
| `Ctrl+Shift+T` | Nueva sesión |
| `Alt+1` … `Alt+9` | Ir a la sesión N |

## Configuración

| Variable | Default | Uso |
|---|---|---|
| `VX_REPOS_DIR` | `~/repositories` | Carpeta donde se buscan repos para sugerir al crear una sesión |
| `VX_DATA` | userData de Electron | Carpeta donde se guardan las sesiones |

## Notas

- Si `chrome-sandbox` de Electron no tiene setuid root (default al instalar con npm), el lanzador `bin/vectrix-console` arranca con `--no-sandbox`. Para habilitar el sandbox:
  ```bash
  sudo chown root:root node_modules/electron/dist/chrome-sandbox
  sudo chmod 4755 node_modules/electron/dist/chrome-sandbox
  ```
- Los logos e isologo de Vectrix en `assets/` son marca de Vectrix.
