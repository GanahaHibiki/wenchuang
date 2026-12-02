import fs from 'fs/promises'
import path from 'path'
import { fileURLToPath } from 'url'
import type { Database, Shop, Product, Order, WishItem, ProductSearchType, ProductStyle } from '../../src/types/index.js'
import { getProductStyle } from '../../src/types/index.js'
import { applyOrderArtists, buildProductAssociations, allRelatedProductIds, setArtist, setStyle } from './productAssociations.js'
import type { OrderArtistInput } from './productAssociations.js'
import { applyOrderRelations, buildRelationIndex, cleanProductLinks, relationMembers, setProductRelations, validateRelationSelection } from './productRelations.js'
import type { ProductReference } from './productRelations.js'
import { selectImagesForSnapshot } from './imageResolution.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DATA_DIR = path.join(__dirname, '../../data')
const DB_PATH = path.join(DATA_DIR, 'db.json')
const BACKUPS_DIR = path.join(DATA_DIR, 'backups')

const DEFAULT_DB: Database = {
  version: '1.0',
  lastModified: new Date().toISOString(),
  nextOrderSequence: 1,
  shops: [],
  products: [],
  orders: [],
}

async function ensureDirectories() {
  await fs.mkdir(DATA_DIR, { recursive: true })
  await fs.mkdir(BACKUPS_DIR, { recursive: true })
  await fs.mkdir(path.join(DATA_DIR, 'images', 'original'), { recursive: true })
  await fs.mkdir(path.join(DATA_DIR, 'images', 'thumbnails'), { recursive: true })
}

async function loadDatabase(): Promise<Database> {
  await ensureDirectories()

  try {
    const content = await fs.readFile(DB_PATH, 'utf-8')
    const db = JSON.parse(content)

    // Check if sequence numbers need reordering (if there are gaps or duplicates)
    if (db.orders && db.orders.length > 0) {
      const sequenceNumbers = db.orders.map((o: Order) => o.sequenceNumber).sort((a: number, b: number) => a - b)
      let needsReorder = false

      // Check for gaps or duplicates
      for (let i = 0; i < sequenceNumbers.length; i++) {
        if (sequenceNumbers[i] !== i + 1) {
          needsReorder = true
          break
        }
      }

      // Check for duplicates
      const uniqueSeqs = new Set(sequenceNumbers)
      if (uniqueSeqs.size !== sequenceNumbers.length) {
        needsReorder = true
      }

      // Reorder if necessary
      if (needsReorder) {
        db.orders.sort((a: Order, b: Order) => a.createdAt.localeCompare(b.createdAt))
        db.orders.forEach((order: Order, idx: number) => {
          order.sequenceNumber = idx + 1
        })
        // Save the corrected database
        await fs.writeFile(DB_PATH, JSON.stringify(db, null, 2), 'utf-8')
      }
    }

    return db
  } catch {
    // File doesn't exist, create default
    await saveDatabase(DEFAULT_DB)
    return DEFAULT_DB
  }
}

async function saveDatabase(db: Database): Promise<void> {
  await ensureDirectories()

  // Create backup before saving
  try {
    await fs.access(DB_PATH)
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
    const backupPath = path.join(BACKUPS_DIR, `db_${timestamp}.json`)
    await fs.copyFile(DB_PATH, backupPath)

    // Keep only last 10 backups
    const backups = await fs.readdir(BACKUPS_DIR)
    const sortedBackups = backups
      .filter((f) => f.startsWith('db_') && f.endsWith('.json'))
      .sort()
      .reverse()

    for (const backup of sortedBackups.slice(10)) {
      await fs.unlink(path.join(BACKUPS_DIR, backup))
    }
  } catch {
    // No existing file to backup
  }

  db.lastModified = new Date().toISOString()
  await fs.writeFile(DB_PATH, JSON.stringify(db, null, 2), 'utf-8')
}

// ==================== Shop Operations ====================

export async function getAllShops(): Promise<Shop[]> {
  const db = await loadDatabase()
  return db.shops
}

