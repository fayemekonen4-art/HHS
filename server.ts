import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { Request, Response } from 'express';
import Stripe from 'stripe';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const EPHEMERAL_SIGNING_KEY = crypto.randomBytes(32);

interface FirebaseAppletConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
}

function loadFirebaseConfig(): FirebaseAppletConfig {
  const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
  const raw = fs.readFileSync(configPath, 'utf-8');
  return JSON.parse(raw) as FirebaseAppletConfig;
}

const firebaseConfig = loadFirebaseConfig();

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{2,64}$/;
const VALID_PAYMENT_NUMBER_REGEX = /^[A-Za-z0-9-]{6,40}$/;
const VALID_TRANSFER_REF_ID_REGEX = /^[A-Za-z0-9_.-]{4,80}$/;
const VALID_RECEIPT_URL_REGEX = /^https:\/\/[^\s<>"]{8,300}$/i;
const VALID_SIZES = new Set(['XS', 'S', 'M', 'L', 'XL']);
const TIKURPAY_API_BASE = 'https://tikurpays.et';
const TIKURPAY_BANK_SLUGS: Record<string, string> = {
  Telebirr: 'telebirr',
  CBE: 'cbe',
  'M-Pesa': 'mpesa',
  Awash: 'awash',
  BOA: 'boa',
  Dashen: 'dashen',
  'E-Birr': 'ebirr',
};
const TIKURPAY_PROVIDERS = new Set(Object.keys(TIKURPAY_BANK_SLUGS));

function isValidTransferRef(value: string): boolean {
  return VALID_TRANSFER_REF_ID_REGEX.test(value) || VALID_RECEIPT_URL_REGEX.test(value);
}

async function readUpstreamJson<T>(res: globalThis.Response): Promise<T | null> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

function isTikurPayConfirmed(payload: {
  verified?: boolean;
  paid?: boolean;
  success?: boolean;
  status?: string;
} | null): boolean {
  if (!payload) return false;
  const statusStr = String(payload.status || '').trim().toLowerCase();
  if (['yes', 'paid', 'verified', 'completed', 'success', 'succeeded'].includes(statusStr)) {
    return true;
  }
  if (payload.verified === true || payload.paid === true) {
    return true;
  }
  if (
    payload.success === true &&
    !['no', 'pending', 'unpaid', 'expired', 'failed', 'cancelled'].includes(statusStr)
  ) {
    return true;
  }
  return false;
}

interface CheckoutItemInput {
  productId: string;
  size: 'XS' | 'S' | 'M' | 'L' | 'XL';
  quantity: number;
}

interface VerifiedLine {
  productId: string;
  sku: string;
  name: string;
  size: 'XS' | 'S' | 'M' | 'L' | 'XL';
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
}

interface TikurPaySessionRecord {
  uid: string;
  mode: 'live' | 'sandbox';
  paymentNumber: string;
  checkoutUrl: string | null;
  subtotalCents: number;
  shippingCents: number;
  taxCents: number;
  totalCents: number;
  verifiedLines: VerifiedLine[];
  expiresAt: number;
}

const tikurpaySessions = new Map<string, TikurPaySessionRecord>();

function cleanupExpiredTikurPaySessions() {
  const now = Date.now();
  for (const [key, session] of tikurpaySessions.entries()) {
    if (session.expiresAt <= now) {
      tikurpaySessions.delete(key);
    }
  }
  while (tikurpaySessions.size > 500) {
    const oldestKey = tikurpaySessions.keys().next().value;
    if (!oldestKey) break;
    tikurpaySessions.delete(oldestKey);
  }
}

function sanitizeTikurPayCheckoutUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'tikurpays.et' || parsed.hostname.endsWith('.tikurpays.et'))
    ) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function extractNumericLast4(reference: string): string {
  const digits = reference.replace(/\D/g, '');
  if (digits.length >= 4) return digits.slice(-4);
  return digits.padStart(4, '0');
}

function signPaymentReceipt(paymentIntentId: string, uid: string, totalCents: number): string {
  const signingSecret = process.env.PAYMENT_SIGNING_SECRET
    ? Buffer.from(process.env.PAYMENT_SIGNING_SECRET, 'utf-8')
    : EPHEMERAL_SIGNING_KEY;

  const receiptPayload = `${paymentIntentId}:${uid}:${totalCents}`;
  return crypto.createHmac('sha256', signingSecret).update(receiptPayload).digest('hex');
}

interface CardInput {
  holderName: string;
  number: string;
  expMonth: number;
  expYear: number;
  cvc: string;
}

interface VerifiedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

