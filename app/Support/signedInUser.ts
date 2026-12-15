import { getUserRoles } from '@stacksjs/auth'
import { db } from '@stacksjs/database'
import { bootRbac } from '../Helpers/rbac'

/**
 * What a page is told about the person signed in: enough for the header,
 * including the role names that decide whether it links to /admin.
 *
 * `/api/me` and `/api/auth/session` both answer with this, and the auth store
 * writes either answer into the same `auth-user` cookie, so the two must not
 * drift apart. This is the one place the shape is built.
 */
export interface SignedInUser {
  id: number
  email?: string | null
  name?: string | null
  avatar: string | null
  created_at: string | null
  email_verified: boolean
  credential_type: string | null
  credential_state: string | null
  roles: string[]
}

/** The fields of a user record this reads. A `UserModel` fits. */
interface UserRecord {
  id: number
  email?: string | null
  name?: string | null
}

export async function signedInUserOf(user: UserRecord): Promise<SignedInUser> {
  bootRbac()

  const roles = await getUserRoles(user.id)

  // Read profile metadata straight from the columns so reloads reflect stored
  // avatar, verification state, member-since date, and credential claim
  // regardless of whether the user model's projection includes them.
  const row = await db.selectFrom('users')
    .select(['avatar', 'created_at', 'email_verified_at', 'credential_type', 'credential_state'])
    .where('id', '=', Number(user.id))
    .executeTakeFirst() as {
      avatar: string | null
      created_at: string | null
      email_verified_at: string | null
      credential_type: string | null
      credential_state: string | null
    } | undefined

  return {
    id: user.id,
    email: user.email,
    name: user.name,
    avatar: row?.avatar ?? (user as { avatar?: string | null }).avatar ?? null,
    created_at: row?.created_at ?? null,
    email_verified: Boolean(row?.email_verified_at),
    credential_type: row?.credential_type ?? null,
    credential_state: row?.credential_state ?? null,
    roles: roles.map((role: { name: string }) => role.name),
  }
}
