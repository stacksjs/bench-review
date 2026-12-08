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

  // Read avatar straight from the column so a reload reflects the
  // stored photo regardless of whether the user model's projection
  // includes it (UploadAvatarAction writes users.avatar directly).
  const row = await db.selectFrom('users')
    .select(['avatar'])
    .where('id', '=', Number(user.id))
    .executeTakeFirst() as { avatar: string | null } | undefined

  return {
    id: user.id,
    email: user.email,
    name: user.name,
    avatar: row?.avatar ?? (user as { avatar?: string | null }).avatar ?? null,
    roles: roles.map((role: { name: string }) => role.name),
  }
}
