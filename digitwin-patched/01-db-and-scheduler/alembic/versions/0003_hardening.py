"""Case-insensitive email index, radar user index, partial due index, and integrity checks.

Revision ID: 0003_hardening
Revises: 0002_auth_sessions_and_reaper
Create Date: 2026-12-20 17:30:00
"""
from __future__ import annotations

from alembic import op

revision = "0003_hardening"
down_revision = "0002_auth_sessions_and_reaper"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_uq ON users (lower(email));
        CREATE INDEX IF NOT EXISTS radar_watches_user_idx ON radar_watches(user_id);

        DROP INDEX IF EXISTS radar_watches_due_idx;
        CREATE INDEX IF NOT EXISTS radar_watches_due_idx ON radar_watches(next_run_at)
          WHERE active = TRUE;

        DO $$
        BEGIN
          IF NOT EXISTS (
            SELECT 1 FROM pg_constraint WHERE conname = 'users_auth_provider_check'
          ) THEN
            ALTER TABLE users
              ADD CONSTRAINT users_auth_provider_check CHECK (auth_provider IN ('local', 'oidc'));
          END IF;

          IF NOT EXISTS (
            SELECT 1 FROM pg_constraint WHERE conname = 'tasks_attempts_check'
          ) THEN
            ALTER TABLE tasks
              ADD CONSTRAINT tasks_attempts_check CHECK (attempt_count >= 0 AND max_attempts >= 1);
          END IF;
        END $$;
        """
    )


def downgrade() -> None:
    op.execute(
        """
        ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_attempts_check;
        ALTER TABLE users DROP CONSTRAINT IF EXISTS users_auth_provider_check;

        DROP INDEX IF EXISTS radar_watches_due_idx;
        CREATE INDEX IF NOT EXISTS radar_watches_due_idx ON radar_watches(active, next_run_at);

        DROP INDEX IF EXISTS radar_watches_user_idx;
        DROP INDEX IF EXISTS users_email_lower_uq;
        """
    )
