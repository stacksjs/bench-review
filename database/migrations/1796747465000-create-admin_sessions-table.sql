-- Which sessions came from the admin sign-in: password plus emailed code.
--
-- The emailed code (bench-review#56) guarded the admin sign-in page and
-- nothing else. The admin middleware checked the role, so an admin who signed
-- in at the public /login, with the password alone, held an ordinary token
-- that opened every /api/admin route. The code could simply be skipped.
--
-- So the code step records the token it issues here, and the admin
-- middleware lets a request through only when its token has a row.
--
-- Why a table and not the token's name or scopes: the framework's
-- POST /auth/token lets any signed-in user mint a token with a name and
-- scopes of their choosing, so neither proves how the session began. A row
-- here is written only by the code step, after the code and the role have
-- both been checked.
--
-- Keyed by the token's id. Token ids are never reused, so a row cannot come
-- to describe a different token, and deleting a token deletes its row.

CREATE TABLE IF NOT EXISTS "admin_sessions" (
  "token_id" INTEGER PRIMARY KEY REFERENCES "oauth_access_tokens"("id") ON DELETE CASCADE,
  "user_id" INTEGER NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "created_at" TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS "idx_admin_sessions_user" ON "admin_sessions" ("user_id");
