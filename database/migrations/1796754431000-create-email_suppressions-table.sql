-- The framework's email suppression list: addresses mail must not be sent
-- to, after a hard bounce, a spam complaint, an unsubscribe or a manual
-- block.
--
-- `mail.send()` looks up each message's recipient here and refuses one that
-- has a row. The framework's bounce and complaint webhooks and its signed
-- unsubscribe link write the rows. Without this table the framework warned
-- once per process that none of that was honoured, logged a failed query on
-- every send, and dropped every suppression it was asked to record.
--
-- The table only, not the framework's `EmailSuppression` model. The model
-- also declares an API that lists and deletes suppressed addresses, readable
-- by any signed-in account. Bench does not mount model APIs today, and
-- nothing in bench needs one: the framework reads and writes this table
-- directly.
--
-- Columns as that model declares them. Unique on email and type: the
-- framework treats a second insert of the same pair as already suppressed.
-- Bench's own newsletter opt-out stays in `subscribers.status`.

CREATE TABLE IF NOT EXISTS "email_suppressions" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "email" TEXT NOT NULL,
  "type" TEXT NOT NULL CHECK ("type" IN ('bounce', 'complaint', 'unsubscribe', 'manual')),
  "reason" TEXT,
  "created_at" TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS "email_suppressions_email_type_unique" ON "email_suppressions" ("email", "type");
