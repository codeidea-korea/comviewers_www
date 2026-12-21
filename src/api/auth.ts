import { z } from 'zod'
import type { AuthAdapter, AuthResult, SocialSignupInput } from '@/app/session/AuthProvider'
import { loginCredentialsSchema } from '@/domain/auth/loginCredentials'
import { isManagerOrganizationCode } from '@/domain/auth/managerOrganizationCode'
import { ApiClientError, createApiClient, retryAfterHeader } from './httpClient'
import { createCustomerSessionLoader } from './customerSession'

const idSchema = z.union([z.string(), z.number().int().positive().safe()]).transform(String)
  .refine((id) => /^[1-9]\d{0,18}$/.test(id) && BigInt(id) <= 9223372036854775807n)
const stringIdSchema = z.string()
  .refine((id) => /^[1-9]\d{0,18}$/.test(id) && BigInt(id) <= 9223372036854775807n)
const tokenSchema = z.string().min(1).regex(/^[A-Za-z0-9._~+/=-]+$/)
const requiredPasswordChangeSchema = z.object({
  username: z.string().trim().min(1).max(50),
  currentPassword: z.string().min(1).max(100),
  newPassword: z.string().regex(/^(?=.*[A-Za-z])(?=.*[0-9])(?=.*[!@#$%])[A-Za-z0-9!@#$%]{8,16}$/),
})
const loginResponseSchema = z.object({
  userId: idSchema, role: z.enum(['USER', 'C_MANAGER']), status: z.literal('ACTIVE'), passwordChangeRequired: z.boolean(),
  accessToken: tokenSchema.nullish(), tokenType: z.literal('Bearer').nullish(), expiresInMs: z.number().int().nonnegative().safe(),
  attendancePoints: z.union([z.literal(0), z.literal(10)]).default(0),
}).refine((value) => value.passwordChangeRequired || Boolean(value.accessToken && value.tokenType === 'Bearer' && value.expiresInMs > 0))
const managerPasswordChangeResponseSchema = loginResponseSchema.refine((value) => value.role === 'USER'
  && value.passwordChangeRequired && value.accessToken == null && value.tokenType == null
  && value.expiresInMs === 0 && value.attendancePoints === 0)
const organizationsSchema = z.array(z.object({ id: stringIdSchema, name: z.string().min(1), role: z.enum(['owner', 'c_manager']), organizationNo: z.string().optional() }))
  .refine((values) => new Set(values.map((value) => value.id)).size === values.length)
const socialSignupContextSchema = z.object({ provider: z.enum(['google', 'naver', 'kakao']), email: z.email().max(100) })
const socialProviderSchema = z.enum(['google', 'naver', 'kakao'])
const socialSignupInputSchema = z.object({
  name: z.string().trim().min(1).max(18),
  nickname: z.string().trim().regex(/^[가-힣A-Za-z0-9]{1,18}$/).or(z.literal('')),
  phone: z.string().regex(/^[0-9-]{0,30}$/), messengerType: z.string().max(50), messengerId: z.string().max(100),
  marketingEmailAgreed: z.boolean().default(false),
  termsAgreements: z.array(z.object({ termsPolicyVersionId: z.number().int().positive().safe(), agreed: z.boolean() })).min(1).max(20),
})
const envelopeSchema = z.object({
  code: z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/),
  message: z.string().trim().min(1).max(1000).optional(),
  data: z.unknown().optional(),
})

/** Auth endpoints carry the HttpOnly refresh cookie. Other API requests retain bearer-only transport. */
export function createAuthAdapter(baseUrl: string): AuthAdapter {
  // Validate using the same base URL rules as the commerce client before constructing auth URLs.
  createApiClient({ baseUrl })
  const prefix = baseUrl.replace(/\/$/, '')
  async function request(method: 'GET' | 'POST', path: string, body?: unknown, accessToken?: string | null) {
    const headers = new Headers({ Accept: 'application/json' })
    if (body !== undefined) headers.set('Content-Type', 'application/json')
    if (accessToken) headers.set('Authorization', `Bearer ${tokenSchema.parse(accessToken)}`)
    let response: Response
    try { response = await fetch(`${prefix}${path}`, { method, credentials: 'include', cache: 'no-store', redirect: 'error', headers, body: body === undefined ? undefined : JSON.stringify(body) }) }
    catch { throw new ApiClientError('network') }
    const receivedAt = Date.now()
    const retryAfter = retryAfterHeader(response)
    let payload: unknown
    try { payload = await response.json() } catch { throw new ApiClientError('contract', response.status, { retryAfter }) }
    const envelope = envelopeSchema.safeParse(payload)
    const details = { ...(envelope.success ? { code: envelope.data.code, message: envelope.data.message } : {}), retryAfter }
    if (!response.ok) throw new ApiClientError('http', response.status, details)
    if (!envelope.success) throw new ApiClientError('contract', response.status)
    if (envelope.data.code !== 'S000') throw new ApiClientError('api', response.status, details)
    return { data: envelope.data.data, receivedAt }
  }
  const post = (path: string, body?: unknown, accessToken?: string | null) => request('POST', path, body, accessToken)
  let restoreInFlight: Promise<AuthResult> | null = null
  async function establishResult(result: { data: unknown; receivedAt: number }, allowPasswordChange: boolean, expectedRole?: 'USER' | 'C_MANAGER', background = false): Promise<AuthResult> {
      const login = loginResponseSchema.safeParse(result.data)
      if (!login.success || (expectedRole && login.data.role !== expectedRole) || (!allowPasswordChange && login.data.passwordChangeRequired)) {
        // A valid cookie may already have been issued for an account this application cannot accept.
        try { await post('/api/auth/logout') } catch { throw new ApiClientError('network') }
        throw new ApiClientError('contract')
      }
      if (login.data.passwordChangeRequired) return { response: login.data, receivedAt: result.receivedAt, organizationIds: [] }
      const client = createApiClient({ baseUrl, getAccessToken: () => login.data.accessToken ?? null })
      try {
        const organizations = await client.request('/api/v1/my/organizations', organizationsSchema, { authenticated: true })
        return { response: login.data, receivedAt: result.receivedAt, organizations, organizationIds: organizations.map((organization) => organization.id) }
      } catch (error) {
        if (background && !(error instanceof ApiClientError && (error.status === 401 || error.status === 403))) {
          return { response: login.data, receivedAt: result.receivedAt }
        }
        try { await post('/api/auth/logout') } catch { throw new ApiClientError('network') }
        throw error
      }
  }
  return {
    customerSession: createCustomerSessionLoader(baseUrl),
    async login(input) {
      const parsed = loginCredentialsSchema.safeParse(input)
      if (!parsed.success) throw new ApiClientError('request')
      if (restoreInFlight) await restoreInFlight.catch(() => undefined)
      return establishResult(await post('/api/auth/login', parsed.data), true, 'USER')
    },
    async changeRequiredPassword(input) {
      const parsed = requiredPasswordChangeSchema.safeParse(input)
      if (!parsed.success) throw new ApiClientError('request')
      const result = await post('/api/auth/password/change-required', parsed.data)
      try { return await establishResult(result, false, 'USER') }
      catch { throw new Error('비밀번호는 변경되었지만 로그인 정보를 불러오지 못했습니다. 팝업을 닫고 새 비밀번호로 다시 로그인해 주세요.') }
    },
    async managerLogin(organizationCode, input) {
      const parsed = loginCredentialsSchema.safeParse({ ...input, autoLogin: false })
      if (!parsed.success || !isManagerOrganizationCode(organizationCode)) throw new ApiClientError('request')
      if (restoreInFlight) await restoreInFlight.catch(() => undefined)
      const response = await post(`/api/auth/manager/${encodeURIComponent(organizationCode)}/login`, { username: parsed.data.username, password: parsed.data.password })
      // Only a tokenless personal USER response may open the migration password change flow.
      if (managerPasswordChangeResponseSchema.safeParse(response.data).success) return establishResult(response, true, 'USER')
      const result = await establishResult(response, false, 'C_MANAGER')
      if (!result.organizations?.some(organization => organization.role === 'c_manager' && organization.organizationNo?.toLowerCase() === organizationCode.toLowerCase())) {
        try { await post('/api/auth/logout') } catch { throw new ApiClientError('network') }
        throw new ApiClientError('contract')
      }
      return result
    },
    restore(options) {
      if (restoreInFlight) return restoreInFlight
      const operation = post('/api/auth/refresh').then(result => establishResult(result, false, undefined, options?.background))
      restoreInFlight = operation
      const clear = () => { if (restoreInFlight === operation) restoreInFlight = null }
      void operation.then(clear, clear)
      return operation
    },
    socialLoginUrl(provider) {
      return `${prefix}/api/auth/social/${provider}`
    },
    async socialSignupContext() {
      const result = await request('GET', '/api/auth/social/signup-context')
      const context = socialSignupContextSchema.safeParse(result.data)
      if (!context.success) throw new ApiClientError('contract')
      return context.data
    },
    async completeSocialSignup(input: SocialSignupInput) {
      const parsed = socialSignupInputSchema.safeParse(input)
      if (!parsed.success) throw new ApiClientError('request')
      return establishResult(await post('/api/auth/social/signup', parsed.data), false)
    },
    async linkedSocialProviders(accessToken) {
      const result = await request('GET', '/api/v1/my/social-identities', undefined, accessToken)
      const parsed = z.array(socialProviderSchema).safeParse(result.data)
      if (!parsed.success) throw new ApiClientError('contract')
      return parsed.data
    },
    async logout({ accessToken }) {
      // Let an in-flight rotation settle before clearing its cookie.
      if (restoreInFlight) await restoreInFlight.catch(() => undefined)
      await post('/api/auth/logout', undefined, accessToken)
    },
  }
}
