# vectrix-terminal-swarm

**Consola de escritorio para orquestar múltiples sesiones de Claude Code en paralelo.**

App de escritorio (Electron + xterm.js + node-pty) con un listado de sesiones de `claude` a la izquierda y la terminal activa a la derecha. Son terminales reales: Claude Code corre igual que en tu consola.

## Features

- **Listado de sesiones**: creá, renombrá, detené y saltá entre sesiones de Claude Code.
- **Sesiones de toda la PC**: las sesiones de Claude Code abiertas en otras terminales aparecen en "En otras terminales", con su conversación en vivo (solo lectura). "Traer a la consola" la cierra allá y la reanuda acá con la misma conversación.
- **Subagentes**: cada sesión muestra debajo los subagentes que lanzó (activos y los que terminaron hace poco); click para ver lo que están haciendo.
- **Estado en vivo** por sesión — trabajando / pide permiso / te espera / lista / cerrada — leído del título que emite Claude Code y, con los hooks instalados, de sus pedidos de permiso.
- **Te necesitan** (`Ctrl+Shift+E`, o el contador de arriba): todas las sesiones que piden permiso o esperan respuesta, con la pregunta a la vista, para contestarlas desde un solo lugar sin ir una por una.
- **Agenda**: la próxima reunión arriba a la derecha, con aviso 10 minutos antes y al empezar, y botón para entrar. Se conecta con la dirección secreta iCal de cada calendario (Google Calendar → Configuración → tu calendario → *Integrar el calendario*); es sólo lectura y queda en la PC con permisos `600`. Con los hooks instalados, los agentes saben que tenés una reunión cerca —nada más que el horario, nunca el título— al empezar un turno y antes de subir a testing o prod. Con una reunión en curso o a 30 minutos o menos, subir a **prod** pide tu confirmación.
- **Buscar en todas las conversaciones** (`Ctrl+Shift+G`): busca en lo que escribiste vos y en lo que contestó Claude, de la más nueva a la más vieja, y abre la conversación elegida.
- **Hoy** (abajo, *hoy*): lo que salió a prod por repo, las conversaciones del día y lo que quedó esperándote.
- **Disco**: aviso abajo cuando queda poco lugar (90 % usado o menos de 30 GB libres) y detalle de qué ocupa, con el comando para limpiarlo. La consola nunca borra nada.
- **Seguir en el celular** (click derecho en una sesión, o para todas las nuevas desde *Ir a…*): usa Remote Control de Claude Code. Viene apagado; mientras una sesión está conectada, su conversación se guarda en los servidores de Anthropic.
- **Ticket y etapa** de cada sesión (`VX-380 · falta prod`), según los worktrees que editó y `vx tablero`, y aviso **mismo worktree** cuando dos sesiones están editando el mismo.
- **Trabajos y cola** en la barra de abajo: los `vx subir`, `checks`, `pipeline`… en marcha, de qué sesión son y cuántos cupos de la cola quedan.
- **Consumo**: tokens de hoy por sesión (con sus subagentes) y aviso cuando el contexto ya es tan grande que conviene `/compact` o `/clear`.
- **Pausa**: las sesiones quietas por 6 horas se cierran solas para liberar memoria (~250 MB cada una) y vuelven con la misma conversación al entrar. Nunca se pausa una que trabaja, tiene algo en marcha o un mensaje a medio escribir. Mientras está en pausa no recibe mensajes de otras sesiones. El plazo se cambia desde *Ir a…*.
- **Notificaciones** de escritorio cuando una sesión termina o pide permiso. `Ctrl+Shift+A` salta a la próxima que te necesita.
- **Cerrar no corta nada**: cada sesión corre en su propio proceso (`src/holder.js`), independiente de la ventana. Cerrar o reiniciar la consola deja a Claude trabajando; al volver se reengancha con todo lo que escribió mientras tanto. Sólo **Detener** corta una sesión (y pide confirmación si está trabajando).
- **Memoria de sesiones**: si la PC se cae o se cierra la sesión de usuario, al volver se reabren solas las sesiones que estaban abiertas (`claude --resume`) y queda seleccionada la que estabas mirando. El guardado es atómico y periódico.
- **Intro de arranque** "entrando al futuro de los vehículos" (`assets/intro.mp4`): llega el auto Vectrix, Vex te invita a subir de copiloto, arrancás y entrás al túnel; el logo de ARTEKIUM cruza el warp justo cuando aparece la ciudad del futuro y cierra con el logo. Se saltea con cualquier tecla o click.
- **Agentes (vista 3D)**: autos reales, texturas PBR e iluminación HDRI; cada sesión de Claude Code de la PC es un robot Vex trabajando en una manzana con taller, concesionario, distribuidor de repuestos y terminal automotriz. Va a la estación según la herramienta que usa, toma mate cuando termina, se duerme si queda quieta y se va caminando al cerrarse; cada robot se llama según la tarea que está haciendo (el título que Claude Code le pone a la conversación); una Vex de PartScope acompaña a cada robot que trabaja, y se suma una más por cada subagente; en el depósito, otra maneja el autoelevador. Cuando una sesión sube a testing o prod (MR a main, tag `prod-*`, deploy) llega un camión **TESTING**/**PROD**, el agente carga los pedidos y el camión se va cuando la sesión termina. Click en un robot abre su terminal.
- **Enjambre**: al crear una terminal, un enjambre de nano-drones sale del botón "+" y arma la pantalla.
- **Rama git** de cada sesión (soporta worktrees).
- **Carpetas sugeridas**: detecta repos y worktrees en `~/repositories`.
- **Imágenes de Claude Code**: cada `[Image #N]` muestra la imagen al pasar el mouse y la amplía con un clic (Claude Code sólo escribe el texto; la consola lee la imagen de su carpeta temporal).
- **Terminal completa**: render sin GPU por defecto (el WebGL colgaba la GPU AMD de la PC; se prende desde *Ir a…*; si se pierde la GPU, las terminales se redibujan solas), ancho correcto de símbolos y emojis (Unicode 11), links OSC 8, copiado OSC 52 e imágenes sixel/iTerm.
- **Buscar en la terminal** con `Ctrl+Shift+F`.
- **Tamaño de letra** con `Ctrl` `+` / `−` / `0`, **soltar archivos** sobre la terminal escribe su ruta y el **click derecho** abre copiar / pegar / buscar.
- **Ir a…** (`Ctrl+Shift+P`): buscador de sesiones y acciones. Desde ahí también:
  - **Historial**: reabrir cualquier conversación anterior de Claude Code (de cualquier carpeta) como sesión nueva, con su contexto.
  - **Mismo mensaje a varias sesiones** a la vez (las que están trabajando quedan destildadas por defecto).
  - **Reanudar sólo la activa** al abrir la consola (por defecto): las demás quedan «en pausa» y arrancan al entrar.
- **Vista dividida** (`Ctrl+Shift+D` o click derecho → *Abrir al lado*): dos sesiones lado a lado; elegir otra sesión reemplaza el panel donde estás.
- **Contexto en uso** de cada conversación (◔ 143k) en la lista y en el encabezado, para ver venir la compactación.
- **Panel de sesiones** ajustable: se arrastra el borde para cambiar el ancho y `Ctrl+Shift+B` lo oculta. Las carpetas recientes van primero al crear una sesión.
- Dark mode con branding Vectrix (el logo de Claude Code se tapa con el de Vectrix, V de fondo que se enciende mientras Claude trabaja), fuentes Roboto + JetBrains Mono.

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

### Fábrica: qué falta y a quién le toca

La vista Fábrica agrupa los tickets VX abiertos en cuatro columnas (te toca a vos, le toca a Claude, listos para tomar, falta definir) con el comando que sigue para copiar. Lee de `vx tablero --json` (necesita un `vx` con ese comando en `~/.local/bin`, o la ruta en `VX_BIN`) y se actualiza cada minuto sólo mientras está abierta.

### Agentes: actividad en vivo

La vista Agentes ve todas las sesiones de Claude Code de la PC (`~/.claude/sessions`). Para que además sepa qué herramienta usa cada una, instalá los hooks globales (hace backup de `~/.claude/settings.json` y no pisa tus hooks):

```bash
node scripts/install-taller-hooks.js            # instalar
node scripts/install-taller-hooks.js --uninstall # quitar
```

El hook solo manda a `127.0.0.1` el evento, la herramienta y un detalle corto (nombre de archivo, descripción del comando). Nunca bloquea: con la consola cerrada falla en silencio.

### Actualizaciones

Si la instalaste con `git clone`, la consola revisa al arrancar (y cada 6 h) si hay commits nuevos en `main`. Cuando los hay, aparece **Versión nueva · N cambios** en la barra de abajo; el botón **Actualizar** hace `git pull`, reinstala dependencias si cambiaron y reinicia la app (las sesiones siguen trabajando y se reenganchan). Si tenés cambios locales en el repo de la consola, te avisa y no toca nada.

## Atajos

| Atajo | Acción |
|---|---|
| `Ctrl+Shift+T` | Nueva sesión |
| `Alt+1` … `Alt+9` | Ir a la sesión N |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Sesión siguiente / anterior |
| `Ctrl+Shift+P` | Ir a…: buscar una sesión (también las de otras terminales) o una acción escribiendo |
| `Ctrl+Shift+E` | Te necesitan: ver y contestar lo que te espera |
| `Ctrl+Shift+A` | Ir a la próxima sesión que te espera o pide permiso |
| `Ctrl+Shift+W` | Detener la sesión (o quitarla de la lista si ya está cerrada) |
| `Ctrl+Shift+F` | Buscar en la terminal (`Enter` siguiente, `Shift+Enter` anterior, `Esc` cerrar) |
| `Ctrl+Shift+G` | Buscar en todas las conversaciones |
| `Ctrl` `+` / `−` / `0` | Letra más grande / más chica / normal |
| `Ctrl+Shift+B` | Mostrar u ocultar el panel de sesiones |
| `Ctrl+Shift+D` | Vista dividida: abrir / cerrar |
| `Ctrl+Shift+R` | Redibujar la terminal (se hace solo si la GPU se cuelga y Chromium la reinicia) |

La lista completa está en la consola: **atajos**, abajo del panel de sesiones.

## Configuración

| Variable | Default | Uso |
|---|---|---|
| `VX_REPOS_DIR` | `~/repositories` | Carpeta donde se buscan repos para sugerir al crear una sesión |
| `VX_DATA` | userData de Electron | Carpeta donde se guardan las sesiones |
| `VX_BIN` | `~/.local/bin/vx` | El `vx` que se usa para el tablero, los tickets y la cola |
| `VX_AGENDA_OUT` | `$XDG_RUNTIME_DIR/vectrix-reuniones.json` | Archivo con los horarios de reuniones que leen los hooks |
| `VX_NO_INTRO` | — | `1` para no mostrar la intro |
| `VX_INTRO_MUTE` | — | `1` para la intro sin sonido |
| `VX_CLAUDE_CMD` | `claude` | Comando que corre cada sesión (un wrapper, otra versión o un binario de prueba) |

### Probar sin tocar tus sesiones

`VX_DATA=<carpeta temporal> VX_NO_INTRO=1 VX_SHOT=<captura.png> VX_EVAL='<js>'` abre una instancia aparte, corre el JS en la ventana, guarda lo que devuelve en `<captura.png>.json`, saca la captura y sale. Con `VX_CLAUDE_CMD` apuntando a un script cualquiera no se gasta ninguna sesión real. `npm run check` revisa la sintaxis de todo.

## Desarrollo

`npm run check` revisa la sintaxis y `npm test` corre los tests (con el Node de Electron, porque `node-pty` está compilado para él). Los que cuidan el trabajo en curso son `test/holder.test.js` (la sesión sobrevive a la consola y la lista guardada a un archivo roto) y `test/pantalla.test.js`.

Nada de animaciones CSS infinitas: obligan a componer la ventana entera 60 veces por segundo. Lo que tiene que latir usa la clase `.beat` (`src/renderer/pausa.js`).

## Notas

- Si `chrome-sandbox` de Electron no tiene setuid root (default al instalar con npm), el lanzador `bin/vectrix-console` arranca con `--no-sandbox`. Para habilitar el sandbox:
  ```bash
  sudo chown root:root node_modules/electron/dist/chrome-sandbox
  sudo chmod 4755 node_modules/electron/dist/chrome-sandbox
  ```
- Los logos e isologo de Vectrix y el logo de Artekium en `assets/` son marcas de sus dueños.
- Los modelos 3D y texturas de la vista Agentes tienen sus créditos en [`assets/agentes/CREDITS.md`](assets/agentes/CREDITS.md) (autos CC BY 4.0, props y texturas de Poly Haven CC0).
