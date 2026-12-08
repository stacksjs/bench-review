import type { AuthConfig } from '@stacksjs/types'
import { env } from '@stacksjs/env'

const DAY = 24 * 60 * 60 * 1000

/** How long a session lasts unless something below says otherwise. */
const SESSION_LIFETIME = env.AUTH_TOKEN_EXPIRY || 30 * DAY

/**
 * **Authentication Configuration**
 *
 * This configuration defines all of your authentication options. Because Stacks is fully-typed,
 * you may hover any of the options below and the definitions will be provided. In case
 * you have any questions, feel free to reach out via Discord or GitHub Discussions.
 */
export default {
  /**
   * The authentication guard to use for your application.
   */
  default: 'api',

  /**
   * The authentication guards available for your application.
   */
  guards: {
    api: {
      driver: 'token',
      provider: 'users',
    },
  },

  /**
   * The authentication providers available for your application.
   */
  providers: {
    users: {
      driver: 'database',
      table: 'users',
    },
  },

  /**
   * The username field used for authentication.
   */
  username: env.AUTH_USERNAME_FIELD || 'email',

  /**
   * The password field used for authentication.
   */
  password: env.AUTH_PASSWORD_FIELD || 'password',

  /**
   * The token expiry time in milliseconds (default: 30 days).
   */
  tokenExpiry: SESSION_LIFETIME,

  /**
   * How long a sign-in from the sign-in page lasts, in milliseconds. Ticking
   * "Remember me" gives `rememberedLifetime`, leaving it unticked gives
   * `baselineLifetime`. LoginAction reads the box. A client that does not
   * send it, which is how the iOS app signs in, is remembered.
   *
   * Sign-up and the admin sign-in issue `tokenExpiry`, as before.
   *
   * The session cookie lasts exactly as long as the token. Nothing here can
   * make it end when the browser closes: the framework's authCookie() always
   * writes a Max-Age, so a short lifetime is the nearest thing.
   */
  browserSession: {
    baselineLifetime: DAY,
    rememberedLifetime: SESSION_LIFETIME,
  },

  /**
   * The token rotation time in hours (default: 24 hours).
   */
  tokenRotation: env.AUTH_TOKEN_ROTATION ||24,

  /**
   * The token abilities that are granted by default.
   */
  defaultAbilities: ['*'],

  /**
   * The token name used when creating new tokens.
   */
  defaultTokenName: 'auth-token',

  /**
   * Password reset configuration.
   */
  passwordReset: {
    /**
     * Token expiration time in minutes.
     * After this time, the reset link becomes invalid.
     *
     * @default 60
     */
    expire: env.AUTH_PASSWORD_RESET_EXPIRE ||60,

    /**
     * Throttle time in seconds between password reset requests.
     * Users must wait this long before requesting another reset email.
     *
     * @default 60
     */
    throttle: env.AUTH_PASSWORD_RESET_THROTTLE ||60,

    /**
     * Our reset page reads `token` + `email` as query params off
     * `/reset-password`. Pointing the framework's `passwordResets().sendEmail()`
     * at it lets the action stay a thin wrapper instead of hand-rolling
     * the whole token + mail flow.
     */
    url: '/reset-password?token={token}&email={email}',
  },

  /**
   * Passwordless sign-in. Both are off: this site signs people in with an
   * email and a password (`app/Actions/Auth/LoginAction.ts`) and nothing else.
   *
   * The framework mounts routes for both whatever is set here, and each one
   * answers 404 while its switch is off:
   *
   *   magicLink  POST /auth/magic-link, POST /auth/magic-link/consume
   *   passkeys   POST /auth/passkeys/authentication and its /options
   *
   * Unset means off as well. They are written out so that "off" is this app's
   * decision, and a change to a framework default cannot turn a sign-in method
   * on.
   *
   * The framework's older passkey login (GET /generate-authentication-options,
   * POST /verify-authentication) has no switch. This app turns it off with its
   * own `GenerateAuthenticationAction` and `VerifyAuthenticationAction` in
   * `app/Actions/Auth`, which take the place of the framework's.
   * `tests/unit/passwordless-signin-off.test.ts` holds all of it down.
   */
  passkeys: { enabled: false },
  magicLink: { enabled: false },
} satisfies AuthConfig