// Get shops that have orders (excluding wish-only shops)
export async function getOrderShops(): Promise<Shop[]> {
  const db = await loadDatabase()
  const wishItems = db.wishItems || []

  // Get all shop IDs that have orders
  const orderShopIds = new Set<string>()
  for (const order of db.orders) {
    if (order.shopId) {
      orderShopIds.add(order.shopId)
    }
    // For group orders, check items
    if (order.items) {
      for (const item of order.items) {
        if ((item as any).shopId) {
          orderShopIds.add((item as any).shopId)
        }
      }
    }
  }

  return db.shops.filter(shop => orderShopIds.has(shop.id))
}

// Get shops that only have wish items (no orders)
export async function getWishOnlyShops(): Promise<Shop[]> {
  const db = await loadDatabase()
  const wishItems = db.wishItems || []

  // Get all shop IDs that have orders
  const orderShopIds = new Set<string>()
  for (const order of db.orders) {
    if (order.shopId) {
      orderShopIds.add(order.shopId)
    }
    if (order.items) {
      for (const item of order.items) {
        if ((item as any).shopId) {
          orderShopIds.add((item as any).shopId)
        }
      }
    }
  }

  // Get shop IDs that have wish items
  const wishShopIds = new Set<string>()
  for (const wish of wishItems) {
    wishShopIds.add(wish.shopId)
  }

  // Return shops that have wish items but no orders
  return db.shops.filter(shop =>
    wishShopIds.has(shop.id) && !orderShopIds.has(shop.id)
  )
}

export async function getShopById(id: string): Promise<Shop | undefined> {
  const db = await loadDatabase()
  return db.shops.find((s) => s.id === id)
}

export async function createShop(shop: Shop): Promise<Shop> {
  const db = await loadDatabase()
  db.shops.push(shop)
  await saveDatabase(db)
  return shop
}

export async function findOrCreateShop(name: string, id?: string): Promise<Shop> {
  const db = await loadDatabase()

  // If id is provided, check if shop with this id exists
  if (id) {
    let shop = db.shops.find((s) => s.id === id)
    if (shop) {
      // Shop exists, update name if different
      if (shop.name !== name) {
        shop.name = name
        await saveDatabase(db)
      }
      return shop
    }
  }

  // Check if shop with this name exists
  let shop = db.shops.find((s) => s.name === name)

  if (!shop) {
    // Create new shop - use a valid UUID if id is not provided
    const { v4: uuidv4 } = await import('uuid')
    shop = { id: id || uuidv4(), name, createdAt: new Date().toISOString() }
    db.shops.push(shop)
    await saveDatabase(db)
  }

  return shop
}

