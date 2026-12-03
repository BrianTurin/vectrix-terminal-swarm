#!/usr/bin/env node
// Instala (o desinstala con --uninstall) los hooks globales de Claude Code que alimentan el Taller.
// - Hace backup de ~/.claude/settings.json antes de tocarlo.
// - Agrega sin pisar los hooks existentes; es idempotente (detecta "vx-taller-hook").
// - El hook nunca bloquea: con la consola cerrada falla en silencio y sale con 0.
const fs = require('fs');
const os = require('os');
const path = require('path');

const SETTINGS = path.join(os.homedir(), '.claude', 'settings.json');
const HOOK = path.resolve(__dirname, '..', 'bin', 'vx-taller-hook');
const MARK = 'vx-taller-hook';
const EVENTS = ['SessionStart', 'SessionEnd', 'UserPromptSubmit', 'PreToolUse', 'Stop', 'SubagentStop', 'Notification', 'PreCompact'];
const uninstall = process.argv.includes('--uninstall');

let settings = {};
if (fs.existsSync(SETTINGS)) {
  settings = JSON.parse(fs.readFileSync(SETTINGS, 'utf8'));
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  fs.copyFileSync(SETTINGS, `${SETTINGS}.bak-vx-taller-${stamp}`);
} else {
  fs.mkdirSync(path.dirname(SETTINGS), { recursive: true });
}
settings.hooks = settings.hooks || {};

const isOurs = (h) => typeof h?.command === 'string' && h.command.includes(MARK);
for (const ev of EVENTS) {
  // sacar entradas previas nuestras (para reinstalar limpio o desinstalar)
  const groups = (settings.hooks[ev] || [])
    .map((g) => ({ ...g, hooks: (g.hooks || []).filter((h) => !isOurs(h)) }))
    .filter((g) => g.hooks.length);
  if (!uninstall) {
    groups.push({
      ...(ev === 'PreToolUse' ? { matcher: '*' } : {}),
      hooks: [{ type: 'command', command: `python3 -I ${JSON.stringify(HOOK)} 2>/dev/null || true`, timeout: 3 }],
    });
  }
  if (groups.length) settings.hooks[ev] = groups;
  else delete settings.hooks[ev];
}
if (!Object.keys(settings.hooks).length) delete settings.hooks;

const tmp = `${SETTINGS}.tmp`;
fs.writeFileSync(tmp, JSON.stringify(settings, null, 2) + '\n');
fs.renameSync(tmp, SETTINGS);
console.log(uninstall ? 'Hooks del Taller quitados.' : `Hooks del Taller instalados en ${SETTINGS} (${EVENTS.length} eventos).`);
