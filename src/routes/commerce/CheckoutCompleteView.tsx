import { useUiTranslation, translateUiText } from '@/i18n/uiTranslation'
import type { ReactNode } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppShell } from '@/components/layout/AppShellView'
import { CheckoutCompletePresentation, PaymentStatusText } from './-components/CheckoutCompletePresentation'
import { useSearchParams } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useServices } from '@/app/ServiceProvider'
import { LoadingState } from '@/components/ui/LoadingStateControl'
import type { AccountOrderDetail, AccountOrderItem } from '@/api/myAccountOrders'
import { accountDate, accountKstDate } from '@/lib/accountFormat'
import { formatCheckoutMoney as accountMoney } from './-components/checkout/CheckoutFields'
import { PageTitle } from './CommerceComponents'
import { orderPaymentDisplay, usePaymentDisplayClock } from '@/lib/orderPaymentDisplay'
import { confirmAttemptKey } from './-components/checkout/confirmAttemptKey'
import { useInvalidateProductCatalog } from './-components/hooks/useInvalidateProductCatalog'
import { useSession } from '@/app/session/SessionProvider'
import { clearCheckoutRecoveryForOrder } from '@/domain/checkout/checkoutRecovery'
import { tossConfirmationAmountSchema } from '@/api/ordersPayments'
import { safePaymentErrorCode } from './-components/checkout/tossPaymentWindow'
import { isRentalExtensionOrderItem, showsRentalUsagePeriod } from '@/lib/orderItemPresentation'
import { useRefreshBenefitsAfterPayment } from '@/lib/useRefreshBenefitsAfterPayment'
import { useCheckoutExpiration } from './-components/checkout/hooks/useCheckoutExpiration'
import { CheckoutExpiredDialog } from './-components/checkout/CheckoutExpiredDialog'
import '../mypage/-components/orders/order-identifiers.css'

export function CheckoutCompletePage() {
  return <CheckoutPaymentResult />
}

