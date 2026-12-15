/**
 * Per-request auth cache shared between `app/Middleware/Auth.ts`,
 * `app/Middleware/Admin.ts`, and session/profile actions.
 *
 * A single request used to resolve the bearer/cookie token and look up the
 * user 3–4 separate times (`Auth.validateToken` -> `Auth.getUserFromToken` ->
 * `Auth.user` -> `SessionAction`). Stashing the resolved record in a `WeakMap`
 * keyed by the `Request` instance eliminates duplicate DB round-trips without
 * leaking anything across requests or mutating the Request prototype.
 */
export interface RequestAuthUser {
  id: number
  email?: string | null
  name?: string | null
  avatar?: string | null
}

export interface RequestAuthContext {
  token: string
  via: 'bearer' | 'cookie'
  user: RequestAuthUser | null
}

const requestAuthStore = new WeakMap<object, RequestAuthContext>()

export function setRequestAuth(request: unknown, ctx: RequestAuthContext): void {
  if (request && typeof request === 'object')
    requestAuthStore.set(request, ctx)
}

export function getRequestAuth(request: unknown): RequestAuthContext | undefined {
  if (request && typeof request === 'object')
    return requestAuthStore.get(request)
  return undefined
}
