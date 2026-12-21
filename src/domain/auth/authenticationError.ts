import { ApiClientError } from '@/api/httpClient'

/** Only known public causes are displayed; server messages may contain internal details. */
export function authenticationErrorMessage(error: unknown, action: 'login' | 'password-confirm'): string {
  if (!(error instanceof ApiClientError)) return '요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.'
  if (error.status === 429 || error.code === 'A007') return '요청 횟수를 초과했습니다. 잠시 후 다시 시도해 주세요.'
  if (error.code === 'A008') return '인증 요청을 처리할 수 없습니다. 잠시 후 다시 시도해 주세요.'
  if (error.status !== undefined && error.status >= 500) return '서버 오류로 요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.'
  if (error.code === 'A004') return action === 'password-confirm' ? '비밀번호가 일치하지 않습니다.' : '아이디 또는 비밀번호가 일치하지 않습니다.'
  if (error.kind === 'authentication' || error.status === 401 || ['A001', 'A002', 'A003'].includes(error.code ?? '')) return '로그인 상태를 확인할 수 없습니다. 다시 로그인해 주세요.'
  if (error.status === 403 || error.code === 'A005') return '요청을 처리할 권한이 없습니다.'
  if (error.kind === 'network') return '서버에 연결하지 못했습니다. 네트워크 연결을 확인해 주세요.'
  if (error.kind === 'request' || error.status === 400) return '요청 정보를 확인해 주세요.'
  if (error.kind === 'contract') return '응답 정보를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.'
  return '요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.'
}

export function authenticationRetrySeconds(error: unknown, now = Date.now()): number {
  if (!(error instanceof ApiClientError) || !error.retryAfter
    || !(error.status === 429 || error.status === 503 || error.code === 'A007' || error.code === 'A008')) return 0
  const seconds = /^\d+$/.test(error.retryAfter) ? Number(error.retryAfter) : Math.ceil((Date.parse(error.retryAfter) - now) / 1000)
  return Number.isSafeInteger(seconds) && seconds > 0 && seconds < (Number.MAX_SAFE_INTEGER - now) / 1000 ? seconds : 0
}
