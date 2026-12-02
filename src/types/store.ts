export type GarmentSize = 'XS' | 'S' | 'M' | 'L' | 'XL';
export type ProductCategory = 'Denim' | 'Trousers' | 'Footwear' | 'Tops' | 'Outerwear';
export type OrderStatus = 'paid' | 'preparing' | 'shipped' | 'delivered' | 'cancelled';
export type MovementReason = 'restock' | 'sale' | 'adjustment' | 'initial' | 'return';
export type PaymentGatewayMode = 'stripe' | 'tikurpay' | 'sandbox';
export type TikurPayProvider =
  | 'Telebirr'
  | 'CBE'
  | 'M-Pesa'
  | 'Awash'
  | 'BOA'
  | 'Dashen'
  | 'E-Birr';

export const TIKURPAY_PROVIDERS: TikurPayProvider[] = [
  'Telebirr',
  'CBE',
  'M-Pesa',
  'Awash',
  'BOA',
  'Dashen',
  'E-Birr',
];

export const GARMENT_SIZES: GarmentSize[] = ['XS', 'S', 'M', 'L', 'XL'];
export const PRODUCT_CATEGORIES: ProductCategory[] = [
  'Footwear',
  'Tops',
  'Outerwear',
  'Denim',
  'Trousers',
];

export const CATEGORY_LABELS: Record<ProductCategory, string> = {
  Footwear: 'Shoes',
  Tops: 'Shirts & T-Shirts',
  Outerwear: 'Jackets',
  Denim: 'Jeans',
  Trousers: 'Trousers',
};

// Synchronized validation constants matching firebase-blueprint.json
export const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{2,64}$/;
export const VALID_SKU_REGEX = /^[A-Z0-9-]{3,32}$/;
export const MAX_PRODUCT_NAME_LEN = 120;
export const MAX_DESCRIPTION_LEN = 800;
export const MAX_MATERIAL_LEN = 160;
export const MAX_NOTE_LEN = 240;

export interface Product {
  id: string;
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
  totalStock: number;
  active: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CartItem {
  productId: string;
  sku: string;
  name: string;
  category: ProductCategory;
  priceCents: number;
  imageUrl: string;
  size: GarmentSize;
  quantity: number;
}

export interface ShippingDetails {
  customerName: string;
  shippingAddress: string;
  shippingCity: string;
  shippingPostalCode: string;
  shippingCountry: string;
}

export interface Order {
  id: string;
  userId: string;
  customerName: string;
  customerEmail: string;
  shippingAddress: string;
  shippingCity: string;
  shippingPostalCode: string;
  shippingCountry: string;
  paymentIntentId: string;
  paymentMethodBrand: string;
  paymentLast4: string;
  paymentGatewayMode: PaymentGatewayMode;
  subtotalCents: number;
  shippingCents: number;
  taxCents: number;
  totalCents: number;
  itemCount: number;
  itemsSummary: string;
  status: OrderStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface OrderItem {
  id: string;
  orderId: string;
  productId: string;
  sku: string;
  productName: string;
  size: GarmentSize;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
  createdAt?: unknown;
}

export interface InventoryMovement {
  id: string;
  productId: string;
  sku: string;
  productName: string;
  size: GarmentSize | 'ALL';
  delta: number;
  reason: MovementReason;
  note: string;
  actorId: string;
  actorEmail: string;
  createdAt?: unknown;
}

export interface PaymentResult {
  status: 'succeeded';
  paymentIntentId: string;
  gatewayMode: PaymentGatewayMode;
  brand: string;
  last4: string;
  subtotalCents: number;
  shippingCents: number;
  taxCents: number;
  totalCents: number;
  verifiedLines: Array<{
    productId: string;
    sku: string;
    name: string;
    size: GarmentSize;
    quantity: number;
    unitPriceCents: number;
    lineTotalCents: number;
  }>;
  signature: string;
}

export const SHOE_SIZE_MAP: Record<GarmentSize, string> = {
  XS: 'EU 40',
  S: 'EU 41',
  M: 'EU 42',
  L: 'EU 43',
  XL: 'EU 44',
};

export function formatSizeLabel(category: ProductCategory, size: GarmentSize): string {
  return category === 'Footwear' ? SHOE_SIZE_MAP[size] : size;
}

export function getSizeRangeSummary(category: ProductCategory): string {
  return category === 'Footwear' ? 'EU 40–44' : 'XS–XL';
}

export function getStockForSize(product: Product, size: GarmentSize): number {
  switch (size) {
    case 'XS':
      return product.stockXS;
    case 'S':
      return product.stockS;
    case 'M':
      return product.stockM;
    case 'L':
      return product.stockL;
    case 'XL':
      return product.stockXL;
  }
}

export function areAllSizesAvailable(product: Product): boolean {
  return GARMENT_SIZES.every((size) => getStockForSize(product, size) > 0);
}

export function formatCurrency(cents: number): string {
  const amount = cents / 100;
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(amount);
  return `ETB ${formatted}`;
}

export function compareProductsByDisplayOrder(a: Product, b: Product): number {
  const catDiff = PRODUCT_CATEGORIES.indexOf(a.category) - PRODUCT_CATEGORIES.indexOf(b.category);
  if (catDiff !== 0) return catDiff;
  return a.sku.localeCompare(b.sku);
}
