import { useState } from "react";
import { Dialog } from "../../components/Dialog";
import { FIDELITY_TEXT, type Importer } from "../../formats";

/** Paste or choose a file for one importer. The import is applied as one undoable step by the caller. */
export function ImportDialog({ importer, onImport, onClose }: {
  importer: Importer;
  onImport: (text: string) => string | null;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const run = () => {
    const problem = onImport(text);
    if (problem) setError(problem);
    else onClose();
  };
  return (
    <Dialog title={`Import ${importer.label}`} width={620} onClose={onClose} actions={<>
      <button type="button" className="btn" onClick={onClose}>Cancel</button>
      <button type="button" className="btn primary" disabled={!text.trim()} onClick={run}>Import</button>
    </>}>
      <p className="muted small">{FIDELITY_TEXT[importer.fidelity]}. Imported elements are added to this page and can be undone in one step.</p>
      <label className="label">Paste text
        <textarea className="input code" rows={12} value={text} onChange={(e) => { setText(e.target.value); setError(""); }} placeholder={importer.placeholder} data-autofocus />
      </label>
      <div className="ds-import-actions">
        <input type="file" accept={importer.accept} aria-label="Choose a file"
          onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; if (f.size > 1024 * 1024) return setError("The file is larger than 1 MB."); setText(await f.text()); }} />
      </div>
      {error && <p className="danger-text small" role="alert">{error}</p>}
    </Dialog>
  );
}
