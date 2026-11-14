import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { productApi } from '@/api/client'
import type { OriginalPriceHistory, Specification } from '@/types'
import { collectOriginalPrices, originalPriceOptions, specificationPriceKey } from '@/utils/originalPrices'

interface Decision {
  scope: string
  value: number
  manual: boolean
}
const DecisionsContext = createContext<Map<string, Decision> | null>(null)

// Lives for the whole draft, including navigation between recording steps.
export function OriginalPriceDraftProvider({ children }: { children: ReactNode }) {
  const decisions = useRef(new Map<string, Decision>())
  return <DecisionsContext.Provider value={decisions.current}>{children}</DecisionsContext.Provider>
}

const HistoryContext = createContext({ scope: '', history: [] as OriginalPriceHistory[], ready: false })

export function OriginalPriceHistoryProvider({ shopName, productName, draftItems = [], children }: {
  shopName: string
  productName: string
  draftItems?: { productName: string; specifications: Specification[] }[]
  children: ReactNode
}) {
  const shop = shopName.trim()
  const product = productName.trim()
  const scope = JSON.stringify([shop.toLowerCase(), product.toLowerCase()])
  const [result, setResult] = useState({ scope: '', history: [] as OriginalPriceHistory[], error: false })
  useEffect(() => {
    if (!shop || !product) return
    let active = true
    const timer = setTimeout(() => {
      productApi.getOriginalPrices(shop, product).then(history => {
        if (!Array.isArray(history)) throw new Error('无效的历史原价响应')
        if (active) setResult({ scope, history, error: false })
      }).catch(() => {
        if (active) setResult({ scope, history: [], error: true })
      })
    }, 250)
    return () => { active = false; clearTimeout(timer) }
  }, [scope])

  const draftHistory = collectOriginalPrices(draftItems.filter(item => item.productName.trim().toLowerCase() === product.toLowerCase())
    .flatMap(item => item.specifications))
  const ready = !shop || !product || (result.scope === scope && !result.error)
  const history = [...(result.scope === scope ? result.history : []), ...draftHistory]
  return (
    <HistoryContext.Provider value={{ scope, history, ready }}>
      {children}
      {result.scope === scope && result.error && <p role="status" className="mt-1 text-xs text-amber-700">历史原价加载失败，可手动输入</p>}
    </HistoryContext.Provider>
  )
}

// Track editor fields by UI identity rather than array index, without changing stored specifications.
export function useOriginalPriceFields() {
  const fields = useRef(new WeakMap<Specification, { id: string; autoFill: boolean }>())
  const get = (spec: Specification) => {
    let field = fields.current.get(spec)
    if (!field) {
      field = { id: crypto.randomUUID(), autoFill: false }
      fields.current.set(spec, field)
    }
    return field
  }
  return {
    id: (spec: Specification) => get(spec).id,
    isNew: (spec: Specification) => get(spec).autoFill,
    markNew: (spec: Specification) => { get(spec).autoFill = true },
    inherit: (before: Specification, after: Specification, changesCategory: boolean) => {
      const previous = get(before)
      fields.current.set(after, { ...previous, autoFill: changesCategory || previous.autoFill })
    },
  }
}

interface Props {
  spec: Specification
  fieldId: string
  onChange: (price: number) => void
  autoFill?: boolean
  className?: string
}

export default function OriginalPriceInput({ spec, fieldId, onChange, autoFill = true, className = 'w-24 px-2 py-1 border rounded' }: Props) {
  const { scope: productScope, history, ready } = useContext(HistoryContext)
  const sharedDecisions = useContext(DecisionsContext)
  const localDecisions = useRef(new Map<string, Decision>())
  const decisions = sharedDecisions || localDecisions.current
  const scope = productScope + specificationPriceKey(spec)
  const prices = originalPriceOptions(history, spec)
  useEffect(() => {
    if (!autoFill) return
    const previous = decisions.get(fieldId)
    if (!ready) {
      // A product/shop change must not temporarily carry an automatic price into the new item.
      if (previous && !previous.manual && previous.scope !== scope && previous.value === spec.originalPrice && spec.originalPrice !== 0) {
        decisions.set(fieldId, { scope: '', value: 0, manual: false })
        onChange(0)
      }
      return
    }
    if (previous?.manual && (previous.scope === scope || spec.originalPrice !== 0)) return
    if (previous?.scope === scope && previous.value === spec.originalPrice) return
    // Existing or independently modified prices are never silently overwritten.
    if (spec.originalPrice !== 0 && (!previous || previous.manual || previous.value !== spec.originalPrice)) return
    const value = prices.length === 1 ? prices[0] : 0
    decisions.set(fieldId, { scope, value, manual: false })
    if (value !== spec.originalPrice) onChange(value)
  }, [scope, ready, history, spec.originalPrice, autoFill, fieldId, onChange, decisions])

  const choose = (price: number) => {
    decisions.set(fieldId, { scope, value: price, manual: true })
    onChange(price)
  }

  return (
    <div className="inline-flex flex-col gap-1">
      <input
        type="number"
        aria-label="原价"
        placeholder="原价"
        min="0"
        step="0.01"
        value={spec.originalPrice}
        onInput={e => {
          // Native input also records an explicit zero when the displayed value was already zero.
          decisions.set(fieldId, { scope, value: parseFloat(e.currentTarget.value) || 0, manual: true })
        }}
        onChange={e => choose(parseFloat(e.target.value) || 0)}
        className={className}
      />
      {prices.length > 1 && (
        <div role="status" className="text-xs text-amber-700 max-w-48">
          <p>历史原价不一致，请选择或手动输入</p>
          <select
            aria-label="选择历史原价"
            value=""
            onChange={e => { if (e.target.value !== '') choose(Number(e.target.value)) }}
            className="mt-1 w-full border rounded px-1 py-1 bg-white text-gray-700"
          >
            <option value="">选择历史原价</option>
            {prices.map(price => <option key={price} value={price}>¥{price.toFixed(2)}</option>)}
          </select>
        </div>
      )}
    </div>
  )
}
