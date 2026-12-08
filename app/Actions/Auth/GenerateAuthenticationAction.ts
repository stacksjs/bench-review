import { Action } from '@stacksjs/actions'
import { response } from '@stacksjs/router'

/**
 * GET /generate-authentication-options: the first step of the framework's
 * older passkey login, turned off.
 *
 * The framework routes that path to `Actions/Auth/GenerateAuthenticationAction`
 * and an action in `app/` takes the place of the framework's, so this file is
 * what answers. The framework's own looks the email up and says "User not
 * found" for an address with no account, which tells a stranger who has one.
 * It has no switch in `config/auth.ts` (`auth.passkeys.enabled` covers the
 * newer /auth/passkeys routes only), so it is turned off here.
 *
 * Its other half is `VerifyAuthenticationAction`. To offer passkey sign-in,
 * review both steps for this site first, then delete both files.
 */
export default new Action({
  name: 'GenerateAuthenticationAction',
  description: 'Passkey sign-in is not enabled on this site',
  method: 'GET',

  async handle() {
    return response.notFound('Passkey sign-in is not enabled')
  },
})
