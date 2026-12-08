import { Action } from '@stacksjs/actions'
import { response } from '@stacksjs/router'

/**
 * POST /verify-authentication: the second step of the framework's older
 * passkey login, turned off.
 *
 * The framework routes that path to `Actions/Auth/VerifyAuthenticationAction`
 * and an action in `app/` takes the place of the framework's, so this file is
 * what answers. The framework's own checks a passkey and then issues a session
 * token and cookie, which makes it a second way to sign in beside
 * `LoginAction`. Nobody has reviewed that for this site, and it has no switch
 * in `config/auth.ts` (`auth.passkeys.enabled` covers the newer /auth/passkeys
 * routes only), so it is turned off here.
 *
 * Its other half is `GenerateAuthenticationAction`. To offer passkey sign-in,
 * review both steps for this site first, then delete both files.
 */
export default new Action({
  name: 'VerifyAuthenticationAction',
  description: 'Passkey sign-in is not enabled on this site',
  method: 'POST',

  async handle() {
    return response.notFound('Passkey sign-in is not enabled')
  },
})
