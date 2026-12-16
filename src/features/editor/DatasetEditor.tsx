import { useMemo, useState } from "react";
import type { Dataset } from "../../core/schema/document";
import { LIMITS } from "../../core/schema/limits";
import { Dialog } from "../../components/Dialog";
import { columnIndex, specOf } from "../../diagram-types/charts";
import { parseTable, TableImportError } from "../../formats/table";
import { useApply, useEditor, useSnapshot } from "./EditorContext";

type ColType = Dataset["columns"][number]["type"];
interface DraftColumn { id?: string; name: string; type: ColType }
type Cell = string | number | boolean | null;

const SHOWN_ROWS = 200;

const toCell = (text: string, type: ColType): Cell => {
  const t = text.trim();
  if (t === "") return null;
  if (type === "number") { const n = Number(t.replace(/,/g, "")); return Number.isFinite(n) ? n : t; }
  if (type === "boolean") return /^(true|yes|1)$/i.test(t);
  return t.slice(0, 1000);
};
const toText = (c: Cell) => (c === null ? "" : String(c));

/**
 * Edits a dataset as a table. Changes stay local until Save, which applies one command, so the whole edit is one
 * undo step. Charts that use a column keep working when the column is renamed: they are repointed to its id.
 */
export function DatasetEditor({ datasetId, onClose }: { datasetId: string; onClose: () => void }) {
  const { doc } = useSnapshot();
  const { canWrite, notify } = useEditor();
  const { apply } = useApply();
  const ds = doc.datasets[datasetId];
  const [name, setName] = useState(ds?.name ?? "Data");
  const [columns, setColumns] = useState<DraftColumn[]>(() => ds?.columns.map((c) => ({ id: c.id, name: c.name, type: c.type })) ?? []);
  const [rows, setRows] = useState<string[][]>(() => ds?.rows.map((r) => r.map(toText)) ?? []);
  const [importText, setImportText] = useState<string | null>(null);
  const [error, setError] = useState("");
  const ro = !canWrite;

  const problems = useMemo(() => {
    const names = columns.map((c) => c.name.trim().toLowerCase());
    if (names.some((n) => !n)) return "Every column needs a name.";
    if (new Set(names).size !== names.length) return "Column names must be different.";
    return "";
  }, [columns]);

  if (!ds) return null;

  function save() {
    if (!ds) return;
    if (problems) return setError(problems);
    const cols = columns.map((c) => ({ ...(c.id ? { id: c.id } : {}), name: c.name.trim().slice(0, 60), type: c.type }));
    const typed = rows.map((r) => columns.map((c, i) => toCell(r[i] ?? "", c.type)));
    // Charts may reference columns by name (templates, imports). Repoint them to ids that survive renames.
    const charts = Object.values(doc.charts).filter((c) => c.datasetId === datasetId).flatMap((chart) => {
      const spec = specOf(chart);
      const map = (ref: string) => { const i = columnIndex(ds, ref); const id = i >= 0 ? ds.columns[i]!.id : undefined; return id && columns.some((c) => c.id === id) ? id : ref; };
      const next = { ...chart.spec, x: map(spec.x), y: spec.y.map(map) };
      return JSON.stringify(next) === JSON.stringify(chart.spec) ? [] : [{ op: "chart.update", id: chart.id, patch: { spec: next } }];
    });
    if (apply([{ op: "dataset.update", id: datasetId, patch: { name: name.trim() || "Data", columns: cols, rows: typed } }, ...charts], "Edit data")) onClose();
  }

  function runImport() {
    try {
      const table = parseTable(importText ?? "");
      // Columns with the same name keep their id, so charts using them keep working.
      setColumns(table.columns.map((c) => ({ id: ds!.columns.find((o) => o.name.toLowerCase() === c.name.toLowerCase())?.id, name: c.name, type: c.type })));
      setRows(table.rows.map((r) => r.map(toText)));
      setImportText(null);
      setError("");
      notify(`Imported ${table.rows.length} row${table.rows.length === 1 ? "" : "s"} and ${table.columns.length} column${table.columns.length === 1 ? "" : "s"}.${table.notes.length ? ` ${table.notes.join(" ")}` : ""} Save to keep them.`, "info");
    } catch (e) {
      setError(e instanceof TableImportError ? e.message : "The data could not be read.");
    }
  }

  const setCell = (r: number, c: number, v: string) => setRows((rs) => rs.map((row, i) => (i === r ? columns.map((_, j) => (j === c ? v : row[j] ?? "")) : row)));

  return (
    <Dialog title="Edit data" width={760} onClose={onClose} actions={<>
      <button type="button" className="btn" onClick={onClose}>Cancel</button>
      <button type="button" className="btn primary" disabled={ro || Boolean(problems)} onClick={save}>Save</button>
    </>}>
      <div className="ds-editor">
        <div className="ds-toolbar">
          <label className="label grow">Dataset name<input className="input" value={name} maxLength={120} disabled={ro} onChange={(e) => setName(e.target.value)} data-autofocus /></label>
          <button type="button" className="btn small-btn" disabled={ro || columns.length >= LIMITS.maxColumns} onClick={() => { setColumns((cs) => [...cs, { name: `Column ${cs.length + 1}`, type: "number" }]); setRows((rs) => rs.map((r) => [...r, ""])); }}>Add column</button>
          <button type="button" className="btn small-btn" disabled={ro || rows.length >= LIMITS.maxRowsPerDataset} onClick={() => setRows((rs) => [...rs, columns.map(() => "")])}>Add row</button>
          <button type="button" className="btn small-btn" disabled={ro} onClick={() => setImportText("")}>Import CSV or JSON</button>
        </div>
        {importText !== null && (
          <div className="ds-import">
            <label className="label">Paste CSV or JSON, or choose a file. The import replaces the table below.
              <textarea className="input code" rows={6} value={importText} onChange={(e) => setImportText(e.target.value)} placeholder={"Month,Revenue\nJan,42"} />
            </label>
            <div className="ds-import-actions">
              <input type="file" accept=".csv,.tsv,.json,text/csv,application/json" aria-label="Choose a CSV or JSON file"
                onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; if (f.size > 4 * 1024 * 1024) return setError("The file is larger than 4 MB."); setImportText(await f.text()); }} />
              <span className="spacer" />
              <button type="button" className="btn small-btn" onClick={() => setImportText(null)}>Cancel import</button>
              <button type="button" className="btn small-btn primary" disabled={!importText?.trim()} onClick={runImport}>Import</button>
            </div>
          </div>
        )}
        {(error || problems) && <p className="danger-text small" role="alert">{error || problems}</p>}
        <div className="ds-table-wrap">
          <table className="ds-table">
            <thead>
              <tr>
                <th scope="col" className="ds-rownum"><span className="sr-only">Row</span></th>
                {columns.map((c, i) => (
                  <th key={i} scope="col">
                    <input className="input" aria-label={`Column ${i + 1} name`} value={c.name} maxLength={60} disabled={ro} onChange={(e) => setColumns((cs) => cs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                    <div className="ds-col-meta">
                      <select className="input" aria-label={`Column ${c.name} type`} value={c.type} disabled={ro} onChange={(e) => setColumns((cs) => cs.map((x, j) => (j === i ? { ...x, type: e.target.value as ColType } : x)))}>
                        <option value="string">Text</option><option value="number">Number</option><option value="boolean">Yes or no</option><option value="date">Date</option>
                      </select>
                      <button type="button" className="icon-btn" aria-label={`Remove column ${c.name}`} disabled={ro || columns.length <= 1} onClick={() => { setColumns((cs) => cs.filter((_, j) => j !== i)); setRows((rs) => rs.map((r) => r.filter((_, j) => j !== i))); }}>×</button>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, SHOWN_ROWS).map((r, ri) => (
                <tr key={ri}>
                  <th scope="row" className="ds-rownum">
                    <button type="button" className="icon-btn" aria-label={`Remove row ${ri + 1}`} disabled={ro} onClick={() => setRows((rs) => rs.filter((_, j) => j !== ri))}>×</button>
                  </th>
                  {columns.map((c, ci) => (
                    <td key={ci}>
                      <input className={`input${c.type === "number" ? " num" : ""}`} aria-label={`${c.name}, row ${ri + 1}`} value={r[ci] ?? ""} disabled={ro} onChange={(e) => setCell(ri, ci, e.target.value)}
                        data-invalid={c.type === "number" && (r[ci] ?? "").trim() !== "" && !Number.isFinite(Number((r[ci] ?? "").replace(/,/g, ""))) ? "true" : undefined} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 && <p className="muted small pad-s">No rows. Add a row or import data.</p>}
          {rows.length > SHOWN_ROWS && <p className="muted small pad-s">Showing the first {SHOWN_ROWS} of {rows.length} rows. Import a file to replace them all.</p>}
        </div>
      </div>
    </Dialog>
  );
}
