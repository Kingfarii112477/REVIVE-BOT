import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api.js';
import { downloadText, parseCsv, toCsv } from '../lib/csv.js';
import { Badge, ConfirmDialog, Field, Modal, PageHead, Progress, Segmented, useToast } from '../components/ui.jsx';

const SALES = [{ value: 'retail', label: 'Retail' }, { value: 'wholesale', label: 'Wholesale' }, { value: 'both', label: 'Both' }];
const MODES = [{ value: 'skip', label: 'Skip existing (safe)' }, { value: 'update', label: 'Update existing' }];
const STATUS_TONE = { new: 'good', update: 'blue', skip: 'gray', invalid: 'bad', duplicate: 'bad' };
const STATUS_LABEL = { new: 'New', update: 'Update', skip: 'Skip', invalid: 'Error', duplicate: 'Duplicate' };
const VALIDATE_CHUNK = 500;
const IMPORT_CHUNK = 20; // a batch must finish within a minute; new photo links take about 2 seconds each
const PREVIEW_PAGE = 50;
const MAX_ROWS = 20000;

export default function ImportCsv() {
  const toast = useToast();
  const [category, setCategory] = useState('both');
  const [mode, setMode] = useState('skip');
  const [file, setFile] = useState(null);
  const [over, setOver] = useState(false);
  const [phase, setPhase] = useState('pick'); // pick | parsing | mapped | validating | preview | importing | done
  const [progress, setProgress] = useState(0);
  const [headers, setHeaders] = useState([]);
  const [mapping, setMapping] = useState({}); // csv header -> column key or ''
  const [columns, setColumns] = useState([]);
  const [rawRows, setRawRows] = useState([]);
  const [rows, setRows] = useState([]); // canonical rows
  const [results, setResults] = useState([]);
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(0);
  const [editRow, setEditRow] = useState(null);
  const [report, setReport] = useState(null);
  const [confirmImport, setConfirmImport] = useState(false);
  const cancelRef = useRef(false);

  const reset = () => {
    setFile(null); setPhase('pick'); setRows([]); setRawRows([]); setResults([]); setReport(null); setPage(0); setFilter('all');
  };

  const onFile = async (f) => {
    if (!f) return;
    if (!/\.(csv|txt)$/i.test(f.name) && !/csv|text\/plain|excel/.test(f.type)) {
      return toast('Choose a .csv file. In Excel or Google Sheets use File → Save as / Download → CSV.', 'err');
    }
    if (f.size > 30 * 1024 * 1024) return toast('File is over 30 MB. Split it into smaller files.', 'err');
    setFile(f);
    setPhase('parsing');
    setProgress(0);
    try {
      const text = await f.text();
      const parsed = await parseCsv(text, { onProgress: setProgress });
      if (!parsed.headers.length) throw new Error('The file is empty');
      if (!parsed.rows.length) throw new Error('The file has a header row but no products');
      if (parsed.rows.length > MAX_ROWS) throw new Error(`The file has ${parsed.rows.length} rows. Import at most ${MAX_ROWS} at a time.`);
      const m = await api.post('/inventory/import/headers', { headers: parsed.headers });
      const map = {};
      for (const h of parsed.headers) map[h] = m.mapping[h] || '';
      setColumns(m.columns);
      setHeaders(parsed.headers);
      setMapping(map);
      setRawRows(parsed.rows);
      setPhase('mapped');
    } catch (e) {
      toast(e.message, 'err');
      reset();
    }
  };

  const canonical = (raw) => {
    const out = {};
    for (const [h, key] of Object.entries(mapping)) if (key && raw[h] !== undefined && out[key] === undefined) out[key] = raw[h];
    return out;
  };

  /** Server validation in chunks, then duplicate SKUs across the whole file. */
  const validate = async (canonRows) => {
    setPhase('validating');
    setProgress(0);
    const all = [];
    for (let i = 0; i < canonRows.length; i += VALIDATE_CHUNK) {
      const chunk = canonRows.slice(i, i + VALIDATE_CHUNK);
      const r = await api.post('/inventory/import/validate', { rows: chunk, mode, default_sales_category: category });
      all.push(...r.results.map((x) => ({ ...x, row: x.row + i })));
      setProgress(Math.min(1, (i + chunk.length) / canonRows.length));
    }
    // Duplicates across the whole file (the server only sees one chunk at a time). Row numbers match the spreadsheet.
    const first = new Map();
    for (const r of all) {
      r.errors = r.errors.filter((e) => !/is repeated in this file/.test(e));
      if (!r.sku) continue;
      if (first.has(r.sku)) {
        r.status = 'duplicate';
        r.errors.push(`SKU ${r.sku} is repeated in this file (first on row ${first.get(r.sku) + 2})`);
      } else first.set(r.sku, r.row);
    }
    return all;
  };

  const check = async () => {
    const canon = rawRows.map(canonical);
    if (!Object.values(mapping).includes('product_name') && mode === 'skip') {
      toast('No product name column found. Map one of your columns to product_name.', 'err');
      return;
    }
    try {
      setRows(canon);
      setResults(await validate(canon));
      setPhase('preview');
    } catch (e) {
      toast(e.message, 'err');
      setPhase('mapped');
    }
  };

  const recheck = async (nextRows) => {
    try {
      setRows(nextRows);
      setResults(await validate(nextRows));
      setPhase('preview');
    } catch (e) {
      toast(e.message, 'err');
      setPhase('preview');
    }
  };

  const counts = useMemo(() => {
    const c = { new: 0, update: 0, skip: 0, invalid: 0, duplicate: 0, warnings: 0 };
    for (const r of results) {
      c[r.status]++;
      if (r.warnings.length) c.warnings++;
    }
    return c;
  }, [results]);
  const visible = useMemo(() => results.filter((r) => (
    filter === 'all' ? true : filter === 'problems' ? ['invalid', 'duplicate'].includes(r.status)
      : filter === 'warnings' ? r.warnings.length > 0 : r.status === filter
  )), [results, filter]);
  const importable = results.filter((r) => r.status === 'new' || r.status === 'update');

  const runImport = async () => {
    setConfirmImport(false);
    setPhase('importing');
    setProgress(0);
    cancelRef.current = false;
    const todo = importable.map((r) => r.row);
    const out = { created: 0, updated: 0, skipped: 0, failed: 0, failures: [], stopped: false };
    for (const r of results) {
      if (r.status === 'invalid' || r.status === 'duplicate') out.failures.push({ row: r.row, sku: r.sku, name: r.name, error: r.errors.join('; ') });
      if (r.status === 'skip') out.skipped++;
    }
    out.failed = out.failures.length;
    for (let i = 0; i < todo.length; i += IMPORT_CHUNK) {
      if (cancelRef.current) { out.stopped = true; break; }
      const idx = todo.slice(i, i + IMPORT_CHUNK);
      try {
        const r = await api.post('/inventory/import', { rows: idx.map((n) => rows[n]), mode, default_sales_category: category });
        for (const res of r.results) {
          const rowNo = idx[res.row];
          if (res.status === 'created') out.created++;
          else if (res.status === 'updated') out.updated++;
          else if (res.status === 'skipped') out.skipped++;
          else { out.failed++; out.failures.push({ row: rowNo, sku: res.sku, name: rows[rowNo].product_name, error: res.error }); }
        }
      } catch (e) {
        for (const n of idx) out.failures.push({ row: n, sku: rows[n].sku, name: rows[n].product_name, error: `Request failed: ${e.message}` });
        out.failed += idx.length;
      }
      setProgress(Math.min(1, (i + idx.length) / todo.length));
    }
    out.failures.sort((a, b) => a.row - b.row);
    setReport(out);
    setPhase('done');
  };

  const downloadFailures = () => {
    const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))];
    const failedRows = report.failures.map((f) => ({ csv_row: f.row + 2, error: f.error, ...rows[f.row] }));
    downloadText(`revive-import-errors-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(['csv_row', 'error', ...keys], failedRows));
  };

  return (
    <>
      <PageHead title="Bulk CSV import" sub="Add or update thousands of products at once. Nothing is saved until you confirm the preview.">
        <Link className="btn" to="/products">← Inventory</Link>
      </PageHead>

      {(phase === 'pick' || phase === 'parsing') && (
        <div className="stack">
          <div className="card stack">
            <div className="form-grid">
              <Field label="Import products as" hint="Used for rows without a sales_category column value">
                <Segmented value={category} onChange={setCategory} options={SALES} />
              </Field>
              <Field label="If a SKU already exists" hint="Skip never touches existing products. Update changes only the cells you filled in.">
                <Segmented value={mode} onChange={setMode} options={MODES} />
              </Field>
            </div>
            <label className={`dropzone ${over ? 'over' : ''}`}
              onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
              onDrop={(e) => { e.preventDefault(); setOver(false); onFile(e.dataTransfer.files[0]); }}>
              <div className="big">📄</div>
              <strong>{phase === 'parsing' ? `Reading ${file?.name}…` : 'Tap to choose a CSV file'}</strong>
              <div className="faint small">or drag it here · up to {MAX_ROWS.toLocaleString()} products</div>
              <input type="file" accept=".csv,text/csv,text/plain" hidden onChange={(e) => { onFile(e.target.files[0]); e.target.value = ''; }} />
            </label>
            {phase === 'parsing' && <Progress value={progress} label="Reading file" />}
          </div>
          <div className="card stack">
            <h3>CSV template</h3>
            <p className="muted small" style={{ margin: 0 }}>
              Columns: product_id, sku, product_name, brand, model, category, shoe_type, size, color, material, gender, condition, grade, origin,
              purchase_price, selling_price, wholesale_price, wholesale_min_qty, available_quantity, low_stock_threshold, product_description,
              selling_points, tags, product_images, video_url, sales_category, active.
            </p>
            <ul className="tight muted small">
              <li>Only <b>product_name</b> is required. Leave sku empty and an ID like RV-1001 is created.</li>
              <li>Several sizes, images or selling points: separate with <b>|</b> (sizes also accept 40-44).</li>
              <li>Images and videos must be https:// links. sales_category is Retail, Wholesale or Both.</li>
              <li>purchase_price is private: it never reaches the AI or customers.</li>
            </ul>
            <div className="row wrap">
              {SALES.map((s) => <a key={s.value} className="btn sm" href={`/api/inventory/template.csv?category=${s.value}`} download>⬇ {s.label} template</a>)}
              <a className="btn sm" href="/api/inventory/export.csv" download>⬇ Current inventory (to edit and re-import)</a>
            </div>
          </div>
        </div>
      )}

      {phase === 'mapped' && (
        <div className="card stack">
          <div className="spread wrap">
            <div><h3>{file?.name}</h3><div className="faint small">{rawRows.length.toLocaleString()} rows · {headers.length} columns</div></div>
            <button className="btn ghost sm" onClick={reset}>Choose another file</button>
          </div>
          <p className="muted small" style={{ margin: 0 }}>Check how your columns are read. Columns set to “Ignore” are not imported.</p>
          <div className="table-wrap"><table>
            <thead><tr><th>Your column</th><th>Example</th><th>Imported as</th></tr></thead>
            <tbody>{headers.map((h) => (
              <tr key={h}>
                <td><strong>{h || <span className="faint">(empty)</span>}</strong></td>
                <td className="small muted ellipsis" style={{ maxWidth: 220 }}>{rawRows.find((r) => r[h])?.[h] || '—'}</td>
                <td>
                  <select className="select" value={mapping[h]} onChange={(e) => setMapping({ ...mapping, [h]: e.target.value })}>
                    <option value="">Ignore</option>
                    {columns.map((c) => <option key={c} value={c} disabled={Object.entries(mapping).some(([k, v]) => v === c && k !== h)}>{c}</option>)}
                  </select>
                </td>
              </tr>
            ))}</tbody>
          </table></div>
          <div className="row wrap">
            <span className="small muted">Import as <b>{SALES.find((s) => s.value === category).label}</b> · existing SKUs: <b>{mode === 'skip' ? 'skip' : 'update'}</b></span>
            <span className="grow" />
            <button className="btn primary" onClick={check}>Check {rawRows.length.toLocaleString()} rows →</button>
          </div>
        </div>
      )}

      {phase === 'validating' && <div className="card"><Progress value={progress} label="Checking rows against your inventory" /></div>}

      {phase === 'preview' && (
        <div className="stack">
          <div className="stat-chips">
            {[['all', 'All rows', results.length], ['new', 'New', counts.new], ['update', 'Updates', counts.update], ['skip', 'Skipped (exist)', counts.skip],
              ['problems', 'Errors', counts.invalid + counts.duplicate], ['warnings', 'Warnings', counts.warnings]].map(([k, label, n]) => (
              <button key={k} className={`stat-chip ${filter === k ? 'active' : ''}`} onClick={() => { setFilter(k); setPage(0); }}>
                <span className="faint small">{label}</span><b>{n.toLocaleString()}</b>
              </button>
            ))}
          </div>
          {counts.invalid + counts.duplicate > 0 && (
            <div className="alert warn">{counts.invalid + counts.duplicate} row(s) have errors and will not be imported. Tap <b>Fix</b> to correct them here, or fix the file and upload it again.</div>
          )}
          <div className="card pad0"><div className="table-wrap"><table>
            <thead><tr><th>Row</th><th>Product & checks</th><th className="hide-sm">Sold as</th><th /></tr></thead>
            <tbody>
              {visible.slice(page * PREVIEW_PAGE, (page + 1) * PREVIEW_PAGE).map((r) => (
                <tr key={r.row} className={['invalid', 'duplicate'].includes(r.status) ? 'row-bad' : ''}>
                  <td className="mono">{r.row + 2}</td>
                  <td className="small" style={{ minWidth: 200 }}>
                    <div className="row wrap" style={{ gap: 6 }}>
                      <Badge tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Badge>
                      <span className="mono">{r.sku || <span className="faint">auto ID</span>}</span>
                    </div>
                    <div style={{ marginTop: 3 }}><strong>{r.name || rows[r.row]?.product_name || '—'}</strong>
                      {r.existing && <span className="faint"> · now: {r.existing.name}</span>}</div>
                    {r.errors.map((e) => <div key={e} className="status-invalid">✕ {e}</div>)}
                    {r.warnings.map((w) => <div key={w} className="muted">⚠ {w}</div>)}
                    {(r.images > 0 || r.videos > 0) && <div className="faint">{r.images} photo link(s){r.videos ? `, ${r.videos} video` : ''}</div>}
                  </td>
                  <td className="small hide-sm">{r.sales_category ? SALES.find((s) => s.value === r.sales_category)?.label : '—'}</td>
                  <td><button className="btn sm" onClick={() => setEditRow(r.row)}>{['invalid', 'duplicate'].includes(r.status) ? 'Fix' : 'Edit'}</button></td>
                </tr>
              ))}
              {!visible.length && <tr><td colSpan={4} className="faint center-pad">Nothing in this filter.</td></tr>}
            </tbody>
          </table></div></div>
          {visible.length > PREVIEW_PAGE && (
            <div className="row wrap">
              <button className="btn sm" disabled={page === 0} onClick={() => setPage(page - 1)}>← Prev</button>
              <span className="faint small">Page {page + 1} of {Math.ceil(visible.length / PREVIEW_PAGE)}</span>
              <button className="btn sm" disabled={(page + 1) * PREVIEW_PAGE >= visible.length} onClick={() => setPage(page + 1)}>Next →</button>
            </div>
          )}
          <div className="row wrap">
            <button className="btn" onClick={() => setPhase('mapped')}>← Columns</button>
            <button className="btn ghost" onClick={reset}>Start over</button>
            <span className="grow" />
            <button className="btn primary" disabled={!importable.length} onClick={() => setConfirmImport(true)}>
              Import {importable.length.toLocaleString()} product(s)
            </button>
          </div>
        </div>
      )}

      {phase === 'importing' && (
        <div className="card stack">
          <Progress value={progress} label={`Importing ${importable.length.toLocaleString()} products`} />
          <p className="faint small" style={{ margin: 0 }}>Keep this page open. Products are saved in batches of {IMPORT_CHUNK}; you can stop between batches.</p>
          <div><button className="btn danger sm" onClick={() => { cancelRef.current = true; }}>Stop after this batch</button></div>
        </div>
      )}

      {phase === 'done' && report && (
        <div className="card stack">
          <h3>{report.stopped ? 'Import stopped' : 'Import finished'}</h3>
          <div className="stat-chips">
            <div className="stat-chip"><span className="faint small">Created</span><b className="status-new">{report.created}</b></div>
            <div className="stat-chip"><span className="faint small">Updated</span><b className="status-update">{report.updated}</b></div>
            <div className="stat-chip"><span className="faint small">Skipped</span><b>{report.skipped}</b></div>
            <div className="stat-chip"><span className="faint small">Failed</span><b className={report.failed ? 'status-invalid' : ''}>{report.failed}</b></div>
          </div>
          {report.failures.length > 0 && (
            <>
              <div className="alert warn">{report.failures.length} row(s) were not imported. Download the error report, fix those rows and import the report file again.</div>
              <div className="table-wrap"><table>
                <thead><tr><th>Row</th><th>SKU</th><th>Problem</th></tr></thead>
                <tbody>{report.failures.slice(0, 20).map((f) => (
                  <tr key={f.row}><td className="mono">{f.row + 2}</td><td className="mono small">{f.sku || '—'}</td><td className="small">{f.error}</td></tr>
                ))}</tbody>
              </table></div>
            </>
          )}
          <div className="row wrap">
            {report.failures.length > 0 && <button className="btn" onClick={downloadFailures}>⬇ Download error report</button>}
            <Link className="btn primary" to="/products">Open inventory</Link>
            <button className="btn ghost" onClick={reset}>Import another file</button>
          </div>
        </div>
      )}

      {editRow !== null && (
        <RowEditor row={rows[editRow]} result={results.find((r) => r.row === editRow)} columns={columns}
          onClose={() => setEditRow(null)}
          onRemove={() => { const next = rows.filter((_, i) => i !== editRow); setEditRow(null); recheck(next); }}
          onSave={(updated) => { const next = rows.map((r, i) => (i === editRow ? updated : r)); setEditRow(null); recheck(next); }} />
      )}
      {confirmImport && (
        <ConfirmDialog title="Import products?" confirmLabel={`Import ${importable.length}`} onCancel={() => setConfirmImport(false)} onConfirm={runImport}>
          <ul className="tight">
            <li><b>{counts.new}</b> new product(s) will be added as <b>{SALES.find((s) => s.value === category).label}</b> unless the row says otherwise.</li>
            {mode === 'update' && <li><b>{counts.update}</b> existing product(s) get the filled-in cells updated.</li>}
            {counts.skip > 0 && <li>{counts.skip} existing SKU(s) are left untouched.</li>}
            {counts.invalid + counts.duplicate > 0 && <li>{counts.invalid + counts.duplicate} row(s) with errors are skipped and listed in the report.</li>}
          </ul>
        </ConfirmDialog>
      )}
    </>
  );
}

function RowEditor({ row, result, columns, onClose, onSave, onRemove }) {
  const [v, setV] = useState({ ...row });
  return (
    <Modal wide title={`Row ${result.row + 2}${result.sku ? ` · ${result.sku}` : ''}`} onClose={onClose}
      footer={<>
        <button className="btn danger" style={{ marginRight: 'auto' }} onClick={onRemove}>Remove row</button>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" onClick={() => onSave(v)}>Save & re-check</button>
      </>}>
      <div className="stack">
        {result.errors.length > 0 && <div className="alert err"><ul className="tight">{result.errors.map((e) => <li key={e}>{e}</li>)}</ul></div>}
        <div className="form-grid">
          {columns.map((c) => (
            <Field key={c} label={c} full={['product_description', 'product_images', 'selling_points'].includes(c)}>
              {c === 'product_description'
                ? <textarea className="textarea" value={v[c] || ''} onChange={(e) => setV({ ...v, [c]: e.target.value })} />
                : <input className="input" value={v[c] || ''} onChange={(e) => setV({ ...v, [c]: e.target.value })} />}
            </Field>
          ))}
        </div>
      </div>
    </Modal>
  );
}
