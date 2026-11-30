import { useState, type ReactNode } from "react";
import {
  ApiError,
  archiveStructuredRecord,
  editStructuredRecord,
  getStructuredRecordHistory,
  permanentlyDeleteStructuredRecord,
  PERMANENT_DELETE_WORD,
  unarchiveStructuredRecord,
  type StructuredRecord,
  type StructuredRecordVersion,
} from "../api";
import { asUtcDate, formatDateTime } from "../formatDateTime";

interface StructuredRecordItemProps {
  record: StructuredRecord;
  onChanged: () => void;
  /** Extra controls shown next to Edit/Archive for active records (Mission
   * Focus and Focus buttons). */
  extraActions?: ReactNode;
}

/** The payload without its own `record_type` key, which the server fills
 * in and which an edit can never change. */
function editablePayload(payload: Record<string, unknown>): Record<string, unknown> {
  const { record_type: _ignored, ...rest } = payload;
  return rest;
}

/** ISO timestamp to the value a datetime-local input expects, in the
 * Mac's local time. */
function toLocalInputValue(iso: string): string {
  const d = asUtcDate(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function describeError(err: unknown, fallback: string): string {
  return err instanceof ApiError && err.message ? err.message : fallback;
}

function StructuredRecordItem({ record, onChanged, extraActions }: StructuredRecordItemProps) {
  const archived = record.archived_at !== null;
  const [editing, setEditing] = useState(false);
  const [draftPayload, setDraftPayload] = useState("");
  const [draftWhen, setDraftWhen] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const [history, setHistory] = useState<StructuredRecordVersion[] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const label = `${record.record_type} from ${formatDateTime(record.occurred_at, record.occurred_at)}`;

  function startEdit() {
    setDraftPayload(JSON.stringify(editablePayload(record.payload), null, 2));
    setDraftWhen(toLocalInputValue(record.occurred_at));
    setError(null);
    setEditing(true);
  }

  async function run(action: () => Promise<unknown>, fallback: string, after?: () => void) {
    setBusy(true);
    setError(null);
    try {
      await action();
      after?.();
      onChanged();
    } catch (err) {
      setError(describeError(err, fallback));
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit() {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(draftPayload);
    } catch {
      setError("The details are not valid JSON.");
      return;
    }
    const when = draftWhen ? new Date(draftWhen) : null;
    await run(
      () =>
        editStructuredRecord(record.id, {
          payload,
          ...(when && !Number.isNaN(when.getTime()) ? { occurred_at: when.toISOString() } : {}),
        }),
      "Could not save this edit. Check the details match this record type.",
      () => {
        setEditing(false);
        setHistory(null);
        setShowHistory(false);
      },
    );
  }

  async function toggleHistory() {
    if (!showHistory) {
      try {
        setHistory(await getStructuredRecordHistory(record.id));
      } catch (err) {
        setError(describeError(err, "Could not load this record's history."));
        return;
      }
    }
    setShowHistory(!showHistory);
  }

  return (
    <li className={`record-item${archived ? " record-item--archived" : ""}`}>
      <div className="record-item-summary">
        [{record.record_type}] {formatDateTime(record.occurred_at, record.occurred_at)}:{" "}
        {JSON.stringify(editablePayload(record.payload))}
        {archived && <span className="record-item-archived-tag"> (archived)</span>}
      </div>

      {error && (
        <p className="error-banner" role="alert">
          {error}
        </p>
      )}

      {editing ? (
        <div className="memory-edit-form">
          <label>
            When
            <input
              type="datetime-local"
              value={draftWhen}
              onChange={(e) => setDraftWhen(e.target.value)}
              aria-label={`Date and time for ${label}`}
            />
          </label>
          <textarea
            value={draftPayload}
            onChange={(e) => setDraftPayload(e.target.value)}
            aria-label={`Edit details for ${label}`}
          />
          <p className="turn-meta">The current version is kept in this record's history.</p>
          <div className="memory-actions">
            <button type="button" className="primary" onClick={saveEdit} disabled={busy}>
              Save
            </button>
            <button type="button" onClick={() => setEditing(false)} disabled={busy}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="memory-actions">
          {!archived && (
            <button type="button" onClick={startEdit} disabled={busy} aria-label={`Edit ${label}`}>
              Edit
            </button>
          )}
          {archived ? (
            <button
              type="button"
              onClick={() => run(() => unarchiveStructuredRecord(record.id), "Could not restore this record.")}
              disabled={busy}
              aria-label={`Restore ${label}`}
            >
              Restore
            </button>
          ) : (
            <button
              type="button"
              onClick={() => run(() => archiveStructuredRecord(record.id), "Could not archive this record.")}
              disabled={busy}
              aria-label={`Archive ${label}`}
            >
              Archive
            </button>
          )}
          <button type="button" onClick={toggleHistory} disabled={busy} aria-expanded={showHistory}>
            {showHistory ? "Hide history" : "History"}
          </button>
          {archived && (
            <button
              type="button"
              className="danger"
              onClick={() => {
                setDeleting(!deleting);
                setConfirmText("");
              }}
              disabled={busy}
              aria-expanded={deleting}
            >
              Delete permanently
            </button>
          )}
          {!archived && extraActions}
        </div>
      )}

      {deleting && archived && (
        <div className="memory-delete-confirm">
          <p>
            This removes the record and its history for good. Type <strong>{PERMANENT_DELETE_WORD}</strong> to
            confirm. A rollback backup is made first.
          </p>
          <input
            type="text"
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            aria-label={`Type ${PERMANENT_DELETE_WORD} to confirm deleting ${label}`}
          />
          <button
            type="button"
            className="primary danger"
            disabled={busy || confirmText.trim().toLowerCase() !== PERMANENT_DELETE_WORD}
            onClick={() =>
              run(
                () => permanentlyDeleteStructuredRecord(record.id, confirmText),
                "Could not delete this record.",
                () => setDeleting(false),
              )
            }
          >
            Confirm permanent deletion
          </button>
        </div>
      )}

      {showHistory && history && (
        <ul className="memory-version-history">
          {history.length === 0 && <li className="empty-hint">Never edited.</li>}
          {history.map((v) => (
            <li key={v.version_number}>
              v{v.version_number}, replaced {formatDateTime(v.replaced_at, v.replaced_at)}:{" "}
              {formatDateTime(v.occurred_at, v.occurred_at)} {JSON.stringify(editablePayload(v.payload))}
              {v.change_reason ? ` (${v.change_reason})` : ""}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

export default StructuredRecordItem;