function CheckoutPaymentResult() {
  const { uiText } = useUiTranslation()
  const { checkout, myAccount } = useServices()
  const session = useSession()
  const [params, setParams] = useSearchParams()
  const client = useQueryClient()
  const invalidateCatalog = useInvalidateProductCatalog()
  // Keep paymentKey in memory only; the retry helper stores only the opaque orderId and UUID.
  const [returned] = useState(() => ({ paymentKey: params.get('paymentKey') ?? '', orderId: params.get('orderId') ?? '', amount: params.get('amount') ?? '', failed: params.has('code'),
    customerCancelled: ['PAY_PROCESS_CANCELED', 'USER_CANCEL', 'PAYMENT_REQUEST_ABORTED'].includes(params.get('code') ?? ''),
    failureCode: safePaymentErrorCode({ code: params.get('code') }) }))
  const [key] = useState(() => confirmAttemptKey(returned.orderId))
  const started = useRef(false)
  const confirmInFlight = useRef(false)
  const abandonmentStarted = useRef(false)
  const abandon = useMutation({ mutationFn: () => checkout.abandon!(returned.orderId, returned.customerCancelled, false,
    { stage: 'PAYMENT_CALLBACK', code: returned.failureCode }),
    onSuccess: async () => {
      await Promise.all([invalidateCatalog(), ...['checkout', 'cart', 'my-account'].map(key => client.invalidateQueries({ queryKey: [key] }))])
    }, retry: false })
  const failedCallbackValid = returned.failed && Boolean(checkout.abandon) && /^[A-Za-z0-9_-]{6,64}$/.test(returned.orderId)
  const abandonPayment = abandon.mutate
  const paymentAttemptEnded = abandon.data?.status === 'cancelled' || abandon.data?.status === 'failed'
  useEffect(() => {
    if (failedCallbackValid && !abandonmentStarted.current) {
      abandonmentStarted.current = true
      abandonPayment()
    }
  }, [failedCallbackValid, abandonPayment])
  const confirm = useMutation({ mutationFn: () => checkout.confirm!({ paymentKey: returned.paymentKey, orderId: returned.orderId, amount: returned.amount }, key),
    onSuccess: async value => {
      setParams({ paymentId: String(value.paymentId) }, { replace: true })
      await Promise.all([invalidateCatalog(), ...['my-account', 'cart'].map(key => client.invalidateQueries({ queryKey: [key] }))])
    }, retry: false })
  const confirmPayment = confirm.mutate
  const requestConfirmation = useCallback(() => {
    if (confirmInFlight.current) return
    confirmInFlight.current = true
    confirmPayment(undefined, { onSettled: () => { confirmInFlight.current = false } })
  }, [confirmPayment])
  const callbackValid = Boolean(checkout.confirm) && !returned.failed && returned.paymentKey.length > 0 && returned.paymentKey.length <= 200
    && /^[A-Za-z0-9_-]{6,64}$/.test(returned.orderId) && tossConfirmationAmountSchema.safeParse(returned.amount).success
  useEffect(() => {
    if (callbackValid && !started.current) { started.current = true; requestConfirmation() }
  }, [callbackValid, requestConfirmation])
  const paymentId = confirm.data?.paymentId ?? Number(params.get('paymentId'))
  const compensated = confirm.data?.status === 'CANCELED' && !confirm.data.approved
  const valid = Number.isSafeInteger(paymentId) && paymentId > 0 && Boolean(checkout.payment)
  const result = useQuery({ queryKey: ['checkout', 'payment', paymentId], enabled: valid && !compensated, queryFn: ({ signal }) => checkout.payment!(paymentId, signal), retry: false,
    refetchInterval: query => query.state.data && ['pending', 'ready', 'waiting_for_deposit'].includes(query.state.data.status) ? 10000 : false })
  const expiration = useCheckoutExpiration(/^[A-Za-z0-9_-]{6,64}$/.test(returned.orderId)
    ? { providerOrderId: returned.orderId } : result.data ? { orderNo: result.data.orderNo } : null,
    !confirm.isPending && !abandon.isPending && (confirm.isError || abandon.isSuccess || abandon.isError
      || result.data?.status === 'cancelled' || result.data?.status === 'failed'))
  useRefreshBenefitsAfterPayment(result.data?.paymentId, result.data?.status)
  const cancelled = compensated || result.data?.status === 'cancelled'
  const order = useQuery({ queryKey: ['my-account', 'read', 'order', result.data?.orderNo], enabled: !cancelled && Boolean(myAccount.readApi && result.data?.orderNo), queryFn: ({ signal }) => myAccount.readApi!.order(result.data!.orderNo, signal), retry: false,
    refetchInterval: query => query.state.data?.paymentStatus === 'pending' ? 10000 : false })
  useEffect(() => {
    const verifiedAccountIssued = confirm.data?.paymentId === paymentId && confirm.data.status === 'WAITING_FOR_DEPOSIT'
      || (order.data?.orderNo === result.data?.orderNo && order.data?.paymentMethod === 'virtual_account'
        && ['issued', 'partially_paid'].includes(order.data.virtualAccountStatus ?? ''))
    if (session.status === 'authenticated' && session.customerSession && result.data
      && (result.data.status === 'approved' || verifiedAccountIssued)) {
      clearCheckoutRecoveryForOrder(session.customerSession.customerOrganizationId, session.customerSession.customerMemberId, result.data.orderNo)
    }
  }, [session, result.data, confirm.data, paymentId, order.data])
  const virtual = result.data?.paymentMethod === 'virtual_account'
  const payment = order.data?.payments.find(item => item.paymentId === String(paymentId))
  const currentPayment = payment?.paymentId === order.data?.payments[0]?.paymentId
  const canRefreshAccount = Boolean(checkout.refresh && payment?.providerOrderId && virtual && currentPayment
    && order.data && orderPaymentDisplay(order.data, Date.now(), result.data?.status).waitingForDeposit)
  const confirmedAccount = confirm.data?.paymentId === paymentId && confirm.data.status === 'WAITING_FOR_DEPOSIT'
    ? confirm.data.virtualAccount : null
  const accountRefresh = useQuery({
    queryKey: ['checkout', 'virtual-account', paymentId, payment?.providerOrderId],
    queryFn: async () => {
      const value = await checkout.refresh!(payment!.providerOrderId!, crypto.randomUUID())
      if (value.paymentId !== paymentId) throw new Error('입금계좌 정보를 확인하지 못했습니다.')
      if (value.status !== 'WAITING_FOR_DEPOSIT') {
        await Promise.all([
          client.invalidateQueries({ queryKey: ['checkout', 'payment', paymentId] }),
          client.invalidateQueries({ queryKey: ['my-account'] }),
        ])
        return null
      }
      if (!value.virtualAccount?.accountNumber) throw new Error('입금계좌 정보를 확인하지 못했습니다.')
      return value.virtualAccount
    },
    enabled: canRefreshAccount && !confirmedAccount, retry: false, gcTime: 0, refetchOnWindowFocus: false,
  })
  const virtualAccount = canRefreshAccount ? confirmedAccount ?? accountRefresh.data ?? null : null
  return <AppShell className={`commerce-shell complete-page complete-page--api ${virtual ? 'complete-page--virtual' : 'complete-page--card'}`}>
    <div className="content-container commerce-page">
      {cancelled ? <>
        <PageTitle>{uiText("주문 결과")}</PageTitle>
        <div className="complete-result-state">
          <p role="alert">{uiText(compensated ? '상품 배정이 불가능해 결제가 취소되었습니다.' : '결제가 취소되었습니다.')}</p>
          <a href="/cart">{uiText("장바구니로 이동")}</a>
        </div>
      </> : result.data && order.data ? <CompleteResult order={order.data} paymentMethod={result.data.paymentMethod} paymentAmount={result.data.amount} paymentStatus={result.data.status} payment={payment} virtualAccount={virtualAccount}
        accountLoading={canRefreshAccount && !virtualAccount && (accountRefresh.isPending || accountRefresh.isFetching)}
        onAccountRefresh={canRefreshAccount && !virtualAccount && !accountRefresh.isFetching
          ? () => { void accountRefresh.refetch() } : undefined} /> : <>
        <PageTitle>{uiText("주문 결과")}</PageTitle>
        <div className="complete-result-state">
          {returned.failed && <>
            <p role="alert">{uiText(abandon.isPending ? '결제 상태를 확인하고 있습니다.'
              : abandon.data?.status === 'cancelled' ? '결제를 취소했습니다. 장바구니에서 다시 주문할 수 있습니다.'
                : abandon.data?.status === 'failed' ? '결제에 실패했습니다. 장바구니에서 다시 주문할 수 있습니다.'
                : abandon.data?.status === 'approved' ? '이미 승인된 결제입니다. 주문내역에서 처리 결과를 확인해 주세요.'
                  : '결제 종료 여부를 확인하지 못했습니다. 결제 상태를 다시 확인하거나 주문내역을 확인해 주세요.')}</p>
            {failedCallbackValid && !abandon.isPending && !paymentAttemptEnded && <button type="button" onClick={() => abandon.mutate()}>{uiText("결제 상태 다시 확인")}</button>}
            {!paymentAttemptEnded && <a href="/mypage/orders">{uiText("주문내역 확인")}</a>}
            {paymentAttemptEnded && <a href="/cart">{uiText("장바구니로 이동")}</a>}
          </>}
          {confirm.isPending && <p aria-busy="true">{uiText("결제 승인 결과를 확인하고 있습니다. 잠시 기다려 주세요.")}</p>}
          {confirm.isError && <><p role="alert">{uiText("결제 승인 결과를 확인하지 못했습니다.")}</p><button type="button" onClick={requestConfirmation} disabled={confirm.isPending}>{uiText("승인 결과 다시 확인")}</button></>}
          {!valid && !callbackValid && !returned.failed && <p role="alert">{uiText("결제 조회 정보를 확인할 수 없습니다.")}</p>}
          {valid && result.isPending && <p aria-busy="true">{uiText("결제 상태를 확인하고 있습니다.")}</p>}
          {result.isError && <><p role="alert">{uiText("결제 상태를 조회하지 못했습니다.")}</p><button onClick={() => void result.refetch()} type="button">{uiText("다시 시도")}</button></>}
          {result.data && order.isPending && <LoadingState className="route-loading--compact" label={uiText("주문 상세를 불러오는 중입니다.")} />}
          {order.isError && <><p role="alert">{uiText("주문 상세를 불러오지 못했습니다.")}</p><button type="button" onClick={() => void order.refetch()}>{uiText("주문 상세 다시 불러오기")}</button></>}
        </div>
      </>}
    </div>
    <CheckoutExpiredDialog {...expiration} />
  </AppShell>
}

