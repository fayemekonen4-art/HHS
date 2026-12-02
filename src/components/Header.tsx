import type { ProductCategory } from '../types/store';

export type ActiveView = 'store' | 'orders' | 'inventory';

interface HeaderProps {
  activeView: ActiveView;
  selectedCategory: ProductCategory | 'All';
  bagCount: number;
  onNavigateStore: (category: ProductCategory | 'All') => void;
  onNavigateView: (view: ActiveView) => void;
  onOpenBag: () => void;
}

export function Header({
  activeView,
  selectedCategory,
  bagCount,
  onNavigateStore,
  onNavigateView,
  onOpenBag,
}: HeaderProps) {
  const linkClass = (isActive: boolean) =>
    `text-sm font-medium transition-colors whitespace-nowrap shrink-0 py-1 border-b ${
      isActive
        ? 'text-zinc-900 border-zinc-900'
        : 'text-zinc-500 border-transparent hover:text-zinc-900 hover:border-zinc-300'
    }`;

  return (
    <header className="sticky top-0 z-30 bg-[#FAFAFA]/95 backdrop-blur-sm border-b border-zinc-200">
      <div className="max-w-[1440px] mx-auto px-6 lg:px-10 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Single-element Brand Wordmark */}
        <button
          type="button"
          onClick={() => onNavigateStore('All')}
          className="font-display text-lg sm:text-xl lg:text-2xl font-semibold tracking-tight text-zinc-900 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-700"
        >
          Hager Selam Brand Clothe Sales
        </button>

        {/* Zone 2: 5 concise single-line navigation links */}
        <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-6">
          <button
            type="button"
            onClick={() => onNavigateStore('All')}
            className={linkClass(activeView === 'store' && selectedCategory === 'All')}
          >
            Collection
          </button>
          <button
            type="button"
            onClick={() => onNavigateStore('Footwear')}
            className={linkClass(activeView === 'store' && selectedCategory === 'Footwear')}
          >
            Shoes
          </button>
          <button
            type="button"
            onClick={() => onNavigateStore('Tops')}
            className={linkClass(activeView === 'store' && selectedCategory === 'Tops')}
          >
            Shirts
          </button>
          <button
            type="button"
            onClick={() => onNavigateView('orders')}
            className={linkClass(activeView === 'orders')}
          >
            Orders
          </button>
          <button
            type="button"
            onClick={() => onNavigateView('inventory')}
            className={linkClass(activeView === 'inventory')}
          >
            Inventory
          </button>
        </nav>

        {/* Zone 3: 1 primary action */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onOpenBag}
            className="px-4 py-2 bg-zinc-900 text-white text-xs font-medium tracking-wide hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0 tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          >
            Bag ({bagCount})
          </button>
        </div>
      </div>

      {/* Compact mobile navigation row */}
      <nav
        aria-label="Mobile navigation"
        className="flex md:hidden items-center gap-5 overflow-x-auto px-6 py-2 border-t border-zinc-200 bg-white"
      >
        <button
          type="button"
          onClick={() => onNavigateStore('All')}
          className={linkClass(activeView === 'store' && selectedCategory === 'All')}
        >
          Collection
        </button>
        <button
          type="button"
          onClick={() => onNavigateStore('Footwear')}
          className={linkClass(activeView === 'store' && selectedCategory === 'Footwear')}
        >
          Shoes
        </button>
        <button
          type="button"
          onClick={() => onNavigateStore('Tops')}
          className={linkClass(activeView === 'store' && selectedCategory === 'Tops')}
        >
          Shirts
        </button>
        <button
          type="button"
          onClick={() => onNavigateView('orders')}
          className={linkClass(activeView === 'orders')}
        >
          Orders
        </button>
        <button
          type="button"
          onClick={() => onNavigateView('inventory')}
          className={linkClass(activeView === 'inventory')}
        >
          Inventory
        </button>
      </nav>
    </header>
  );
}
