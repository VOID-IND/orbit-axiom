import { useEffect, useState } from "react";
import { Dialog } from "../../components/Dialog";
import { pageSvg, picture } from "../../formats/picture";
import { useAxiom } from "../document-manager/context";

export function PictureDialog({
  page,
  name,
  onClose,
}: {
  page: ReturnType<typeof pageSvg>;
  name: string;
  onClose: () => void;
}) {
  const { download } = useAxiom();
  const [format, setFormat] = useState<"png" | "svg" | "jpg" | "pdf">("png");
  const [file, setFile] = useState<Blob>(),
    [url, setUrl] = useState(""),
    [message, setMessage] = useState("");
  useEffect(() => {
    let active = true,
      src = "";
    setFile(undefined);
    setMessage("");
    setUrl("");
    picture(page, format)
      .then((blob) => {
        if (!active) return;
        src = URL.createObjectURL(format === "pdf" ? new Blob([page.svg], { type: "image/svg+xml" }) : blob);
        setFile(blob);
        setUrl(src);
      })
      .catch(() => {
        if (active) setMessage("Could not encode this page. Try SVG.");
      });
    return () => {
      active = false;
      if (src) URL.revokeObjectURL(src);
    };
  }, [format, page]);
  async function save() {
    if (!file) return;
    try {
      if (await download(name + "." + format, await file.arrayBuffer())) onClose();
      else setMessage("Download canceled or unavailable on this host.");
    } catch {
      setMessage("The host declined the file. Try PNG or PDF.");
    }
  }
  return (
    <Dialog
      title="Export current page"
      width={600}
      onClose={onClose}
      actions={
        <>
          <button className="btn" onClick={onClose}>
            Close
          </button>
          <button className="btn primary" disabled={!file || file.size > 8388608 || format === "jpg"} onClick={save}>
            Save file
          </button>
        </>
      }
    >
      <label className="label">
        Format
        <select
          className="input"
          data-autofocus
          value={format}
          onChange={(e) => setFormat(e.target.value as typeof format)}
        >
          <option value="png">PNG</option>
          <option value="svg">SVG source (.svg.txt)</option>
          <option value="pdf">PDF (one raster page)</option>
          <option value="jpg">JPEG (preview only)</option>
        </select>
      </label>
      {url && (
        <img src={url} alt="Page export preview" style={{ width: "100%", maxHeight: "42vh", objectFit: "contain" }} />
      )}
      <p className="small muted">
        Visible layers · simplified monochrome picture · {page.width} × {page.height} px{" "}
        {file && " · " + Math.ceil(file.size / 1024) + " KiB"}
      </p>
      {format === "jpg" && <p>VOID 1.2 cannot download JPEG files. Choose PNG to save an image.</p>}
      {file && file.size > 8388608 && <p role="alert">The file exceeds the 8 MiB host limit.</p>}
      <p role="status">{message}</p>
    </Dialog>
  );
}
