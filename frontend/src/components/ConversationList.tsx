import { useState, type FormEvent } from "react";
import {
  ApiError,
  archiveConversation,
  PERMANENT_DELETE_WORD,
  permanentlyDeleteConversation,
  renameConversation,
  unarchiveConversation,
  type Conversation,
} from "../api";

interface ConversationListProps {
  conversations: Conversation[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Called with the server's copy after a rename, archive or restore. */
  onUpdated: (conversation: Conversation) => void;
  /** Called after a permanent delete. */
  onRemoved: (id: string) => void;
  emptyText: string;
}

function titleOf(conversation: Conversation): string {
  return conversation.title || "Untitled conversation";
}

function describeError(err: unknown, fallback: string): string {
  return err instanceof ApiError && err.message ? err.message : fallback;
}

/** The conversation list shared by General Conversation and the domain
 * screens: open, rename and archive a conversation; restore or delete an
 * archived one for good (D126). */
function ConversationList({ conversations, selectedId, onSelect, onUpdated, onRemoved, emptyText }: ConversationListProps) {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmText, setConfirmText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const active = conversations.filter((c) => c.archived_at === null);
  const archived = conversations.filter((c) => c.archived_at !== null);

  async function run(action: () => Promise<void>, fallback: string) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(describeError(err, fallback));
    } finally {
      setBusy(false);
    }
  }

  function startRename(conversation: Conversation) {
    setRenamingId(conversation.id);
    setRenameText(conversation.title ?? "");
    setError(null);
  }

  async function submitRename(event: FormEvent, conversation: Conversation) {
    event.preventDefault();
    const title = renameText.trim();
    if (!title) return;
    await run(async () => {
      onUpdated(await renameConversation(conversation.id, title));
      setRenamingId(null);
    }, "Could not rename this conversation.");
  }

  async function archive(conversation: Conversation) {
    await run(async () => {
      const updated = await archiveConversation(conversation.id);
      if (selectedId === conversation.id) onSelect(null);
      onUpdated(updated);
    }, "Could not archive this conversation.");
  }

  async function restore(conversation: Conversation) {
    await run(async () => {
      onUpdated(await unarchiveConversation(conversation.id));
    }, "Could not restore this conversation.");
  }

  async function deleteForGood(conversation: Conversation) {
    await run(async () => {
      await permanentlyDeleteConversation(conversation.id, confirmText);
      setDeletingId(null);
      if (selectedId === conversation.id) onSelect(null);
      onRemoved(conversation.id);
    }, "Could not delete this conversation.");
  }

  return (
    <>
      {error && (
        <p className="error-banner" role="alert">
          {error}
        </p>
      )}
      <ul>
        {active.map((conversation) => (
          <li key={conversation.id}>
            {renamingId === conversation.id ? (
              <form className="conversation-rename-form" onSubmit={(e) => submitRename(e, conversation)}>
                <input
                  type="text"
                  value={renameText}
                  maxLength={200}
                  onChange={(e) => setRenameText(e.target.value)}
                  aria-label={`New name for ${titleOf(conversation)}`}
                  autoFocus
                />
                <button type="submit" className="primary" disabled={busy || !renameText.trim()}>
                  Save
                </button>
                <button type="button" onClick={() => setRenamingId(null)} disabled={busy}>
                  Cancel
                </button>
              </form>
            ) : (
              <button
                type="button"
                aria-current={selectedId === conversation.id}
                onClick={() => onSelect(conversation.id)}
              >
                {titleOf(conversation)}
              </button>
            )}
            {selectedId === conversation.id && renamingId !== conversation.id && (
              <div className="conversation-item-actions">
                <button
                  type="button"
                  onClick={() => startRename(conversation)}
                  disabled={busy}
                  aria-label={`Rename ${titleOf(conversation)}`}
                >
                  Rename
                </button>
                <button
                  type="button"
                  onClick={() => archive(conversation)}
                  disabled={busy}
                  aria-label={`Archive ${titleOf(conversation)}`}
                >
                  Archive
                </button>
              </div>
            )}
          </li>
        ))}
        {active.length === 0 && <li className="empty-hint">{emptyText}</li>}
      </ul>

      {archived.length > 0 && (
        <details className="archived-conversations">
          <summary>Archived ({archived.length})</summary>
          <ul>
            {archived.map((conversation) => (
              <li key={conversation.id}>
                <span className="archived-conversation-title">{titleOf(conversation)}</span>
                <div className="conversation-item-actions">
                  <button
                    type="button"
                    onClick={() => restore(conversation)}
                    disabled={busy}
                    aria-label={`Restore ${titleOf(conversation)}`}
                  >
                    Restore
                  </button>
                  <button
                    type="button"
                    className="danger"
                    onClick={() => {
                      setDeletingId(deletingId === conversation.id ? null : conversation.id);
                      setConfirmText("");
                    }}
                    disabled={busy}
                    aria-expanded={deletingId === conversation.id}
                    aria-label={`Delete ${titleOf(conversation)} permanently`}
                  >
                    Delete permanently
                  </button>
                </div>
                {deletingId === conversation.id && (
                  <div className="memory-delete-confirm">
                    <p>
                      This removes the conversation and all its messages for good. Memories and records saved from it
                      are kept. Type <strong>{PERMANENT_DELETE_WORD}</strong> to confirm. A rollback backup is made
                      first.
                    </p>
                    <input
                      type="text"
                      value={confirmText}
                      onChange={(e) => setConfirmText(e.target.value)}
                      aria-label={`Type ${PERMANENT_DELETE_WORD} to confirm deleting ${titleOf(conversation)}`}
                    />
                    <button
                      type="button"
                      className="primary danger"
                      disabled={busy || confirmText.trim().toLowerCase() !== PERMANENT_DELETE_WORD}
                      onClick={() => deleteForGood(conversation)}
                    >
                      Confirm permanent deletion
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

export default ConversationList;
