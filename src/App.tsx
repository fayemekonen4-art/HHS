import { useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import type { User } from 'firebase/auth';
import { Search, ArrowRight, ShieldCheck, Layers, LogOut, User as UserIcon } from 'lucide-react';
import { CartCheckoutDrawer } from './components/CartCheckoutDrawer';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Header } from './components/Header';
import type { ActiveView } from './components/Header';
import { InventoryDashboard } from './components/InventoryDashboard';
import { OrdersView } from './components/OrdersView';
import { ProductModal } from './components/ProductModal';
import { HERO_IMAGE_URL, INITIAL_CATALOG } from './data/catalogSeed';
import { ADMIN_EMAIL, auth, googleProvider } from './lib/firebase';
import {
  checkIsAdmin,
  seedInitialCatalogIfEmpty,
  subscribeInventoryMovements,
  subscribeProducts,
  subscribeUserOrders,
} from './services/storeService';
import {
  CATEGORY_LABELS,
  PRODUCT_CATEGORIES,
  areAllSizesAvailable,
  compareProductsByDisplayOrder,
  formatCurrency,
  getSizeRangeSummary,
  getStockForSize,
} from './types/store';
import type {
  CartItem,
  GarmentSize,
  InventoryMovement,
  Order,
  Product,
  ProductCategory,
} from './types/store';