export async function renameShop(
  shopId: string,
  newName: string
): Promise<{
  success: boolean
  oldName: string
  renamedProducts: number
  renamedWishItems: number
  renamedImages: number
}> {
  const { renameImageFile, buildImagePath } = await import('./imageService.js')
  const db = await loadDatabase()

  const shop = db.shops.find(s => s.id === shopId)
  if (!shop) {
    return { success: false, oldName: '', renamedProducts: 0, renamedWishItems: 0, renamedImages: 0 }
  }

  const oldName = shop.name
  if (oldName === newName) {
    return { success: true, oldName, renamedProducts: 0, renamedWishItems: 0, renamedImages: 0 }
  }

  const sanitizedOldName = oldName.replace(/[/\\?%*:|"<>\s]/g, '_')
  const sanitizedNewName = newName.replace(/[/\\?%*:|"<>\s]/g, '_')

  let renamedProducts = 0
  let renamedWishItems = 0
  let renamedImages = 0

  // Find all productIds associated with this shop (from orders)
  const shopProductIds = new Set<string>()
  for (const order of db.orders) {
    if (order.orderType === 'group') {
      for (const item of order.items) {
        if (item.shopId === shopId) {
          shopProductIds.add(item.productId)
        }
      }
    } else if (order.shopId === shopId) {
      for (const item of order.items) {
        shopProductIds.add(item.productId)
      }
    }
  }

  // Update products and rename images
  for (const product of db.products) {
    if (!shopProductIds.has(product.id)) continue

    const oldImagePath = product.imagePath
    if (!oldImagePath.startsWith(sanitizedOldName + '_')) continue

    // Build new image path
    const ext = path.extname(oldImagePath)
    const newImagePath = buildImagePath(newName, product.name, ext)
    const newThumbnailPath = newImagePath.replace(/\.(jpg|jpeg|png|gif|webp)$/i, '_thumb.jpg')

    // Rename image files
    const renamed = await renameImageFile(oldImagePath, newImagePath)
    if (renamed) {
      renamedImages++
    }

    // Update product record
    product.imagePath = newImagePath
    product.thumbnailPath = newThumbnailPath
    renamedProducts++
  }

  // Update wish items
  for (const wishItem of db.wishItems || []) {
    if (wishItem.shopId !== shopId) continue

    const oldImagePath = wishItem.imagePath
    // Wish items may have different prefix patterns
    if (!oldImagePath.includes(sanitizedOldName)) continue

    // Build new image path for wish item
    const ext = path.extname(oldImagePath)
    const newImagePath = buildImagePath(`心愿_${newName}`, wishItem.productName, ext)
    const newThumbnailPath = newImagePath.replace(/\.(jpg|jpeg|png|gif|webp)$/i, '_thumb.jpg')

    // Rename image files
    const renamed = await renameImageFile(oldImagePath, newImagePath)
    if (renamed) {
      renamedImages++
    }

    // Update wish item record
    wishItem.imagePath = newImagePath
    wishItem.thumbnailPath = newThumbnailPath
    renamedWishItems++
  }

  // Update shop name
  shop.name = newName

  await saveDatabase(db)

  return { success: true, oldName, renamedProducts, renamedWishItems, renamedImages }
}

// ==================== Product Operations ====================

export async function getAllProducts(): Promise<Product[]> {
  const db = await loadDatabase()
  return db.products
}

export async function getProductById(id: string): Promise<Product | undefined> {
  const db = await loadDatabase()
  return db.products.find((p) => p.id === id)
}

export async function createProduct(product: Product): Promise<Product> {
  const db = await loadDatabase()
  db.products.push(product)
  await saveDatabase(db)
  return product
}

export async function findOrCreateProduct(
  name: string,
  id: string,
  imagePath: string,
  thumbnailPath: string
): Promise<Product> {
  const db = await loadDatabase()

  // Always create a new product for each upload
  const product: Product = {
    id,
    name,
    imagePath,
    thumbnailPath,
    createdAt: new Date().toISOString(),
  }

  db.products.push(product)
  await saveDatabase(db)
  return product
}

export async function updateProduct(
  id: string,
  updates: { name?: string; imagePath?: string; thumbnailPath?: string }
): Promise<Product | null> {
  const db = await loadDatabase()
  const index = db.products.findIndex((p) => p.id === id)

  if (index === -1) return null

  if (updates.name !== undefined) {
    db.products[index].name = updates.name
  }
  if (updates.imagePath !== undefined) {
    db.products[index].imagePath = updates.imagePath
  }
  if (updates.thumbnailPath !== undefined) {
    db.products[index].thumbnailPath = updates.thumbnailPath
  }

  await saveDatabase(db)
  return db.products[index]
}

export async function updateProductsByNameAndImage(
  productName: string,
  oldImagePrefix: string,
  newImagePath: string,
  newThumbnailPath: string
): Promise<string[]> {
  const db = await loadDatabase()
  const updatedIds: string[] = []

  for (let i = 0; i < db.products.length; i++) {
    const product = db.products[i]
    if (
      product.name === productName &&
      product.imagePath.startsWith(oldImagePrefix)
    ) {
      db.products[i].imagePath = newImagePath
      db.products[i].thumbnailPath = newThumbnailPath
      updatedIds.push(product.id)
    }
  }

  if (updatedIds.length > 0) {
    await saveDatabase(db)
  }

  return updatedIds
}

export async function updateProductNameById(
  productId: string,
  newName: string
): Promise<Product | null> {
  const db = await loadDatabase()
  const index = db.products.findIndex((p) => p.id === productId)

  if (index === -1) return null

  db.products[index].name = newName
  await saveDatabase(db)
  return db.products[index]
}

export async function updateProductArtist(id: string, artist: string): Promise<Product | null> {
  const db = await loadDatabase()
  const index = buildProductAssociations(db)
  const product = index.products.get(id)
  if (!product) return null

  for (const relatedId of allRelatedProductIds(index, db, id)) {
    const relatedProduct = index.products.get(relatedId)
    if (relatedProduct) setArtist(relatedProduct, artist)
  }
  await saveDatabase(db)
  return product
}

export async function updateProductStyle(id: string, style: ProductStyle | ''): Promise<Product | null> {
  const db = await loadDatabase()
  const index = buildProductAssociations(db)
  const product = index.products.get(id)
  if (!product) return null

  for (const relatedId of allRelatedProductIds(index, db, id)) {
    const relatedProduct = index.products.get(relatedId)
    if (relatedProduct) setStyle(relatedProduct, style)
  }
  await saveDatabase(db)
  return product
}

export async function updateProductRelations(id: string, productIds: unknown): Promise<ProductReference[] | null> {
  const db = await loadDatabase()
  const index = buildRelationIndex(db)
  if (!index.associations.products.has(id)) return null
  const source = index.byId.get(id)
  const error = validateRelationSelection(index, productIds, source?.reference || {})
  if (error) throw Object.assign(new Error(error), { status: 400 })
  const targets = setProductRelations(db, id, productIds as string[])
  await saveDatabase(db)
  return targets
}

export interface ProductWithShop extends Product {
  shopName: string
  linkedProducts?: ProductReference[]
}

export async function searchProducts(
  type: ProductSearchType,
  keyword: string,
  exact = false,
  style?: ProductStyle,
  groupRelated = false,
  missingArtist = false
): Promise<ProductWithShop[]> {
  const db = await loadDatabase()
  const lowerKeyword = keyword.toLowerCase().trim()
  const matches = (name: string) => exact
    ? name.toLowerCase().trim() === lowerKeyword
    : name.toLowerCase().includes(lowerKeyword)

  const associations = buildProductAssociations(db)
  const productShopMap = associations.searchShopNames

  let matchingProducts: Product[] = []

  if (!lowerKeyword) {
    // Return all products that appear in any order items (purchased, gift, or smallGift)
    const usedProductIds = new Set<string>()
    for (const order of db.orders) {
      for (const item of order.items) {
        usedProductIds.add(item.productId)
      }
    }
    matchingProducts = db.products.filter((p) => usedProductIds.has(p.id))
  } else if (type === 'productName') {
    // Filter products that are used in orders and match name
    const usedProductIds = new Set<string>()
    for (const order of db.orders) {
      for (const item of order.items) {
        usedProductIds.add(item.productId)
      }
    }
    matchingProducts = db.products.filter(
      (p) =>
        usedProductIds.has(p.id) &&
        matches(p.name)
    )
  } else if (type === 'artist') {
    matchingProducts = db.products.filter(p =>
      productShopMap.has(p.id) && matches(p.artist || '')
    )
  } else {
    // Search by shop name
    const matchingShops = db.shops.filter((s) => matches(s.name))
    const shopIds = new Set(matchingShops.map((s) => s.id))

    const productIds = new Set<string>()

    for (const order of db.orders) {
      // For regular orders, check order.shopId
      // For group orders, check item.shopId
      if (order.orderType === 'group') {
        // Check items in group orders
        for (const item of order.items) {
          if (item.shopId && shopIds.has(item.shopId)) {
            productIds.add(item.productId)
          }
        }
      } else {
        // Check regular orders
        if (shopIds.has(order.shopId)) {
          for (const item of order.items) {
            productIds.add(item.productId)
          }
        }
      }
    }

    matchingProducts = db.products.filter((p) => productIds.has(p.id))
  }

  // Apply style as an AND condition before the existing dedup/sort pipeline.
  // Unclassified products are not the enum value '其他'.
  if (style !== undefined) matchingProducts = matchingProducts.filter(p => getProductStyle(p.style) === style)
  if (missingArtist) matchingProducts = matchingProducts.filter(p => typeof p.artist !== 'string' || !p.artist.trim())

  // Add shopName to each product
  const productsWithShop = matchingProducts
    .map(p => ({
      ...p,
      shopName: productShopMap.get(p.id) || '未知店铺'
    }))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt)) // Sort by oldest first for deduplication

  // Deduplicate by shop+name combination, keeping the oldest one
  const seenKeys = new Set<string>()
  const deduplicated: ProductWithShop[] = []
  for (const p of productsWithShop) {
    const key = `${p.shopName.toLowerCase()}|${p.name.toLowerCase()}`
    if (!seenKeys.has(key)) {
      seenKeys.add(key)
      deduplicated.push(p)
    }
  }

  // Sort by creation date, most recent first
  const sorted = deduplicated.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  if (!groupRelated || !db.productLinks?.length) return sorted

  const relations = buildRelationIndex(db, associations)
  const selectImage = selectImagesForSnapshot(path.join(DATA_DIR, 'images', 'original'))
  const seenGroups = new Set<Set<string>>()
  const grouped: Promise<ProductWithShop>[] = []
  // Every row here has passed ALL filters before grouping. Never combine a
  // keyword match on one member with a style match on another member.
  for (const product of sorted) {
    const source = relations.byId.get(product.id)
    const group = source && relations.groupByKey.get(source.key)
    if (!group) {
      grouped.push(Promise.resolve(product))
      continue
    }
    if (seenGroups.has(group)) continue
    seenGroups.add(group)
    const members = relationMembers(relations, product.id)
    const linkedProducts = members.map(member => member.reference)
    const images = members.flatMap(member => [...member.ids].map(id => associations.products.get(id)!))
    grouped.push(selectImage(images).then(image => ({
      ...associations.products.get(linkedProducts[0].id)!,
      name: linkedProducts.map(member => member.name).join('/'),
      shopName: linkedProducts.map(member => member.shopName).join('/'),
      ...(image ? { imagePath: image.imagePath, thumbnailPath: image.thumbnailPath } : {}),
      linkedProducts,
    })))
  }
  return Promise.all(grouped)
}

// ==================== Order Operations ====================

export async function getAllOrders(
  sortBy?: 'totalAmount' | 'giftTotal' | 'giftRatio',
  order?: 'asc' | 'desc',
  snapshot?: Database
): Promise<Order[]> {
  const db = snapshot ?? await loadDatabase()
  let orders = [...db.orders]

  // Migrate old orders that don't have giftTotal field
  orders = orders.map(o => {
    const migrated: any = { ...o }

    // Add giftTotal if missing
    if (migrated.giftTotal === undefined) {
      migrated.giftTotal = 0
    }

    // Add orderType if missing (default to 'shop')
    if (!migrated.orderType) {
      migrated.orderType = 'shop'
    }

    return migrated
  })

  if (sortBy) {
    orders.sort((a, b) => {
      const aVal = a[sortBy]
      const bVal = b[sortBy]
      return order === 'desc' ? bVal - aVal : aVal - bVal
    })
  } else {
    // Default: sort by orderTime if available, then by sequence number
    orders.sort((a, b) => {
      // Orders with orderTime come first, sorted chronologically
      const aHasTime = !!a.orderTime
      const bHasTime = !!b.orderTime

      if (aHasTime && bHasTime) {
        // Both have orderTime, sort chronologically
        return new Date(a.orderTime).getTime() - new Date(b.orderTime).getTime()
      } else if (aHasTime) {
        // a has time, b doesn't - a comes first
        return -1
      } else if (bHasTime) {
        // b has time, a doesn't - b comes first
        return 1
      } else {
        // Neither has time, sort by sequence number (original entry order)
        return a.sequenceNumber - b.sequenceNumber
      }
    })
  }

  return orders
}

export async function getOrderById(id: string, snapshot?: Database): Promise<Order | undefined> {
  const db = snapshot ?? await loadDatabase()
  const order = db.orders.find((o) => o.id === id)

  // Migrate old orders to new schema
  if (order) {
    const migrated: any = { ...order }

    if (migrated.giftTotal === undefined) {
      migrated.giftTotal = 0
    }

    if (!migrated.orderType) {
      migrated.orderType = 'shop'
    }

    return migrated
  }

  return order
}

export async function createOrder(
  order: Omit<Order, 'sequenceNumber'>,
  artists: OrderArtistInput[] = []
): Promise<Order> {
  const db = await loadDatabase()

  const newOrder: Order = {
    ...order,
    sequenceNumber: db.nextOrderSequence,
  }

  db.nextOrderSequence++
  applyOrderRelations(db, newOrder, artists)
  applyOrderArtists(db, newOrder, artists)
  db.orders.push(newOrder)
  cleanProductLinks(db)
  await saveDatabase(db)

  return newOrder
}

export async function updateOrder(
  id: string,
  updates: Partial<Order>,
  artists: OrderArtistInput[] = []
): Promise<Order | null> {
  const db = await loadDatabase()
  const index = db.orders.findIndex((o) => o.id === id)

  if (index === -1) return null

  const updatedOrder = { ...db.orders[index], ...updates }
  applyOrderRelations(db, updatedOrder, artists)
  applyOrderArtists(db, updatedOrder, artists)
  db.orders[index] = updatedOrder
  cleanProductLinks(db)
  await saveDatabase(db)

  return db.orders[index]
}

export interface DeleteOrderResult {
  success: boolean
  deletedProducts: Array<{ id: string; imagePath: string }>
}

export async function deleteOrder(id: string): Promise<DeleteOrderResult> {
  const db = await loadDatabase()
  const index = db.orders.findIndex((o) => o.id === id)

  if (index === -1) return { success: false, deletedProducts: [] }

  // Expand historical IDs before removing the source order, so its logical
  // product remains linked if another same-shop/name record survives.
  cleanProductLinks(db)

  // Remove the order
  db.orders.splice(index, 1)

  // Reorder sequence numbers based on creation time
  // Sort by createdAt to maintain chronological order
  db.orders.sort((a, b) => a.createdAt.localeCompare(b.createdAt))

  // Reassign sequence numbers sequentially
  db.orders.forEach((order, idx) => {
    order.sequenceNumber = idx + 1
  })

  // Clean up orphaned shops and products
  // Find all shop IDs and product IDs still referenced by remaining orders
  const usedShopIds = new Set<string>()
  const usedProductIds = new Set<string>()

  for (const order of db.orders) {
    // Add main shop ID
    if (order.shopId) {
      usedShopIds.add(order.shopId)
    }
    // Add group order shop IDs
    if (order.shopIds) {
      order.shopIds.forEach(shopId => {
        if (shopId) usedShopIds.add(shopId)
      })
    }
    // Add product IDs from items
    order.items.forEach(item => {
      if (item.productId) {
        usedProductIds.add(item.productId)
      }
    })
  }

  // Also check wish items for used shops (don't delete shops used by wish items)
  if (db.wishItems) {
    for (const wish of db.wishItems) {
      if (wish.shopId) {
        usedShopIds.add(wish.shopId)
      }
    }
  }

  // Remove orphaned shops (except the special "拼单" shop)
  db.shops = db.shops.filter(shop =>
    shop.name === '拼单' || usedShopIds.has(shop.id)
  )

  // Find orphaned products and collect their image paths before removing
  const deletedProducts: Array<{ id: string; imagePath: string }> = []
  const orphanedProducts = db.products.filter(product =>
    !usedProductIds.has(product.id)
  )
  for (const product of orphanedProducts) {
    deletedProducts.push({ id: product.id, imagePath: product.imagePath })
  }

  // Remove orphaned products
  db.products = db.products.filter(product =>
    usedProductIds.has(product.id)
  )
  cleanProductLinks(db)

  await saveDatabase(db)

  return { success: true, deletedProducts }
}

// ==================== Wish Operations ====================

interface WishItemWithProduct {
  id: string
  shopId: string
  productId: string
  productName: string
  imagePath: string
  thumbnailPath: string
  createdAt: string
}

export async function getAllWishItems(): Promise<WishItemWithProduct[]> {
  const db = await loadDatabase()
  return db.wishItems || []
}

export async function createWishItem(item: WishItemWithProduct): Promise<WishItemWithProduct> {
  const db = await loadDatabase()
  if (!db.wishItems) {
    db.wishItems = []
  }
  db.wishItems.push(item)
  await saveDatabase(db)
  return item
}

export async function getWishItemById(id: string): Promise<WishItemWithProduct | null> {
  const db = await loadDatabase()
  if (!db.wishItems) return null
  return db.wishItems.find((w: WishItemWithProduct) => w.id === id) || null
}

export async function getWishItemByShopAndProduct(
  shopName: string,
  productName: string
): Promise<WishItemWithProduct | null> {
  const db = await loadDatabase()
  if (!db.wishItems) return null

  const shop = db.shops.find((s) => s.name.toLowerCase() === shopName.toLowerCase())
  if (!shop) return null

  return db.wishItems.find(
    (w: WishItemWithProduct) =>
      w.shopId === shop.id &&
      w.productName.toLowerCase() === productName.toLowerCase()
  ) || null
}

export async function deleteWishItem(id: string): Promise<boolean> {
  const db = await loadDatabase()
  if (!db.wishItems) return false

  const index = db.wishItems.findIndex((w: WishItemWithProduct) => w.id === id)
  if (index === -1) return false

  db.wishItems.splice(index, 1)
  await saveDatabase(db)
  return true
}

export async function updateWishItem(
  id: string,
  updates: { productName?: string; shopId?: string }
): Promise<(WishItemWithProduct & { shopName: string }) | null> {
  const db = await loadDatabase()
  if (!db.wishItems) return null

  const index = db.wishItems.findIndex((w: WishItemWithProduct) => w.id === id)
  if (index === -1) return null

  if (updates.productName !== undefined) {
    db.wishItems[index].productName = updates.productName
  }
  if (updates.shopId !== undefined) {
    db.wishItems[index].shopId = updates.shopId
  }

  await saveDatabase(db)

  const item = db.wishItems[index]
  const shop = db.shops.find((s) => s.id === item.shopId)
  return {
    ...item,
    shopName: shop?.name || '未知店铺',
  }
}

export async function searchWishProducts(
  type: 'productName' | 'shopName',
  keyword: string
): Promise<Array<WishItemWithProduct & { shopName: string }>> {
  const db = await loadDatabase()
  const wishItems = db.wishItems || []
  const lowerKeyword = keyword.toLowerCase().trim()

  let matchingItems = wishItems

  if (lowerKeyword) {
    if (type === 'productName') {
      matchingItems = wishItems.filter((w: WishItemWithProduct) =>
        w.productName.toLowerCase().includes(lowerKeyword)
      )
    } else {
      // Search by shop name
      const matchingShops = db.shops.filter((s) =>
        s.name.toLowerCase().includes(lowerKeyword)
      )
      const shopIds = new Set(matchingShops.map((s) => s.id))
      matchingItems = wishItems.filter((w: WishItemWithProduct) => shopIds.has(w.shopId))
    }
  }

  // Add shop name to each item
  return matchingItems.map((w: WishItemWithProduct) => {
    const shop = db.shops.find((s) => s.id === w.shopId)
    return {
      ...w,
      shopName: shop?.name || '未知店铺',
    }
  }).sort((a: WishItemWithProduct, b: WishItemWithProduct) =>
    b.createdAt.localeCompare(a.createdAt)
  )
}

export async function getWishProductsByShop(shopId: string): Promise<WishItemWithProduct[]> {
  const db = await loadDatabase()
  const wishItems = db.wishItems || []
  return wishItems.filter((w: WishItemWithProduct) => w.shopId === shopId)
}

export async function getWishProductsByShopName(
  shopName: string
): Promise<Array<WishItemWithProduct & { shopName: string }>> {
  const db = await loadDatabase()
  const wishItems = db.wishItems || []

  // Find shop by name
  const shop = db.shops.find((s) => s.name.toLowerCase() === shopName.toLowerCase())
  if (!shop) return []

  const matchingItems = wishItems.filter((w: WishItemWithProduct) => w.shopId === shop.id)

  return matchingItems.map((w: WishItemWithProduct) => ({
    ...w,
    shopName: shop.name,
  })).sort((a: WishItemWithProduct, b: WishItemWithProduct) =>
    b.createdAt.localeCompare(a.createdAt)
  )
}

export async function deleteWishItemByProductName(
  shopName: string,
  productName: string
): Promise<boolean> {
  const db = await loadDatabase()
  if (!db.wishItems) return false

  // Find shop by name
  const shop = db.shops.find((s) => s.name.toLowerCase() === shopName.toLowerCase())
  if (!shop) return false

  const index = db.wishItems.findIndex(
    (w: WishItemWithProduct) =>
      w.shopId === shop.id &&
      w.productName.toLowerCase() === productName.toLowerCase()
  )

  if (index === -1) return false

  db.wishItems.splice(index, 1)
  await saveDatabase(db)
  return true
}

export { loadDatabase, DATA_DIR }
