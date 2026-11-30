import { z } from 'zod'
import type { CheckoutCancellationRequest } from '@/api/ordersPayments'
import { checkoutReturnTo } from './checkoutReturnTo'
import { checkoutQuoteSchema } from './checkoutRepository'
import { orderBenefitQuoteSchema } from '@/api/ordersPayments'
import { extensionQuoteSchema } from '@/api/extensionCheckout'
import { checkoutPaymentMethodSchema } from './checkoutDraft'

const prefix = 'comviewers.checkout.recovery.v1:'
// Tab session only. Keep the creation payload briefly; never persist receipt identifiers or PG credentials.
const lifetime = 2 * 60 * 60 * 1000
const recordLimit = 512 * 1024
const payment = checkoutPaymentMethodSchema
const globalCardPayment = z.enum(['card', 'foreign_card']).optional()
const displaySchema = z.discriminatedUnion('source', [
  z.object({ source: z.literal('cart'), quote: checkoutQuoteSchema, benefits: orderBenefitQuoteSchema, payment, globalCardPayment }),
  z.object({ source: z.literal('extension'), quote: extensionQuoteSchema, payment, globalCardPayment }),
])
export type CheckoutRecoveryDisplay = z.infer<typeof displaySchema>
export const checkoutRecoveryContactSchema = z.object({ contact: z.object({ name: z.string().max(100), email: z.string().max(255),
  phone: z.string().max(30), messengerType: z.string().max(50).nullable(), messengerId: z.string().max(100).nullable() }) })
const recordSchema = z.object({ expiresAt: z.number().int().positive(), returnTo: z.string().max(2048),
  request: z.object({ creationKey: z.uuidv4(), source: z.enum(['cart', 'extension']), originalRequest: z.record(z.string(), z.unknown()) }),
  orderNo: z.string().max(100).nullable().default(null),
  // Invalid/missing display data must never discard the authoritative cancellation request.
  display: displaySchema.optional().catch(undefined),
})
export type CheckoutRecovery = z.infer<typeof recordSchema>

function scheduleExpiry(key: string, expiresAt: number): void {
  setTimeout(() => {
    try {
      const raw = sessionStorage.getItem(key)
      if (!raw) return
      const current = recordSchema.safeParse(JSON.parse(raw))
      if (!current.success || current.data.expiresAt <= Date.now()) sessionStorage.removeItem(key)
    } catch { /* Session closure or storage denial requires no further persistence. */ }
  }, Math.max(0, expiresAt - Date.now()))
}

export function checkoutRecoveryKey(organizationId: string, memberId: string, identity: string): string {
  return `${prefix}${organizationId}:${memberId}:${encodeURIComponent(identity)}`
}

export function readCheckoutRecovery(key: string): CheckoutRecovery | null {
  try {
    const raw = sessionStorage.getItem(key)
    if (!raw) return null
    const parsed = recordSchema.safeParse(JSON.parse(raw))
    if (!parsed.success || parsed.data.expiresAt <= Date.now() || parsed.data.expiresAt > Date.now() + lifetime) { sessionStorage.removeItem(key); return null }
    scheduleExpiry(key, parsed.data.expiresAt)
    return { ...parsed.data, returnTo: checkoutReturnTo(parsed.data.returnTo) }
  } catch { return null }
}

export function saveCheckoutRecovery(key: string, request: CheckoutCancellationRequest, returnTo: string, display?: CheckoutRecoveryDisplay): CheckoutRecovery {
  const record = recordSchema.parse({ expiresAt: Date.now() + lifetime, request, returnTo: checkoutReturnTo(returnTo), orderNo: null })
  const base = JSON.stringify(record)
  // Display snapshots cannot create/pay orders and contain no receipt identifiers or PG credentials.
  const parsed = displaySchema.safeParse(display)
  const withDisplay = parsed.success && parsed.data.source === request.source ? { ...record, display: parsed.data } : record
  const raw = JSON.stringify(withDisplay)
  let saved = record
  try {
    if (raw.length <= recordLimit) {
      try { sessionStorage.setItem(key, raw); saved = withDisplay }
      catch { sessionStorage.setItem(key, base) }
    } else sessionStorage.setItem(key, base)
  } catch { throw new Error('주문서 복구 정보를 보관할 수 없습니다. 브라우저 저장 공간을 확인해 주세요.') }
  scheduleExpiry(key, record.expiresAt)
  return saved
}

export function clearCheckoutRecovery(key?: string): void {
  try {
    const keys = key ? [key] : Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index)).filter((value): value is string => Boolean(value?.startsWith(prefix)))
    keys.forEach(value => sessionStorage.removeItem(value))
  } catch { /* A storage denial cannot change the server's order/cancellation result. */ }
}

export function bindCheckoutRecoveryOrder(key: string, orderNo: string): void {
  const record = readCheckoutRecovery(key)
  if (record) try { sessionStorage.setItem(key, JSON.stringify({ ...record, orderNo })) } catch { /* Original creation key remains usable. */ }
}

export function clearCheckoutRecoveryForOrder(organizationId: string, memberId: string, orderNo: string): void {
  try {
    const scope = `${prefix}${organizationId}:${memberId}:`
    Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index))
      .filter((key): key is string => Boolean(key?.startsWith(scope)))
      .filter(key => readCheckoutRecovery(key)?.orderNo === orderNo).forEach(key => clearCheckoutRecovery(key))
  } catch { /* Optional local cleanup must not alter a confirmed payment. */ }
}

/** Clear only the server-confirmed expired order, including a lost create/prepare response. */
export function clearExpiredCheckoutRecovery(organizationId: string, memberId: string,
  expired: Extract<import('@/api/ordersPayments').CheckoutStatus, { expired: true }>): void {
  try {
    const scope = `${prefix}${organizationId}:${memberId}:`
    Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index))
      .filter((key): key is string => Boolean(key?.startsWith(scope)))
      .forEach(key => {
        try {
          const raw = sessionStorage.getItem(key)
          if (!raw) return
          const parsed = recordSchema.safeParse(JSON.parse(raw))
          const record = parsed.success ? parsed.data : null
          if (record && (record.orderNo === expired.orderNo || (expired.creationKey
            && record.request.creationKey === expired.creationKey && record.request.source === expired.source))) {
            clearCheckoutRecovery(key)
          }
        } catch { /* An unrelated malformed record must not prevent this order's cleanup. */ }
      })
  } catch { /* Storage denial must not relax payment-state protection. */ }
}
