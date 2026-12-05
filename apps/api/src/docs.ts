/** Self-contained API reference; it renders the generated OpenAPI document. */
export const docsHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Volatility Sentinel API</title>
<style>
  :root { color-scheme: dark; --bg:#020617; --panel:#0f172a; --line:#1e293b; --text:#e2e8f0; --muted:#94a3b8; --cyan:#22d3ee; --green:#34d399; --amber:#fbbf24; --rose:#fb7185; }
  * { box-sizing: border-box; }
  body { margin:0; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; background:var(--bg); color:var(--text); }
  header { position:sticky; top:0; z-index:2; display:flex; align-items:center; gap:12px; padding:16px 24px; background:rgba(2,6,23,.92); border-bottom:1px solid var(--line); backdrop-filter:blur(8px); }
  header h1 { margin:0; font-size:16px; letter-spacing:-.01em; }
  header p { margin:2px 0 0; color:var(--muted); font-size:12px; }
  .badge { padding:2px 8px; border:1px solid #164e63; border-radius:6px; background:#083344; color:var(--cyan); font:600 11px ui-monospace,monospace; }
  main { max-width:1100px; margin:0 auto; padding:24px; }
  .toolbar { display:flex; gap:10px; margin-bottom:16px; }
  input { flex:1; padding:9px 12px; border-radius:8px; border:1px solid var(--line); background:var(--panel); color:var(--text); font-size:13px; }
  .op { margin-bottom:10px; border:1px solid var(--line); border-radius:10px; background:var(--panel); overflow:hidden; }
  .op summary { display:flex; align-items:center; gap:10px; padding:11px 14px; cursor:pointer; list-style:none; }
  .op summary::-webkit-details-marker { display:none; }
  .method { min-width:58px; text-align:center; padding:3px 6px; border-radius:5px; font:700 10px ui-monospace,monospace; }
  .get { background:#052e2b; color:var(--green); border:1px solid #065f46; }
  .post { background:#451a03; color:var(--amber); border:1px solid #92400e; }
  .path { font:600 12px ui-monospace,monospace; color:var(--text); }
  .summary { color:var(--muted); font-size:12px; margin-left:auto; }
  .detail { border-top:1px solid var(--line); padding:14px; display:grid; gap:14px; }
  .detail h3 { margin:0 0 6px; font-size:11px; text-transform:uppercase; letter-spacing:.08em; color:var(--muted); }
  pre { margin:0; padding:12px; border-radius:8px; background:#020617; border:1px solid var(--line); color:#bae6fd; font:12px/1.5 ui-monospace,monospace; overflow:auto; max-height:320px; }
  .empty { color:var(--muted); font-size:13px; }
  a { color:var(--cyan); }
</style>
</head>
<body>
<header>
  <div>
    <h1>Volatility Sentinel API</h1>
    <p>OpenAPI document generated from the zod contracts used by the routes.</p>
  </div>
  <span class="badge" id="version">loading</span>
</header>
<main>
  <div class="toolbar">
    <input id="filter" placeholder="Filter by path or summary..." aria-label="Filter operations" />
    <a class="badge" href="/openapi.json">openapi.json</a>
  </div>
  <div id="list" class="empty">Loading the OpenAPI document...</div>
</main>
<script>
(async () => {
  const list = document.getElementById('list');
  const filter = document.getElementById('filter');
  try {
    const spec = await (await fetch('/openapi.json')).json();
    document.getElementById('version').textContent = 'v' + (spec.info?.version || '1');
    const ops = [];
    for (const [path, methods] of Object.entries(spec.paths || {})) {
      for (const [method, op] of Object.entries(methods || {})) {
        ops.push({ path, method: method.toUpperCase(), op });
      }
    }
    ops.sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
    const render = (query) => {
      const q = query.trim().toLowerCase();
      const shown = ops.filter(({ path, method, op }) =>
        !q || path.toLowerCase().includes(q) || (op.summary || '').toLowerCase().includes(q) || method.toLowerCase() === q);
      if (shown.length === 0) { list.className = 'empty'; list.textContent = 'No operations match.'; return; }
      list.className = '';
      list.innerHTML = shown.map(({ path, method, op }) => {
        const params = (op.parameters || []).map(p => p.name + (p.required ? '*' : '') + ' (' + (p.schema?.type || 'any') + ')').join(', ');
        return '<details class="op"><summary>' +
          '<span class="method ' + method.toLowerCase() + '">' + method + '</span>' +
          '<span class="path">' + path + '</span>' +
          '<span class="summary">' + (op.summary || '') + '</span></summary>' +
          '<div class="detail">' +
          (params ? '<div><h3>Parameters</h3><pre>' + params + '</pre></div>' : '') +
          (op.requestBody ? '<div><h3>Request body</h3><pre>' + JSON.stringify(op.requestBody, null, 2) + '</pre></div>' : '') +
          '<div><h3>Responses</h3><pre>' + JSON.stringify(op.responses || {}, null, 2) + '</pre></div>' +
          '</div></details>';
      }).join('');
    };
    render('');
    filter.addEventListener('input', () => render(filter.value));
  } catch (error) {
    list.textContent = 'Could not load /openapi.json: ' + error.message;
  }
})();
</script>
</body>
</html>`;
