// ---------- disco: aviso abajo y qué lo ocupa ----------
(() => {
  const btn = $('sb-disk');
  const gb = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(b >= 1e10 ? 0 : 1).replace('.', ',')} GB` : `${Math.round(b / 1e6)} MB`);
  let run = 0;
  let add = null;

  async function mirar() {
    const d = await vx.disco.get();
    btn.hidden = !d?.low;
    if (d) setText(btn, `disco ${d.pct}% · quedan ${gb(d.free)}`);
    return d;
  }

  async function open() {
    const n = ++run;
    const body = document.createElement('div');
    body.className = 'ag-body';
    body.innerHTML = '<p class="ag-note dk-free"></p><div class="ag-days dk-list"></div><p class="ag-note dk-state">Midiendo… las carpetas grandes tardan unos minutos.</p>';
    const list = body.querySelector('.dk-list');
    const items = [];
    add = (id, it) => {
      if (id !== n || !body.isConnected) return;
      if (!it) return setText(body.querySelector('.dk-state'), 'La consola no borra nada: copiá el comando y corrélo vos.');
      items.push(it);
      items.sort((a, b) => (b.bytes || 0) - (a.bytes || 0));
      list.replaceChildren(...items.map(row));
    };
    const closed = openDialog({ title: 'Disco', body, ok: 'Cerrar', cancel: '' });
    closed.then(() => {
      if (run === n) vx.disco.stop();
    });
    vx.disco.medir(n);
    const d = await mirar();
    if (d) setText(body.querySelector('.dk-free'), `Quedan ${gb(d.free)} de ${gb(d.total)} (${d.pct}% usado).`);
  }

  function row(it) {
    const el = document.createElement('div');
    el.className = 'dk-row';
    el.innerHTML = '<div class="dk-main"><div class="dk-top"><span class="ag-name"></span><span class="ag-time"></span></div><div class="ag-note"></div></div>';
    el.querySelector('.ag-name').textContent = it.name;
    el.querySelector('.ag-time').textContent = it.bytes == null ? 'sin medir' : gb(it.bytes) + (it.reclaim >= 1e8 ? ` · ${gb(it.reclaim)} sin uso` : '');
    el.querySelector('.ag-note').textContent = it.note;
    const b = Object.assign(document.createElement('button'), { className: 'ghost', textContent: it.cmd ? 'Copiar comando' : 'Abrir carpeta' });
    b.title = it.cmd || it.path;
    b.onclick = () => {
      if (!it.cmd) return vx.openPath(it.path);
      navigator.clipboard.writeText(it.cmd);
      toast(`Copiado: ${it.cmd}`);
    };
    el.append(b);
    return el;
  }

  btn.onclick = open;
  vx.on('disco:item', (n, it) => add?.(n, it));
  mirar();
  setInterval(mirar, 5 * 60000);
  window.vxDisco = { open };
})();
