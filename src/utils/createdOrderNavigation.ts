import type { NavigateFunction } from 'react-router-dom'

// Replace the submitted form with a real overview history entry, then open detail.
// Synchronous calls preserve both history entries while React batches the transition.
export function openCreatedOrder(navigate: NavigateFunction, orderId: string) {
  const query = new URLSearchParams({ focusOrder: orderId })
  navigate(`/orders?${query}`, { replace: true })
  navigate(`/orders/${encodeURIComponent(orderId)}`)
}
