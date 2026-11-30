import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ServiceProvider } from '../../src/app/ServiceProvider'
import { PublicCatalogQueryProvider } from '../../src/app/PublicCatalogQueryProvider'
import { SessionProvider } from '../../src/app/session/SessionProvider'
import { AuthProvider } from '../../src/app/session/AuthProvider'
import { CheckoutPage } from '../../src/routes/commerce/CheckoutPageView'
import { CheckoutExtensionContent } from '../../src/routes/commerce/-components/checkout/CheckoutExtensionContent'
import { CheckoutCompletePage } from '../../src/routes/commerce/CheckoutCompleteView'
import { checkoutRecoveryKey, clearExpiredCheckoutRecovery } from '../../src/domain/checkout/checkoutRecovery'
import { createOrdersPaymentsApi } from '../../src/api/ordersPayments'
import { createApiClient } from '../../src/api/httpClient'
import '../../src/styles/index.css'

const params = new URLSearchParams(location.search)
const view = params.get('view') ?? 'cart'
const creationKey = 'b85bf385-ab5e-45dd-b9d8-2bab4c100001'
const source = view === 'cart' || view === 'callback' ? 'cart' : 'extension'
const selection = view === 'storage' ? { rentalIds: [], storageItems: [{ itemId: 1, durationUnits: 1 }], pointAmount: 0 }
  : { rentalIds: [1], addedDays: 7, pointAmount: 0 }
const identity = source === 'cart' ? 'cart:["1"]' : `extension:${JSON.stringify(selection)}`
const currentKey = checkoutRecoveryKey('2', '3', identity)
const record = { expiresAt: Date.now() + 3600000, returnTo: '/cart', orderNo: 'QA-EXPIRED', request: { creationKey, source, originalRequest: {} } }
const keys = { current: currentKey, alias: checkoutRecoveryKey('2', '3', 'alias'), lost: checkoutRecoveryKey('2', '3', 'lost'),
  other: checkoutRecoveryKey('2', '3', 'other'), foreignOrg: checkoutRecoveryKey('9', '3', 'foreign'), foreignMember: checkoutRecoveryKey('2', '9', 'foreign'),
  wrongSource: checkoutRecoveryKey('2', '3', 'wrong-source'), corrupt: checkoutRecoveryKey('2', '3', 'corrupt'), stale: checkoutRecoveryKey('2', '3', 'stale') }
if (!sessionStorage.getItem('qa-seeded')) {
  for (const key of [keys.current, keys.alias, keys.foreignOrg, keys.foreignMember]) sessionStorage.setItem(key, JSON.stringify(record))
  sessionStorage.setItem(keys.lost, JSON.stringify({ ...record, orderNo: null }))
  const other = { ...record, orderNo: 'QA-OTHER', request: { ...record.request, creationKey: 'b85bf385-ab5e-45dd-b9d8-2bab4c100002' } }
  sessionStorage.setItem(keys.other, JSON.stringify(other))
  sessionStorage.setItem(keys.stale, JSON.stringify({ ...other, expiresAt: Date.now() - 1000 }))
  sessionStorage.setItem(keys.wrongSource, JSON.stringify({ ...record, orderNo: null, request: { ...record.request, source: source === 'cart' ? 'extension' : 'cart' } }))
  sessionStorage.setItem(keys.corrupt, '{invalid json')
  sessionStorage.setItem('unrelated', 'preserve')
  sessionStorage.setItem('qa-seeded', '1')
}
window.qa = { keys, creationKey, source, mutations: [], clearExpiredCheckoutRecovery,
  before: Object.fromEntries(Object.values(keys).map(key => [key, sessionStorage.getItem(key)])) }
const snapshot = { status: 'authenticated', revision: 1, role: 'USER', expiresAt: Date.now() + 3600000,
  organizationId: '2', organizationIds: ['2'], organizations: [{ id: '2', role: 'owner', name: 'QA' }], capabilityStatus: 'ready',
  customerSession: { customerOrganizationId: '2', customerMemberId: '3', memberRole: 'owner', displayName: 'QA', myPageOnly: false, commerceAvailable: true } }
const store = { subscribe: () => () => {}, getSnapshot: () => snapshot }
const api = createOrdersPaymentsApi(createApiClient({ baseUrl: '/backend', getAccessToken: () => 'qa-token' }), '2')
const fail = async () => { throw new Error('Synthetic quote unavailable') }
const checkout = { checkoutStatus: api.checkoutStatus, quote: fail,
  confirm: async () => { window.qa.mutations.push('confirm'); if (params.has('pending')) await new Promise(resolve => { window.qa.releaseConfirm = resolve }); throw new Error('승인 여부 확인 불가') },
  abandon: async () => { window.qa.mutations.push('abandon'); return { status: 'unknown' } },
  cancel: async () => { window.qa.mutations.push('cancel'); throw new Error('결제 확인 중') } }
const services = { cart: { count: async () => 0 }, myAccount: { rcpcApi: { organizationId: '2', extensionCheckout: { quote: fail } } }, products: {}, checkout, storefront: {} }
const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
window.qa.client = client
createRoot(document.getElementById('root')).render(<BrowserRouter><QueryClientProvider client={client}><PublicCatalogQueryProvider><SessionProvider store={store}><AuthProvider><ServiceProvider services={services}>
  <Routes>
    <Route path="/checkout" element={view === 'cart' ? <CheckoutPage /> : <CheckoutExtensionContent state={{ kind: 'extension', selection }} />} />
    <Route path="/checkout/complete" element={<CheckoutCompletePage />} />
    <Route path="*" element={<output data-testid="destination">Returned to purchase list</output>} />
  </Routes>
</ServiceProvider></AuthProvider></SessionProvider></PublicCatalogQueryProvider></QueryClientProvider></BrowserRouter>)