interface FirestoreFieldValue {
  stringValue?: string;
  integerValue?: string;
  booleanValue?: boolean;
}

interface FirestoreDocumentResponse {
  fields?: Record<string, FirestoreFieldValue>;
}

function passesLuhn(digits: string): boolean {
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let digit = Number(digits[i]);
    if (Number.isNaN(digit)) return false;
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return digits.length >= 13 && digits.length <= 19 && sum % 10 === 0;
}

function detectCardBrand(digits: string): string {
  if (/^4/.test(digits)) return 'Visa';
  if (/^5[1-5]/.test(digits) || /^2(2[2-9]|[3-6]|7[01]|720)/.test(digits)) return 'Mastercard';
  if (/^3[47]/.test(digits)) return 'Amex';
  if (/^6(?:011|5)/.test(digits)) return 'Discover';
  return 'Card';
}

async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedUser | null> {
  if (!idToken || idToken.length > 4096) return null;
  const endpoint = `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseConfig.apiKey)}`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken }),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
  };
  const user = data.users?.[0];
  if (!user?.localId || !user?.email) return null;
  return {
    uid: user.localId,
    email: user.email,
    emailVerified: Boolean(user.emailVerified),
  };
}

async function fetchAuthoritativeProduct(
  productId: string,
  idToken: string,
): Promise<{
  id: string;
  sku: string;
  name: string;
  priceCents: number;
  active: boolean;
  stockBySize: Record<'XS' | 'S' | 'M' | 'L' | 'XL', number>;
} | null> {
  if (!VALID_ID_REGEX.test(productId)) return null;
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId,
  )}/databases/${encodeURIComponent(dbId)}/documents/products/${encodeURIComponent(productId)}`;

  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });
  if (!res.ok) return null;
  const doc = (await res.json()) as FirestoreDocumentResponse;
  const f = doc.fields;
  if (!f) return null;

  return {
    id: f.id?.stringValue ?? productId,
    sku: f.sku?.stringValue ?? '',
    name: f.name?.stringValue ?? '',
    priceCents: Number(f.priceCents?.integerValue ?? '0'),
    active: Boolean(f.active?.booleanValue),
    stockBySize: {
      XS: Number(f.stockXS?.integerValue ?? '0'),
      S: Number(f.stockS?.integerValue ?? '0'),
      M: Number(f.stockM?.integerValue ?? '0'),
      L: Number(f.stockL?.integerValue ?? '0'),
      XL: Number(f.stockXL?.integerValue ?? '0'),
    },
  };
}

async function requireVerifiedAuth(
  req: Request,
  res: Response,
): Promise<{ idToken: string; user: VerifiedUser } | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required before processing payment.' });
    return null;
  }
  const idToken = authHeader.slice('Bearer '.length).trim();
  const verifiedUser = await verifyFirebaseIdToken(idToken);
  if (!verifiedUser || !verifiedUser.emailVerified) {
    res.status(403).json({ error: 'Verified Google account required for checkout.' });
    return null;
  }
  return { idToken, user: verifiedUser };
}

async function computeVerifiedOrderTotals(
  items: CheckoutItemInput[] | undefined,
  idToken: string,
): Promise<
  | {
      ok: true;
      subtotalCents: number;
      shippingCents: number;
      taxCents: number;
      totalCents: number;
      verifiedLines: VerifiedLine[];
    }
  | { ok: false; status: number; error: string }
> {
  if (!Array.isArray(items) || items.length === 0 || items.length > 25) {
    return {
      ok: false,
      status: 400,
      error: 'Order must contain between 1 and 25 line items.',
    };
  }

  const requestedCounts = new Map<string, number>();
  const verifiedLines: VerifiedLine[] = [];

  for (const item of items) {
    if (
      !item ||
      typeof item.productId !== 'string' ||
      !VALID_ID_REGEX.test(item.productId) ||
      !VALID_SIZES.has(item.size) ||
      !Number.isInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > 20
    ) {
      return { ok: false, status: 400, error: 'Malformed cart item specification.' };
    }

    const key = `${item.productId}:${item.size}`;
    const accumulatedQty = (requestedCounts.get(key) ?? 0) + item.quantity;
    requestedCounts.set(key, accumulatedQty);

    const product = await fetchAuthoritativeProduct(item.productId, idToken);
    if (!product || !product.active) {
      return {
        ok: false,
        status: 404,
        error: `Garment "${item.productId}" is unavailable.`,
      };
    }
    const available = product.stockBySize[item.size];
    if (available < accumulatedQty) {
      return {
        ok: false,
        status: 409,
        error: `Insufficient inventory for ${product.name} (Size ${item.size}). Only ${available} remaining.`,
      };
    }
    if (product.priceCents < 100) {
      return { ok: false, status: 400, error: 'Invalid garment pricing configuration.' };
    }

    verifiedLines.push({
      productId: product.id,
      sku: product.sku,
      name: product.name,
      size: item.size,
      quantity: item.quantity,
      unitPriceCents: product.priceCents,
      lineTotalCents: product.priceCents * item.quantity,
    });
  }

  const subtotalCents = verifiedLines.reduce((acc, line) => acc + line.lineTotalCents, 0);
  const shippingCents = subtotalCents >= 500000 ? 0 : 25000;
  const taxCents = Math.round(subtotalCents * 0.08);
  const totalCents = subtotalCents + shippingCents + taxCents;

  return {
    ok: true,
    subtotalCents,
    shippingCents,
    taxCents,
    totalCents,
    verifiedLines,
  };
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/payments/config', (_req: Request, res: Response) => {
    const stripeKey = process.env.STRIPE_SECRET_KEY?.trim() || '';
    const tikurpayKey = process.env.TIKURPAY_API_KEY?.trim() || '';
    res.json({
      gatewayMode: stripeKey ? 'stripe' : 'sandbox',
      stripeTestMode: stripeKey.startsWith('sk_test_'),
      tikurpayMode: tikurpayKey ? 'live' : 'sandbox',
    });
  });

  app.post('/api/payments/tikurpay/session', async (req: Request, res: Response) => {
    try {
      const auth = await requireVerifiedAuth(req, res);
      if (!auth) return;

      const body = req.body as {
        items?: CheckoutItemInput[];
        provider?: string;
      };

      const totals = await computeVerifiedOrderTotals(body?.items, auth.idToken);
      if (!totals.ok) {
        res.status(totals.status).json({ error: totals.error });
        return;
      }

      const providerLabel =
        typeof body?.provider === 'string' && TIKURPAY_PROVIDERS.has(body.provider)
          ? body.provider
          : 'Telebirr';

      const tikurpayApiKey = process.env.TIKURPAY_API_KEY?.trim() || '';
      let paymentNumber = '';
      let checkoutUrl: string | null = null;
      let mode: 'live' | 'sandbox' = 'sandbox';

      if (tikurpayApiKey) {
        const amountEtb = Number((totals.totalCents / 100).toFixed(2));
        const description = `Hager Selam (${providerLabel}) · ${totals.verifiedLines.length} item(s)`;
        const apiRes = await fetch(`${TIKURPAY_API_BASE}/api/checkout/create`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': tikurpayApiKey,
          },
          body: JSON.stringify({
            amount: amountEtb,
            currency: 'ETB',
            description,
          }),
        });

        const payload =
          (await readUpstreamJson<{
            paymentNumber?: string;
            payment_number?: string;
            id?: string;
            checkout_url?: string;
            checkoutUrl?: string;
            url?: string;
            error?: string;
            message?: string;
            data?: {
              paymentNumber?: string;
              payment_number?: string;
              id?: string;
              checkout_url?: string;
              checkoutUrl?: string;
              url?: string;
            };
          }>(apiRes)) ?? {};

        const rawNumber =
          payload.paymentNumber ||
          payload.payment_number ||
          payload.data?.paymentNumber ||
          payload.data?.payment_number ||
          payload.data?.id ||
          payload.id;

        if (!apiRes.ok || !rawNumber || !VALID_PAYMENT_NUMBER_REGEX.test(rawNumber)) {
          res.status(502).json({
            error:
              payload.error ||
              payload.message ||
              `Unable to initialize TikurPay checkout session (HTTP ${apiRes.status}).`,
          });
          return;
        }

        paymentNumber = rawNumber;
        checkoutUrl = sanitizeTikurPayCheckoutUrl(
          payload.checkout_url ||
            payload.checkoutUrl ||
            payload.url ||
            payload.data?.checkout_url ||
            payload.data?.checkoutUrl ||
            payload.data?.url,
        );
        mode = 'live';
      } else {
        const year = new Date().getFullYear();
        paymentNumber = `PAY-${year}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        mode = 'sandbox';
      }

      cleanupExpiredTikurPaySessions();
      tikurpaySessions.set(paymentNumber, {
        uid: auth.user.uid,
        mode,
        paymentNumber,
        checkoutUrl,
        subtotalCents: totals.subtotalCents,
        shippingCents: totals.shippingCents,
        taxCents: totals.taxCents,
        totalCents: totals.totalCents,
        verifiedLines: totals.verifiedLines,
        expiresAt: Date.now() + 30 * 60 * 1000,
      });

      res.json({
        mode,
        paymentNumber,
        checkoutUrl,
        subtotalCents: totals.subtotalCents,
        shippingCents: totals.shippingCents,
        taxCents: totals.taxCents,
        totalCents: totals.totalCents,
        verifiedLines: totals.verifiedLines,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to start TikurPay session.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/payments/tikurpay/verify', async (req: Request, res: Response) => {
    try {
      const auth = await requireVerifiedAuth(req, res);
      if (!auth) return;

      const body = req.body as {
        paymentNumber?: string;
        provider?: string;
        transactionReference?: string;
      };

      const paymentNumber = typeof body?.paymentNumber === 'string' ? body.paymentNumber.trim() : '';
      if (!VALID_PAYMENT_NUMBER_REGEX.test(paymentNumber)) {
        res.status(400).json({ error: 'Valid TikurPay session number is required.' });
        return;
      }

      const provider = typeof body?.provider === 'string' ? body.provider.trim() : '';
      if (!TIKURPAY_PROVIDERS.has(provider)) {
        res.status(400).json({ error: 'Select a supported Ethiopian bank or mobile wallet.' });
        return;
      }

      cleanupExpiredTikurPaySessions();
      const session = tikurpaySessions.get(paymentNumber);
      if (!session || session.uid !== auth.user.uid) {
        res.status(404).json({
          error: 'TikurPay session expired or not found. Please start a new session.',
        });
        return;
      }

      const rawRef =
        typeof body?.transactionReference === 'string' ? body.transactionReference.trim() : '';

      if (session.mode === 'live') {
        const tikurpayApiKey = process.env.TIKURPAY_API_KEY?.trim() || '';
        if (!tikurpayApiKey) {
          res.status(500).json({ error: 'TikurPay API key is not configured on the server.' });
          return;
        }

        let isConfirmed = false;
        let failureMessage = '';

        if (rawRef) {
          if (!isValidTransferRef(rawRef)) {
            res.status(400).json({
              error: 'Enter a valid transfer reference ID or https:// receipt link.',
            });
            return;
          }

          const bankSlug = TIKURPAY_BANK_SLUGS[provider] || provider.toLowerCase();
          const verifyRes = await fetch(`${TIKURPAY_API_BASE}/api/checkout/verify`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-api-key': tikurpayApiKey,
            },
            body: JSON.stringify({
              paymentNumber,
              payment_number: paymentNumber,
              transactionLink: rawRef,
              reference: rawRef,
              transactionReference: rawRef,
              bank: bankSlug,
            }),
          });
          const verifyData = await readUpstreamJson<{
            verified?: boolean;
            paid?: boolean;
            success?: boolean;
            status?: string;
            error?: string;
            message?: string;
          }>(verifyRes);

          if (verifyRes.ok && isTikurPayConfirmed(verifyData)) {
            isConfirmed = true;
          } else {
            failureMessage = verifyData?.error || verifyData?.message || '';
          }
        }

        if (!isConfirmed) {
          const statusRes = await fetch(
            `${TIKURPAY_API_BASE}/api/checkout/status/${encodeURIComponent(paymentNumber)}`,
            {
              headers: {
                'x-api-key': tikurpayApiKey,
              },
            },
          );
          const statusData = await readUpstreamJson<{
            verified?: boolean;
            paid?: boolean;
            success?: boolean;
            status?: string;
            error?: string;
            message?: string;
          }>(statusRes);

          if (statusRes.ok && isTikurPayConfirmed(statusData)) {
            isConfirmed = true;
          } else if (!failureMessage) {
            failureMessage = statusData?.error || statusData?.message || '';
          }
        }

        if (!isConfirmed) {
          res.status(402).json({
            error:
              failureMessage ||
              'Transfer not yet confirmed on TikurPay. Complete your transfer and click Confirm again.',
          });
          return;
        }
      } else {
        if (!isValidTransferRef(rawRef)) {
          res.status(400).json({
            error:
              'Enter your bank or mobile wallet transfer reference (at least 4 characters).',
          });
          return;
        }
      }

      tikurpaySessions.delete(paymentNumber);

      const brand = `TikurPay (${provider})`.slice(0, 32);
      const last4 = extractNumericLast4(rawRef || paymentNumber);
      const signature = signPaymentReceipt(paymentNumber, auth.user.uid, session.totalCents);

      res.json({
        status: 'succeeded',
        paymentIntentId: paymentNumber,
        gatewayMode: 'tikurpay',
        brand,
        last4,
        subtotalCents: session.subtotalCents,
        shippingCents: session.shippingCents,
        taxCents: session.taxCents,
        totalCents: session.totalCents,
        verifiedLines: session.verifiedLines,
        signature,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'TikurPay verification failed.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/payments/process', async (req: Request, res: Response) => {
    try {
      const auth = await requireVerifiedAuth(req, res);
      if (!auth) return;

      const body = req.body as {
        items?: CheckoutItemInput[];
        card?: CardInput;
      };

      const totals = await computeVerifiedOrderTotals(body?.items, auth.idToken);
      if (!totals.ok) {
        res.status(totals.status).json({ error: totals.error });
        return;
      }

      // Validate card input (never logged or persisted)
      const card = body.card;
      if (!card || typeof card.holderName !== 'string' || card.holderName.trim().length < 2) {
        res.status(400).json({ error: 'Cardholder name is required.' });
        return;
      }
      const digits = typeof card.number === 'string' ? card.number.replace(/\D/g, '') : '';
      if (!passesLuhn(digits)) {
        res.status(400).json({ error: 'Invalid card number. Please check the digits and try again.' });
        return;
      }
      const expMonth = Number(card.expMonth);
      const expYear = Number(card.expYear);
      const now = new Date();
      const currentYear = now.getFullYear();
      const currentMonth = now.getMonth() + 1;
      if (
        !Number.isInteger(expMonth) ||
        expMonth < 1 ||
        expMonth > 12 ||
        !Number.isInteger(expYear) ||
        expYear < currentYear ||
        expYear > currentYear + 20 ||
        (expYear === currentYear && expMonth < currentMonth)
      ) {
        res.status(400).json({ error: 'Card expiration date is invalid or expired.' });
        return;
      }
      const cvcDigits = typeof card.cvc === 'string' ? card.cvc.replace(/\D/g, '') : '';
      if (cvcDigits.length < 3 || cvcDigits.length > 4) {
        res.status(400).json({ error: 'Security code (CVC) must be 3 or 4 digits.' });
        return;
      }

      const brand = detectCardBrand(digits);
      const last4 = digits.slice(-4);
      const stripeSecretKey = process.env.STRIPE_SECRET_KEY?.trim() || '';

      let paymentIntentId = '';
      let gatewayMode: 'stripe' | 'sandbox' = 'sandbox';

      if (stripeSecretKey) {
        const stripe = new Stripe(stripeSecretKey);
        if (stripeSecretKey.startsWith('sk_test_')) {
          const testPaymentMethod =
            brand === 'Mastercard'
              ? 'pm_card_mastercard'
              : brand === 'Amex'
                ? 'pm_card_amex'
                : 'pm_card_visa';
          const intent = await stripe.paymentIntents.create({
            amount: totals.totalCents,
            currency: 'usd',
            payment_method: testPaymentMethod,
            confirm: true,
            automatic_payment_methods: {
              enabled: true,
              allow_redirects: 'never',
            },
            metadata: {
              firebaseUid: auth.user.uid,
              itemCount: String(totals.verifiedLines.reduce((acc, l) => acc + l.quantity, 0)),
            },
            description: `Hager Selam Order (${totals.verifiedLines.length} styles)`,
          });
          if (intent.status !== 'succeeded') {
            res.status(402).json({ error: `Stripe payment status: ${intent.status}` });
            return;
          }
          paymentIntentId = intent.id;
          gatewayMode = 'stripe';
        } else {
          res.status(400).json({
            error: 'Live Stripe mode requires Stripe Elements client-side tokenization.',
          });
          return;
        }
      } else {
        paymentIntentId = `pay_kl_${crypto.randomBytes(10).toString('hex')}`;
        gatewayMode = 'sandbox';
      }

      const signature = signPaymentReceipt(paymentIntentId, auth.user.uid, totals.totalCents);

      res.json({
        status: 'succeeded',
        paymentIntentId,
        gatewayMode,
        brand,
        last4,
        subtotalCents: totals.subtotalCents,
        shippingCents: totals.shippingCents,
        taxCents: totals.taxCents,
        totalCents: totals.totalCents,
        verifiedLines: totals.verifiedLines,
        signature,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Payment processing failed.';
      res.status(500).json({ error: message });
    }
  });

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use((err: unknown, req: Request, res: Response, next: express.NextFunction) => {
    if (req.path.startsWith('/api')) {
      const msg = err instanceof Error ? err.message : 'Unexpected server error.';
      res.status(500).json({ error: msg });
      return;
    }
    next(err);
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Hager Selam server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
