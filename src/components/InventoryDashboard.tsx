import { useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Plus,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Edit3,
  Eye,
  EyeOff,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { INITIAL_CATALOG } from '../data/catalogSeed';
import {
  adjustProductStock,
  createProduct,
  seedInitialCatalogIfEmpty,
  updateOrderStatus,
  updateProductDetails,
} from '../services/storeService';
import {
  GARMENT_SIZES,
  PRODUCT_CATEGORIES,
  formatCurrency,
  getStockForSize,
} from '../types/store';
import type {
  GarmentSize,
  InventoryMovement,
  MovementReason,
  Order,
  OrderStatus,
  Product,
  ProductCategory,
} from '../types/store';

interface InventoryDashboardProps {
  user: User | null;
  isAdmin: boolean;
  isCatalogSynced: boolean;
  products: Product[];
  orders: Order[];
  movements: InventoryMovement[];
  onSignIn: () => Promise<void>;
}

type InventoryTab = 'skus' | 'orders' | 'ledger';

const STUDIO_IMAGE_PRESETS = [
  { label: 'Baggy Jeans', url: '/src/assets/images/product_baggy_jeans_1796052067731.jpg' },
  { label: 'Black Baggy Jeans', url: '/src/assets/images/product_black_baggy_jeans_1796053092201.jpg' },
  { label: 'Air Force — Triple White', url: '/src/assets/images/product_air_force_sneaker_1796052068012.jpg' },
  { label: 'Air Force — Obsidian Black', url: '/src/assets/images/product_air_force_black_1796052768136.jpg' },
  { label: 'Air Force — University Blue', url: '/src/assets/images/product_air_force_blue_1796052769279.jpg' },
  { label: 'Air Force — Pine Green & Gum', url: '/src/assets/images/product_air_force_green_1796052769546.jpg' },
  { label: 'Jordan 1 Sneaker', url: '/src/assets/images/product_jordan1_sneaker_1796053091235.jpg' },
  { label: 'Jordan 4 Sneaker', url: '/src/assets/images/product_jordan4_sneaker_1796052068861.jpg' },
  { label: 'Jordan 9 Sneaker', url: '/src/assets/images/product_jordan9_sneaker_1796053091578.jpg' },
  { label: 'Air Max Sneaker', url: '/src/assets/images/product_air_max_sneaker_1796053091055.jpg' },
  { label: 'Heavyweight T-Shirt', url: '/src/assets/images/product_heavyweight_tshirt_1796052068405.jpg' },
  { label: 'White & Black Brand T-Shirt', url: '/src/assets/images/product_white_black_brand_tshirt_1796053092853.jpg' },
  { label: 'Polo Shirt', url: '/src/assets/images/product_polo_shirt_1796058880139.jpg' },
  { label: 'Oxford Shirt', url: '/src/assets/images/product_button_shirt_1796058880124.jpg' },
  { label: 'Cargo Trousers', url: '/src/assets/images/product_cargo_trousers_1796058879449.jpg' },
  { label: 'Technical Jacket', url: '/src/assets/images/product_streetwear_jacket_1796052069131.jpg' },
];

export function InventoryDashboard({
  user,
  isAdmin,
  isCatalogSynced,
  products,
  orders,
  movements,
  onSignIn,
}: InventoryDashboardProps) {
  const [activeTab, setActiveTab] = useState<InventoryTab>('skus');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Stock adjustment modal state
  const [adjustTarget, setAdjustTarget] = useState<Product | null>(null);
  const [adjustSize, setAdjustSize] = useState<GarmentSize>('M');
  const [adjustDelta, setAdjustDelta] = useState<number>(5);
  const [adjustReason, setAdjustReason] = useState<MovementReason>('restock');
  const [adjustNote, setAdjustNote] = useState('');
  const [busyAction, setBusyAction] = useState(false);

  // Edit product modal state
  const [editTarget, setEditTarget] = useState<Product | null>(null);
  const [editPriceDollars, setEditPriceDollars] = useState('');
  const [editThreshold, setEditThreshold] = useState('');

  // Create product modal state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newSku, setNewSku] = useState('HS-TOP-17');
  const [newName, setNewName] = useState('');
  const [newCategory, setNewCategory] = useState<ProductCategory>('Tops');
  const [newMaterial, setNewMaterial] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newPriceDollars, setNewPriceDollars] = useState('2500');
  const [newThreshold, setNewThreshold] = useState('6');
  const [newImageUrl, setNewImageUrl] = useState(STUDIO_IMAGE_PRESETS[11].url);
  const [newStocks, setNewStocks] = useState<Record<GarmentSize, number>>({
    XS: 3,
    S: 5,
    M: 8,
    L: 5,
    XL: 3,
  });

  if (!user || !isAdmin) {
    return (
      <section className="max-w-2xl mx-auto px-6 py-20 text-center">
        <p className="text-xs text-zinc-500 mb-2">Protected Operations Workspace</p>
        <h1 className="font-display text-4xl font-semibold text-zinc-900 mb-4">
          Inventory Management System
        </h1>
        <p className="text-sm text-zinc-600 mb-8 max-w-md mx-auto leading-relaxed">
          {!user
            ? 'Sign in with an authorized store administrator Google account to manage garment SKUs, per-size stock allocations, and order fulfillment.'
            : `Signed in as ${user.email}. Administrator privileges are required to modify live warehouse inventory.`}
        </p>
        {!user && (
          <button
            type="button"
            onClick={() => void onSignIn()}
            className="px-6 py-3 bg-zinc-900 text-white text-sm font-medium hover:bg-zinc-800 transition-colors"
          >
            Sign in as Administrator
          </button>
        )}
      </section>
    );
  }

  const totalUnits = products.reduce((sum, p) => sum + p.totalStock, 0);
  const totalValuationCents = products.reduce((sum, p) => sum + p.totalStock * p.priceCents, 0);
  const lowStockCount = products.filter((p) => p.totalStock <= p.reorderThreshold).length;
  const openOrdersCount = orders.filter(
    (o) => o.status === 'paid' || o.status === 'preparing',
  ).length;

  const handleSeedCatalog = async () => {
    setBusyAction(true);
    setErrorMessage(null);
    try {
      const seeded = await seedInitialCatalogIfEmpty(user);
      setStatusMessage(
        seeded ? 'Synced Hager Selam catalog and Air Force colorways to Firestore.' : 'Catalog already synced.',
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to initialize catalog.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustTarget) return;
    setBusyAction(true);
    setErrorMessage(null);
    try {
      await adjustProductStock(
        adjustTarget.id,
        adjustSize,
        adjustDelta,
        adjustReason,
        adjustNote || `${adjustReason} (${adjustSize})`,
        user,
      );
      setStatusMessage(
        `Updated ${adjustTarget.sku} size ${adjustSize} by ${adjustDelta > 0 ? `+${adjustDelta}` : adjustDelta} units.`,
      );
      setAdjustTarget(null);
      setAdjustNote('');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Stock adjustment failed.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setBusyAction(true);
    setErrorMessage(null);
    try {
      const priceCents = Math.round(Number(editPriceDollars) * 100);
      const reorderThreshold = Math.max(0, Math.floor(Number(editThreshold)));
      await updateProductDetails(editTarget.id, { priceCents, reorderThreshold });
      setStatusMessage(`Updated pricing and reorder settings for ${editTarget.sku}.`);
      setEditTarget(null);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to update garment.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction(true);
    setErrorMessage(null);
    try {
      await createProduct(
        {
          sku: newSku,
          name: newName,
          category: newCategory,
          description: newDescription,
          material: newMaterial,
          priceCents: Math.round(Number(newPriceDollars) * 100),
          imageUrl: newImageUrl,
          reorderThreshold: Math.max(0, Math.floor(Number(newThreshold))),
          stockXS: newStocks.XS,
          stockS: newStocks.S,
          stockM: newStocks.M,
          stockL: newStocks.L,
          stockXL: newStocks.XL,
        },
        user,
      );
      setStatusMessage(`Added ${newSku.toUpperCase()} — ${newName} to live inventory.`);
      setShowCreateModal(false);
      setNewName('');
      setNewMaterial('');
      setNewDescription('');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to create garment.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleOrderStatusChange = async (orderId: string, nextStatus: OrderStatus) => {
    setErrorMessage(null);
    try {
      await updateOrderStatus(orderId, nextStatus);
      setStatusMessage(`Order ${orderId} updated to "${nextStatus}".`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to update order status.');
    }
  };

  return (
    <section className="max-w-[1440px] mx-auto px-6 lg:px-10 py-10 space-y-8">
      {/* Header Row */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-zinc-200">
        <div>
          <p className="text-xs text-zinc-500 mb-1">
            Operations Console · Signed in as {user.email}
          </p>
          <h1 className="font-display text-3xl lg:text-4xl font-semibold text-zinc-900">
            Inventory &amp; Order Management
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {(!isCatalogSynced || products.length < INITIAL_CATALOG.length) && (
            <button
              type="button"
              disabled={busyAction}
              onClick={() => void handleSeedCatalog()}
              className="px-4 py-2.5 border border-zinc-300 bg-white text-xs font-medium text-zinc-900 hover:border-zinc-900 transition-colors"
            >
              Sync Catalog
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowCreateModal(true)}
            className="px-4 py-2.5 bg-zinc-900 text-white text-xs font-medium hover:bg-zinc-800 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Garment SKU</span>
          </button>
        </div>
      </div>

      {/* Feedback Banners */}
      {statusMessage && (
        <div className="bg-emerald-50 border border-emerald-200 px-4 py-3 text-xs text-emerald-900 flex items-center justify-between gap-4">
          <span>{statusMessage}</span>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="text-emerald-700 hover:text-emerald-900"
          >
            Dismiss
          </button>
        </div>
      )}
      {errorMessage && (
        <div className="bg-red-50 border border-red-200 px-4 py-3 text-xs text-red-800 flex items-center justify-between gap-4">
          <span>{errorMessage}</span>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="text-red-700 hover:text-red-900"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* 4-Column KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-zinc-200 p-5">
          <p className="text-xs text-zinc-500 mb-2">Total Units in Stock</p>
          <p className="text-2xl font-semibold text-zinc-900 tabular-nums">{totalUnits}</p>
          <p className="text-xs text-zinc-500 mt-1 tabular-nums">
            Across {products.length} active &amp; draft SKUs
          </p>
        </div>
        <div className="bg-white border border-zinc-200 p-5">
          <p className="text-xs text-zinc-500 mb-2">Retail Inventory Valuation</p>
          <p className="text-2xl font-semibold text-zinc-900 tabular-nums">
            {formatCurrency(totalValuationCents)}
          </p>
          <p className="text-xs text-zinc-500 mt-1">Current floor &amp; stockroom total</p>
        </div>
        <div className="bg-white border border-zinc-200 p-5">
          <p className="text-xs text-zinc-500 mb-2">Low-Stock Alerts</p>
          <p
            className={`text-2xl font-semibold tabular-nums ${
              lowStockCount > 0 ? 'text-amber-700' : 'text-zinc-900'
            }`}
          >
            {lowStockCount}
          </p>
          <p className="text-xs text-zinc-500 mt-1">SKUs at or below reorder threshold</p>
        </div>
        <div className="bg-white border border-zinc-200 p-5">
          <p className="text-xs text-zinc-500 mb-2">Orders to Fulfill</p>
          <p className="text-2xl font-semibold text-blue-700 tabular-nums">{openOrdersCount}</p>
          <p className="text-xs text-zinc-500 mt-1 tabular-nums">
            {orders.length} total recorded orders
          </p>
        </div>
      </div>

      {/* Segmented Control Tabs */}
      <div className="inline-flex items-center gap-1 p-1 bg-zinc-100 border border-zinc-200">
        <button
          type="button"
          onClick={() => setActiveTab('skus')}
          className={`px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'skus'
              ? 'bg-white text-zinc-900 shadow-xs'
              : 'text-zinc-600 hover:text-zinc-900'
          }`}
        >
          Stock &amp; SKUs ({products.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('orders')}
          className={`px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'orders'
              ? 'bg-white text-zinc-900 shadow-xs'
              : 'text-zinc-600 hover:text-zinc-900'
          }`}
        >
          Order Fulfillment ({orders.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('ledger')}
          className={`px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'ledger'
              ? 'bg-white text-zinc-900 shadow-xs'
              : 'text-zinc-600 hover:text-zinc-900'
          }`}
        >
          Stock Ledger ({movements.length})
        </button>
      </div>

      {/* Tab 1: Stock & SKUs Table */}
      {activeTab === 'skus' && (
        <div className="bg-white border border-zinc-200 overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[920px]">
            <thead>
              <tr className="border-b border-zinc-200 text-xs text-zinc-500 bg-zinc-50">
                <th className="py-3.5 px-4 font-medium">SKU / Garment</th>
                <th className="py-3.5 px-3 font-medium">Price</th>
                <th className="py-3.5 px-2 font-medium text-right">XS / 40</th>
                <th className="py-3.5 px-2 font-medium text-right">S / 41</th>
                <th className="py-3.5 px-2 font-medium text-right">M / 42</th>
                <th className="py-3.5 px-2 font-medium text-right">L / 43</th>
                <th className="py-3.5 px-2 font-medium text-right">XL / 44</th>
                <th className="py-3.5 px-3 font-medium text-right">Total</th>
                <th className="py-3.5 px-4 font-medium">Stock Status</th>
                <th className="py-3.5 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200 text-sm">
              {products.map((p) => {
                const isOut = p.totalStock === 0;
                const isLow = p.totalStock > 0 && p.totalStock <= p.reorderThreshold;

                return (
                  <tr key={p.id} className={!p.active ? 'bg-zinc-50/70 opacity-75' : ''}>
                    <td className="py-4 px-4">
                      <div className="flex items-center gap-3">
                        <img
                          src={p.imageUrl}
                          alt={p.name}
                          referrerPolicy="no-referrer"
                          className="w-11 h-11 object-cover bg-zinc-100 shrink-0"
                        />
                        <div>
                          <p className="font-medium text-zinc-900">{p.name}</p>
                          <p className="text-xs text-zinc-500 font-mono">
                            {p.sku} · {p.category}
                            {!p.active ? ' · Hidden' : ''}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="py-4 px-3 tabular-nums text-zinc-900">
                      {formatCurrency(p.priceCents)}
                    </td>
                    {GARMENT_SIZES.map((sz) => {
                      const val = getStockForSize(p, sz);
                      return (
                        <td
                          key={sz}
                          className={`py-4 px-2 text-right font-mono text-xs tabular-nums ${
                            val === 0 ? 'text-red-700 font-medium' : 'text-zinc-700'
                          }`}
                        >
                          {val}
                        </td>
                      );
                    })}
                    <td className="py-4 px-3 text-right font-mono font-semibold tabular-nums text-zinc-900">
                      {p.totalStock}
                    </td>
                    <td className="py-4 px-4">
                      {isOut ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700">
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Out of Stock</span>
                        </span>
                      ) : isLow ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          <span>Low (≤ {p.reorderThreshold})</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Healthy</span>
                        </span>
                      )}
                    </td>
                    <td className="py-4 px-4 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setAdjustTarget(p);
                            setAdjustSize('M');
                            setAdjustDelta(5);
                            setAdjustReason('restock');
                          }}
                          className="px-2.5 py-1.5 border border-zinc-200 text-xs font-medium text-zinc-900 hover:border-zinc-900 transition-colors inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <SlidersHorizontal className="w-3 h-3" />
                          <span>Stock</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditTarget(p);
                            setEditPriceDollars(String(p.priceCents / 100));
                            setEditThreshold(String(p.reorderThreshold));
                          }}
                          aria-label={`Edit ${p.name}`}
                          className="p-1.5 border border-zinc-200 text-zinc-600 hover:text-zinc-900 hover:border-zinc-900 transition-colors"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void updateProductDetails(p.id, { active: !p.active })
                          }
                          aria-label={p.active ? 'Hide from storefront' : 'Show in storefront'}
                          className="p-1.5 border border-zinc-200 text-zinc-600 hover:text-zinc-900 hover:border-zinc-900 transition-colors"
                        >
                          {p.active ? (
                            <Eye className="w-3.5 h-3.5" />
                          ) : (
                            <EyeOff className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Tab 2: Order Fulfillment */}
      {activeTab === 'orders' && (
        <div className="bg-white border border-zinc-200 overflow-x-auto">
          {orders.length === 0 ? (
            <div className="p-12 text-center text-sm text-zinc-500">
              No customer orders recorded yet.
            </div>
          ) : (
            <table className="w-full text-left border-collapse min-w-[880px]">
              <thead>
                <tr className="border-b border-zinc-200 text-xs text-zinc-500 bg-zinc-50">
                  <th className="py-3.5 px-4 font-medium">Order ID</th>
                  <th className="py-3.5 px-4 font-medium">Customer</th>
                  <th className="py-3.5 px-4 font-medium">Garments</th>
                  <th className="py-3.5 px-4 font-medium">Payment Ref</th>
                  <th className="py-3.5 px-4 font-medium text-right">Total</th>
                  <th className="py-3.5 px-4 font-medium text-right">Fulfillment Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 text-sm">
                {orders.map((order) => (
                  <tr key={order.id}>
                    <td className="py-4 px-4 font-mono text-xs text-zinc-900">{order.id}</td>
                    <td className="py-4 px-4">
                      <p className="font-medium text-zinc-900">{order.customerName}</p>
                      <p className="text-xs text-zinc-500">
                        {order.shippingCity}, {order.shippingCountry}
                      </p>
                    </td>
                    <td className="py-4 px-4 text-xs text-zinc-700 max-w-xs truncate">
                      {order.itemsSummary}
                    </td>
                    <td className="py-4 px-4 text-xs text-zinc-500 font-mono">
                      {order.paymentMethodBrand} •••• {order.paymentLast4} ({order.paymentGatewayMode})
                    </td>
                    <td className="py-4 px-4 text-right font-medium tabular-nums text-zinc-900">
                      {formatCurrency(order.totalCents)}
                    </td>
                    <td className="py-4 px-4 text-right">
                      <select
                        value={order.status}
                        onChange={(e) =>
                          void handleOrderStatusChange(order.id, e.target.value as OrderStatus)
                        }
                        className="px-2.5 py-1.5 text-xs border border-zinc-200 bg-white text-zinc-900 focus:outline-none focus:border-zinc-900"
                      >
                        <option value="paid">Paid</option>
                        <option value="preparing">Preparing</option>
                        <option value="shipped">Shipped</option>
                        <option value="delivered">Delivered</option>
                        <option value="cancelled">Cancelled</option>
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Tab 3: Append-Only Inventory Ledger */}
      {activeTab === 'ledger' && (
        <div className="bg-white border border-zinc-200 overflow-x-auto">
          {movements.length === 0 ? (
            <div className="p-12 text-center text-sm text-zinc-500">
              No stock movements logged yet.
            </div>
          ) : (
            <table className="w-full text-left border-collapse min-w-[820px]">
              <thead>
                <tr className="border-b border-zinc-200 text-xs text-zinc-500 bg-zinc-50">
                  <th className="py-3.5 px-4 font-medium">SKU</th>
                  <th className="py-3.5 px-4 font-medium">Garment</th>
                  <th className="py-3.5 px-3 font-medium">Size</th>
                  <th className="py-3.5 px-3 font-medium text-right">Delta</th>
                  <th className="py-3.5 px-4 font-medium">Reason</th>
                  <th className="py-3.5 px-4 font-medium">Audit Note</th>
                  <th className="py-3.5 px-4 font-medium">Actor</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-200 text-xs">
                {movements.map((mov) => (
                  <tr key={mov.id}>
                    <td className="py-3.5 px-4 font-mono text-zinc-900">{mov.sku}</td>
                    <td className="py-3.5 px-4 font-medium text-zinc-900">{mov.productName}</td>
                    <td className="py-3.5 px-3 font-mono text-zinc-700">{mov.size}</td>
                    <td
                      className={`py-3.5 px-3 text-right font-mono font-semibold tabular-nums ${
                        mov.delta > 0 ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {mov.delta > 0 ? `+${mov.delta}` : mov.delta}
                    </td>
                    <td className="py-3.5 px-4 capitalize text-zinc-700">{mov.reason}</td>
                    <td className="py-3.5 px-4 text-zinc-600">{mov.note}</td>
                    <td className="py-3.5 px-4 text-zinc-500">{mov.actorEmail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Modal: Adjust Stock */}
      {adjustTarget && (
        <div className="fixed inset-0 z-50 bg-zinc-950/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleAdjustSubmit}
            className="bg-white border border-zinc-200 max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs font-mono text-zinc-500">{adjustTarget.sku}</p>
                <h2 className="font-display text-2xl font-semibold text-zinc-900">
                  Adjust Stock — {adjustTarget.name}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="p-1 text-zinc-500 hover:text-zinc-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-zinc-600 mb-1">Size</label>
                <select
                  value={adjustSize}
                  onChange={(e) => setAdjustSize(e.target.value as GarmentSize)}
                  className="w-full px-3 py-2 text-sm border border-zinc-200 bg-white"
                >
                  {GARMENT_SIZES.map((s) => (
                    <option key={s} value={s}>
                      {s} ({getStockForSize(adjustTarget, s)} current)
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-zinc-600 mb-1">Quantity Change</label>
                <input
                  type="number"
                  required
                  min={-1000}
                  max={1000}
                  value={adjustDelta}
                  onChange={(e) => setAdjustDelta(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm font-mono border border-zinc-200 tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs text-zinc-600 mb-1">Movement Reason</label>
              <select
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value as MovementReason)}
                className="w-full px-3 py-2 text-sm border border-zinc-200 bg-white"
              >
                <option value="restock">Supplier Restock (+)</option>
                <option value="return">Customer Return (+)</option>
                <option value="adjustment">Cycle Count Adjustment (+/-)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs text-zinc-600 mb-1">Audit Note</label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={240}
                value={adjustNote}
                onChange={(e) => setAdjustNote(e.target.value)}
                placeholder="e.g. Autumn atelier replenishment batch #14"
                className="w-full px-3 py-2 text-sm border border-zinc-200"
              />
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="px-4 py-2 border border-zinc-200 text-xs font-medium text-zinc-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyAction || adjustDelta === 0}
                className="px-5 py-2 bg-zinc-900 text-white text-xs font-medium hover:bg-zinc-800 disabled:bg-zinc-300"
              >
                {busyAction ? 'Saving...' : 'Commit Adjustment'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Edit Pricing & Threshold */}
      {editTarget && (
        <div className="fixed inset-0 z-50 bg-zinc-950/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleEditSubmit}
            className="bg-white border border-zinc-200 max-w-sm w-full p-6 space-y-4"
          >
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs font-mono text-zinc-500">{editTarget.sku}</p>
                <h2 className="font-display text-2xl font-semibold text-zinc-900">
                  Edit {editTarget.name}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="p-1 text-zinc-500 hover:text-zinc-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs text-zinc-600 mb-1">Retail Price (ETB)</label>
              <input
                type="number"
                required
                min={1}
                step="0.01"
                value={editPriceDollars}
                onChange={(e) => setEditPriceDollars(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-zinc-200 tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-600 mb-1">Low-Stock Reorder Threshold</label>
              <input
                type="number"
                required
                min={0}
                max={1000}
                value={editThreshold}
                onChange={(e) => setEditThreshold(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-zinc-200 tabular-nums"
              />
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="px-4 py-2 border border-zinc-200 text-xs font-medium text-zinc-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyAction}
                className="px-5 py-2 bg-zinc-900 text-white text-xs font-medium hover:bg-zinc-800"
              >
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Create Garment SKU */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-zinc-950/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateSubmit}
            className="bg-white border border-zinc-200 max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between">
              <h2 className="font-display text-2xl font-semibold text-zinc-900">
                Add New Garment SKU
              </h2>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-1 text-zinc-500 hover:text-zinc-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-zinc-600 mb-1">SKU Code</label>
                <input
                  type="text"
                  required
                  value={newSku}
                  onChange={(e) => setNewSku(e.target.value.toUpperCase())}
                  className="w-full px-3 py-2 text-sm font-mono border border-zinc-200"
                  placeholder="KL-KNT-06"
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-600 mb-1">Category</label>
                <select
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value as ProductCategory)}
                  className="w-full px-3 py-2 text-sm border border-zinc-200 bg-white"
                >
                  {PRODUCT_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs text-zinc-600 mb-1">Garment Name</label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={120}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-zinc-200"
                placeholder="Brushed Cashmere Cardigan"
              />
            </div>

            <div>
              <label className="block text-xs text-zinc-600 mb-1">Material Specification</label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={160}
                value={newMaterial}
                onChange={(e) => setNewMaterial(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-zinc-200"
                placeholder="100% Inner Mongolian Cashmere · 5GG"
              />
            </div>

            <div>
              <label className="block text-xs text-zinc-600 mb-1">Description</label>
              <textarea
                required
                rows={2}
                minLength={5}
                maxLength={800}
                value={newDescription}
                onChange={(e) => setNewDescription(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-zinc-200"
                placeholder="Relaxed tailored drape with horn buttons and reinforced placket."
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-zinc-600 mb-1">Price (ETB)</label>
                <input
                  type="number"
                  required
                  min={1}
                  step="0.01"
                  value={newPriceDollars}
                  onChange={(e) => setNewPriceDollars(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-zinc-200 tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-600 mb-1">Reorder Threshold</label>
                <input
                  type="number"
                  required
                  min={0}
                  value={newThreshold}
                  onChange={(e) => setNewThreshold(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-zinc-200 tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs text-zinc-600 mb-1">Studio Photography Asset</label>
              <select
                value={newImageUrl}
                onChange={(e) => setNewImageUrl(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-zinc-200 bg-white"
              >
                {STUDIO_IMAGE_PRESETS.map((preset) => (
                  <option key={preset.url} value={preset.url}>
                    {preset.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs text-zinc-600 mb-2">Initial Size Allocation</label>
              <div className="grid grid-cols-5 gap-2">
                {GARMENT_SIZES.map((sz) => (
                  <div key={sz}>
                    <span className="block text-[11px] text-zinc-500 mb-1 text-center">{sz}</span>
                    <input
                      type="number"
                      min={0}
                      max={10000}
                      value={newStocks[sz]}
                      onChange={(e) =>
                        setNewStocks({ ...newStocks, [sz]: Math.max(0, Number(e.target.value)) })
                      }
                      className="w-full px-2 py-1.5 text-center text-xs font-mono border border-zinc-200 tabular-nums"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="px-4 py-2 border border-zinc-200 text-xs font-medium text-zinc-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyAction}
                className="px-5 py-2 bg-zinc-900 text-white text-xs font-medium hover:bg-zinc-800"
              >
                {busyAction ? 'Creating...' : 'Create Garment SKU'}
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
