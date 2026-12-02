import { useState } from 'react';
import { X, Check, AlertCircle } from 'lucide-react';
import {
  CATEGORY_LABELS,
  GARMENT_SIZES,
  areAllSizesAvailable,
  formatCurrency,
  formatSizeLabel,
  getSizeRangeSummary,
  getStockForSize,
} from '../types/store';
import type { GarmentSize, Product } from '../types/store';

interface ProductModalProps {
  product: Product;
  allProducts: Product[];
  isCatalogSynced: boolean;
  onSelectProduct: (product: Product) => void;
  onClose: () => void;
  onAddToBag: (product: Product, size: GarmentSize) => void;
}

const AIR_FORCE_SWATCHES: Record<string, { label: string; swatchClass: string }> = {
  air_force: { label: 'Triple White', swatchClass: 'bg-white border-zinc-300' },
  air_force_black: { label: 'Obsidian Black', swatchClass: 'bg-zinc-900 border-zinc-900' },
  air_force_blue: { label: 'University Blue', swatchClass: 'bg-blue-600 border-blue-600' },
  air_force_green: { label: 'Pine Green & Gum', swatchClass: 'bg-emerald-800 border-emerald-800' },
};

export function ProductModal({
  product,
  allProducts,
  isCatalogSynced,
  onSelectProduct,
  onClose,
  onAddToBag,
}: ProductModalProps) {
  const firstAvailableSize =
    GARMENT_SIZES.find((size) => getStockForSize(product, size) > 0) || 'M';
  const [selectedSize, setSelectedSize] = useState<GarmentSize>(firstAvailableSize);
  const [imageError, setImageError] = useState(false);

  const airForceVariants = product.id.startsWith('air_force')
    ? allProducts.filter((p) => p.active && p.id.startsWith('air_force'))
    : [];

  const selectedStock = getStockForSize(product, selectedSize);
  const allSizesInStock = areAllSizesAvailable(product);
  const selectedSizeLabel = formatSizeLabel(product.category, selectedSize);

  return (
    <div
      className="fixed inset-0 z-50 bg-zinc-950/50 backdrop-blur-[2px] flex items-center justify-center p-4 lg:p-8"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pdp-title"
    >
      <div className="bg-white border border-zinc-200 max-w-4xl w-full grid grid-cols-1 md:grid-cols-2 overflow-hidden max-h-[90vh] overflow-y-auto">
        {/* Left: Studio Product Image */}
        <div className="bg-zinc-100 relative min-h-[320px] md:min-h-[480px] flex items-center justify-center">
          {!imageError && product.imageUrl ? (
            <img
              src={product.imageUrl}
              alt={product.name}
              referrerPolicy="no-referrer"
              onError={() => setImageError(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="flex flex-col items-center justify-center p-8 text-center text-zinc-500">
              <span className="font-mono text-xs tracking-wider mb-1">{product.sku}</span>
              <span className="font-display text-xl text-zinc-800">{product.name}</span>
            </div>
          )}
        </div>

        {/* Right: Contiguous Purchase Module */}
        <div className="p-8 lg:p-10 flex flex-col justify-between">
          <div>
            <div className="flex items-start justify-between gap-4 mb-4">
              <div className="flex items-center gap-2 text-xs text-zinc-500">
                <span>{CATEGORY_LABELS[product.category]}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono">{product.sku}</span>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close garment details"
                className="p-2 -mr-2 -mt-2 text-zinc-500 hover:text-zinc-900 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <h2
              id="pdp-title"
              className="font-display text-3xl font-semibold text-zinc-900 leading-tight mb-2"
            >
              {product.name}
            </h2>
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 mb-6">
              <p className="text-lg font-medium text-zinc-900 tabular-nums">
                {formatCurrency(product.priceCents)}
              </p>
              <span className="text-xs text-zinc-500">
                Fixed price · Same price for all sizes ({getSizeRangeSummary(product.category)})
              </span>
            </div>

            <p className="text-sm text-zinc-600 leading-relaxed mb-6">{product.description}</p>

            <div className="border-t border-b border-zinc-200 py-4 mb-6">
              <p className="text-xs text-zinc-500 mb-1">Material Specification</p>
              <p className="text-sm text-zinc-900">{product.material}</p>
            </div>

            {airForceVariants.length > 1 && (
              <div className="mb-6">
                <p className="text-xs font-medium text-zinc-900 mb-2.5">Air Force Colorways</p>
                <div className="grid grid-cols-2 gap-2">
                  {airForceVariants.map((variant) => {
                    const meta = AIR_FORCE_SWATCHES[variant.id] || {
                      label: variant.name,
                      swatchClass: 'bg-zinc-400 border-zinc-400',
                    };
                    const active = variant.id === product.id;
                    return (
                      <button
                        key={variant.id}
                        type="button"
                        onClick={() => {
                          setImageError(false);
                          onSelectProduct(variant);
                        }}
                        className={`px-3 py-2 text-left text-xs font-medium border flex items-center gap-2 transition-colors ${
                          active
                            ? 'border-zinc-900 bg-zinc-900 text-white'
                            : 'border-zinc-200 bg-white text-zinc-800 hover:border-zinc-900'
                        }`}
                      >
                        <span
                          className={`w-3 h-3 rounded-full border shrink-0 ${meta.swatchClass}`}
                          aria-hidden="true"
                        />
                        <span className="truncate">{meta.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Size Selector */}
            <div className="mb-6">
              <div className="flex items-center justify-between text-xs mb-2.5">
                <span className="font-medium text-zinc-900">
                  Select Size{' '}
                  {allSizesInStock && (
                    <span className="font-normal text-emerald-700">· All sizes available</span>
                  )}
                </span>
                <span className="text-zinc-500 tabular-nums">
                  {selectedStock > 0
                    ? `${selectedStock} ${selectedStock === 1 ? 'unit' : 'units'} in stock`
                    : 'Out of stock'}
                </span>
              </div>
              <div className="grid grid-cols-5 gap-2">
                {GARMENT_SIZES.map((size) => {
                  const qty = getStockForSize(product, size);
                  const isSelected = selectedSize === size;
                  const out = qty <= 0;
                  const label = formatSizeLabel(product.category, size);
                  return (
                    <button
                      key={size}
                      type="button"
                      disabled={out}
                      onClick={() => setSelectedSize(size)}
                      className={`py-2.5 text-xs font-medium border transition-colors tabular-nums ${
                        out
                          ? 'border-zinc-200 bg-zinc-50 text-zinc-300 cursor-not-allowed line-through'
                          : isSelected
                            ? 'border-zinc-900 bg-zinc-900 text-white'
                            : 'border-zinc-200 bg-white text-zinc-900 hover:border-zinc-900'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="space-y-3">
            {!isCatalogSynced && (
              <div className="flex items-start gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 p-3">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Atelier catalog preview mode. Sign in as store administrator to publish live
                  inventory to Firestore before checkout.
                </span>
              </div>
            )}

            <button
              type="button"
              disabled={selectedStock <= 0}
              onClick={() => {
                onAddToBag(product, selectedSize);
                onClose();
              }}
              className="w-full py-3.5 px-6 bg-zinc-900 text-white text-sm font-medium hover:bg-zinc-800 disabled:bg-zinc-200 disabled:text-zinc-500 transition-colors flex items-center justify-center gap-2"
            >
              {selectedStock > 0 ? (
                <>
                  <span>Add Size {selectedSizeLabel} to Bag</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{formatCurrency(product.priceCents)}</span>
                </>
              ) : (
                <span>Unavailable in Size {selectedSizeLabel}</span>
              )}
            </button>

            <div className="flex items-center justify-center gap-2 text-xs text-zinc-500 pt-1 text-center">
              <Check className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
              <span>Fixed price for all clothes &amp; shoes · Worldwide delivery to any country</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