const paymentMethods: Record<string, string> = { card: '카드결제', virtual_account: '가상계좌', payco: '페이코', naver_pay: '네이버페이', kakao_pay: '카카오페이' }

export function checkoutCompleteUsagePeriod(item: AccountOrderItem, waitingForDeposit: boolean) {
  if (!showsRentalUsagePeriod(item)) return '-'
  if (!waitingForDeposit) return `${accountDate(item.serviceStartedAt)} ~ ${accountDate(item.serviceEndsAt)}`
  if (isRentalExtensionOrderItem(item)) {
    return item.extensionAddedDays ? translateUiText('{count}일', { count: item.extensionAddedDays }) : '-'
  }
  const duration = Math.max(1, item.durationUnits ?? 1)
  const waitingDuration: Record<string, string> = {
    hour: translateUiText('{count}시간', { count: duration }),
    day: translateUiText('{count}일', { count: duration }),
    thirty_day: translateUiText('{count}일', { count: duration * 30 }),
  }
  const label = waitingDuration[item.billingUnit]
  return label ? translateUiText('입금 완료 즉시 ~ {duration}', { duration: label }) : '-'
}

function completeProduct(item: AccountOrderItem, waitingForDeposit: boolean) {
  const usagePeriod = checkoutCompleteUsagePeriod(item, waitingForDeposit)
  const part = !showsRentalUsagePeriod(item)
  return { key: item.orderItemId, title: item.title.trim() || item.productNo, productNo: item.productNo, serverRoom: item.serverRoomName ?? '-',
    spec: item.specSummary ?? translateUiText('기록 없음'), specLabel: part ? '기본 설명' as const : 'PC사양' as const,
    availability: part ? undefined : item.instantAvailable ? '바로 접속 가능' : '접속 준비 상태 확인 필요',
    monthlyRentalFee: item.billingUnit === 'unit' ? undefined : accountMoney(item.unitPrice), usagePeriod }
}

