// Lo que Claude Code tiene en pantalla, leído del texto de la terminal: la pregunta con opciones numeradas
// (permisos y preguntas) y si hay algo escrito sin enviar. Funciones puras: las prueba test/pantalla.test.js.
((root, api) => (typeof module === 'object' ? (module.exports = api) : Object.assign(root, api)))(globalThis, (() => {
  const OPT = /^[\s│]*([❯›])?\s*(\d)\.\s+(\S.*?)[\s│]*$/;
  const RULE = /^[\s╭╮╰╯│]*[─━╌]{4,}[\s╭╮╰╯│─━╌]*$/;
  const clean = (l) => l.replace(/^[\s│]+|[\s│]+$/g, '');

  // lines: las filas de la pantalla. → { question, detail, options:[{n,label,on,free}], multi } o null.
  // Sólo vale una lista con el cursor ❯ en una opción y pegada al final: una lista numerada en una respuesta no lo es.
  function leerPregunta(lines) {
    let end = lines.length;
    while (end && !clean(lines[end - 1])) end--;
    let last = -1;
    for (let i = end - 1; i >= Math.max(0, end - 12); i--) {
      if (OPT.test(lines[i])) {
        last = i;
        break;
      }
      if (/^[\s│]*❯/.test(lines[i])) return null; // abajo ya está la caja para escribir
    }
    if (last < 0) return null;
    const options = [];
    let first = last;
    let want = Number(lines[last].match(OPT)[2]);
    for (let i = last; i >= 0 && want > 0; i--) {
      const m = lines[i].match(OPT);
      if (!m) {
        if (RULE.test(lines[i]) && want === 1) break;
        continue; // descripción de la opción de arriba o renglón partido
      }
      if (Number(m[2]) !== want) break;
      options.unshift({ n: want, label: m[3].replace(/^\[[ x✔✓]\]\s*/i, ''), on: !!m[1], free: /^(type something|chat about)/i.test(m[3]), box: /^\[[ x✔✓]\]/i.test(m[3]) });
      first = i;
      want--;
    }
    if (want !== 0 || options.length < 2 || !options.some((o) => o.on)) return null;
    const above = [];
    for (let i = first - 1; i >= 0 && above.length < 14; i--) {
      if (RULE.test(lines[i])) break;
      above.unshift(clean(lines[i]));
    }
    while (above.length && !above.at(-1)) above.pop();
    const question = above.pop() || '';
    const multi = options.some((o) => o.box);
    return { question, detail: above.join('\n').replace(/\n{2,}/g, '\n').trim(), options: options.map(({ box, ...o }) => o), multi };
  }

  // filas como [{ch, dim}] → ¿hay algo escrito en la caja? null si no se ve la caja (hay un diálogo abierto).
  // Las sugerencias que Claude muestra en la caja van atenuadas: no cuentan.
  function hayBorrador(rows) {
    for (let i = rows.length - 1; i >= 0; i--) {
      const at = rows[i].findIndex((c) => c.ch.trim() && c.ch !== '│');
      if (at < 0 || rows[i][at].ch !== '❯') continue;
      const rest = rows[i].slice(at + 1).filter((c) => c.ch.trim() && c.ch !== '│');
      // la primera letra de una sugerencia puede quedar bajo el cursor, sin atenuar
      return rest.length ? !(rest.length > 1 && rest.slice(1).every((c) => c.dim)) : false;
    }
    return null;
  }

  return { leerPregunta, hayBorrador };
})());
