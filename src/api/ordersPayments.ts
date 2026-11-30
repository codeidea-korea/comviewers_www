import { z } from 'zod'
import { productNoResponseSchema } from './productNo'
import type { ApiClient } from './httpClient'

const id = z.number().int().positive().safe()
const count = z.number().int().nonnegative().safe()
const time = z.iso.datetime({ local: true }).nullable()
const order = z.object({ orderId: id, orderNo: z.string(), orderStatus: z.string(), paymentStatus: z.string(), currency: z.string(),
  subtotalAmount: count, setupFeeAmount: count, finalAmount: count, reservationExpiresAt: time,
  items: z.array(z.object({ orderItemId: id, productNo: productNoResponseSchema, title: z.string(), quantity: z.number().int().positive(), billingUnit: z.string(), durationUnits: z.number().int().positive().nullable(), unitPrice: count, setupFee: count, amount: count })) })
const checkoutAction = z.object({ type: z.string(), sdkUrl: z.string().nullable(), operation: z.string().nullable(), clientPayload: z.string().nullable() })
const prepared = z.object({ paymentId: id, orderNo: z.string(), paymentMethod: z.string(), amount: count, currency: z.string(), paymentStatus: z.string(),
  provider: z.string(), providerPreparationStatus: z.string(), providerOrderId: z.string().nullable(), redirectUrl: z.string().nullable(), checkoutAction,
  reservationExpiresAt: time, replayed: z.boolean() })
const detail = z.object({ paymentId: id, orderNo: z.string(), paymentMethod: z.string(), provider: z.string(), amount: count, currency: z.string(),
  status: z.string(), approvedAt: time, createdAt: time, transactions: z.array(z.unknown()) })
export type PaymentDetail = z.infer<typeof detail>
export type PreparedPayment = z.infer<typeof prepared>
const benefitQuote = z.object({ subtotalAmount: count, setupFeeAmount: count, couponDiscountAmount: count, pointUsedAmount: count,
  finalAmount: count, availablePoints: count, userCouponId: id.nullable(), expectedPoints: count.nullable().optional(),
  itemExpectedPoints: z.array(z.object({ cartItemId: id, expectedPoints: count })).optional(),
  coupons: z.array(z.object({ userCouponId: id, name: z.string(), serverRoomId: id.nullable(), expiresAt: time, discountAmount: count })) })
export type OrderBenefitQuote = z.infer<typeof benefitQuote>
export { benefitQuote as orderBenefitQuoteSchema }
const decimalAmount = z.string().regex(/^(?:0|[1-9]\d{0,15})(?:\.\d{1,2})?$/).refine(value => {
  if (!/^(?:0|[1-9]\d{0,15})(?:\.\d{1,2})?$/.test(value)) return false
  const [whole, fraction = ''] = value.split('.')
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'))
  return cents > 0n && (fraction ? cents : BigInt(whole)) <= BigInt(Number.MAX_SAFE_INTEGER)
}, '결제금액을 확인해 주세요.')
export const tossConfirmationAmountSchema = z.union([z.number().int().positive().safe(), decimalAmount])
const confirmationRequest = z.object({ paymentKey: z.string().min(1).max(200), orderId: z.string().regex(/^[A-Za-z0-9_-]{6,64}$/), amount: tossConfirmationAmountSchema })
const confirmation = z.object({ paymentId: id, orderId: z.string(), providerPaymentId: z.string(), status: z.string(), approved: z.boolean(), replayed: z.boolean(), virtualAccount: z.object({ bankCode: z.string(), accountNumber: z.string(), customerName: z.string().nullable(), dueDate: z.string() }).nullable() })
const abandonment = z.object({ status: z.enum(['cancelled', 'failed', 'pending', 'approved', 'retryable']) })
const directEasyPayMethods = z.object({ naverPay: z.boolean(), kakaoPay: z.boolean(), foreignUsdEnabled: z.boolean().default(false) })
const foreignPaymentQuote = z.object({ available: z.boolean(), krwAmount: count,
  usdAmount: z.number().finite().positive().nullable(),
  exchangeRate: z.number().finite().positive().nullable(),
  rateBaseDate: z.string().nullable() })
export type ForeignPaymentQuote = z.infer<typeof foreignPaymentQuote>
export type DirectEasyPayMethods = z.infer<typeof directEasyPayMethods>
export type PaymentAbandonment = z.infer<typeof abandonment>
export interface PaymentFailureDiagnostic {
  stage: 'PAYLOAD_VALIDATION' | 'PAYMENT_OPTIONS' | 'SDK_LOAD' | 'SDK_INITIALIZATION' | 'SDK_REQUEST' | 'SDK_CLEANUP' | 'FOREIGN_REQUEST' | 'PAYMENT_CALLBACK' | 'UNKNOWN'
  code: string
}
export type PaymentConfirmation = z.infer<typeof confirmation>
export type PaymentConfirmationRequest = z.infer<typeof confirmationRequest>
export interface PaymentPreparationRequest {
  orderNo: string
  paymentMethod: 'virtual_account' | 'card' | 'payco' | 'naver_pay' | 'kakao_pay' | 'foreign_card'
  cashReceiptType: 'not_requested' | 'income_deduction' | 'business_expense'
  cashReceiptIdentifier: string | null
}

