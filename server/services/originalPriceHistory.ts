import type { Database, OriginalPriceHistory } from '../../src/types/index.js'
import { collectOriginalPrices } from '../../src/utils/originalPrices.js'

// All prices come from a single snapshot, never from linked products in other shops.
export function getOriginalPriceHistory(db: Database, shopName: string, productName: string): OriginalPriceHistory[] {
  const normalize = (name: string) => name.trim().toLowerCase()
  const shopIds = new Set(db.shops.filter(shop => normalize(shop.name) === normalize(shopName)).map(shop => shop.id))
  const products = new Map(db.products.map(product => [product.id, product]))
  const specifications = db.orders.flatMap(order => order.items.filter(item => {
    const shopId = order.orderType === 'group' ? item.shopId : order.shopId
    const product = products.get(item.productId)
    return !!shopId && shopIds.has(shopId) && !!product && normalize(product.name) === normalize(productName)
  }).flatMap(item => item.specifications))
  return collectOriginalPrices(specifications)
}
