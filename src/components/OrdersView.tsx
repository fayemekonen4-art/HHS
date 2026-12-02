import { useState } from 'react';
import type { User } from 'firebase/auth';
import { ChevronDown, ChevronUp, Package, CheckCircle2, Truck, Clock, XCircle } from 'lucide-react';
import { fetchOrderItems } from '../services/storeService';
import { SHOE_SIZE_MAP, formatCurrency } from '../types/store';
import type { Order, OrderItem, OrderStatus } from '../types/store';

interface OrdersViewProps {
  user: User | null;
  orders: Order[];
  loading: boolean;
  onSignIn: () => void;
  onBackToStore: () => void;
}

function renderStatusLabel(status: OrderStatus) {
  switch (status) {
    case 'paid':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700">
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>Payment Verified</span>
        </span>
      );
    case 'preparing':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700">
          <Clock className="w-3.5 h-3.5" />
          <span>Preparing Shipment</span>
        </span>
      );
    case 'shipped':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-900">
          <Truck className="w-3.5 h-3.5" />
          <span>In Transit</span>
        </span>
      );
    case 'delivered':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
          <Package className="w-3.5 h-3.5" />
          <span>Delivered</span>
        </span>
      );
    case 'cancelled':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700">
          <XCircle className="w-3.5 h-3.5" />
          <span>Cancelled</span>
        </span>
      );
  }
}

function formatDate(ts: unknown): string {
  if (ts && typeof ts === 'object' && 'toDate' in ts && typeof (ts as { toDate: () => Date }).toDate === 'function') {
    return (ts as { toDate: () => Date }).toDate().toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }
  return 'Just now';
}

