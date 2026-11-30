"""CRUD for validated structured records."""

from __future__ import annotations

import json
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Domain
from app.models_memory import SENSITIVITY_LEVELS, StructuredRecord, StructuredRecordVersion
from app.structured_records import RECORD_TYPE_DOMAIN_SLUG, StructuredRecordValidationError, validate_payload


class StructuredRecordError(Exception):
    pass


class StructuredRecordNotFoundError(StructuredRecordError):
    pass


class StructuredRecordDeletionError(StructuredRecordError):
    pass


# Typed by the user to confirm a permanent delete. Records have no title of
# their own (memories confirm with their title), so a fixed word is used.
PERMANENT_DELETE_CONFIRMATION = "delete"


def create_structured_record(
    session: Session,
    *,
    domain_id: str,
    record_type: str,
    occurred_at: datetime,
    payload: dict,
    source_message_id: str | None = None,
    sensitivity: str = "normal",
    commit: bool = True,
) -> StructuredRecord:
    """With commit=False the caller owns the transaction (a guarded action
    commits this together with its own status change)."""
    domain = session.get(Domain, domain_id)
    if domain is None:
        raise StructuredRecordError(f"Unknown domain_id: {domain_id!r}")

    expected_slug = RECORD_TYPE_DOMAIN_SLUG.get(record_type)
    if expected_slug is None:
        raise StructuredRecordError(f"Unknown record_type: {record_type!r}")
    if domain.slug != expected_slug:
        raise StructuredRecordError(
            f"record_type {record_type!r} belongs to domain {expected_slug!r}, not {domain.slug!r}."
        )

    if sensitivity not in SENSITIVITY_LEVELS:
        raise StructuredRecordError(f"sensitivity must be one of {SENSITIVITY_LEVELS}")

    try:
        validated = validate_payload(record_type, payload)
    except StructuredRecordValidationError as exc:
        raise StructuredRecordError(str(exc)) from exc

    record = StructuredRecord(
        domain_id=domain_id,
        record_type=record_type,
        occurred_at=occurred_at,
        payload_json=validated.model_dump_json(),
        source_message_id=source_message_id,
        sensitivity=sensitivity,
    )
    session.add(record)
    if commit:
        session.commit()
        session.refresh(record)
    else:
        session.flush()
    return record


def list_structured_records(
    session: Session,
    *,
    domain_id: str | None = None,
    record_type: str | None = None,
    include_archived: bool = False,
    limit: int = 50,
    offset: int = 0,
) -> list[StructuredRecord]:
    limit = max(1, min(limit, 200))
    stmt = select(StructuredRecord)
    if domain_id is not None:
        stmt = stmt.where(StructuredRecord.domain_id == domain_id)
    if record_type is not None:
        stmt = stmt.where(StructuredRecord.record_type == record_type)
    if not include_archived:
        stmt = stmt.where(StructuredRecord.archived_at.is_(None))
    stmt = stmt.order_by(StructuredRecord.occurred_at.desc()).limit(limit).offset(offset)
    return list(session.execute(stmt).scalars().all())


def get_structured_record(session: Session, record_id: str) -> StructuredRecord:
    record = session.get(StructuredRecord, record_id)
    if record is None:
        raise StructuredRecordNotFoundError(f"Unknown structured record: {record_id!r}")
    return record


def archive_structured_record(session: Session, record_id: str) -> StructuredRecord:
    from datetime import timezone

    record = get_structured_record(session, record_id)
    record.archived_at = datetime.now(timezone.utc)
    session.commit()
    session.refresh(record)
    return record


def unarchive_structured_record(session: Session, record_id: str) -> StructuredRecord:
    record = get_structured_record(session, record_id)
    record.archived_at = None
    session.commit()
    session.refresh(record)
    return record


def edit_structured_record(
    session: Session,
    record_id: str,
    *,
    occurred_at: datetime | None = None,
    payload: dict | None = None,
    sensitivity: str | None = None,
    change_reason: str | None = None,
) -> StructuredRecord:
    """Validates the new state against the record's own type, saves the
    previous state as a StructuredRecordVersion, then updates the record.
    The record type and domain never change. An edit that changes nothing
    is a no-op and writes no version."""
    record = get_structured_record(session, record_id)

    new_payload_json = record.payload_json
    if payload is not None:
        try:
            new_payload_json = validate_payload(record.record_type, payload).model_dump_json()
        except StructuredRecordValidationError as exc:
            raise StructuredRecordError(str(exc)) from exc
    if sensitivity is not None and sensitivity not in SENSITIVITY_LEVELS:
        raise StructuredRecordError(f"sensitivity must be one of {SENSITIVITY_LEVELS}")
    new_occurred_at = occurred_at if occurred_at is not None else record.occurred_at
    new_sensitivity = sensitivity if sensitivity is not None else record.sensitivity

    def _same_time(a: datetime, b: datetime) -> bool:
        from datetime import timezone

        a = a if a.tzinfo else a.replace(tzinfo=timezone.utc)
        b = b if b.tzinfo else b.replace(tzinfo=timezone.utc)
        return a == b

    if (
        new_payload_json == record.payload_json
        and new_sensitivity == record.sensitivity
        and _same_time(new_occurred_at, record.occurred_at)
    ):
        return record

    last = session.execute(
        select(StructuredRecordVersion.version_number)
        .where(StructuredRecordVersion.record_id == record.id)
        .order_by(StructuredRecordVersion.version_number.desc())
        .limit(1)
    ).scalar_one_or_none()
    session.add(
        StructuredRecordVersion(
            record_id=record.id,
            version_number=(last or 0) + 1,
            occurred_at=record.occurred_at,
            payload_json=record.payload_json,
            sensitivity=record.sensitivity,
            change_reason=change_reason,
        )
    )
    record.payload_json = new_payload_json
    record.occurred_at = new_occurred_at
    record.sensitivity = new_sensitivity
    session.commit()
    session.refresh(record)
    return record


def list_structured_record_versions(session: Session, record_id: str) -> list[StructuredRecordVersion]:
    get_structured_record(session, record_id)
    return list(
        session.execute(
            select(StructuredRecordVersion)
            .where(StructuredRecordVersion.record_id == record_id)
            .order_by(StructuredRecordVersion.version_number.desc())
        )
        .scalars()
        .all()
    )


def permanently_delete_structured_record(
    session: Session, settings, record_id: str, *, typed_confirmation: str
) -> None:
    """Irreversibly removes an archived record and its edit history. The
    record must be archived first and the caller must type
    PERMANENT_DELETE_CONFIRMATION; a verified rollback backup is taken
    before anything is removed. Things that point at the record (a Mission
    Focus pin, Research or Decision evidence) are left in place and report
    the source as unavailable, as they already do for archived sources."""
    from app.backup_service import BackupError, create_backup
    from app.recall_index_service import remove_recall

    record = get_structured_record(session, record_id)
    if record.archived_at is None:
        raise StructuredRecordDeletionError("Archive this record before deleting it permanently.")
    if typed_confirmation.strip().lower() != PERMANENT_DELETE_CONFIRMATION:
        raise StructuredRecordDeletionError(
            f'Type "{PERMANENT_DELETE_CONFIRMATION}" to confirm permanent deletion.'
        )
    try:
        create_backup(settings, category="pre_delete")
    except BackupError as exc:
        raise StructuredRecordDeletionError(f"Refusing to delete: rollback backup failed: {exc}") from exc

    remove_recall(session, "structured_record", record.id)
    session.delete(record)
    session.commit()


def payload_dict(record: StructuredRecord) -> dict:
    return json.loads(record.payload_json)
