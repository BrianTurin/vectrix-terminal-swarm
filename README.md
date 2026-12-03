# vectrix-terminal-swarm

**Consola de escritorio para orquestar múltiples sesiones de Claude Code en paralelo.**

App de escritorio (Electron + xterm.js + node-pty) con un listado de sesiones de `claude` a la izquierda y la terminal activa a la derecha. Son terminales reales: Claude Code corre igual que en tu consola.

## Features

- **Listado de sesiones**: creá, renombrá, detené y saltá entre sesiones de Claude Code.
- **Estado en vivo** por sesión — trabajando / esperando input / lista / cerrada — leído del título que emite Claude Code.
- **Notificaciones** de escritorio cuando una sesión termina o necesita tu atención.
- **Memoria de sesiones**: si la app se cierra o la PC se cae, al volver se reabren solas las sesiones que estaban abiertas (`claude --resume`) y queda seleccionada la que estabas mirando. El guardado es atómico y periódico.
- **Intro de arranque** "entrando al futuro de los vehículos": POV en una calle de noche, llega un auto futurista, abre las puertas de ala de gaviota y te subís; ignición, tablero, ruta neón, túnel con clientes y marcas con su branding, warp y llegada. Sonido sintetizado (motor, turbo, válvula de alivio, petardeo, ciudad). Se saltea con cualquier tecla o click.
- **Enjambre**: al crear una terminal, un enjambre de nano-drones sale del botón "+" y arma la pantalla.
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
| `VX_NO_INTRO` | — | `1` para no mostrar la intro |
| `VX_INTRO_MUTE` | — | `1` para la intro sin sonido |
| `VX_INTRO_WORDS` | `~/.config/vectrix-console/intro.json` | Nombres del túnel de la intro |

### Túnel de la intro: clientes y marcas

Los nombres de clientes no se versionan: van en un archivo local.

```json
// ~/.config/vectrix-console/intro.json
{
  "clientes": ["Concesionario Uno", { "nombre": "Concesionario Dos", "logo": "logos/dos.svg" }],
  "marcas": ["Toyota", "Volkswagen"],
  "firma": "ARTEKIUM"
}
```

- **Logos**: se dejan en `~/.config/vectrix-console/logos/` con el nombre del cliente o marca (`concesionario-uno.png`, `toyota.svg`; acepta png, svg, webp y jpg de hasta 400 KB) y se usan solos. También se pueden indicar con `logo`.
- **Marcas**: si no se configuran, se usan 26 marcas con su escudo incluido en `assets/brands` (Simple Icons, CC0).

## Notas

- Si `chrome-sandbox` de Electron no tiene setuid root (default al instalar con npm), el lanzador `bin/vectrix-console` arranca con `--no-sandbox`. Para habilitar el sandbox:
  ```bash
  sudo chown root:root node_modules/electron/dist/chrome-sandbox
  sudo chmod 4755 node_modules/electron/dist/chrome-sandbox
  ```
- Los logos e isologo de Vectrix en `assets/` son marca de Vectrix.
