import type { OriginalPriceHistory, Specification } from '../types/index.js'

export function specificationPriceKey(spec: Pick<Specification, 'type' | 'customType'>): string {
  const custom = spec.type === '其他贴纸' || spec.type === '其他衍生'
    ? (spec.customType || '').trim().toLowerCase()
    : ''
  return JSON.stringify([spec.type, custom])
}

export function collectOriginalPrices(specifications: Specification[]): OriginalPriceHistory[] {
  const groups = new Map<string, OriginalPriceHistory>()
  for (const spec of specifications) {
    if (!Number.isFinite(spec.originalPrice) || spec.originalPrice < 0) continue
    const key = specificationPriceKey(spec)
    let group = groups.get(key)
    if (!group) {
      group = { type: spec.type, customType: spec.customType?.trim(), prices: [] }
      groups.set(key, group)
    }
    if (!group.prices.includes(spec.originalPrice)) group.prices.push(spec.originalPrice)
  }
  return [...groups.values()].map(group => ({ ...group, prices: group.prices.sort((a, b) => a - b) }))
}

export function originalPriceOptions(history: OriginalPriceHistory[], spec: Pick<Specification, 'type' | 'customType'>): number[] {
  return [...new Set(history.filter(record => specificationPriceKey(record) === specificationPriceKey(spec))
    .flatMap(record => record.prices))].sort((a, b) => a - b)
}
