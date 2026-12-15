import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions'
import { Auth } from '@stacksjs/auth'
import { response } from '@stacksjs/router'
import { getRequestAuth } from '../../Support/authContext'
import { signedInUserOf } from '../../Support/signedInUser'

/**
 * GET /api/me — minimal "who am I" payload for the SPA shell.
 *
 * Returns the authenticated user's identity plus their role names so
 * the header can decide whether to render the "Admin" link without a
 * second round-trip. Anonymous requests get 401 (the route is
 * auth-gated; this guard is defence-in-depth).
 *
 * The roles array is small (typically 0-2 entries: 'client', maybe
 * 'admin'), so flattening to names rather than full role objects
 * keeps the payload tight.
 *
 * The fields come from `signedInUserOf`, which `/api/auth/session` (the
 * check every page makes on load) answers with too.
 */
export default new Action({
  name: 'Me',
  description: 'Current authenticated user identity + role names',
  method: 'GET',
  async handle(request: RequestInstance) {
    const user = getRequestAuth(request)?.user ?? await Auth.user()
    if (!user)
      return response.json({ error: 'Not authenticated' }, 401)

    return response.json(await signedInUserOf(user))
  },
})
