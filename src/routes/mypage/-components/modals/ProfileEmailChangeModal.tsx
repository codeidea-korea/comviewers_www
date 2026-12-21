import { DialogLayer } from '@/components/ui/DialogLayerControl'
import { Button } from '@/components/ui/ButtonControl'
import { EmailChangeNotice } from '@/components/common/EmailChangeNotice'
import { useUiTranslation } from '@/i18n/uiTranslation'

export function ProfileEmailChangeModal({ isOpen, email, completed, onClose, onLogin }: {
  isOpen: boolean
  email: string
  completed: boolean
  onClose: () => void
  onLogin: () => void
}) {
  const { uiText } = useUiTranslation()
  return <DialogLayer isOpen={isOpen} onClose={onClose} showTitle={false}
    title={uiText(completed ? '이메일이 변경되었습니다' : '인증 메일을 보냈어요')}
    backdropClassName="modal-backdrop" dialogClassName="email-change-dialog">
    <button className="email-change-dialog__close" type="button" aria-label={uiText('닫기')} onClick={onClose}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m5 5 14 14M19 5 5 19" /></svg>
    </button>
    <EmailChangeNotice email={email} completed={completed} />
    <Button size="large" variant={completed ? 'primary' : 'secondary'} onClick={completed ? onLogin : onClose}>{uiText(completed ? '로그인' : '닫기')}</Button>
  </DialogLayer>
}
