import type {
  Shop,
  Product,
  Order,
  OrderSummary,
  OrderDetail,
  ProductDetail,
  ProductSearchType,
  ProductStyle,
  ProductReference,
  OriginalPriceHistory,
  SetSpecificationType,
  WishItem,
} from '@/types'

const API_BASE = '/api'
const pendingReads = new Map<string, Promise<unknown>>()

// Share concurrent identical reads (including StrictMode's duplicate effects),
// but never cache completed responses: edits and external changes remain visible.
function request<T>(url: string, options?: RequestInit): Promise<T> {
  const method = options?.method?.toUpperCase() || 'GET'
  if (method !== 'GET') {
    pendingReads.clear()
    return performRequest<T>(url, options)
  }
  if (options) return performRequest<T>(url, options)

  const existing = pendingReads.get(url)
  if (existing) return existing as Promise<T>
  const pending = performRequest<T>(url).finally(() => {
    if (pendingReads.get(url) === pending) pendingReads.delete(url)
  })
  pendingReads.set(url, pending)
  return pending
}

async function performRequest<T>(
  url: string,
  options?: RequestInit
): Promise<T> {
  const response = await fetch(`${API_BASE}${url}`, {
    ...options,
    headers: {
      ...options?.headers,
    },
  })

  if (!response.ok) {
    const error = await response.json().catch(() => ({ message: 'Request failed' }))
    throw new Error(error.message || `HTTP error! status: ${response.status}`)
  }

  return response.json()
}

// ==================== Shop API ====================

export const shopApi = {
  getAll: () => request<Shop[]>('/shops'),

  getWishShops: () => request<Shop[]>('/shops/wish'),

  getAllShops: () => request<Shop[]>('/shops/all'),

  create: (name: string) =>
    request<Shop>('/shops', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    }),
}

// ==================== Product API ====================

export interface SetProduct {
  productId: string
  productName: string
  shopName: string
  imagePath: string
  thumbnailPath: string
  大食量set: number
  小食量set: number
  试吃set: number
  purchasePrices?: Record<SetSpecificationType, number[]>
}

export interface LooseItemProduct {
  productId: string
  productName: string
  shopName: string
  imagePath: string
  thumbnailPath: string
  折页: number
  异形折页: number
  卡头: Record<number, number> // sequenceNumber -> quantity
  卡背: number
  封口贴: Record<number, number> // sequenceNumber -> quantity
  长贴: Record<number, number> // sequenceNumber -> quantity
  其他贴纸: Record<string, number> // "customType_seqNum" -> quantity
  贴纸包: number
  封箱贴: number
  豆丁贴: number
  gift贴: number
  售后卡: number
  磨砂盒: number
  其他衍生: Record<string, number> // "customType_seqNum" -> quantity
}

export interface ProductWithShop extends Product {
  shopName: string
  linkedProducts?: ProductReference[]
}

export const productApi = {
  getAll: () => request<Product[]>('/products'),

  getArtists: () => request<string[]>('/products/artists'),

  getOriginalPrices: (shopName: string, productName: string) => {
    const params = new URLSearchParams({ shopName, productName })
    return request<OriginalPriceHistory[]>(`/products/original-prices?${params}`)
  },

  search: (type: ProductSearchType, keyword: string, exact = false, style?: ProductStyle, groupRelated = false, missingArtist = false) =>
    request<ProductWithShop[]>(`/products/search?type=${type}&keyword=${encodeURIComponent(keyword)}${exact ? '&exact=true' : ''}${style ? `&style=${encodeURIComponent(style)}` : ''}${groupRelated ? '&groupRelated=true' : ''}${missingArtist ? '&missingArtist=true' : ''}`),

  getLinkCandidates: (shopName: string, keyword: string, productId?: string) => {
    const params = new URLSearchParams({ shopName, keyword })
    if (productId) params.set('productId', productId)
    return request<ProductReference[]>(`/products/link-candidates?${params}`)
  },

  getRelations: (id: string) => request<ProductReference[]>(`/products/${id}/relations`),

  updateRelations: (id: string, productIds: string[]) => request<ProductReference[]>(`/products/${id}/relations`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ productIds }),
  }),

  getDetail: (id: string) => request<ProductDetail>(`/products/${id}`),

  updateArtist: (id: string, artist: string) => request<Product>(`/products/${id}/artist`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ artist }),
  }),

  updateStyle: (id: string, style: ProductStyle | '') => request<Product>(`/products/${id}/style`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ style }),
  }),

  getSetProducts: (style?: ProductStyle) =>
    request<SetProduct[]>(`/products/set-products${style ? `?style=${encodeURIComponent(style)}` : ''}`),

  getLooseItems: () => request<LooseItemProduct[]>('/products/loose-items'),

  mergeImages: (imagePaths: string[]) =>
    request<{ success: boolean; filename: string; path: string; count: number }>(
      '/products/merge-images',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imagePaths }),
      }
    ),
}

