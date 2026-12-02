import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { INITIAL_CATALOG, LEGACY_SEED_IDS } from '../data/catalogSeed';
import { ADMIN_EMAIL, OperationType, db, handleFirestoreError } from '../lib/firebase';
import {
  MAX_DESCRIPTION_LEN,
  MAX_MATERIAL_LEN,
  MAX_NOTE_LEN,
  MAX_PRODUCT_NAME_LEN,
  SHOE_SIZE_MAP,
  VALID_ID_REGEX,
  VALID_SKU_REGEX,
  compareProductsByDisplayOrder,
} from '../types/store';
import type {
  CartItem,
  GarmentSize,
  InventoryMovement,
  MovementReason,
  Order,
  OrderItem,
  OrderStatus,
  PaymentResult,
  Product,
  ProductCategory,
  ShippingDetails,
} from '../types/store';

function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

function toTimestampMillis(val: unknown): number {
  if (val && typeof val === 'object' && 'toMillis' in val && typeof (val as { toMillis: () => number }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  return 0;
}

export async function checkIsAdmin(user: User | null): Promise<boolean> {
  if (!user || !user.emailVerified) return false;
  if (user.email === ADMIN_EMAIL) return true;
  try {
    const snap = await getDoc(doc(db, 'admins', user.uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export function subscribeProducts(
  isBootstrappedAdmin: boolean,
  onData: (products: Product[]) => void,
  onError: (err: Error) => void,
): () => void {
  const path = 'products';
  const q = isBootstrappedAdmin
    ? query(collection(db, path))
    : query(collection(db, path), where('active', '==', true));

  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((d) => d.data() as Product);
      items.sort(compareProductsByDisplayOrder);
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (e) {
        onError(e instanceof Error ? e : new Error(String(e)));
      }
    },
  );
}

export async function seedInitialCatalogIfEmpty(user: User): Promise<boolean> {
  const path = 'products';
  try {
    const batch = writeBatch(db);
    let hasWrites = false;

    for (const legacyId of LEGACY_SEED_IDS) {
      const legacySnap = await getDoc(doc(db, path, legacyId));
      if (legacySnap.exists()) {
        batch.delete(doc(db, path, legacyId));
        hasWrites = true;
      }
    }

    for (const item of INITIAL_CATALOG) {
      const productRef = doc(db, path, item.id);
      const existingSnap = await getDoc(productRef);
      if (!existingSnap.exists()) {
        batch.set(productRef, {
          ...item,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        const movId = makeId('mov');
        const movRef = doc(db, 'inventoryMovements', movId);
        batch.set(movRef, {
          id: movId,
          productId: item.id,
          sku: item.sku,
          productName: item.name,
          size: 'ALL',
          delta: item.totalStock,
          reason: 'initial',
          note: 'Hager Selam catalog inventory allocation',
          actorId: user.uid,
          actorEmail: user.email || ADMIN_EMAIL,
          createdAt: serverTimestamp(),
        });
        hasWrites = true;
      }
    }

    if (!hasWrites) return false;
    await batch.commit();
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export interface CreateProductInput {
  sku: string;
  name: string;
  category: ProductCategory;
  description: string;
  material: string;
  priceCents: number;
  imageUrl: string;
  reorderThreshold: number;
  stockXS: number;
  stockS: number;
  stockM: number;
  stockL: number;
  stockXL: number;
}

export async function createProduct(input: CreateProductInput, user: User): Promise<string> {
  const cleanSku = input.sku.trim().toUpperCase();
  if (!VALID_SKU_REGEX.test(cleanSku)) {
    throw new Error('SKU must be 3–32 uppercase alphanumeric characters or hyphens.');
  }
  const cleanName = input.name.trim().slice(0, MAX_PRODUCT_NAME_LEN);
  if (cleanName.length < 2) {
    throw new Error('Garment name must be at least 2 characters.');
  }
  const cleanDesc = input.description.trim().slice(0, MAX_DESCRIPTION_LEN);
  if (cleanDesc.length < 5) {
    throw new Error('Description must be at least 5 characters.');
  }
  const cleanMat = input.material.trim().slice(0, MAX_MATERIAL_LEN);
  if (cleanMat.length < 2) {
    throw new Error('Material details are required.');
  }

  const productId = cleanSku.toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  if (!VALID_ID_REGEX.test(productId)) {
    throw new Error('Generated product ID is invalid.');
  }

  const stockXS = Math.max(0, Math.floor(input.stockXS));
  const stockS = Math.max(0, Math.floor(input.stockS));
  const stockM = Math.max(0, Math.floor(input.stockM));
  const stockL = Math.max(0, Math.floor(input.stockL));
  const stockXL = Math.max(0, Math.floor(input.stockXL));
  const totalStock = stockXS + stockS + stockM + stockL + stockXL;

  const path = `products/${productId}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'products', productId), {
      id: productId,
      sku: cleanSku,
      name: cleanName,
      category: input.category,
      description: cleanDesc,
      material: cleanMat,
      priceCents: Math.max(100, Math.round(input.priceCents)),
      imageUrl: input.imageUrl.trim().slice(0, 300),
      reorderThreshold: Math.max(0, Math.floor(input.reorderThreshold)),
      stockXS,
      stockS,
      stockM,
      stockL,
      stockXL,
      totalStock,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (totalStock > 0) {
      const movId = makeId('mov');
      batch.set(doc(db, 'inventoryMovements', movId), {
        id: movId,
        productId,
        sku: cleanSku,
        productName: cleanName,
        size: 'ALL',
        delta: totalStock,
        reason: 'initial',
        note: 'New garment SKU added to atelier catalog',
        actorId: user.uid,
        actorEmail: user.email || ADMIN_EMAIL,
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();
    return productId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function adjustProductStock(
  productId: string,
  size: GarmentSize,
  delta: number,
  reason: MovementReason,
  note: string,
  user: User,
): Promise<void> {
  if (!Number.isInteger(delta) || delta === 0 || delta < -1000 || delta > 1000) {
    throw new Error('Stock adjustment must be a non-zero integer between -1000 and 1000.');
  }
  const cleanNote = (note.trim() || `${reason} for size ${size}`).slice(0, MAX_NOTE_LEN);
  if (cleanNote.length < 2) {
    throw new Error('Adjustment note must be at least 2 characters.');
  }

  const path = `products/${productId}`;
  try {
    await runTransaction(db, async (tx) => {
      const productRef = doc(db, 'products', productId);
      const snap = await tx.get(productRef);
      if (!snap.exists()) {
        throw new Error('Garment not found in inventory.');
      }
      const data = snap.data() as Product;
      const sizeKey = `stock${size}` as 'stockXS' | 'stockS' | 'stockM' | 'stockL' | 'stockXL';
      const currentSizeStock = data[sizeKey];
      const nextSizeStock = currentSizeStock + delta;

      if (nextSizeStock < 0) {
        throw new Error(`Cannot reduce ${data.name} (${size}) below 0 units.`);
      }

      const nextStocks = {
        stockXS: data.stockXS,
        stockS: data.stockS,
        stockM: data.stockM,
        stockL: data.stockL,
        stockXL: data.stockXL,
        [sizeKey]: nextSizeStock,
      };
      const totalStock =
        nextStocks.stockXS +
        nextStocks.stockS +
        nextStocks.stockM +
        nextStocks.stockL +
        nextStocks.stockXL;

      tx.update(productRef, {
        ...nextStocks,
        totalStock,
        updatedAt: serverTimestamp(),
      });

      const movId = makeId('mov');
      tx.set(doc(db, 'inventoryMovements', movId), {
        id: movId,
        productId: data.id,
        sku: data.sku,
        productName: data.name,
        size,
        delta,
        reason,
        note: cleanNote,
        actorId: user.uid,
        actorEmail: user.email || ADMIN_EMAIL,
        createdAt: serverTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof Error && (error.message.includes('below 0') || error.message.includes('not found'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateProductDetails(
  productId: string,
  updates: Partial<Pick<Product, 'priceCents' | 'reorderThreshold' | 'active' | 'name' | 'description' | 'material'>>,
): Promise<void> {
  const path = `products/${productId}`;
  try {
    const sanitized: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (typeof updates.priceCents === 'number') {
      sanitized.priceCents = Math.max(100, Math.round(updates.priceCents));
    }
    if (typeof updates.reorderThreshold === 'number') {
      sanitized.reorderThreshold = Math.max(0, Math.floor(updates.reorderThreshold));
    }
    if (typeof updates.active === 'boolean') {
      sanitized.active = updates.active;
    }
    if (typeof updates.name === 'string') {
      sanitized.name = updates.name.trim().slice(0, MAX_PRODUCT_NAME_LEN);
    }
    if (typeof updates.description === 'string') {
      sanitized.description = updates.description.trim().slice(0, MAX_DESCRIPTION_LEN);
    }
    if (typeof updates.material === 'string') {
      sanitized.material = updates.material.trim().slice(0, MAX_MATERIAL_LEN);
    }

    await updateDoc(doc(db, 'products', productId), sanitized);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteProduct(productId: string): Promise<void> {
  const path = `products/${productId}`;
  try {
    await deleteDoc(doc(db, 'products', productId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function checkoutAndCreateOrder(
  cart: CartItem[],
  shipping: ShippingDetails,
  payment: PaymentResult,
  user: User,
): Promise<string> {
  const orderId = makeId('ord');
  const orderPath = `orders/${orderId}`;

  const groupedByProduct = new Map<string, CartItem[]>();
  for (const line of payment.verifiedLines) {
    const existing = groupedByProduct.get(line.productId) || [];
    const matchingCartItem = cart.find(
      (c) => c.productId === line.productId && c.size === line.size,
    );
    existing.push({
      productId: line.productId,
      sku: line.sku,
      name: line.name,
      category: matchingCartItem?.category || 'Outerwear',
      priceCents: line.unitPriceCents,
      imageUrl: matchingCartItem?.imageUrl || '',
      size: line.size,
      quantity: line.quantity,
    });
    groupedByProduct.set(line.productId, existing);
  }

  try {
    await runTransaction(db, async (tx) => {
      // Phase 1: Read all product documents first
      const productSnapshots = new Map<string, Product>();
      for (const productId of groupedByProduct.keys()) {
        const snap = await tx.get(doc(db, 'products', productId));
        if (!snap.exists()) {
          throw new Error(`Garment ${productId} is no longer in catalog.`);
        }
        productSnapshots.set(productId, snap.data() as Product);
      }

      // Phase 2: Validate stock and compute updates
      const productUpdates: Array<{
        productId: string;
        nextStocks: {
          stockXS: number;
          stockS: number;
          stockM: number;
          stockL: number;
          stockXL: number;
          totalStock: number;
        };
      }> = [];

      for (const [productId, lines] of groupedByProduct.entries()) {
        const current = productSnapshots.get(productId)!;
        const nextStocks = {
          stockXS: current.stockXS,
          stockS: current.stockS,
          stockM: current.stockM,
          stockL: current.stockL,
          stockXL: current.stockXL,
        };

        for (const line of lines) {
          const sizeKey = `stock${line.size}` as 'stockXS' | 'stockS' | 'stockM' | 'stockL' | 'stockXL';
          if (nextStocks[sizeKey] < line.quantity) {
            throw new Error(
              `Insufficient stock for ${current.name} (Size ${line.size}). Available: ${nextStocks[sizeKey]}.`,
            );
          }
          nextStocks[sizeKey] -= line.quantity;
        }

        const totalStock =
          nextStocks.stockXS +
          nextStocks.stockS +
          nextStocks.stockM +
          nextStocks.stockL +
          nextStocks.stockXL;

        productUpdates.push({
          productId,
          nextStocks: { ...nextStocks, totalStock },
        });
      }

      // Phase 3: Execute all atomic writes
      const totalItems = payment.verifiedLines.reduce((acc, l) => acc + l.quantity, 0);
      const summary = payment.verifiedLines
        .map((l) => {
          const displaySize = l.sku.startsWith('HS-FTW-') ? SHOE_SIZE_MAP[l.size] : l.size;
          return `${l.name} (${displaySize} × ${l.quantity})`;
        })
        .join(', ')
        .slice(0, 500);

      tx.set(doc(db, 'orders', orderId), {
        id: orderId,
        userId: user.uid,
        customerName: shipping.customerName.trim().slice(0, 120),
        customerEmail: (user.email || '').trim().slice(0, 160),
        shippingAddress: shipping.shippingAddress.trim().slice(0, 240),
        shippingCity: shipping.shippingCity.trim().slice(0, 80),
        shippingPostalCode: shipping.shippingPostalCode.trim().slice(0, 24),
        shippingCountry: shipping.shippingCountry.trim().slice(0, 60),
        paymentIntentId: payment.paymentIntentId,
        paymentMethodBrand: payment.brand.slice(0, 32),
        paymentLast4: payment.last4,
        paymentGatewayMode: payment.gatewayMode,
        subtotalCents: payment.subtotalCents,
        shippingCents: payment.shippingCents,
        taxCents: payment.taxCents,
        totalCents: payment.totalCents,
        itemCount: totalItems,
        itemsSummary: summary,
        status: 'paid',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      for (const line of payment.verifiedLines) {
        const itemId = makeId('itm');
        tx.set(doc(db, 'orders', orderId, 'items', itemId), {
          id: itemId,
          orderId,
          productId: line.productId,
          sku: line.sku,
          productName: line.name,
          size: line.size,
          quantity: line.quantity,
          unitPriceCents: line.unitPriceCents,
          lineTotalCents: line.lineTotalCents,
          createdAt: serverTimestamp(),
        });

        const movId = makeId('mov');
        tx.set(doc(db, 'inventoryMovements', movId), {
          id: movId,
          productId: line.productId,
          sku: line.sku,
          productName: line.name,
          size: line.size,
          delta: -line.quantity,
          reason: 'sale',
          note: `Order ${orderId} checkout fulfillment deduction`,
          actorId: user.uid,
          actorEmail: (user.email || 'customer@kestrelloom.com').slice(0, 160),
          createdAt: serverTimestamp(),
        });
      }

      for (const update of productUpdates) {
        tx.update(doc(db, 'products', update.productId), {
          ...update.nextStocks,
          updatedAt: serverTimestamp(),
        });
      }
    });

    return orderId;
  } catch (error) {
    if (error instanceof Error && error.message.includes('Insufficient stock')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, orderPath);
  }
}

export function subscribeUserOrders(
  uid: string,
  isAdminUser: boolean,
  onData: (orders: Order[]) => void,
  onError: (err: Error) => void,
): () => void {
  const path = 'orders';
  const q = isAdminUser
    ? query(collection(db, path), orderBy('createdAt', 'desc'))
    : query(collection(db, path), where('userId', '==', uid));

  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs.map((d) => d.data() as Order);
      list.sort((a, b) => toTimestampMillis(b.createdAt) - toTimestampMillis(a.createdAt));
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (e) {
        onError(e instanceof Error ? e : new Error(String(e)));
      }
    },
  );
}

export async function fetchOrderItems(orderId: string): Promise<OrderItem[]> {
  const path = `orders/${orderId}/items`;
  try {
    const snap = await getDocs(collection(db, 'orders', orderId, 'items'));
    return snap.docs.map((d) => d.data() as OrderItem);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function updateOrderStatus(orderId: string, status: OrderStatus): Promise<void> {
  const path = `orders/${orderId}`;
  try {
    await updateDoc(doc(db, 'orders', orderId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function subscribeInventoryMovements(
  onData: (movements: InventoryMovement[]) => void,
  onError: (err: Error) => void,
): () => void {
  const path = 'inventoryMovements';
  const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(100));

  return onSnapshot(
    q,
    (snapshot) => {
      onData(snapshot.docs.map((d) => d.data() as InventoryMovement));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (e) {
        onError(e instanceof Error ? e : new Error(String(e)));
      }
    },
  );
}

export async function fetchShippingProfile(uid: string): Promise<ShippingDetails | null> {
  const path = `users/${uid}/private/shipping`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'private', 'shipping'));
    if (!snap.exists()) return null;
    const data = snap.data() as ShippingDetails;
    return {
      customerName: data.customerName,
      shippingAddress: data.shippingAddress,
      shippingCity: data.shippingCity,
      shippingPostalCode: data.shippingPostalCode,
      shippingCountry: data.shippingCountry,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveShippingProfile(uid: string, profile: ShippingDetails): Promise<void> {
  const path = `users/${uid}/private/shipping`;
  try {
    await setDoc(doc(db, 'users', uid, 'private', 'shipping'), {
      customerName: profile.customerName.trim().slice(0, 120),
      shippingAddress: profile.shippingAddress.trim().slice(0, 240),
      shippingCity: profile.shippingCity.trim().slice(0, 80),
      shippingPostalCode: profile.shippingPostalCode.trim().slice(0, 24),
      shippingCountry: profile.shippingCountry.trim().slice(0, 60),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