export function OrdersView({
  user,
  orders,
  loading,
  onSignIn,
  onBackToStore,
}: OrdersViewProps) {
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
  const [lineItemsByOrder, setLineItemsByOrder] = useState<Record<string, OrderItem[]>>({});
  const [loadingItemsFor, setLoadingItemsFor] = useState<string | null>(null);

  const toggleExpand = async (orderId: string) => {
    if (expandedOrderId === orderId) {
      setExpandedOrderId(null);
      return;
    }
    setExpandedOrderId(orderId);
    if (!lineItemsByOrder[orderId]) {
      setLoadingItemsFor(orderId);
      try {
        const items = await fetchOrderItems(orderId);
        setLineItemsByOrder((prev) => ({ ...prev, [orderId]: items }));
      } finally {
        setLoadingItemsFor(null);
      }
    }
  };

  if (!user) {
    return (
      <section className="max-w-2xl mx-auto px-6 py-20 text-center">
        <p className="text-xs text-zinc-500 mb-2">Customer Account</p>
        <h1 className="font-display text-4xl font-semibold text-zinc-900 mb-4">
          Order History &amp; Tracking
        </h1>
        <p className="text-sm text-zinc-600 mb-8 max-w-md mx-auto leading-relaxed">
          Sign in with your Google account to inspect verified payment receipts, shipment status,
          and itemized garment orders.
        </p>
        <button
          type="button"
          onClick={onSignIn}
          className="px-6 py-3 bg-zinc-900 text-white text-sm font-medium hover:bg-zinc-800 transition-colors"
        >
          Sign in with Google
        </button>
      </section>
    );
  }

  return (
    <section className="max-w-[1200px] mx-auto px-6 lg:px-10 py-12">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-8 border-b border-zinc-200 mb-8">
        <div>
          <p className="text-xs text-zinc-500 mb-1">Verified Account · {user.email}</p>
          <h1 className="font-display text-3xl lg:text-4xl font-semibold text-zinc-900">
            Your Orders
          </h1>
        </div>
        <button
          type="button"
          onClick={onBackToStore}
          className="px-4 py-2 border border-zinc-200 bg-white text-xs font-medium text-zinc-900 hover:border-zinc-900 transition-colors self-start sm:self-auto"
        >
          Continue Shopping
        </button>
      </div>

      {loading ? (
        <div className="py-16 text-center text-sm text-zinc-500">Loading order records...</div>
      ) : orders.length === 0 ? (
        <div className="bg-white border border-zinc-200 p-12 text-center">
          <h2 className="font-display text-2xl font-semibold text-zinc-900 mb-2">
            No orders placed yet
          </h2>
          <p className="text-sm text-zinc-600 mb-6">
            Completed purchases and payment receipts will appear here immediately after checkout.
          </p>
          <button
            type="button"
            onClick={onBackToStore}
            className="px-5 py-2.5 bg-zinc-900 text-white text-sm font-medium hover:bg-zinc-800 transition-colors"
          >
            Browse Collection
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {orders.map((order) => {
            const isExpanded = expandedOrderId === order.id;
            const items = lineItemsByOrder[order.id] || [];
            return (
              <div key={order.id} className="bg-white border border-zinc-200">
                <div className="p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
                      <span className="font-mono text-zinc-900 font-medium">{order.id}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatDate(order.createdAt)}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {order.paymentMethodBrand} •••• {order.paymentLast4}
                      </span>
                    </div>
                    <p className="text-sm font-medium text-zinc-900">{order.itemsSummary}</p>
                    <p className="text-xs text-zinc-500">
                      Ship to: {order.customerName}, {order.shippingAddress}, {order.shippingCity}{' '}
                      {order.shippingPostalCode}, {order.shippingCountry}
                    </p>
                  </div>

                  <div className="flex items-center justify-between lg:justify-end gap-6 pt-3 lg:pt-0 border-t lg:border-t-0 border-zinc-100">
                    <div className="text-left lg:text-right">
                      <div className="mb-1">{renderStatusLabel(order.status)}</div>
                      <p className="text-base font-semibold text-zinc-900 tabular-nums">
                        {formatCurrency(order.totalCents)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void toggleExpand(order.id)}
                      className="px-3 py-2 border border-zinc-200 text-xs font-medium text-zinc-700 hover:text-zinc-900 hover:border-zinc-900 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <span>Receipt</span>
                      {isExpanded ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="border-t border-zinc-200 bg-zinc-50 p-6">
                    {loadingItemsFor === order.id ? (
                      <p className="text-xs text-zinc-500">Loading line items...</p>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
                        <div className="md:col-span-2">
                          <h3 className="text-xs font-medium text-zinc-500 mb-3">
                            Itemized Garments
                          </h3>
                          <div className="divide-y divide-zinc-200 border border-zinc-200 bg-white">
                            {items.map((item) => (
                              <div
                                key={item.id}
                                className="p-3.5 flex items-center justify-between gap-4 text-sm"
                              >
                                <div>
                                  <p className="font-medium text-zinc-900">{item.productName}</p>
                                  <p className="text-xs text-zinc-500 font-mono">
                                    {item.sku} · Size{' '}
                                    {item.sku.startsWith('HS-FTW-')
                                      ? SHOE_SIZE_MAP[item.size]
                                      : item.size}{' '}
                                    · Qty {item.quantity}
                                  </p>
                                </div>
                                <p className="font-medium text-zinc-900 tabular-nums">
                                  {formatCurrency(item.lineTotalCents)}
                                </p>
                              </div>
                            ))}
                          </div>
                        </div>

                        <div className="bg-white border border-zinc-200 p-4 space-y-2.5 text-xs">
                          <h3 className="font-medium text-zinc-900 pb-2 border-b border-zinc-100">
                            Payment Summary
                          </h3>
                          <div className="flex justify-between text-zinc-600">
                            <span>Subtotal</span>
                            <span className="tabular-nums">
                              {formatCurrency(order.subtotalCents)}
                            </span>
                          </div>
                          <div className="flex justify-between text-zinc-600">
                            <span>Shipping</span>
                            <span className="tabular-nums">
                              {order.shippingCents === 0
                                ? 'Complimentary'
                                : formatCurrency(order.shippingCents)}
                            </span>
                          </div>
                          <div className="flex justify-between text-zinc-600">
                            <span>Estimated Tax</span>
                            <span className="tabular-nums">{formatCurrency(order.taxCents)}</span>
                          </div>
                          <div className="flex justify-between font-semibold text-zinc-900 pt-2 border-t border-zinc-100 text-sm">
                            <span>Total Paid</span>
                            <span className="tabular-nums">{formatCurrency(order.totalCents)}</span>
                          </div>
                          <div className="pt-2 border-t border-zinc-100 text-zinc-500 font-mono break-all">
                            Ref: {order.paymentIntentId}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
