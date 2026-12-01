import { useState } from "react";
import { ApiError, deleteMessage, type Message } from "../api";

interface DeleteMessageButtonProps {
  conversationId: string;
  message: Message;
  /** Called with the ids of every message the server removed. */
  onDeleted: (removedIds: string[]) => void;
}

/** Delete one message, with an explicit confirm step (D129). */
function DeleteMessageButton({ conversationId, message, onDeleted }: DeleteMessageButtonProps) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      onDeleted(await deleteMessage(conversationId, message.id));
    } catch (err) {
      setError(err instanceof ApiError && err.message ? err.message : "Could not delete this message.");
      setBusy(false);
    }
  }

  if (!confirming) {
    return (
      <button type="button" onClick={() => setConfirming(true)}>
        Delete
      </button>
    );
  }
  return (
    <span className="message-delete-confirm" role="group" aria-label="Confirm deleting this message">
      <span>
        {message.role === "user" ? "Delete this message and Jarvis's reply for good?" : "Delete this reply for good?"}
      </span>
      <button type="button" className="danger" onClick={confirm} disabled={busy}>
        Delete for good
      </button>
      <button type="button" onClick={() => setConfirming(false)} disabled={busy}>
        Cancel
      </button>
      {error && (
        <span className="error-inline" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}

export default DeleteMessageButton;
