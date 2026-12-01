from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.backup_service import BackupError, create_backup
from app.config import Settings, get_settings
from app.deps import get_db
from app.models import VALID_ROLES, AgentRun, Conversation, Message
from app.recall_index_service import remove_recall, sync_recall
from app.schemas import (
    ConversationPermanentDelete,
    ConversationRead,
    ConversationRename,
    MessageCreate,
    MessageRead,
)

# Typed to confirm a permanent delete, as for structured records.
PERMANENT_DELETE_CONFIRMATION = "delete"

router = APIRouter(tags=["conversations"])


def _get_conversation_or_404(db: Session, conversation_id: str) -> Conversation:
    conversation = db.get(Conversation, conversation_id)
    if conversation is None:
        raise HTTPException(status_code=404, detail="Conversation not found")
    return conversation


@router.get(
    "/api/conversations/{conversation_id}/messages",
    response_model=list[MessageRead],
)
def list_messages(conversation_id: str, db: Session = Depends(get_db)) -> list[Message]:
    _get_conversation_or_404(db, conversation_id)
    stmt = (
        select(Message)
        .where(Message.conversation_id == conversation_id)
        .order_by(Message.created_at)
    )
    return list(db.execute(stmt).scalars().all())


@router.post(
    "/api/conversations/{conversation_id}/messages",
    response_model=MessageRead,
    status_code=201,
)
def create_message(
    conversation_id: str, payload: MessageCreate, db: Session = Depends(get_db)
) -> Message:
    _get_conversation_or_404(db, conversation_id)

    if payload.role not in VALID_ROLES:
        raise HTTPException(status_code=422, detail=f"role must be one of {VALID_ROLES}")

    if not payload.content.strip():
        raise HTTPException(status_code=422, detail="content must not be empty")

    message = Message(conversation_id=conversation_id, role=payload.role, content=payload.content)
    db.add(message)
    db.flush()
    sync_recall(db, "message", message.id)
    db.commit()
    db.refresh(message)
    return message


def _message_ids(db: Session, conversation_id: str) -> list[str]:
    return list(db.execute(select(Message.id).where(Message.conversation_id == conversation_id)).scalars().all())


def _resync_recall(db: Session, conversation: Conversation) -> None:
    """Archiving hides a conversation and its messages from Recall;
    restoring brings them back. sync_recall re-derives each row from the
    real source, so the same call covers both directions."""
    sync_recall(db, "conversation", conversation.id)
    for message_id in _message_ids(db, conversation.id):
        sync_recall(db, "message", message_id)


@router.post("/api/conversations/{conversation_id}/rename", response_model=ConversationRead)
def rename_conversation(
    conversation_id: str, payload: ConversationRename, db: Session = Depends(get_db)
) -> Conversation:
    conversation = _get_conversation_or_404(db, conversation_id)
    title = payload.title.strip()
    if not title:
        raise HTTPException(status_code=422, detail="title must not be empty")
    conversation.title = title
    db.flush()
    _resync_recall(db, conversation)
    db.commit()
    db.refresh(conversation)
    return conversation


@router.post("/api/conversations/{conversation_id}/archive", response_model=ConversationRead)
def archive_conversation(conversation_id: str, db: Session = Depends(get_db)) -> Conversation:
    conversation = _get_conversation_or_404(db, conversation_id)
    if conversation.archived_at is None:
        conversation.archived_at = datetime.now(timezone.utc)
        db.flush()
        _resync_recall(db, conversation)
        db.commit()
        db.refresh(conversation)
    return conversation


@router.post("/api/conversations/{conversation_id}/unarchive", response_model=ConversationRead)
def unarchive_conversation(conversation_id: str, db: Session = Depends(get_db)) -> Conversation:
    conversation = _get_conversation_or_404(db, conversation_id)
    if conversation.archived_at is not None:
        conversation.archived_at = None
        db.flush()
        _resync_recall(db, conversation)
        db.commit()
        db.refresh(conversation)
    return conversation


@router.post("/api/conversations/{conversation_id}/delete", status_code=204, response_model=None)
def permanently_delete_conversation(
    conversation_id: str,
    payload: ConversationPermanentDelete,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> None:
    """Irreversibly removes an archived conversation with its messages,
    agent runs and their context snapshots. Memories and records that
    were created from one of its messages are kept; their link back to
    the message is cleared. A verified rollback backup is taken first."""
    conversation = _get_conversation_or_404(db, conversation_id)
    if conversation.archived_at is None:
        raise HTTPException(status_code=422, detail="Archive this conversation before deleting it permanently.")
    if payload.confirm.strip().lower() != PERMANENT_DELETE_CONFIRMATION:
        raise HTTPException(
            status_code=422, detail=f'Type "{PERMANENT_DELETE_CONFIRMATION}" to confirm permanent deletion.'
        )
    in_flight = db.execute(
        select(AgentRun.id)
        .where(AgentRun.conversation_id == conversation.id, AgentRun.status.in_(("pending", "running")))
        .limit(1)
    ).scalar_one_or_none()
    if in_flight is not None:
        raise HTTPException(status_code=409, detail="A reply is still being generated in this conversation.")
    try:
        create_backup(settings, category="pre_delete")
    except BackupError as exc:
        raise HTTPException(status_code=422, detail=f"Refusing to delete: rollback backup failed: {exc}") from exc

    for message_id in _message_ids(db, conversation.id):
        remove_recall(db, "message", message_id)
    remove_recall(db, "conversation", conversation.id)
    db.delete(conversation)
    db.commit()


@router.post(
    "/api/conversations/{conversation_id}/messages/{message_id}/delete",
    response_model=list[str],
)
def delete_message(
    conversation_id: str,
    message_id: str,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> list[str]:
    """Permanently removes one message (D129). Deleting one of Bernardo's
    messages also removes Jarvis's replies to it, so the conversation never
    shows an answer without its question; their agent runs and context
    snapshots go with them. Deleting a reply on its own keeps the run's
    audit row, with its link to the reply cleared. Memories and records
    saved from a deleted message are kept. Refused while a reply to the
    message is still being generated. A rollback backup is taken first.
    Returns the ids of every message removed."""
    _get_conversation_or_404(db, conversation_id)
    message = db.get(Message, message_id)
    if message is None or message.conversation_id != conversation_id:
        raise HTTPException(status_code=404, detail="Message not found")

    runs = list(db.execute(select(AgentRun).where(AgentRun.user_message_id == message.id)).scalars().all())
    if any(run.status in ("pending", "running") for run in runs):
        raise HTTPException(status_code=409, detail="A reply to this message is still being generated.")
    in_flight_reply = db.execute(
        select(AgentRun.id)
        .where(AgentRun.assistant_message_id == message.id, AgentRun.status.in_(("pending", "running")))
        .limit(1)
    ).scalar_one_or_none()
    if in_flight_reply is not None:
        raise HTTPException(status_code=409, detail="This reply is still being generated.")

    try:
        create_backup(settings, category="pre_delete")
    except BackupError as exc:
        raise HTTPException(status_code=422, detail=f"Refusing to delete: rollback backup failed: {exc}") from exc

    to_delete = [message]
    for run in runs:
        if run.assistant_message_id:
            reply = db.get(Message, run.assistant_message_id)
            if reply is not None and reply.conversation_id == conversation_id:
                to_delete.append(reply)
    removed: list[str] = []
    for item in to_delete:
        remove_recall(db, "message", item.id)
        removed.append(item.id)
        db.delete(item)
    db.flush()
    conversation = db.get(Conversation, conversation_id)
    if conversation is not None:
        sync_recall(db, "conversation", conversation.id)
    db.commit()
    return removed