// ==================== Order API ====================

export const orderApi = {
  getAll: (sortBy?: 'totalAmount' | 'giftRatio' | 'giftTotal', order?: 'asc' | 'desc') => {
    const params = new URLSearchParams()
    if (sortBy) params.append('sortBy', sortBy)
    if (order) params.append('order', order)
    const query = params.toString()
    return request<OrderSummary[]>(`/orders${query ? `?${query}` : ''}`)
  },

  getDetail: (id: string) => request<OrderDetail & { groupSequenceNumber?: number; groupOrderName?: string }>(`/orders/${id}`),

  create: (formData: FormData) =>
    request<Order>('/orders', {
      method: 'POST',
      body: formData,
    }),

  createGroupOrder: (formData: FormData) =>
    request<Order>('/orders/group', {
      method: 'POST',
      body: formData,
    }),

  update: (id: string, formData: FormData) =>
    request<Order>(`/orders/${id}`, {
      method: 'PUT',
      body: formData,
    }),

  delete: (id: string) =>
    request<{ success: boolean; message: string }>(`/orders/${id}`, {
      method: 'DELETE',
    }),

  updateGroupOrderName: (id: string, groupOrderName: string) =>
    request<Order>(`/orders/${id}/group-order-name`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ groupOrderName }),
    }),
}

// ==================== Image API ====================

export const imageApi = {
  upload: async (file: File): Promise<{ imagePath: string; thumbnailPath: string }> => {
    const formData = new FormData()
    formData.append('image', file)
    return request('/images/upload', {
      method: 'POST',
      body: formData,
    })
  },

  getOriginalUrl: (path: string) => `/images/original/${path}`,
  getThumbnailUrl: (path: string) => `/images/thumbnails/${path}`,
}

// ==================== Wish API ====================

export interface WishProduct {
  id: string
  shopId: string
  productId: string
  productName: string
  imagePath: string
  thumbnailPath: string
  createdAt: string
  shopName: string
}

export const wishApi = {
  getAll: () => request<WishProduct[]>('/wishes'),

  search: (type: 'productName' | 'shopName', keyword: string) =>
    request<WishProduct[]>(`/wishes/search?type=${type}&keyword=${encodeURIComponent(keyword)}`),

  getByShop: (shopName: string) =>
    request<WishProduct[]>(`/wishes/by-shop?shopName=${encodeURIComponent(shopName)}`),

  create: (formData: FormData) =>
    request<WishItem>('/wishes', {
      method: 'POST',
      body: formData,
    }),

  update: (id: string, data: { productName?: string; shopName?: string }) =>
    request<WishProduct>(`/wishes/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),

  delete: (id: string) =>
    request<{ success: boolean }>(`/wishes/${id}`, {
      method: 'DELETE',
    }),

  deleteByProductName: (shopName: string, productName: string) =>
    request<{ success: boolean }>(`/wishes/by-product?shopName=${encodeURIComponent(shopName)}&productName=${encodeURIComponent(productName)}`, {
      method: 'DELETE',
    }),
}
