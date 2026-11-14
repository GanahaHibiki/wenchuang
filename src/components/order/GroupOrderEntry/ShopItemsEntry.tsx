import { useState, useEffect } from 'react'
import { shopApi, productApi, wishApi, type WishProduct } from '@/api/client'
import type { Shop, Product } from '@/types'
import type { PurchasedItemData } from '../OrderEntry/StepPurchased'
import RelatedProductSelector from '@/components/common/RelatedProductSelector'
import StyleInput from '@/components/common/StyleInput'
import ArtistInput from '@/components/common/ArtistInput'
import ImageUploader from '@/components/common/ImageUploader'
import SpecificationForm from '../OrderEntry/SpecificationForm'
import ShopInput from '@/components/common/ShopInput'

interface ShopItemsEntryProps {
  shopName: string
  items: PurchasedItemData[]
  onShopNameChange: (name: string) => void
  onItemsChange: (items: PurchasedItemData[]) => void
  allShopNames: string[]
}

export default function ShopItemsEntry({
  shopName,
  items,
  onShopNameChange,
  onItemsChange,
  allShopNames
}: ShopItemsEntryProps) {
  const [currentIndex, setCurrentIndex] = useState(0)
  const [shops, setShops] = useState<Shop[]>([])
  const [shopProducts, setShopProducts] = useState<Product[]>([])
  const [wishProducts, setWishProducts] = useState<WishProduct[]>([])
  const [lastCheckedShopName, setLastCheckedShopName] = useState('')
  const [lastCheckedProductName, setLastCheckedProductName] = useState('')

  // Reset currentIndex when items change from parent (e.g., switching shops)
  useEffect(() => {
    if (currentIndex >= items.length) {
      setCurrentIndex(Math.max(0, items.length - 1))
    }
  }, [items.length])

  const currentItem: PurchasedItemData = items[currentIndex] || {
    productName: '',
    image: null,
    imagePreview: null,
    specifications: [],
  }

  // Load shops
  useEffect(() => {
    loadShops()
  }, [])

  // Load shop products and wish products when shop name changes
  useEffect(() => {
    if (shopName.trim()) {
      loadProducts()
    }
  }, [shopName])

  const loadShops = async () => {
    try {
      const data = await shopApi.getAll()
      setShops(data)
    } catch (error) {
      console.error('Failed to load shops:', error)
    }
  }

  const loadProducts = async () => {
    if (!shopName) return

    try {
      const [products, wishes] = await Promise.all([
        productApi.search('shopName', shopName),
        wishApi.getByShop(shopName)
      ])
      setShopProducts(products)
      setWishProducts(wishes)
    } catch (error) {
      console.error('Failed to load products:', error)
    }
  }

  const handleShopNameBlur = () => {
    const trimmedName = shopName.trim()
    if (!trimmedName || trimmedName === lastCheckedShopName) return

    setLastCheckedShopName(trimmedName)

    // Check for duplicates in existing shops and other shops in current group order
    const existingShopNames = shops.map(s => s.name.trim().toLowerCase())
    const otherShopsInGroup = allShopNames
      .filter(name => name.trim().toLowerCase() !== trimmedName.toLowerCase())
      .map(name => name.trim().toLowerCase())

    const allExistingNames = [...existingShopNames, ...otherShopsInGroup]
    const duplicateCount = allExistingNames.filter(name => name === trimmedName.toLowerCase()).length

    if (duplicateCount > 0) {
      const userConfirmed = window.confirm(
        `店铺名"${trimmedName}"与之前录入的店铺重名。\n\n` +
        `是否为相同店铺？\n\n` +
        `- 点击"确定"：这是相同店铺\n` +
        `- 点击"取消"：这是不同店铺，将自动添加序号区分`
      )

      if (!userConfirmed) {
        // User says it's different shop, add sequence number
        const newName = `${trimmedName} (${duplicateCount + 1})`
        onShopNameChange(newName)
        setLastCheckedShopName(newName)
      }
    }
  }

  const handleProductNameBlur = () => {
    const trimmedName = currentItem.productName.trim()
    if (!trimmedName || trimmedName === lastCheckedProductName) return

    setLastCheckedProductName(trimmedName)

    const lowerName = trimmedName.toLowerCase()

    // Check for duplicates in:
    // 1. Shop products from other orders (same shop)
    // 2. Wish products (same shop)
    // 3. Current shop other items (excluding current item)
    const shopProductNames = shopProducts.map(p => p.name.trim().toLowerCase())
    const wishProductNames = wishProducts.map(p => p.productName.trim().toLowerCase())
    const currentShopNames = items
      .filter((_, idx) => idx !== currentIndex)
      .map(item => item.productName.trim().toLowerCase())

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
        updateCurrentItem({
          imagePreview: `/images/original/${matchingWish.imagePath}`,
          isFromWish: true
        })
      } else {
        const allNames = [...shopProductNames, ...wishProductNames, ...currentShopNames]
        const duplicateCount = allNames.filter(name => name === lowerName).length
        const newName = `${trimmedName} (${duplicateCount + 1})`
        updateCurrentItem({ productName: newName })
        setLastCheckedProductName(newName)
      }
      return
    }

    const allExistingNames = [...shopProductNames, ...currentShopNames]
    const duplicateCount = allExistingNames.filter(name => name === lowerName).length

    if (duplicateCount > 0) {
      const userConfirmed = window.confirm(
        `商品名"${trimmedName}"与之前录入的同店铺商品重名。\n\n` +
        `是否为相同商品？\n\n` +
        `- 点击"确定"：这是相同商品，将自动填充图片\n` +
        `- 点击"取消"：这是不同商品，将自动添加序号区分`
      )

      if (userConfirmed) {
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
        const newName = `${trimmedName} (${duplicateCount + 1})`
        updateCurrentItem({ productName: newName })
        setLastCheckedProductName(newName)
      }
    }
  }

  const handleSelectProduct = (selection: string) => {
    if (selection === 'manual') {
      updateCurrentItem({ productName: '', artist: undefined, style: undefined, sourceProductId: undefined, relatedProducts: undefined, image: null, imagePreview: null, isFromWish: false })
      setLastCheckedProductName('')
      return
    }

    // Check if it's a wish product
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
        setLastCheckedProductName('')
      }
      return
    }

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
      setLastCheckedProductName('')
    }
  }

  const updateCurrentItem = (updates: Partial<PurchasedItemData>) => {
    const newItems = [...items]
    newItems[currentIndex] = { ...currentItem, ...updates }
    onItemsChange(newItems)
  }

  const handleImageSelect = (file: File) => {
    const preview = URL.createObjectURL(file)
    updateCurrentItem({ image: file, imagePreview: preview })
  }

  const addNewItem = () => {
    const isValid = currentItem.productName.trim() &&
      (currentItem.image || currentItem.imagePreview) &&
      currentItem.specifications.length > 0

    if (!isValid) return

    const newItem: PurchasedItemData = {
      draftId: crypto.randomUUID(),
      productName: '',
      image: null,
      imagePreview: null,
      specifications: [],
    }
    onItemsChange([...items, newItem])
    setCurrentIndex(items.length)
    setLastCheckedProductName('')
  }

  const removeItem = (index: number) => {
    if (items.length <= 1) return
    const newItems = items.filter((_, i) => i !== index)
    onItemsChange(newItems)
    if (currentIndex >= newItems.length) {
      setCurrentIndex(newItems.length - 1)
    }
  }

  // Exclude shops already used in this group order (except current one)
  const excludeShops = allShopNames.filter(name => name !== shopName)

  return (
    <div className="space-y-4">
      {/* Shop name input with suggestions */}
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">
          店铺名称 <span className="text-red-500">*</span>
        </label>
        <ShopInput
          value={shopName}
          onChange={onShopNameChange}
          onBlur={handleShopNameBlur}
          excludeShops={excludeShops}
          placeholder="输入或选择店铺名"
          required
        />
      </div>

      {/* Item tabs */}
      <div className="flex flex-wrap gap-2">
        {items.map((item, index) => (
          <button
            key={index}
            onClick={() => setCurrentIndex(index)}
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
      <div className="border rounded-lg p-4">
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
          {/* Product selection */}
          {shopName && (shopProducts.length > 0 || wishProducts.length > 0) && (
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
                {wishProducts.length > 0 && (
                  <optgroup label="心愿商品">
                    {wishProducts.map((wish) => (
                      <option key={`wish_${wish.id}`} value={`wish_${wish.id}`}>
                        {wish.productName}
                      </option>
                    ))}
                  </optgroup>
                )}
                {shopProducts.length > 0 && (
                  <optgroup label="同店铺商品">
                    {shopProducts.map((product) => (
                      <option key={product.id} value={product.id}>
                        {product.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </div>
          )}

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
              key={currentItem.draftId || `${shopName}:${currentIndex}`}
              specifications={currentItem.specifications}
              shopName={shopName}
              productName={currentItem.productName}
              fieldId={`group:${currentItem.draftId || `${shopName}:${currentIndex}`}`}
              draftItems={items.filter((_, index) => index !== currentIndex)}
              onChange={(specs) => updateCurrentItem({ specifications: specs })}
              showPurchasePrice={true}
            />
          </div>
        </div>
      </div>

      {/* Add new item button */}
      <button
        onClick={addNewItem}
        disabled={!currentItem.productName.trim() || (!currentItem.image && !currentItem.imagePreview) || currentItem.specifications.length === 0}
        className={`w-full py-2 rounded-lg ${
          currentItem.productName.trim() && (currentItem.image || currentItem.imagePreview) && currentItem.specifications.length > 0
            ? 'bg-green-500 text-white hover:bg-green-600'
            : 'bg-gray-200 text-gray-400 cursor-not-allowed'
        }`}
      >
        添加新商品
      </button>
    </div>
  )
}
