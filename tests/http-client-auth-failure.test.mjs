import assert from 'node:assert/strict'
import test from 'node:test'
import { createApiClient } from '../src/api/httpClient.ts'
import { z } from 'zod'
import { withSourceModules } from './helpers/withSourceModules.mjs'

function unauthorized(code) {
  const body = code ? JSON.stringify({ code, message: 'failure' }) : ''
  return async () => new Response(body, {
    status: 401,
    headers: { 'Content-Type': 'application/json' },
  })
}

async function requestWith(code) {
  let logoutCount = 0
  const client = createApiClient({
    baseUrl: 'https://api.example.test',
    getAccessToken: () => 'qa-token',
    onAuthenticationFailure: () => { logoutCount += 1 },
    fetch: unauthorized(code),
  })
  await assert.rejects(
    client.request('/api/v1/my/password/confirm', z.unknown(), { authenticated: true }),
  )
  return logoutCount
}

test('A004 credential mismatch remains a form error without clearing the session', async () => {
  assert.equal(await requestWith('A004'), 0)
})

test('session authentication errors clear the session', async () => {
  for (const code of ['A001', 'A002', 'A003']) {
    assert.equal(await requestWith(code), 1)
  }
})

test('a code-less HTTP 401 clears the session', async () => {
  assert.equal(await requestWith(undefined), 1)
})

for (const operation of ['request', 'download']) {
  test(`late ${operation} 401 cannot clear a refreshed token`, async () => {
    let token = 'old-token'
    let complete
    let failures = 0
    const client = createApiClient({ baseUrl: '/', getAccessToken: () => token,
      onAuthenticationFailure: () => { failures += 1 },
      fetch: () => new Promise(resolve => { complete = resolve }),
    })
    const pending = operation === 'request' ? client.request('/api/v1/my/profile', z.unknown(), { authenticated: true })
      : client.download('/api/v1/my/export', { authenticated: true })
    token = 'renewed-token'
    complete(new Response(JSON.stringify({ code: 'A002' }), { status: 401 }))
    await assert.rejects(pending)
    assert.equal(failures, 0)
  })
}


test('authentication notices distinguish credential, throttle, service, session, permission and transport causes', async () => withSourceModules(async load => {
  const { ApiClientError } = await load('/src/api/httpClient.ts')
  const { authenticationErrorMessage: message } = await load('/src/domain/auth/authenticationError.ts')
  const cases = [
    ['http', 401, 'A004', '비밀번호가 일치하지 않습니다.'],
    ['http', 429, 'A007', '요청 횟수를 초과했습니다. 잠시 후 다시 시도해 주세요.'],
    ['http', 429, undefined, '요청 횟수를 초과했습니다. 잠시 후 다시 시도해 주세요.'],
    ['http', 503, 'A008', '인증 요청을 처리할 수 없습니다. 잠시 후 다시 시도해 주세요.'],
    ['http', 500, 'C999', '서버 오류로 요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.'],
    ['http', 401, 'A001', '로그인 상태를 확인할 수 없습니다. 다시 로그인해 주세요.'],
    ['http', 401, 'A002', '로그인 상태를 확인할 수 없습니다. 다시 로그인해 주세요.'],
    ['http', 401, 'A003', '로그인 상태를 확인할 수 없습니다. 다시 로그인해 주세요.'],
    ['authentication', undefined, undefined, '로그인 상태를 확인할 수 없습니다. 다시 로그인해 주세요.'],
    ['http', 403, 'A005', '요청을 처리할 권한이 없습니다.'],
    ['network', undefined, undefined, '서버에 연결하지 못했습니다. 네트워크 연결을 확인해 주세요.'],
    ['request', 400, undefined, '요청 정보를 확인해 주세요.'],
    ['contract', 200, undefined, '응답 정보를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.'],
  ]
  for (const [kind, status, code, expected] of cases) {
    const error = new ApiClientError(kind, status, { code, message: 'private database detail' })
    assert.equal(message(error, 'password-confirm'), expected)
    assert.equal(message(error, 'login'), code === 'A004' ? '아이디 또는 비밀번호가 일치하지 않습니다.' : expected)
  }
  assert.equal(message(new Error('private implementation detail'), 'login'), '요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.')
}))

test('authentication Retry-After uses seconds and HTTP dates without inventing waits for invalid headers or credential errors', async () => withSourceModules(async load => {
  const { ApiClientError } = await load('/src/api/httpClient.ts')
  const { authenticationRetrySeconds: seconds } = await load('/src/domain/auth/authenticationError.ts')
  const now = Date.parse('2026-12-21T00:00:00.500Z')
  const limited = retryAfter => new ApiClientError('http', 429, { code: 'A007', retryAfter })
  assert.equal(seconds(limited('900'), now), 900)
  assert.equal(seconds(limited('Mon, 21 Dec 2026 00:00:03 GMT'), now), 3)
  for (const header of [undefined, '', 'invalid', '0', '99999999999999999999', 'Mon, 21 Dec 2026 00:00:00 GMT']) assert.equal(seconds(limited(header), now), 0)
  assert.equal(seconds(new ApiClientError('http', 503, { code: 'A008', retryAfter: '30' }), now), 30)
  assert.equal(seconds(new ApiClientError('http', 401, { code: 'A004', retryAfter: '900' }), now), 0)
}))

test('login and manager transports preserve Retry-After even on non-JSON throttle responses', async () => withSourceModules(async load => {
  const { createAuthAdapter } = await load('/src/api/auth.ts')
  const { ApiClientError } = await load('/src/api/httpClient.ts')
  const previous = globalThis.fetch
  const calls = []
  try {
    for (const malformed of [false, true]) {
      globalThis.fetch = async (url, options) => {
        calls.push({ url, body: JSON.parse(options.body) })
        return new Response(malformed ? 'upstream unavailable' : JSON.stringify({ code: 'A007', message: 'private detail' }), {
          status: 429, headers: { 'Retry-After': '120' },
        })
      }
      const adapter = createAuthAdapter('/backend')
      for (const perform of [() => adapter.login({ username: 'tester', password: 'Test123!', autoLogin: false }), () => adapter.managerLogin('ORG_QA1', { username: 'tester', password: 'Test123!' })]) {
        await assert.rejects(perform, error => error instanceof ApiClientError && error.status === 429 && error.retryAfter === '120')
      }
    }
    assert.equal(calls.length, 4, 'each user attempt performs one request without replay')
    const adapter = createAuthAdapter('/backend')
    await assert.rejects(() => adapter.managerLogin('invalid/organization', { username: 'tester', password: 'Test123!' }), error => error.kind === 'request' && error.code !== 'A004')
    assert.equal(calls.length, 4, 'invalid organization input must not reach the API')
  } finally { globalThis.fetch = previous }
}))

test('wrong current password performs one POST and does not refresh, retry or log out', async () => {
  const calls = []
  let logouts = 0
  const client = createApiClient({ baseUrl: '/backend', getAccessToken: () => 'synthetic.token', onAuthenticationFailure: () => { logouts += 1 },
    fetch: async (url, options) => { calls.push({ url, options }); return new Response(JSON.stringify({ code: 'A004' }), { status: 401 }) },
  })
  await assert.rejects(() => client.request('/api/v1/my/password/confirm', z.unknown(), { method: 'POST', authenticated: true, body: { currentPassword: 'synthetic-password' } }), error => error.code === 'A004')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].options.method, 'POST')
  assert.equal(logouts, 0)
})