const checkoutCancellation = z.object({
  status: z.enum(['completed', 'partial', 'pending', 'blocked']), orderNo: z.string().nullable(), reason: z.string().nullable(),
  items: z.array(z.object({ orderItemId: id, sourceType: z.string(), sourceId: id.nullable(), restoredItemId: id.nullable(),
    status: z.enum(['restored', 'skipped', 'not_applicable']), reason: z.string().nullable() })),
})
export type CheckoutCancellation = z.infer<typeof checkoutCancellation>
export interface CheckoutCancellationRequest { creationKey: string; source: 'cart' | 'extension'; originalRequest: unknown }

const checkoutStatusInput = z.union([
  z.object({ creationKey: z.uuidv4(), source: z.enum(['cart', 'extension']) }).strict(),
  z.object({ providerOrderId: z.string().regex(/^[A-Za-z0-9_-]{6,64}$/) }).strict(),
  z.object({ orderNo: z.string().min(1).max(100) }).strict(),
])
export type CheckoutStatusInput = z.infer<typeof checkoutStatusInput>
const checkoutStatus = z.discriminatedUnion('expired', [
  z.object({ expired: z.literal(true), orderNo: z.string().min(1), creationKey: z.uuidv4().nullable(),
    source: z.enum(['cart', 'extension']).nullable(), destination: z.enum(['cart', 'storage', 'rcpc']) }),
  z.object({ expired: z.literal(false) }),
])
export type CheckoutStatus = z.infer<typeof checkoutStatus>

export function createOrdersPaymentsApi(client: ApiClient, organizationId: string) {
  const scoped = { authenticated: true, customerOrganizationId: organizationId } as const
  return {
    checkoutStatus: (input: CheckoutStatusInput, signal?: AbortSignal) => client.request('/api/v1/orders/checkout-status', checkoutStatus,
      { ...scoped, query: checkoutStatusInput.parse(input), signal }),
    cancelCheckout: (body: CheckoutCancellationRequest) => client.request('/api/v1/orders/checkout-cancellation', checkoutCancellation,
      { ...scoped, method: 'POST', body: { ...body, creationKey: z.uuidv4().parse(body.creationKey) } }),
    directEasyPayMethods: (signal?: AbortSignal) => client.request('/api/v1/payments/direct-easy-pay-methods', directEasyPayMethods, { ...scoped, signal }),
    foreignQuote: (amountKrw: number, signal?: AbortSignal) => client.request('/api/v1/payments/foreign/quote', foreignPaymentQuote,
      { ...scoped, query: { amountKrw: z.number().int().positive().safe().parse(amountKrw) }, signal }),
    resume: (orderNo: string, key: string) => client.request('/api/v1/payments/resume', prepared, { ...scoped, method: 'POST', body: { orderNo, paymentMethod: 'card', cashReceiptType: 'not_requested', cashReceiptIdentifier: null }, idempotencyKey: z.uuidv4().parse(key) }),
    benefitQuote: (body: { cartItemIds: number[]; userCouponId: number | null; pointAmount: number }, signal?: AbortSignal) => client.request('/api/v1/orders/quote', benefitQuote, { ...scoped, method: 'POST', body, signal }),
    order: (body: unknown, key: string) => client.request('/api/v1/orders', order, { ...scoped, method: 'POST', body, idempotencyKey: `order:${z.uuid().parse(key)}` }),
    prepare: (body: PaymentPreparationRequest, key: string) => client.request('/api/v1/payments/prepare', prepared, { ...scoped, method: 'POST', body, idempotencyKey: `payment:${z.uuid().parse(key)}` }),
    settleInternal: (orderNo: string, key: string) => client.request('/api/v1/payments/internal/settle', prepared, { ...scoped, method: 'POST', body: { orderNo }, idempotencyKey: z.uuidv4().parse(key) }),
    confirm: (body: PaymentConfirmationRequest, key: string) => client.request('/api/v1/payments/toss/confirm', confirmation, { ...scoped, method: 'POST', body: confirmationRequest.parse(body), idempotencyKey: z.uuidv4().parse(key) }),
    refresh: (providerOrderId: string, key: string) => client.request('/api/v1/payments/toss/refresh', confirmation, { ...scoped, method: 'POST', body: { orderId: providerOrderId }, idempotencyKey: z.uuidv4().parse(key) }),
    abandon: (providerOrderId: string, customerCancelled = false, allowRetry = false, diagnostic?: PaymentFailureDiagnostic) => client.request('/api/v1/payments/toss/abandon', abandonment, { ...scoped, method: 'POST', query: { customerCancelled, allowRetry }, body: { orderId: z.string().regex(/^[A-Za-z0-9_-]{6,64}$/).parse(providerOrderId), ...(diagnostic ? { diagnostic } : {}) } }),
    payment: (paymentId: number, signal?: AbortSignal) => client.request(`/api/v1/payments/${id.parse(paymentId)}`, detail, { ...scoped, signal }),
  }
}
