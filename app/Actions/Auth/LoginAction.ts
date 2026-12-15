import type { RequestInstance } from '@stacksjs/types'
import { Action } from '@stacksjs/actions'
import { Auth, createTwoFactorChallenge, getTwoFactorState, resolveBrowserSessionPolicy } from '@stacksjs/auth'
import { db } from '@stacksjs/database'
import { response } from '@stacksjs/router'
import { schema } from '@stacksjs/validation'
import { withSessionCookie } from '../../Support/sessionCookie'
import { signedInUserOf } from '../../Support/signedInUser'

/**
 * Login — app-local override of `storage/framework/defaults/app/Actions/Auth/LoginAction.ts`.
 *
 * Actions resolve `app/` first and fall back to the framework defaults (the
 * same mechanism noted in `routes/api.ts`), so this file wins without touching
 * the vendored tree — which matters because `storage/framework/` is replaced
 * wholesale on a framework sync.
 *
 * The session token is also returned as an `HttpOnly` cookie instead of being
 * left for the browser to write via `document.cookie` (see
 * `app/Support/sessionCookie.ts` for why), and a suspended account is refused
 * a token at all (bench-review#49).
 *
 * "Remember me" picks how long the session lasts, through the framework's
 * browser-session policy (config/auth.ts, `browserSession`), and the cookie
 * lasts as long as the token. One difference from the framework's own
 * action: a sign-in that does not say whether to remember it, which is how
 * the iOS app signs in, is remembered. The framework reads that as "not
 * remembered", which would cut the app's sessions to a day.
 *
 * The JSON body is kept byte-compatible with the framework's shape
 * (`access_token` / `refresh_token` / `token_type` / `expires_in` / the legacy
 * `token` / `user`) so any non-browser client keeps working, and so a future
 * framework sync does not silently change the contract underneath the SPA.
 *
 * NOTE on 2FA: the `requires_two_factor` branch mints no token, so it sets no
 * cookie, which is right: no session exists until the code is verified. The
 * code step is the framework's `VerifyTwoFactorLoginAction`, which it mounts
 * at POST /verify-two-factor-login, outside /api. The sign-in page has no
 * code step, and in production only /api reaches the API, so a 2FA account
 * cannot finish signing in from the site. The challenge carries the Remember
 * me choice, so the code step would issue the session that was asked for.
 */
export default new Action({
  name: 'LoginAction',
  description: 'Login to the application',
  method: 'POST',

  validations: {
    email: {
      rule: schema.string().email(),
      message: 'Email must be a valid email address.',
    },
    password: {
      rule: schema.string().min(1).max(255),
      message: 'Password is required.',
    },
  },

  async handle(request: RequestInstance) {
    const email = request.get('email')
    const password = request.get('password')
    // Not saying is remembered: see the note above. The sign-in page always
    // says, true or false.
    const remember = request.get('remember')
    const policy = resolveBrowserSessionPolicy(remember === undefined || remember === null ? true : remember)

    // The password check hands over the account it checked, and holds that
    // account's password still while the rest decides what to issue, as the
    // framework's own login action does. A reset that lands mid-sign-in
    // cannot be followed by this request minting a token for the old
    // password. Null means the email or password is wrong.
    //
    // This used to be Auth.attempt() and then a second lookup by the email
    // exactly as typed. The framework lowercases the email before it checks
    // the password, as registration does when it stores it, so
    // `Alice@example.com` passed the password check, found no row, and was
    // told the password was wrong.
    //
    // Only database work happens in here: it runs inside a transaction.
    const decision = await Auth.withVerifiedCredentials({ email, password }, async (authedUser) => {
      // Suspended accounts get no token. app/Middleware/Auth.ts already refuses
      // every auth-gated request from a banned user, so the door was shut —
      // but login itself still succeeded, which left a suspended person with a
      // session that failed on the next click and no idea why.
      //
      // Says so plainly rather than returning the generic credential error.
      // This point is only reachable with a CORRECT password, so naming the
      // suspension reveals nothing an attacker could not already infer, and
      // the alternative tells someone who typed their password correctly that
      // they got it wrong — inviting them to retry forever.
      //
      // Matches the middleware's status and wording so the two paths cannot
      // drift into telling the same user different stories.
      //
      // Read straight off the table rather than from the model row:
      // `banned_at` is written by SuspendUserAction through `db.updateTable`
      // and is declared on neither app/Models/User.ts nor the generated row
      // types, so trusting the model to carry it would risk a check that
      // silently never fires. app/Middleware/Auth.ts queries it the same way.
      const suspension = await db.selectFrom('users')
        .select(['banned_at'])
        .where('id', '=', Number(authedUser.id))
        .executeTakeFirst() as { banned_at: string | null } | undefined
      if (suspension?.banned_at)
        return { kind: 'suspended' as const }

      // No token for a TOTP account until its code is verified too.
      const { enabled: twoFactorEnabled } = await getTwoFactorState(authedUser.id as number)
      if (twoFactorEnabled)
        return { kind: 'challenge' as const, token: await createTwoFactorChallenge(authedUser.id as number, { remembered: policy.remembered }) }

      return {
        kind: 'login' as const,
        result: await Auth.loginUsingId(authedUser.id as number, {
          expiresInMinutes: policy.expiresInMinutes,
          withRefreshToken: policy.withRefreshToken,
        }),
      }
    })

    if (!decision)
      return response.unauthorized('Incorrect email or password')

    if (decision.kind === 'suspended')
      return response.json({ message: 'This account has been suspended. Contact support if you believe this is a mistake.' }, 403)

    if (decision.kind === 'challenge') {
      return response.json({
        requires_two_factor: true,
        challenge_token: decision.token,
      })
    }

    const result = decision.result
    if (!result)
      return response.unauthorized('Incorrect email or password')

    const user = result.user
    const profile = user?.id
      ? await signedInUserOf({ id: Number(user.id), email: user.email, name: user.name }).catch(() => ({
          id: user.id,
          email: user.email,
          name: user.name,
        }))
      : {
          id: user?.id,
          email: user?.email,
          name: user?.name,
        }

    return withSessionCookie({
      access_token: result.token,
      refresh_token: result.refreshToken,
      token_type: 'Bearer',
      expires_in: result.expiresIn,
      token: result.token,
      admin_verified: false,
      user: profile,
    }, result.token, 200, result.expiresIn)
  },
})
