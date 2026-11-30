"""Adds `structured_record_versions`, which keeps the previous state of a
structured record each time it is edited, so editing a record never
silently loses what it said before (project rules §7).

A row is written only when a record is edited. Records that were never
edited have no rows here; their current state lives in
`structured_records` as before.

Revision ID: 0021
Revises: 0020
Create Date: 2026-11-30

"""
from __future__ import annotations

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0021"
down_revision: Union[str, None] = "0020"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "structured_record_versions",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("record_id", sa.String(length=36), nullable=False),
        sa.Column("version_number", sa.Integer(), nullable=False),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("payload_json", sa.Text(), nullable=False),
        sa.Column("sensitivity", sa.String(length=16), nullable=False),
        sa.Column("change_reason", sa.String(length=300), nullable=True),
        sa.Column("replaced_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["record_id"], ["structured_records.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("record_id", "version_number", name="uq_structured_record_versions_record_number"),
    )
    op.create_index(
        "ix_structured_record_versions_record_id", "structured_record_versions", ["record_id"], unique=False
    )


def downgrade() -> None:
    op.drop_index("ix_structured_record_versions_record_id", table_name="structured_record_versions")
    op.drop_table("structured_record_versions")
