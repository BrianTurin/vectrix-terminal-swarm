# vectrix-terminal-swarm

**Consola de escritorio para orquestar múltiples sesiones de Claude Code en paralelo.**

App de escritorio (Electron + xterm.js + node-pty) con un listado de sesiones de `claude` a la izquierda y la terminal activa a la derecha. Son terminales reales: Claude Code corre igual que en tu consola.

## Features

- **Listado de sesiones**: creá, renombrá, detené y saltá entre sesiones de Claude Code.
- **Sesiones de toda la PC**: las sesiones de Claude Code abiertas en otras terminales aparecen en "En otras terminales", con su conversación en vivo (solo lectura). "Traer a la consola" la cierra allá y la reanuda acá con la misma conversación.
- **Subagentes**: cada sesión muestra debajo los subagentes que lanzó (activos y los que terminaron hace poco); click para ver lo que están haciendo.
- **Estado en vivo** por sesión — trabajando / esperando input / lista / cerrada — leído del título que emite Claude Code.
- **Notificaciones** de escritorio cuando una sesión termina o necesita tu atención.
- **Memoria de sesiones**: si la app se cierra o la PC se cae, al volver se reabren solas las sesiones que estaban abiertas (`claude --resume`) y queda seleccionada la que estabas mirando. El guardado es atómico y periódico.
- **Intro de arranque** "entrando al futuro de los vehículos" (`assets/intro.mp4`): llega el auto Vectrix, Vex te invita a subir de copiloto, arrancás y entrás al túnel; el logo de ARTEKIUM cruza el warp justo cuando aparece la ciudad del futuro y cierra con el logo. Se saltea con cualquier tecla o click.
- **Agentes (vista 3D)**: autos reales, texturas PBR e iluminación HDRI; cada sesión de Claude Code de la PC es un robot Vex trabajando en una manzana con taller, concesionario, distribuidor de repuestos y terminal automotriz. Va a la estación según la herramienta que usa, toma mate cuando termina, se duerme si queda quieta y se va caminando al cerrarse; cada robot se llama según la tarea que está haciendo (el título que Claude Code le pone a la conversación); una Vex de PartScope acompaña a cada robot que trabaja, y se suma una más por cada subagente; en el depósito, otra maneja el autoelevador. Cuando una sesión sube a testing o prod (MR a main, tag `prod-*`, deploy) llega un camión **TESTING**/**PROD**, el agente carga los pedidos y el camión se va cuando la sesión termina. Click en un robot abre su terminal.
- **Enjambre**: al crear una terminal, un enjambre de nano-drones sale del botón "+" y arma la pantalla.
- **Rama git** de cada sesión (soporta worktrees).
- **Carpetas sugeridas**: detecta repos y worktrees en `~/repositories`.
- **Imágenes de Claude Code**: cada `[Image #N]` muestra la imagen al pasar el mouse y la amplía con un clic (Claude Code sólo escribe el texto; la consola lee la imagen de su carpeta temporal).
- **Terminal completa**: render por GPU (WebGL), ancho correcto de símbolos y emojis (Unicode 11), links OSC 8, copiado OSC 52 e imágenes sixel/iTerm.
- **Buscar en la terminal** con `Ctrl+Shift+F`.
- Dark mode con branding Vectrix (el logo de Claude Code se tapa con el de Vectrix, V de fondo que respira mientras Claude trabaja), fuentes Roboto + JetBrains Mono.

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

### Agentes: actividad en vivo

La vista Agentes ve todas las sesiones de Claude Code de la PC (`~/.claude/sessions`). Para que además sepa qué herramienta usa cada una, instalá los hooks globales (hace backup de `~/.claude/settings.json` y no pisa tus hooks):

```bash
node scripts/install-taller-hooks.js            # instalar
node scripts/install-taller-hooks.js --uninstall # quitar
```

El hook solo manda a `127.0.0.1` el evento, la herramienta y un detalle corto (nombre de archivo, descripción del comando). Nunca bloquea: con la consola cerrada falla en silencio.

### Actualizaciones

Si la instalaste con `git clone`, la consola revisa al arrancar (y cada 6 h) si hay commits nuevos en `main`. Cuando los hay, aparece **Versión nueva · N cambios** en la barra de abajo; el botón **Actualizar** hace `git pull`, reinstala dependencias si cambiaron y reinicia la app (las sesiones abiertas se reabren solas). Si tenés cambios locales en el repo de la consola, te avisa y no toca nada.

## Atajos

| Atajo | Acción |
|---|---|
| `Ctrl+Shift+T` | Nueva sesión |
| `Alt+1` … `Alt+9` | Ir a la sesión N |
| `Ctrl+Shift+F` | Buscar en la terminal (`Enter` siguiente, `Shift+Enter` anterior, `Esc` cerrar) |

## Configuración

| Variable | Default | Uso |
|---|---|---|
| `VX_REPOS_DIR` | `~/repositories` | Carpeta donde se buscan repos para sugerir al crear una sesión |
| `VX_DATA` | userData de Electron | Carpeta donde se guardan las sesiones |
| `VX_NO_INTRO` | — | `1` para no mostrar la intro |
| `VX_INTRO_MUTE` | — | `1` para la intro sin sonido |

## Notas

- Si `chrome-sandbox` de Electron no tiene setuid root (default al instalar con npm), el lanzador `bin/vectrix-console` arranca con `--no-sandbox`. Para habilitar el sandbox:
  ```bash
  sudo chown root:root node_modules/electron/dist/chrome-sandbox
  sudo chmod 4755 node_modules/electron/dist/chrome-sandbox
  ```
- Los logos e isologo de Vectrix y el logo de Artekium en `assets/` son marcas de sus dueños.
- Los modelos 3D y texturas de la vista Agentes tienen sus créditos en [`assets/agentes/CREDITS.md`](assets/agentes/CREDITS.md) (autos CC BY 4.0, props y texturas de Poly Haven CC0).
