import { useState, useEffect } from 'react'
import type { Specification, Product, ProductStyle, ProductReference } from '@/types'
import { productApi, wishApi, type WishProduct } from '@/api/client'
import RelatedProductSelector from '@/components/common/RelatedProductSelector'
import StyleInput from '@/components/common/StyleInput'
import ArtistInput from '@/components/common/ArtistInput'
import ImageUploader from '@/components/common/ImageUploader'
import SpecificationForm from './SpecificationForm'

export interface PurchasedItemData {
  draftId?: string // UI-only identity; not sent in order payloads
  productName: string
  artist?: string
  style?: ProductStyle | ''
  sourceProductId?: string
  relatedProducts?: ProductReference[]
  image: File | null
  imagePreview: string | null
  specifications: Specification[]
  isFromWish?: boolean // Track if item came from wish list
}

interface StepPurchasedProps {
  items: PurchasedItemData[]
  onChange: (items: PurchasedItemData[]) => void
  onNext: () => void
  onBack: () => void
  shopName: string
  previousItems?: { productName: string; specifications: Specification[] }[]
}

export default function StepPurchased({
  items,
  onChange,
  onNext,
  onBack,
  shopName,
  previousItems = [],
}: StepPurchasedProps) {
  const [currentIndex, setCurrentIndex] = useState(0)
  const [lastCheckedName, setLastCheckedName] = useState('')
  const [shopProducts, setShopProducts] = useState<Product[]>([])
  const [wishProducts, setWishProducts] = useState<WishProduct[]>([])
  const [isLoadingShopProducts, setIsLoadingShopProducts] = useState(false)

  // Load shop products and wish products for duplicate checking
  useEffect(() => {
    const loadProducts = async () => {
      if (!shopName) return

      setIsLoadingShopProducts(true)
      try {
        const [products, wishes] = await Promise.all([
          productApi.search('shopName', shopName),
          wishApi.getByShop(shopName)
        ])
        setShopProducts(products)
        setWishProducts(wishes)
      } catch (error) {
        console.error('Failed to load products:', error)
      } finally {
        setIsLoadingShopProducts(false)
      }
    }

    loadProducts()
  }, [shopName])

  const currentItem: PurchasedItemData = items[currentIndex] || {
    productName: '',
    image: null,
    imagePreview: null,
    specifications: [],
  }

  const updateCurrentItem = (updates: Partial<PurchasedItemData>) => {
    const newItems = [...items]
    newItems[currentIndex] = { ...currentItem, ...updates }
    onChange(newItems)
  }

  const handleTabSwitch = (index: number) => {
    setCurrentIndex(index)
    setLastCheckedName('')
  }

  const handleProductNameBlur = () => {
    const trimmedName = currentItem.productName.trim()
    if (!trimmedName || trimmedName === lastCheckedName) return

    setLastCheckedName(trimmedName)

    // Check for duplicates in:
    // 1. Shop products from other orders (same shop)
    // 2. Wish products (same shop)
    // 3. Other items in current step (excluding current item)
    const shopProductNames = shopProducts.map(p => p.name.trim().toLowerCase())
    const wishProductNames = wishProducts.map(p => p.productName.trim().toLowerCase())
    const currentStepNames = items
      .filter((_, idx) => idx !== currentIndex)
      .map(item => item.productName.trim().toLowerCase())

    const lowerName = trimmedName.toLowerCase()

    // Check wish products first
    const matchingWish = wishProducts.find(
      w => w.productName.trim().toLowerCase() === lowerName
    )

    if (matchingWish) {
      const userConfirmed = window.confirm(
        `商品名"${trimmedName}"与该店铺的心愿商品重名。\n\n` +
        `是否为心愿商品？\n\n` +
        `- 点击"确定"：这是心愿商品，将自动填充图片\n` +
        `- 点击"取消"：这是不同商品，将自动添加序号区分`
      )

      if (userConfirmed) {
        // Auto-fill image from wish product
        updateCurrentItem({
          imagePreview: `/images/original/${matchingWish.imagePath}`,
          isFromWish: true
        })
      } else {
        // Add sequence number
        const allNames = [...shopProductNames, ...wishProductNames, ...currentStepNames]
        const duplicateCount = allNames.filter(name => name === lowerName).length
        const newName = `${trimmedName} (${duplicateCount + 1})`
        updateCurrentItem({ productName: newName })
        setLastCheckedName(newName)
      }
      return
    }

    // Check shop products
    const allExistingNames = [...shopProductNames, ...currentStepNames]
    const duplicateCount = allExistingNames.filter(name => name === lowerName).length

    if (duplicateCount > 0) {
      const userConfirmed = window.confirm(
        `商品名"${trimmedName}"与之前录入的同店铺商品重名。\n\n` +
        `是否为相同商品？\n\n` +
        `- 点击"确定"：这是相同商品，将自动填充图片\n` +
        `- 点击"取消"：这是不同商品，将自动添加序号区分`
      )

      if (userConfirmed) {
        // User confirmed it's the same product, find and auto-fill image
        // First check shop products
        const matchingShopProduct = shopProducts.find(
          p => p.name.trim().toLowerCase() === lowerName
        )
        if (matchingShopProduct) {
          updateCurrentItem({
            imagePreview: `/images/original/${matchingShopProduct.imagePath}`,
            artist: currentItem.artist ?? matchingShopProduct.artist,
            style: currentItem.style ?? matchingShopProduct.style,
            sourceProductId: matchingShopProduct.id,
          })
        } else {
          // Check other items in current step
          const matchingCurrentItem = items.find(
            (item, idx) => idx !== currentIndex &&
            item.productName.trim().toLowerCase() === lowerName
          )
          if (matchingCurrentItem && matchingCurrentItem.imagePreview) {
            updateCurrentItem({
              imagePreview: matchingCurrentItem.imagePreview,
              artist: currentItem.artist ?? matchingCurrentItem.artist,
              style: currentItem.style ?? matchingCurrentItem.style,
              sourceProductId: matchingCurrentItem.sourceProductId,
              relatedProducts: currentItem.relatedProducts ?? matchingCurrentItem.relatedProducts,
            })
          }
        }
      } else {
        // User says it's different product, add sequence number
        const newName = `${trimmedName} (${duplicateCount + 1})`
        updateCurrentItem({ productName: newName })
        setLastCheckedName(newName)
      }
    }
  }

  const handleSelectProduct = async (selection: string) => {
    if (selection === 'manual') {
      // Clear selection for manual input
      updateCurrentItem({ productName: '', artist: undefined, style: undefined, sourceProductId: undefined, relatedProducts: undefined, image: null, imagePreview: null, isFromWish: false })
      return
    }

    // Check if it's a wish product (prefixed with 'wish_')
    if (selection.startsWith('wish_')) {
      const wishId = selection.replace('wish_', '')
      const wish = wishProducts.find(w => w.id === wishId)
      if (wish) {
        updateCurrentItem({
          productName: wish.productName,
          artist: undefined,
          style: undefined,
          sourceProductId: undefined,
          relatedProducts: undefined,
          imagePreview: `/images/original/${wish.imagePath}`,
          isFromWish: true
        })
      }
      return
    }

    // Check if it's from shop products
    const product = shopProducts.find(p => p.id === selection)
    if (product) {
      updateCurrentItem({
        productName: product.name,
        artist: product.artist,
        style: product.style,
        sourceProductId: product.id,
        relatedProducts: undefined,
        imagePreview: `/images/original/${product.imagePath}`,
        isFromWish: false
      })
    }
  }

  const handleImageSelect = (file: File) => {
    const preview = URL.createObjectURL(file)
    updateCurrentItem({ image: file, imagePreview: preview })
  }

  const isCurrentItemValid = () => {
    return (
      currentItem.productName.trim() &&
      (currentItem.image || currentItem.imagePreview) &&
      currentItem.specifications.length > 0
    )
  }

  const addNewItem = () => {
    if (!isCurrentItemValid()) return

    const newItem: PurchasedItemData = {
      draftId: crypto.randomUUID(),
      productName: '',
      image: null,
      imagePreview: null,
      specifications: [],
    }
    onChange([...items, newItem])
    setCurrentIndex(items.length)
    setLastCheckedName('')
  }

  const removeItem = (index: number) => {
    if (items.length <= 1) return
    const newItems = items.filter((_, i) => i !== index)
    onChange(newItems)
    if (currentIndex >= newItems.length) {
      setCurrentIndex(newItems.length - 1)
    }
  }

  const canProceed = items.every(
    (item) =>
      item.productName.trim() && (item.image || item.imagePreview) && item.specifications.length > 0
  )

  // Filter out products already used in other items
  const usedProductNames = new Set(
    items
      .filter((_, idx) => idx !== currentIndex)
      .map(item => item.productName.trim().toLowerCase())
  )
  const availableShopProducts = shopProducts.filter(
    product => !usedProductNames.has(product.name.trim().toLowerCase())
  )
  const availableWishProducts = wishProducts.filter(
    wish => !usedProductNames.has(wish.productName.trim().toLowerCase())
  )

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-bold">第二步：已购商品录入</h2>
        <span className="text-sm text-gray-500">
          共 {items.length} 件商品
        </span>
      </div>

      {/* Item tabs */}
      <div className="flex flex-wrap gap-2">
        {items.map((item, index) => (
          <button
            key={index}
            onClick={() => handleTabSwitch(index)}
            className={`px-3 py-1 rounded text-sm ${
              index === currentIndex
                ? 'bg-blue-500 text-white'
                : 'bg-gray-200 hover:bg-gray-300'
            }`}
          >
            商品 {index + 1}
            {item.productName && `: ${item.productName.slice(0, 10)}`}
          </button>
        ))}
      </div>

      {/* Current item form */}
      <div className="border rounded-lg p-4 bg-white">
        <div className="flex justify-between items-start mb-4">
          <h3 className="font-medium">商品 {currentIndex + 1}</h3>
          {items.length > 1 && (
            <button
              onClick={() => removeItem(currentIndex)}
              className="text-red-500 text-sm hover:text-red-700"
            >
              删除此商品
            </button>
          )}
        </div>

        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              选择商品
            </label>
            <select
              onChange={(e) => handleSelectProduct(e.target.value)}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              defaultValue="manual"
            >
              <option value="manual">手动输入商品名和图片</option>
              {availableWishProducts.length > 0 && (
                <optgroup label="心愿商品">
                  {availableWishProducts.map((wish) => (
                    <option key={`wish_${wish.id}`} value={`wish_${wish.id}`}>
                      {wish.productName}
                    </option>
                  ))}
                </optgroup>
              )}
              {availableShopProducts.length > 0 && (
                <optgroup label="同店铺商品">
                  {availableShopProducts.map((product) => (
                    <option key={product.id} value={product.id}>
                      {product.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              商品名 <span className="text-red-500">*</span>
            </label>
            <input
              type="text"
              value={currentItem.productName}
              onChange={(e) => updateCurrentItem({ productName: e.target.value })}
              onBlur={handleProductNameBlur}
              placeholder="请输入商品名称"
              className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <ArtistInput value={currentItem.artist} onChange={artist => updateCurrentItem({ artist })} />
          <StyleInput value={currentItem.style} onChange={style => updateCurrentItem({ style })} />
          <RelatedProductSelector key={currentIndex} draft shopName={shopName} productId={currentItem.sourceProductId}
            value={currentItem.relatedProducts} disabled={!currentItem.productName.trim()}
            onChange={relatedProducts => updateCurrentItem({ relatedProducts })} />

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              商品图片 <span className="text-red-500">*</span>
            </label>
            <ImageUploader
              onImageSelect={handleImageSelect}
              preview={currentItem.imagePreview}
              alwaysListenClipboard={true}
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              规格选择 <span className="text-red-500">*</span>
            </label>
            <SpecificationForm
              key={currentItem.draftId || currentIndex}
              specifications={currentItem.specifications}
              shopName={shopName}
              productName={currentItem.productName}
              fieldId={`purchased:${currentItem.draftId || currentIndex}`}
              draftItems={[...previousItems, ...items.filter((_, index) => index !== currentIndex)]}
              onChange={(specs) => updateCurrentItem({ specifications: specs })}
              showPurchasePrice={true}
            />
          </div>
        </div>
      </div>

      {/* Actions */}
      <div className="flex justify-between">
        <button
          onClick={onBack}
          className="px-6 py-2 border border-gray-300 rounded-lg hover:bg-gray-50"
        >
          上一步
        </button>

        <div className="flex gap-2">
          <button
            onClick={addNewItem}
            disabled={!isCurrentItemValid()}
            className={`px-6 py-2 rounded-lg ${
              isCurrentItemValid()
                ? 'bg-green-500 text-white hover:bg-green-600'
                : 'bg-gray-200 text-gray-400 cursor-not-allowed'
            }`}
          >
            继续添加新商品
          </button>

          <button
            onClick={onNext}
            disabled={!canProceed}
            className={`px-6 py-2 rounded-lg ${
              canProceed
                ? 'bg-blue-500 text-white hover:bg-blue-600'
                : 'bg-gray-200 text-gray-400 cursor-not-allowed'
            }`}
          >
            进入下一步
          </button>
        </div>
      </div>
    </div>
  )
}