function CompleteResult({ order, paymentMethod, paymentAmount, paymentStatus, payment, virtualAccount, accountLoading, onAccountRefresh }: {
  order: AccountOrderDetail
  paymentMethod: string
  paymentAmount: number
  paymentStatus: string
  payment?: AccountOrderDetail['payments'][number]
  virtualAccount: { bankCode: string; accountNumber: string; customerName: string | null; dueDate: string } | null
  accountLoading: boolean
  onAccountRefresh?: () => void
}) {
  const { uiText } = useUiTranslation()
  const now = usePaymentDisplayClock(paymentMethod === 'virtual_account' && order.paymentStatus === 'pending')
  const currentAttempt = Boolean(payment && payment.paymentId === order.payments[0]?.paymentId)
  const display = orderPaymentDisplay({ ...order, virtualAccountStatus: currentAttempt ? order.virtualAccountStatus : null }, now, paymentStatus)
  // A historical attempt must not expose the current attempt's deposit instructions.
  const waitingForDeposit = paymentMethod === 'virtual_account' && currentAttempt && display.waitingForDeposit
  const bankName = payment?.bankName?.trim()
  const bank = bankName && !/^\d+$/.test(bankName) ? bankName : '-'
  const account = virtualAccount?.accountNumber ?? uiText(accountLoading ? '입금계좌 조회 중…' : '입금계좌를 확인하지 못했습니다.')
  const depositor = virtualAccount?.customerName ?? payment?.depositorName ?? '-'
  const dueAt = virtualAccount?.dueDate ?? payment?.depositDueAt ?? null
  const depositRows: readonly (readonly [string, ReactNode])[] = waitingForDeposit ? [
    ['입금은행', bank], ['입금자명', <strong key="depositor">{depositor}</strong>], ['입금계좌', <span key="account"><strong>{account}</strong>{onAccountRefresh ? <button type="button" onClick={onAccountRefresh} style={{ background: 'none', border: 0, color: 'var(--color-blue-500)', cursor: 'pointer', marginInlineStart: 12, textDecoration: 'underline' }}>{uiText("계좌 다시 확인")}</button> : null}</span>],
    ['입금기한', <span className="complete-deadline" key="deadline"><strong>{accountKstDate(dueAt)}</strong><em>{uiText("* 입금기한 내 미입금 시 자동 취소됩니다.")}</em></span>],
  ] : []
  const paymentRows: readonly (readonly [string, ReactNode])[] = [
    ['컴뷰어스 주문번호', order.orderNo], ['토스 주문번호', payment?.providerOrderId ?? '-'], ['주문일시', accountDate(order.orderedAt)],
    ['결제방식', uiText(paymentMethods[paymentMethod] ?? paymentMethod)], ['결제금액', accountMoney(paymentAmount)],
    ['결제상태', <PaymentStatusText key="payment-status" label={display.label} />],
    ...depositRows,
  ]
  const contact = order.contact
  return <CheckoutCompletePresentation
    title={waitingForDeposit ? '주문완료' : display.label}
    products={order.items.map(item => completeProduct(item, waitingForDeposit))}
    paymentRows={paymentRows}
    contactRows={[
      ['이름', contact?.name ?? '-'], ['메신저ID', [contact?.messengerType, contact?.messengerId].filter(Boolean).join(' / ') || '-'],
      ['핸드폰', contact?.phone || '-'], ['Email', contact?.email ?? '-'],
    ]}
    showRemoteInfo={display.label === '결제완료'}
  />
}