function StorefrontApp() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);

  const [firestoreProducts, setFirestoreProducts] = useState<Product[]>([]);
  const [productsLoaded, setProductsLoaded] = useState(false);
  const [orders, setOrders] = useState<Order[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [movements, setMovements] = useState<InventoryMovement[]>([]);

  const [activeView, setActiveView] = useState<ActiveView>('store');
  const [selectedCategory, setSelectedCategory] = useState<ProductCategory | 'All'>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeProduct, setActiveProduct] = useState<Product | null>(null);

  const [cart, setCart] = useState<CartItem[]>([]);
  const [isBagOpen, setIsBagOpen] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);

  const isBootstrappedAdmin = Boolean(
    user && user.emailVerified && user.email === ADMIN_EMAIL,
  );

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (firebaseUser) {
        void checkIsAdmin(firebaseUser).then((adminStatus) => {
          setIsAdmin(adminStatus);
          if (adminStatus) {
            void seedInitialCatalogIfEmpty(firebaseUser).catch((err) => {
              setBannerError(err instanceof Error ? err.message : 'Catalog sync error.');
            });
          }
        });
      } else {
        setIsAdmin(false);
        setOrders([]);
        setMovements([]);
      }
    });
    return () => unsub();
  }, []);

  // Live Firestore products listener
  useEffect(() => {
    if (!authReady) return;
    const unsub = subscribeProducts(
      isBootstrappedAdmin,
      (items) => {
        setFirestoreProducts(items);
        setProductsLoaded(true);
      },
      (err) => {
        setBannerError(err.message);
        setProductsLoaded(true);
      },
    );
    return () => unsub();
  }, [authReady, isBootstrappedAdmin]);

  // Live Orders listener (authenticated user only)
  useEffect(() => {
    if (!authReady || !user) return;
    setOrdersLoading(true);
    const unsub = subscribeUserOrders(
      user.uid,
      isAdmin,
      (list) => {
        setOrders(list);
        setOrdersLoading(false);
      },
      (err) => {
        setBannerError(err.message);
        setOrdersLoading(false);
      },
    );
    return () => unsub();
  }, [authReady, user, isAdmin]);

  // Live Inventory Movements listener (admin only)
  useEffect(() => {
    if (!authReady || !user || !isAdmin) return;
    const unsub = subscribeInventoryMovements(
      (list) => setMovements(list),
      (err) => setBannerError(err.message),
    );
    return () => unsub();
  }, [authReady, user, isAdmin]);

  const isCatalogSynced = firestoreProducts.length > 0;
  const displayProducts: Product[] = useMemo(() => {
    const base = firestoreProducts.length > 0 ? [...firestoreProducts] : [...INITIAL_CATALOG];
    return base.sort(compareProductsByDisplayOrder);
  }, [firestoreProducts]);

  const visibleStorefrontProducts = useMemo(() => {
    return displayProducts.filter((p) => {
      if (!p.active) return false;
      if (selectedCategory !== 'All' && p.category !== selectedCategory) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          p.name.toLowerCase().includes(q) ||
          p.sku.toLowerCase().includes(q) ||
          p.material.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [displayProducts, selectedCategory, searchQuery]);

  const handleSignIn = async () => {
    setBannerError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      if (err instanceof Error && !err.message.includes('popup-closed-by-user')) {
        setBannerError(err.message);
      }
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  const handleAddToBag = (product: Product, size: GarmentSize) => {
    const maxStock = getStockForSize(product, size);
    if (maxStock <= 0) return;

    setCart((prev) => {
      const existing = prev.find(
        (item) => item.productId === product.id && item.size === size,
      );
      if (existing) {
        const nextQty = Math.min(maxStock, existing.quantity + 1);
        return prev.map((item) =>
          item.productId === product.id && item.size === size
            ? { ...item, quantity: nextQty }
            : item,
        );
      }
      return [
        ...prev,
        {
          productId: product.id,
          sku: product.sku,
          name: product.name,
          category: product.category,
          priceCents: product.priceCents,
          imageUrl: product.imageUrl,
          size,
          quantity: 1,
        },
      ];
    });
    setIsBagOpen(true);
  };

  const handleUpdateBagQty = (productId: string, size: GarmentSize, delta: number) => {
    const product = displayProducts.find((p) => p.id === productId);
    const maxStock = product ? getStockForSize(product, size) : 20;

    setCart((prev) =>
      prev
        .map((item) => {
          if (item.productId !== productId || item.size !== size) return item;
          const next = Math.min(maxStock, item.quantity + delta);
          return next <= 0 ? null : { ...item, quantity: next };
        })
        .filter((item): item is CartItem => item !== null),
    );
  };

  const handleRemoveBagItem = (productId: string, size: GarmentSize) => {
    setCart((prev) =>
      prev.filter((item) => !(item.productId === productId && item.size === size)),
    );
  };

  const handleNavigateStore = (category: ProductCategory | 'All') => {
    setSelectedCategory(category);
    setActiveView('store');
    if (category !== 'All') {
      requestAnimationFrame(() => {
        document.getElementById('collection')?.scrollIntoView({ behavior: 'smooth' });
      });
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const bagCount = cart.reduce((sum, item) => sum + item.quantity, 0);

  return (
    <div className="min-h-screen flex flex-col bg-[#FAFAFA] text-zinc-900">
      <Header
        activeView={activeView}
        selectedCategory={selectedCategory}
        bagCount={bagCount}
        onNavigateStore={handleNavigateStore}
        onNavigateView={(view) => {
          setActiveView(view);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onOpenBag={() => setIsBagOpen(true)}
      />

      {bannerError && (
        <div className="bg-red-50 border-b border-red-200 px-6 py-2.5 text-xs text-red-800">
          <div className="max-w-[1440px] mx-auto flex items-center justify-between gap-4">
            <span>{bannerError}</span>
            <button
              type="button"
              onClick={() => setBannerError(null)}
              className="underline hover:no-underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <main className="flex-1">
        {activeView === 'store' && (
          <>
            {/* Section 1: Architectural Hero Showcase */}
            <section className="max-w-[1440px] mx-auto px-6 lg:px-10 pt-8 pb-12">
              <div className="grid grid-cols-1 lg:grid-cols-12 border border-zinc-200 bg-white items-stretch">
                <div className="lg:col-span-5 p-8 lg:p-14 flex flex-col justify-between">
                  <div>
                    <p className="text-xs text-zinc-500 mb-4">
                      Shaggar City · Shaka Mall
                    </p>
                    <h1
                      className="font-display text-4xl sm:text-5xl font-semibold text-zinc-900 leading-[1.08] tracking-tight mb-6"
                      style={{ textWrap: 'balance' }}
                    >
                      Hager Selam Brand Clothe Sales
                    </h1>
                    <p className="text-sm sm:text-base text-zinc-600 leading-relaxed max-w-md mb-8">
                      Baggy denim, heavyweight brand tees, utility jackets, Jordan 1, 4 &amp; 9,
                      Air Max, and curated Air Force colorways—tracked against live inventory.
                    </p>
                  </div>

                  <div className="space-y-6">
                    <div className="flex flex-wrap items-center gap-4">
                      <button
                        type="button"
                        onClick={() =>
                          document
                            .getElementById('collection')
                            ?.scrollIntoView({ behavior: 'smooth' })
                        }
                        className="px-6 py-3.5 bg-zinc-900 text-white text-sm font-medium hover:bg-zinc-800 transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0"
                      >
                        <span>Explore Collection</span>
                        <ArrowRight className="w-4 h-4" />
                      </button>

                      {!user ? (
                        <button
                          type="button"
                          onClick={() => void handleSignIn()}
                          className="px-5 py-3.5 border border-zinc-200 bg-white text-zinc-900 text-sm font-medium hover:border-zinc-900 transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0"
                        >
                          <UserIcon className="w-4 h-4" />
                          <span>Sign in</span>
                        </button>
                      ) : (
                        <div className="flex items-center gap-3 text-xs text-zinc-600">
                          <span className="truncate max-w-[180px] font-medium text-zinc-900">
                            {user.displayName || user.email}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleSignOut()}
                            className="inline-flex items-center gap-1 text-zinc-500 hover:text-zinc-900"
                          >
                            <LogOut className="w-3.5 h-3.5" />
                            <span>Sign out</span>
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="pt-5 border-t border-zinc-200 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-zinc-500">
                      <span>All sizes available</span>
                      <span aria-hidden="true">·</span>
                      <span>Fixed price for all clothes &amp; shoes</span>
                      <span aria-hidden="true">·</span>
                      <span>Worldwide delivery to any country</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        Tel:{' '}
                        <a
                          href="tel:0708665711"
                          className="text-zinc-900 font-mono hover:underline tabular-nums"
                        >
                          0708665711
                        </a>
                      </span>
                    </div>
                  </div>
                </div>

                <div className="lg:col-span-7 bg-zinc-100 min-h-[300px] lg:min-h-[520px] relative overflow-hidden">
                  <img
                    src={HERO_IMAGE_URL}
                    alt="Hager Selam streetwear, denim, and sneaker collection"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
              </div>
            </section>

            {/* Section 2: Featured Collection Grid */}
            <section id="collection" className="max-w-[1440px] mx-auto px-6 lg:px-10 py-10">
              {/* Filter & Search Toolbar */}
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-6 border-b border-zinc-200 mb-8">
                <div className="flex flex-wrap items-center gap-1 p-1 bg-zinc-100 border border-zinc-200 self-start">
                  <button
                    type="button"
                    onClick={() => setSelectedCategory('All')}
                    className={`px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      selectedCategory === 'All'
                        ? 'bg-white text-zinc-900 shadow-xs'
                        : 'text-zinc-600 hover:text-zinc-900'
                    }`}
                  >
                    All Items
                  </button>
                  {PRODUCT_CATEGORIES.map((category) => (
                    <button
                      key={category}
                      type="button"
                      onClick={() => setSelectedCategory(category)}
                      className={`px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        selectedCategory === category
                          ? 'bg-white text-zinc-900 shadow-xs'
                          : 'text-zinc-600 hover:text-zinc-900'
                      }`}
                    >
                      {CATEGORY_LABELS[category]}
                    </button>
                  ))}
                </div>

                <div className="relative w-full md:w-72">
                  <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search garments or SKU..."
                    aria-label="Search garments"
                    className="w-full pl-9 pr-4 py-2 text-sm bg-white border border-zinc-200 focus:outline-none focus:border-zinc-900"
                  />
                </div>
              </div>

              {visibleStorefrontProducts.length === 0 ? (
                <div className="bg-white border border-zinc-200 p-12 text-center">
                  <p className="font-display text-2xl text-zinc-900 mb-2">
                    No matching garments
                  </p>
                  <p className="text-sm text-zinc-500 mb-5">
                    Adjust your category selection or search term to view the full collection.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCategory('All');
                      setSearchQuery('');
                    }}
                    className="px-4 py-2 border border-zinc-200 text-xs font-medium text-zinc-900 hover:border-zinc-900"
                  >
                    Reset Filters
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
                  {visibleStorefrontProducts.map((product) => {
                    const isSoldOut = product.totalStock === 0;
                    const isLowStock =
                      product.totalStock > 0 && product.totalStock <= product.reorderThreshold;
                    const allSizesInStock = areAllSizesAvailable(product);
                    const sizeRange = getSizeRangeSummary(product.category);

                    return (
                      <article
                        key={product.id}
                        className="group bg-white border border-zinc-200 flex flex-col transition-transform duration-200 hover:-translate-y-0.5"
                      >
                        <button
                          type="button"
                          onClick={() => setActiveProduct(product)}
                          className="aspect-[4/3] w-full bg-zinc-100 overflow-hidden text-left focus-visible:outline-2 focus-visible:outline-blue-700"
                        >
                          <img
                            src={product.imageUrl}
                            alt={product.name}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                          />
                        </button>

                        <div className="p-6 flex-1 flex flex-col justify-between gap-4">
                          <div>
                            <div className="flex items-center justify-between gap-2 text-xs text-zinc-500 mb-1.5">
                              <span>
                                {CATEGORY_LABELS[product.category]} ·{' '}
                                <span className="font-mono">{product.sku}</span>
                              </span>
                              <span
                                className={`tabular-nums ${
                                  isSoldOut
                                    ? 'text-red-700 font-medium'
                                    : allSizesInStock
                                      ? 'text-emerald-700 font-medium'
                                      : isLowStock
                                        ? 'text-amber-700 font-medium'
                                        : 'text-zinc-500'
                                }`}
                              >
                                {isSoldOut
                                  ? 'Sold out'
                                  : allSizesInStock
                                    ? `All sizes (${sizeRange})`
                                    : isLowStock
                                      ? `Low stock (${product.totalStock})`
                                      : `${product.totalStock} available`}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => setActiveProduct(product)}
                              className="text-left"
                            >
                              <h2 className="text-base font-semibold text-zinc-900 group-hover:text-blue-700 transition-colors">
                                {product.name}
                              </h2>
                            </button>
                            <p className="text-xs text-zinc-500 mt-1">{product.material}</p>
                          </div>

                          <div className="flex items-center justify-between pt-3 border-t border-zinc-100">
                            <div>
                              <span className="text-[15px] font-medium text-zinc-900 tabular-nums">
                                {formatCurrency(product.priceCents)}
                              </span>
                              <span className="text-[11px] text-zinc-500 ml-2">Fixed price</span>
                            </div>
                            <button
                              type="button"
                              onClick={() => setActiveProduct(product)}
                              className="px-3.5 py-1.5 border border-zinc-200 text-xs font-medium text-zinc-900 hover:bg-zinc-900 hover:text-white hover:border-zinc-900 transition-colors whitespace-nowrap shrink-0"
                            >
                              Select Size
                            </button>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Section 3: Craftsmanship & Architecture Guarantees */}
            <section className="max-w-[1440px] mx-auto px-6 lg:px-10 py-14">
              <div className="border-t border-zinc-200 pt-12 grid grid-cols-1 md:grid-cols-2 gap-8">
                <div className="bg-white border border-zinc-200 p-8 flex items-start gap-4">
                  <ShieldCheck className="w-5 h-5 text-blue-700 shrink-0 mt-1" />
                  <div>
                    <h3 className="font-display text-2xl font-semibold text-zinc-900 mb-2">
                      Verified Payment Protection
                    </h3>
                    <p className="text-sm text-zinc-600 leading-relaxed">
                      Every checkout order—whether paid through TikurPay (Telebirr, CBE, M-Pesa,
                      Awash, BOA, Dashen, E-Birr) or bank card—is verified server-side against fixed
                      pricing and live size availability before order confirmation.
                    </p>
                  </div>
                </div>
                <div className="bg-white border border-zinc-200 p-8 flex items-start gap-4">
                  <Layers className="w-5 h-5 text-zinc-900 shrink-0 mt-1" />
                  <div>
                    <h3 className="font-display text-2xl font-semibold text-zinc-900 mb-2">
                      Shaka Mall Boutique &amp; Live Stock
                    </h3>
                    <p className="text-sm text-zinc-600 leading-relaxed">
                      Located at Shaka Mall in Shaggar City (Tel:{' '}
                      <a
                        href="tel:0708665711"
                        className="text-zinc-900 font-mono hover:underline tabular-nums"
                      >
                        0708665711
                      </a>
                      ) with worldwide delivery to any country. Every garment (XS–XL) and shoe
                      (EU 40–44) is stocked across all sizes at fixed prices, while purchases
                      reserve and decrement stockroom counts atomically in real time.
                    </p>
                  </div>
                </div>
              </div>
            </section>
          </>
        )}

        {activeView === 'orders' && (
          <OrdersView
            user={user}
            orders={orders}
            loading={ordersLoading}
            onSignIn={() => void handleSignIn()}
            onBackToStore={() => handleNavigateStore('All')}
          />
        )}

        {activeView === 'inventory' && (
          <InventoryDashboard
            user={user}
            isAdmin={isAdmin}
            isCatalogSynced={isCatalogSynced}
            products={firestoreProducts}
            orders={orders}
            movements={movements}
            onSignIn={handleSignIn}
          />
        )}
      </main>

      {/* Quiet Editorial Footer */}
      <footer className="border-t border-zinc-200 bg-white mt-12">
        <div className="max-w-[1440px] mx-auto px-6 lg:px-10 py-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-zinc-500">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-display text-base font-semibold text-zinc-900">
              Hager Selam Brand Clothe Sales
            </span>
            <span aria-hidden="true">·</span>
            <span>Shaka Mall, Shaggar City</span>
            <span aria-hidden="true">·</span>
            <span>Worldwide delivery to any country</span>
            <span aria-hidden="true">·</span>
            <a
              href="tel:0708665711"
              className="font-mono text-zinc-800 hover:underline tabular-nums"
            >
              0708665711
            </a>
          </div>
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => handleNavigateStore('All')}
              className="hover:text-zinc-900 transition-colors"
            >
              Collection
            </button>
            <button
              type="button"
              onClick={() => setActiveView('orders')}
              className="hover:text-zinc-900 transition-colors"
            >
              Order Tracking
            </button>
            <button
              type="button"
              onClick={() => setActiveView('inventory')}
              className="hover:text-zinc-900 transition-colors"
            >
              Inventory Console
            </button>
          </div>
        </div>
      </footer>

      {activeProduct && (
        <ProductModal
          product={activeProduct}
          allProducts={displayProducts}
          isCatalogSynced={isCatalogSynced}
          onSelectProduct={setActiveProduct}
          onClose={() => setActiveProduct(null)}
          onAddToBag={handleAddToBag}
        />
      )}

      <CartCheckoutDrawer
        isOpen={isBagOpen}
        cart={cart}
        products={displayProducts}
        user={user}
        isCatalogSynced={isCatalogSynced}
        onClose={() => setIsBagOpen(false)}
        onUpdateQuantity={handleUpdateBagQty}
        onRemoveItem={handleRemoveBagItem}
        onClearCart={() => setCart([])}
        onSignIn={handleSignIn}
        onViewOrders={() => setActiveView('orders')}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <StorefrontApp />
    </ErrorBoundary>
  );
}
