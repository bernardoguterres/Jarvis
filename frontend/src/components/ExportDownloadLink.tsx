import { useState, type MouseEvent } from "react";
import { apiIsCrossOrigin, exportDownloadUrl, saveExport } from "../api";

/** A plain link to an export. When the API is on another origin (the Vite
 * dev server), the backend refuses a plain link, so the click downloads the
 * file with the API token instead (D129). */
function ExportDownloadLink({ filename }: { filename: string }) {
  const [error, setError] = useState<string | null>(null);

  async function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    if (!apiIsCrossOrigin()) return;
    event.preventDefault();
    setError(null);
    try {
      await saveExport(filename);
    } catch {
      setError("Download failed.");
    }
  }

  return (
    <>
      <a href={exportDownloadUrl(filename)} onClick={handleClick} download={filename}>
        Download
      </a>
      {error && (
        <span className="error-inline" role="alert">
          {" "}
          {error}
        </span>
      )}
    </>
  );
}

export default ExportDownloadLink;
