import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  X,
  Trash2,
  Plus,
  Minus,
  Lock,
  CheckCircle2,
  ArrowLeft,
  ShieldCheck,
  AlertCircle,
  ExternalLink,
} from 'lucide-react';
import {
  checkoutAndCreateOrder,
  fetchShippingProfile,
  saveShippingProfile,
} from '../services/storeService';
import {
  TIKURPAY_PROVIDERS,
  formatCurrency,
  formatSizeLabel,
  getStockForSize,
} from '../types/store';
import type {
  CartItem,
  GarmentSize,
  PaymentResult,
  Product,
  ShippingDetails,
  TikurPayProvider,
} from '../types/store';

interface CartCheckoutDrawerProps {
  isOpen: boolean;
  cart: CartItem[];
  products: Product[];
  user: User | null;
  isCatalogSynced: boolean;
  onClose: () => void;
  onUpdateQuantity: (productId: string, size: GarmentSize, delta: number) => void;
  onRemoveItem: (productId: string, size: GarmentSize) => void;
  onClearCart: () => void;
  onSignIn: () => Promise<void>;
  onViewOrders: () => void;
}

type DrawerStep = 'bag' | 'checkout' | 'confirmed';

function formatCardNumberInput(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 16);
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ');
}

function formatExpiryInput(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 4);
  if (digits.length >= 3) {
    return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  }
  return digits;
}

async function safeReadJson<T>(res: globalThis.Response): Promise<T & { error?: string }> {
  const text = await res.text();
  if (!text) {
    return {} as T & { error?: string };
  }
  try {
    return JSON.parse(text) as T & { error?: string };
  } catch {
    if (text.trimStart().startsWith('<')) {
      throw new Error(
        `Server returned an HTML response (HTTP ${res.status}). Wait a moment for the server to finish starting and try again.`,
      );
    }
    throw new Error(`Invalid response from payment server (HTTP ${res.status}).`);
  }
}

