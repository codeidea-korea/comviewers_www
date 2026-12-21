import { useUiTranslation } from '@/i18n/uiTranslation'
import './emailChangeNotice.css'

export function EmailChangeNotice({ email, completed = false, heading = 'h2' }: { email?: string; completed?: boolean; heading?: 'h1' | 'h2' }) {
  const { uiText } = useUiTranslation()
  const Heading = heading
  return <div className="email-change-notice" aria-live="polite">
    <div className={`email-change-notice__icon${completed ? ' is-completed' : ''}`} aria-hidden="true">
      <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        {completed ? <path d="m13 24 8 8 15-17" /> : <><rect x="6" y="10" width="36" height="28" rx="4" /><path d="m7 13 17 13 17-13" /></>}
      </svg>
    </div>
    <Heading>{uiText(completed ? '이메일이 변경되었습니다' : '인증 메일을 보냈어요')}</Heading>
    <p className="email-change-notice__description">{uiText(completed ? '새 이메일 주소 인증과 변경이 완료되었습니다.' : '아래 이메일로 보낸 인증 링크를 누르면 이메일 변경이 완료됩니다.')}</p>
    {email ? <div className="email-change-notice__address">
      <span>{uiText(completed ? '변경된 이메일' : '변경할 이메일')}</span>
      <strong>{email}</strong>
    </div> : null}
    {completed ? <p className="email-change-notice__hint">{uiText('계속 이용하려면 다시 로그인해 주세요.')}</p> : <>
      <p className="email-change-notice__status" role="status"><span aria-hidden="true" />{uiText('이메일 인증 대기 중')}</p>
      <p className="email-change-notice__hint">{uiText('메일이 보이지 않으면 스팸함을 확인해 주세요.')}</p>
    </>}
  </div>
}
