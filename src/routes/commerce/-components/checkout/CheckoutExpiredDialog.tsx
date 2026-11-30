import { Modal } from '@/components/ui/ModalControl'
import { useUiTranslation } from '@/i18n/uiTranslation'

export function CheckoutExpiredDialog({ expired, acknowledge }: { expired: boolean; acknowledge: () => void }) {
  const { uiText } = useUiTranslation()
  return <Modal isOpen={expired} title={uiText('주문 만료')} showClose={false}
    onClose={() => { /* Acknowledge before leaving the expired checkout. */ }} onConfirm={acknowledge}>
    <p>{uiText('결제시간이 초과되어 주문이 취소되었습니다. 상품을 다시 선택해 주세요.')}</p>
  </Modal>
}