export function CartCheckoutDrawer({
  isOpen,
  cart,
  products,
  user,
  isCatalogSynced,
  onClose,
  onUpdateQuantity,
  onRemoveItem,
  onClearCart,
  onSignIn,
  onViewOrders,
}: CartCheckoutDrawerProps) {
  const [step, setStep] = useState<DrawerStep>('bag');
  const [gatewayMode, setGatewayMode] = useState<'stripe' | 'sandbox'>('sandbox');
  const [stripeTestMode, setStripeTestMode] = useState(false);
  const [tikurpayMode, setTikurpayMode] = useState<'live' | 'sandbox'>('sandbox');
  const [paymentMethod, setPaymentMethod] = useState<'tikurpay' | 'card'>('tikurpay');

  const [shipping, setShipping] = useState<ShippingDetails>({
    customerName: '',
    shippingAddress: '',
    shippingCity: '',
    shippingPostalCode: '',
    shippingCountry: 'Ethiopia',
  });
  const [saveProfile, setSaveProfile] = useState(true);

  const [tikurpayProvider, setTikurpayProvider] = useState<TikurPayProvider>('Telebirr');
  const [tikurpayRef, setTikurpayRef] = useState('');
  const [tikurpaySession, setTikurpaySession] = useState<{
    mode: 'live' | 'sandbox';
    paymentNumber: string;
    checkoutUrl: string | null;
    totalCents: number;
  } | null>(null);
  const [creatingSession, setCreatingSession] = useState(false);

  const [cardHolder, setCardHolder] = useState('');
  const [cardNumber, setCardNumber] = useState('');
  const [cardExpiry, setCardExpiry] = useState('');
  const [cardCvc, setCardCvc] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmedOrder, setConfirmedOrder] = useState<{
    orderId: string;
    payment: PaymentResult;
  } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    fetch('/api/payments/config')
      .then((res) => res.json())
      .then(
        (data: {
          gatewayMode?: 'stripe' | 'sandbox';
          stripeTestMode?: boolean;
          tikurpayMode?: 'live' | 'sandbox';
        }) => {
          if (data.gatewayMode) setGatewayMode(data.gatewayMode);
          setStripeTestMode(Boolean(data.stripeTestMode));
          if (data.tikurpayMode) setTikurpayMode(data.tikurpayMode);
        },
      )
      .catch(() => {
        // default to sandbox
      });
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !user) return;
    setShipping((prev) => ({
      ...prev,
      customerName: prev.customerName || user.displayName || '',
    }));
    setCardHolder((prev) => prev || user.displayName || '');
    fetchShippingProfile(user.uid)
      .then((profile) => {
        if (profile) setShipping(profile);
      })
      .catch(() => {
        // ignore if none saved
      });
  }, [isOpen, user]);

  if (!isOpen) return null;

  const subtotalCents = cart.reduce((sum, item) => sum + item.priceCents * item.quantity, 0);
  const shippingCents = subtotalCents === 0 ? 0 : subtotalCents >= 500000 ? 0 : 25000;
  const taxCents = Math.round(subtotalCents * 0.08);
  const totalCents = subtotalCents + shippingCents + taxCents;
  const freeShippingRemaining = Math.max(0, 500000 - subtotalCents);

  const fillTestVisa = () => {
    setCardHolder(shipping.customerName || user?.displayName || 'Atelier Guest');
    setCardNumber('4242 4242 4242 4242');
    setCardExpiry('12/29');
    setCardCvc('424');
    setErrorMsg(null);
  };

  const fillTestTikurPay = () => {
    setTikurpayRef('FT26094821');
    setErrorMsg(null);
  };

  const requestTikurPaySession = async (idToken: string) => {
    const res = await fetch('/api/payments/tikurpay/session', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        provider: tikurpayProvider,
        items: cart.map((item) => ({
          productId: item.productId,
          size: item.size,
          quantity: item.quantity,
        })),
      }),
    });
    const data = await safeReadJson<{
      mode?: 'live' | 'sandbox';
      paymentNumber?: string;
      checkoutUrl?: string | null;
      totalCents?: number;
    }>(res);
    if (!res.ok || !data.paymentNumber) {
      throw new Error(data.error || 'Unable to start TikurPay session.');
    }
    const nextSession = {
      mode: data.mode || tikurpayMode,
      paymentNumber: data.paymentNumber,
      checkoutUrl: data.checkoutUrl ?? null,
      totalCents: data.totalCents ?? totalCents,
    };
    setTikurpaySession(nextSession);
    return nextSession;
  };

  const handleGenerateTikurPaySession = async () => {
    setErrorMsg(null);
    if (!user) {
      setErrorMsg('Please sign in with Google before starting a TikurPay session.');
      return;
    }
    if (!isCatalogSynced) {
      setErrorMsg('Store inventory is currently in preview mode. Sign in as administrator to publish live catalog.');
      return;
    }
    setCreatingSession(true);
    try {
      const idToken = await user.getIdToken();
      await requestTikurPaySession(idToken);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to start TikurPay session.');
    } finally {
      setCreatingSession(false);
    }
  };

  const handleCheckoutSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!user) {
      setErrorMsg('Please sign in with Google before completing payment.');
      return;
    }
    if (!isCatalogSynced) {
      setErrorMsg('Store inventory is currently in preview mode. Sign in as administrator to publish live catalog.');
      return;
    }
    if (cart.length === 0) {
      setErrorMsg('Your bag is empty.');
      return;
    }

    setSubmitting(true);
    try {
      const idToken = await user.getIdToken();
      let paymentPayload: PaymentResult & { error?: string };

      if (paymentMethod === 'tikurpay') {
        const activeSession =
          tikurpaySession && tikurpaySession.totalCents === totalCents
            ? tikurpaySession
            : await requestTikurPaySession(idToken);

        if (activeSession.mode === 'live' && activeSession.checkoutUrl && !tikurpayRef.trim() && !tikurpaySession) {
          setSubmitting(false);
          return;
        }

        if (activeSession.mode === 'sandbox' && !tikurpayRef.trim()) {
          throw new Error('Enter your bank or mobile wallet transfer reference (e.g. FT26094821).');
        }

        const verifyRes = await fetch('/api/payments/tikurpay/verify', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            paymentNumber: activeSession.paymentNumber,
            provider: tikurpayProvider,
            transactionReference: tikurpayRef.trim(),
          }),
        });

        paymentPayload = await safeReadJson<PaymentResult>(verifyRes);
        if (!verifyRes.ok) {
          throw new Error(paymentPayload.error || 'TikurPay transfer verification did not confirm yet.');
        }
      } else {
        const [expMonthStr, expYearShort] = cardExpiry.split('/');
        const expMonth = Number(expMonthStr);
        const expYear = expYearShort ? 2000 + Number(expYearShort) : 0;

        const paymentRes = await fetch('/api/payments/process', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            items: cart.map((item) => ({
              productId: item.productId,
              size: item.size,
              quantity: item.quantity,
            })),
            card: {
              holderName: cardHolder.trim(),
              number: cardNumber.replace(/\s+/g, ''),
              expMonth,
              expYear,
              cvc: cardCvc.trim(),
            },
          }),
        });

        paymentPayload = await safeReadJson<PaymentResult>(paymentRes);
        if (!paymentRes.ok) {
          throw new Error(paymentPayload.error || 'Payment authorization declined.');
        }
      }

      const orderId = await checkoutAndCreateOrder(cart, shipping, paymentPayload, user);

      if (saveProfile) {
        await saveShippingProfile(user.uid, shipping).catch(() => {
          // Non-blocking profile save
        });
      }

      setConfirmedOrder({ orderId, payment: paymentPayload });
      onClearCart();
      setTikurpaySession(null);
      setTikurpayRef('');
      setCardNumber('');
      setCardCvc('');
      setCardExpiry('');
      setStep('confirmed');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to complete checkout.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleClose = () => {
    if (step === 'confirmed') {
      setStep('bag');
      setConfirmedOrder(null);
    }
    setErrorMsg(null);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-zinc-950/40 backdrop-blur-[2px] flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Shopping Bag and Checkout"
    >
      <div className="w-full max-w-lg bg-white h-full border-l border-zinc-200 flex flex-col">
        {/* Drawer Header */}
        <div className="px-6 py-5 border-b border-zinc-200 flex items-center justify-between">
          <div className="flex items-center gap-3">
            {step === 'checkout' && (
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  setStep('bag');
                }}
                aria-label="Back to bag"
                className="p-1 text-zinc-500 hover:text-zinc-900 transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <h2 className="font-display text-2xl font-semibold text-zinc-900">
              {step === 'bag'
                ? 'Shopping Bag'
                : step === 'checkout'
                  ? 'Secure Checkout'
                  : 'Order Confirmed'}
            </h2>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close drawer"
            className="p-2 -mr-2 text-zinc-500 hover:text-zinc-900 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6">
          {step === 'bag' && (
            <>
              {cart.length === 0 ? (
                <div className="py-20 text-center">
                  <p className="font-display text-2xl text-zinc-900 mb-2">Your bag is empty</p>
                  <p className="text-sm text-zinc-500 mb-6">
                    Select any garment from the collection to view sizing and live availability.
                  </p>
                  <button
                    type="button"
                    onClick={handleClose}
                    className="px-5 py-2.5 bg-zinc-900 text-white text-xs font-medium hover:bg-zinc-800 transition-colors"
                  >
                    Return to Collection
                  </button>
                </div>
              ) : (
                <div className="space-y-6">
                  <div className="bg-zinc-50 border border-zinc-200 px-4 py-3 text-xs text-zinc-700">
                    {freeShippingRemaining === 0
                      ? 'Worldwide delivery to any country — your order qualifies for complimentary express shipping.'
                      : `Worldwide delivery to any country — add ${formatCurrency(freeShippingRemaining)} more for complimentary express shipping.`}
                  </div>

                  <div className="divide-y divide-zinc-200 border-t border-b border-zinc-200">
                    {cart.map((item) => {
                      const liveProduct = products.find((p) => p.id === item.productId);
                      const maxAvailable = liveProduct
                        ? getStockForSize(liveProduct, item.size)
                        : item.quantity;

                      return (
                        <div key={`${item.productId}-${item.size}`} className="py-5 flex gap-4">
                          <div className="w-20 h-24 bg-zinc-100 shrink-0 overflow-hidden">
                            <img
                              src={item.imageUrl}
                              alt={item.name}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          </div>
                          <div className="flex-1 min-w-0 flex flex-col justify-between">
                            <div>
                              <div className="flex items-start justify-between gap-2">
                                <p className="text-sm font-medium text-zinc-900 truncate">
                                  {item.name}
                                </p>
                                <button
                                  type="button"
                                  onClick={() => onRemoveItem(item.productId, item.size)}
                                  aria-label={`Remove ${item.name}`}
                                  className="text-zinc-400 hover:text-red-700 transition-colors"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                              <p className="text-xs text-zinc-500 mt-0.5">
                                Size {formatSizeLabel(item.category, item.size)} ·{' '}
                                <span className="font-mono">{item.sku}</span> · Fixed price
                              </p>
                            </div>

                            <div className="flex items-center justify-between pt-3">
                              <div className="inline-flex items-center border border-zinc-200">
                                <button
                                  type="button"
                                  onClick={() => onUpdateQuantity(item.productId, item.size, -1)}
                                  aria-label="Decrease quantity"
                                  className="w-8 h-8 flex items-center justify-center text-zinc-600 hover:text-zinc-900"
                                >
                                  <Minus className="w-3.5 h-3.5" />
                                </button>
                                <span className="w-8 text-center text-xs font-medium tabular-nums">
                                  {item.quantity}
                                </span>
                                <button
                                  type="button"
                                  disabled={item.quantity >= maxAvailable}
                                  onClick={() => onUpdateQuantity(item.productId, item.size, 1)}
                                  aria-label="Increase quantity"
                                  className="w-8 h-8 flex items-center justify-center text-zinc-600 hover:text-zinc-900 disabled:text-zinc-300"
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                </button>
                              </div>
                              <p className="text-sm font-medium text-zinc-900 tabular-nums">
                                {formatCurrency(item.priceCents * item.quantity)}
                              </p>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}

          {step === 'checkout' && (
            <form id="checkout-form" onSubmit={handleCheckoutSubmit} className="space-y-6">
              {/* Auth Gate */}
              {!user ? (
                <div className="bg-zinc-50 border border-zinc-200 p-5">
                  <p className="text-sm font-medium text-zinc-900 mb-1">
                    Sign in to complete purchase
                  </p>
                  <p className="text-xs text-zinc-600 mb-4">
                    Verified Google Sign-In protects your payment receipt and order history.
                  </p>
                  <button
                    type="button"
                    onClick={() => void onSignIn()}
                    className="w-full py-2.5 bg-zinc-900 text-white text-xs font-medium hover:bg-zinc-800 transition-colors"
                  >
                    Sign in with Google
                  </button>
                </div>
              ) : (
                <div className="flex items-center justify-between text-xs bg-zinc-50 border border-zinc-200 px-4 py-3">
                  <span className="text-zinc-600">Account</span>
                  <span className="font-medium text-zinc-900">{user.email}</span>
                </div>
              )}

              {/* Shipping Details */}
              <div className="space-y-3">
                <h3 className="text-xs font-medium text-zinc-900 uppercase tracking-wider">
                  1. Shipping Destination
                </h3>
                <div>
                  <label className="block text-xs text-zinc-600 mb-1">Full Name</label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    value={shipping.customerName}
                    onChange={(e) => setShipping({ ...shipping, customerName: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-zinc-200 focus:outline-none focus:border-zinc-900"
                    placeholder="Alex Mercer"
                  />
                </div>
                <div>
                  <label className="block text-xs text-zinc-600 mb-1">Street Address</label>
                  <input
                    type="text"
                    required
                    minLength={5}
                    maxLength={240}
                    value={shipping.shippingAddress}
                    onChange={(e) => setShipping({ ...shipping, shippingAddress: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-zinc-200 focus:outline-none focus:border-zinc-900"
                    placeholder="420 Mercer Street, Apt 4B"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-zinc-600 mb-1">City</label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={80}
                      value={shipping.shippingCity}
                      onChange={(e) => setShipping({ ...shipping, shippingCity: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-zinc-200 focus:outline-none focus:border-zinc-900"
                      placeholder="New York"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-zinc-600 mb-1">Postal Code</label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={24}
                      value={shipping.shippingPostalCode}
                      onChange={(e) =>
                        setShipping({ ...shipping, shippingPostalCode: e.target.value })
                      }
                      className="w-full px-3 py-2 text-sm border border-zinc-200 focus:outline-none focus:border-zinc-900"
                      placeholder="10013"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="shipping-country" className="block text-xs text-zinc-600 mb-1">
                    Country (Worldwide Delivery)
                  </label>
                  <input
                    id="shipping-country"
                    type="text"
                    list="worldwide-countries"
                    required
                    minLength={2}
                    maxLength={60}
                    value={shipping.shippingCountry}
                    onChange={(e) => setShipping({ ...shipping, shippingCountry: e.target.value })}
                    placeholder="Enter any country worldwide"
                    className="w-full px-3 py-2 text-sm border border-zinc-200 focus:outline-none focus:border-zinc-900"
                  />
                  <datalist id="worldwide-countries">
                    <option value="Ethiopia" />
                    <option value="Kenya" />
                    <option value="United Arab Emirates" />
                    <option value="Saudi Arabia" />
                    <option value="United States" />
                    <option value="United Kingdom" />
                    <option value="Canada" />
                    <option value="Germany" />
                    <option value="France" />
                    <option value="Italy" />
                    <option value="Netherlands" />
                    <option value="Sweden" />
                    <option value="South Africa" />
                    <option value="Nigeria" />
                    <option value="Ghana" />
                    <option value="Australia" />
                    <option value="Japan" />
                    <option value="Turkey" />
                  </datalist>
                  <p className="text-[11px] text-zinc-500 mt-1">
                    We deliver to any country worldwide — select or enter any destination country.
                  </p>
                </div>
                <label className="flex items-center gap-2 text-xs text-zinc-600 pt-1">
                  <input
                    type="checkbox"
                    checked={saveProfile}
                    onChange={(e) => setSaveProfile(e.target.checked)}
                    className="accent-zinc-900"
                  />
                  <span>Save shipping address securely to my private profile</span>
                </label>
              </div>

              {/* Payment Gateway */}
              <div className="space-y-4 pt-4 border-t border-zinc-200">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-medium text-zinc-900 uppercase tracking-wider flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5" />
                    <span>2. Payment Gateway</span>
                  </h3>
                  {paymentMethod === 'tikurpay' && tikurpayMode === 'sandbox' && (
                    <button
                      type="button"
                      onClick={fillTestTikurPay}
                      className="text-xs font-medium text-blue-700 hover:underline"
                    >
                      Fill Test Reference
                    </button>
                  )}
                  {paymentMethod === 'card' && (gatewayMode === 'sandbox' || stripeTestMode) && (
                    <button
                      type="button"
                      onClick={fillTestVisa}
                      className="text-xs font-medium text-blue-700 hover:underline"
                    >
                      Fill Test Visa
                    </button>
                  )}
                </div>

                {/* Method Switcher */}
                <div className="grid grid-cols-2 gap-1 p-1 bg-zinc-100 border border-zinc-200">
                  <button
                    type="button"
                    onClick={() => {
                      setPaymentMethod('tikurpay');
                      setErrorMsg(null);
                    }}
                    className={`py-2 px-3 text-xs font-medium transition-colors ${
                      paymentMethod === 'tikurpay'
                        ? 'bg-white text-zinc-900 shadow-xs'
                        : 'text-zinc-600 hover:text-zinc-900'
                    }`}
                  >
                    TikurPay (ETB)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPaymentMethod('card');
                      setErrorMsg(null);
                    }}
                    className={`py-2 px-3 text-xs font-medium transition-colors ${
                      paymentMethod === 'card'
                        ? 'bg-white text-zinc-900 shadow-xs'
                        : 'text-zinc-600 hover:text-zinc-900'
                    }`}
                  >
                    Bank Card
                  </button>
                </div>

                {paymentMethod === 'tikurpay' ? (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between text-xs bg-zinc-50 border border-zinc-200 px-3 py-2 text-zinc-600">
                      <span className="flex items-center gap-1.5">
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
                        <span>
                          {tikurpayMode === 'live'
                            ? 'TikurPay Gateway (Live ETB)'
                            : 'TikurPay Gateway (Sandbox)'}
                        </span>
                      </span>
                      <span>Ethiopian Banks &amp; Wallets</span>
                    </div>

                    <div>
                      <p className="block text-xs text-zinc-600 mb-1.5">
                        Select Ethiopian Bank or Wallet
                      </p>
                      <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5">
                        {TIKURPAY_PROVIDERS.map((provider) => {
                          const active = tikurpayProvider === provider;
                          return (
                            <button
                              key={provider}
                              type="button"
                              onClick={() => setTikurpayProvider(provider)}
                              className={`py-2 px-2 text-xs font-medium border transition-colors ${
                                active
                                  ? 'border-zinc-900 bg-zinc-900 text-white'
                                  : 'border-zinc-200 bg-white text-zinc-800 hover:border-zinc-900'
                              }`}
                            >
                              {provider}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="bg-zinc-50 border border-zinc-200 p-3.5 space-y-2.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-zinc-600">TikurPay Tracking Session</span>
                        {!tikurpaySession || tikurpaySession.totalCents !== totalCents ? (
                          <button
                            type="button"
                            disabled={creatingSession || !user}
                            onClick={() => void handleGenerateTikurPaySession()}
                            className="text-blue-700 font-medium hover:underline disabled:text-zinc-400"
                          >
                            {creatingSession ? 'Creating...' : 'Generate Session ID'}
                          </button>
                        ) : (
                          <span className="font-mono font-semibold text-zinc-900">
                            {tikurpaySession.paymentNumber}
                          </span>
                        )}
                      </div>

                      {tikurpaySession && tikurpaySession.totalCents === totalCents && (
                        <div className="pt-2 border-t border-zinc-200 space-y-2">
                          <p className="text-zinc-600 leading-relaxed">
                            Send exact fixed total{' '}
                            <span className="font-semibold text-zinc-900 tabular-nums">
                              {formatCurrency(tikurpaySession.totalCents)}
                            </span>{' '}
                            via <span className="font-medium text-zinc-900">{tikurpayProvider}</span>.
                          </p>
                          {tikurpaySession.checkoutUrl && (
                            <a
                              href={tikurpaySession.checkoutUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-zinc-900 text-white text-xs font-medium hover:bg-zinc-800 transition-colors"
                            >
                              <span>Open TikurPay Checkout</span>
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          )}
                        </div>
                      )}
                    </div>

                    <div>
                      <label htmlFor="tikurpay-ref" className="block text-xs text-zinc-600 mb-1">
                        {tikurpayMode === 'live'
                          ? 'Transfer Reference / Receipt Code (optional if paid via link)'
                          : 'Transfer Reference / Receipt Code'}
                      </label>
                      <input
                        id="tikurpay-ref"
                        type="text"
                        required={tikurpayMode === 'sandbox'}
                        minLength={4}
                        maxLength={300}
                        value={tikurpayRef}
                        onChange={(e) => setTikurpayRef(e.target.value)}
                        className="w-full px-3 py-2 text-sm font-mono border border-zinc-200 focus:outline-none focus:border-zinc-900"
                        placeholder="FT26094821 or https://..."
                      />
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between text-xs bg-zinc-50 border border-zinc-200 px-3 py-2 text-zinc-600">
                      <span className="flex items-center gap-1.5">
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
                        <span>
                          {gatewayMode === 'stripe'
                            ? stripeTestMode
                              ? 'Stripe PaymentIntent (Test Mode)'
                              : 'Stripe PaymentIntent (Live)'
                            : 'Server-Verified Card Gateway (Sandbox)'}
                        </span>
                      </span>
                      <span>TLS · Luhn Verified</span>
                    </div>

                    <div>
                      <label className="block text-xs text-zinc-600 mb-1">Name on Card</label>
                      <input
                        type="text"
                        required
                        minLength={2}
                        value={cardHolder}
                        onChange={(e) => setCardHolder(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-zinc-200 focus:outline-none focus:border-zinc-900"
                        placeholder="Alex Mercer"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-zinc-600 mb-1">Card Number</label>
                      <input
                        type="text"
                        inputMode="numeric"
                        required
                        value={cardNumber}
                        onChange={(e) => setCardNumber(formatCardNumberInput(e.target.value))}
                        className="w-full px-3 py-2 text-sm font-mono border border-zinc-200 focus:outline-none focus:border-zinc-900 tabular-nums"
                        placeholder="4242 4242 4242 4242"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs text-zinc-600 mb-1">Expiration (MM/YY)</label>
                        <input
                          type="text"
                          inputMode="numeric"
                          required
                          maxLength={5}
                          value={cardExpiry}
                          onChange={(e) => setCardExpiry(formatExpiryInput(e.target.value))}
                          className="w-full px-3 py-2 text-sm font-mono border border-zinc-200 focus:outline-none focus:border-zinc-900 tabular-nums"
                          placeholder="12/29"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-zinc-600 mb-1">CVC</label>
                        <input
                          type="password"
                          inputMode="numeric"
                          required
                          minLength={3}
                          maxLength={4}
                          value={cardCvc}
                          onChange={(e) => setCardCvc(e.target.value.replace(/\D/g, '').slice(0, 4))}
                          className="w-full px-3 py-2 text-sm font-mono border border-zinc-200 focus:outline-none focus:border-zinc-900 tabular-nums"
                          placeholder="424"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {errorMsg && (
                <div className="flex items-start gap-2 text-xs text-red-700 bg-red-50 border border-red-200 p-3">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}
            </form>
          )}

          {step === 'confirmed' && confirmedOrder && (
            <div className="py-6 space-y-6">
              <div className="bg-emerald-50 border border-emerald-200 p-5 flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-zinc-900">
                    Order #{confirmedOrder.orderId} Confirmed — Preparing Shipment
                  </p>
                  <p className="text-xs text-zinc-600 mt-1">
                    Inventory has been reserved and deducted atomically from our studio stock.
                  </p>
                </div>
              </div>

              <div className="border border-zinc-200 divide-y divide-zinc-200 text-sm">
                <div className="p-4 flex justify-between">
                  <span className="text-zinc-500">Payment Reference</span>
                  <span className="font-mono text-xs text-zinc-900">
                    {confirmedOrder.payment.paymentIntentId}
                  </span>
                </div>
                <div className="p-4 flex justify-between">
                  <span className="text-zinc-500">Payment Method</span>
                  <span className="text-zinc-900">
                    {confirmedOrder.payment.brand} •••• {confirmedOrder.payment.last4}
                  </span>
                </div>
                <div className="p-4 flex justify-between">
                  <span className="text-zinc-500">Total Charged</span>
                  <span className="font-semibold text-zinc-900 tabular-nums">
                    {formatCurrency(confirmedOrder.payment.totalCents)}
                  </span>
                </div>
              </div>

              <div className="space-y-3">
                <button
                  type="button"
                  onClick={() => {
                    handleClose();
                    onViewOrders();
                  }}
                  className="w-full py-3 bg-zinc-900 text-white text-sm font-medium hover:bg-zinc-800 transition-colors"
                >
                  View Order History
                </button>
                <button
                  type="button"
                  onClick={handleClose}
                  className="w-full py-3 border border-zinc-200 text-zinc-900 text-sm font-medium hover:border-zinc-900 transition-colors"
                >
                  Continue Browsing
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Drawer Footer */}
        {step !== 'confirmed' && cart.length > 0 && (
          <div className="p-6 border-t border-zinc-200 bg-zinc-50 space-y-4">
            <div className="space-y-1.5 text-xs">
              <div className="flex justify-between text-zinc-600">
                <span>Subtotal (Fixed Retail Prices)</span>
                <span className="tabular-nums">{formatCurrency(subtotalCents)}</span>
              </div>
              <div className="flex justify-between text-zinc-600">
                <span>Worldwide Shipping</span>
                <span className="tabular-nums">
                  {shippingCents === 0 ? 'Complimentary' : formatCurrency(shippingCents)}
                </span>
              </div>
              <div className="flex justify-between text-zinc-600">
                <span>Estimated Tax (8%)</span>
                <span className="tabular-nums">{formatCurrency(taxCents)}</span>
              </div>
              <div className="flex justify-between text-sm font-semibold text-zinc-900 pt-2 border-t border-zinc-200">
                <span>Total</span>
                <span className="tabular-nums">{formatCurrency(totalCents)}</span>
              </div>
            </div>

            {step === 'bag' ? (
              <button
                type="button"
                onClick={() => setStep('checkout')}
                className="w-full py-3.5 bg-zinc-900 text-white text-sm font-medium hover:bg-zinc-800 transition-colors"
              >
                Proceed to Checkout
              </button>
            ) : (
              <button
                type="submit"
                form="checkout-form"
                disabled={submitting || !user}
                className="w-full py-3.5 bg-blue-700 text-white text-sm font-medium hover:bg-blue-800 disabled:bg-zinc-300 disabled:text-zinc-500 transition-colors tabular-nums"
              >
                {submitting
                  ? paymentMethod === 'tikurpay'
                    ? 'Verifying TikurPay Transfer...'
                    : 'Authorizing Payment...'
                  : paymentMethod === 'tikurpay'
                    ? `Verify & Pay ${formatCurrency(totalCents)} via TikurPay`
                    : `Pay ${formatCurrency(totalCents)}`}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
