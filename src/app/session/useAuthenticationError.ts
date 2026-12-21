import { useEffect, useState } from 'react'
import { authenticationErrorMessage, authenticationRetrySeconds } from '@/domain/auth/authenticationError'

export function useAuthenticationError(action: 'login' | 'password-confirm') {
  const [errorMessage, setErrorMessage] = useState('')
  const [retryAt, setRetryAt] = useState(0)
  const [retrySeconds, setRetrySeconds] = useState(0)
  useEffect(() => {
    if (!retryAt) return
    const update = () => {
      const remaining = Math.max(0, Math.ceil((retryAt - Date.now()) / 1000))
      setRetrySeconds(remaining)
      if (!remaining) setRetryAt(0)
    }
    const timer = window.setInterval(update, 1000)
    return () => window.clearInterval(timer)
  }, [retryAt])
  return {
    errorMessage, retrySeconds,
    clearError() { if (!retrySeconds) setErrorMessage('') },
    reportError(error: unknown) {
      setErrorMessage(authenticationErrorMessage(error, action))
      const seconds = authenticationRetrySeconds(error)
      setRetrySeconds(seconds)
      setRetryAt(seconds ? Date.now() + seconds * 1000 : 0)
    },
  }
}
