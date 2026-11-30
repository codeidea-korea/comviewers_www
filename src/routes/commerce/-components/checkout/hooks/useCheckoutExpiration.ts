import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { useServices } from '@/app/ServiceProvider'
import { useSession } from '@/app/session/SessionProvider'
import type { CheckoutStatusInput } from '@/api/ordersPayments'
import { clearExpiredCheckoutRecovery } from '@/domain/checkout/checkoutRecovery'
import { useInvalidateProductCatalog } from '../../hooks/useInvalidateProductCatalog'

export function useCheckoutExpiration(input: CheckoutStatusInput | null, enabled = true) {
  const { checkout } = useServices()
  const session = useSession()
  const member = session.status === 'authenticated' ? session.customerSession : null
  const client = useQueryClient()
  const navigate = useNavigate()
  const invalidateCatalog = useInvalidateProductCatalog()
  const query = useQuery({
    queryKey: ['checkout', 'expiration', member?.customerOrganizationId, member?.customerMemberId, input],
    queryFn: ({ signal }) => checkout.checkoutStatus!(input!, signal),
    enabled: Boolean(enabled && input && member && checkout.checkoutStatus),
    retry: false, staleTime: 0, gcTime: 0, refetchOnMount: 'always', refetchOnWindowFocus: 'always',
    refetchInterval: current => current.state.data?.expired ? false : 10000,
  })
  // Neither a browser timer, an error response nor a cancelled projection is expiry proof.
  const expired = enabled && member && query.isSuccess && query.data.expired ? query.data : null
  function acknowledge() {
    if (!expired || !member) return
    clearExpiredCheckoutRecovery(member.customerOrganizationId, member.customerMemberId, expired)
    void invalidateCatalog()
    for (const key of ['checkout', 'cart', 'my-account', 'my-rcpcs', 'extension-checkout-quote']) {
      void client.invalidateQueries({ queryKey: [key], refetchType: 'none' })
    }
    const destination = expired.destination === 'storage' ? '/mypage/storage'
      : expired.destination === 'rcpc' ? '/mypage/rcpc' : '/cart'
    navigate(destination, { replace: true })
  }
  return { expired: Boolean(expired), acknowledge }
}
