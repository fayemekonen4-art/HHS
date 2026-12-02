/**
 * Dirty Dozen Security Rule Verification Cases
 * Verifies that adversarial payloads violate rule invariants and would receive PERMISSION_DENIED.
 */

export interface DirtyDozenCase {
  id: string;
  collectionPath: string;
  operation: 'create' | 'update' | 'get' | 'list' | 'delete';
  payload: Record<string, unknown>;
  expectedOutcome: 'PERMISSION_DENIED';
  enforcedByRule: string;
}

export const DIRTY_DOZEN_PAYLOADS: DirtyDozenCase[] = [
  {
    id: 'DD-01-shadow-field',
    collectionPath: '/products/wool_overcoat',
    operation: 'create',
    payload: { id: 'wool_overcoat', sku: 'KL-001', priceCents: 54000, ghostAdminFlag: true },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'isValidProduct(): data.keys().hasOnly([...]) + isAdmin()',
  },
  {
    id: 'DD-02-price-tamper',
    collectionPath: '/products/wool_overcoat',
    operation: 'update',
    payload: { priceCents: 100 },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'Customer branch affectedKeys().hasOnly([stockXS..XL, totalStock, updatedAt])',
  },
  {
    id: 'DD-03-stock-inflation',
    collectionPath: '/products/wool_overcoat',
    operation: 'update',
    payload: { stockM: 999, totalStock: 1010 },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'incoming().stockM <= existing().stockM && incoming().totalStock < existing().totalStock',
  },
  {
    id: 'DD-04-stock-desync',
    collectionPath: '/products/wool_overcoat',
    operation: 'update',
    payload: { stockM: 1, totalStock: 50 },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'incoming().totalStock == stockXS + stockS + stockM + stockL + stockXL',
  },
  {
    id: 'DD-05-unverified-email-order',
    collectionPath: '/orders/ord_1001',
    operation: 'create',
    payload: { id: 'ord_1001', userId: 'attacker_uid', status: 'paid' },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'request.auth.token.email_verified == true',
  },
  {
    id: 'DD-06-order-identity-spoof',
    collectionPath: '/orders/ord_1002',
    operation: 'create',
    payload: { id: 'ord_1002', userId: 'victim_uid', status: 'paid' },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'incoming().userId == request.auth.uid',
  },
  {
    id: 'DD-07-pii-blanket-list',
    collectionPath: '/orders',
    operation: 'list',
    payload: {},
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'allow list: if isSignedIn() && (resource.data.userId == request.auth.uid || isAdmin())',
  },
  {
    id: 'DD-08-order-status-escalation',
    collectionPath: '/orders/ord_1001',
    operation: 'update',
    payload: { status: 'delivered', totalCents: 100 },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'allow update on /orders/{orderId} restricted strictly to isAdmin()',
  },
  {
    id: 'DD-09-orphaned-order-item',
    collectionPath: '/orders/missing_order/items/item_1',
    operation: 'create',
    payload: { id: 'item_1', orderId: 'missing_order', productId: 'wool_overcoat', quantity: 1 },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'Master Gate get(/orders/$(orderId)).data.userId == request.auth.uid',
  },
  {
    id: 'DD-10-spoofed-timestamp',
    collectionPath: '/orders/ord_1003',
    operation: 'create',
    payload: { id: 'ord_1003', createdAt: '2020-01-01T00:00:00Z' },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'incoming().createdAt == request.time',
  },
  {
    id: 'DD-11-id-poisoning',
    collectionPath: '/products/bad$id..hack',
    operation: 'create',
    payload: { id: 'bad$id..hack' },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'isValidId(productId) regex ^[a-zA-Z0-9_\\-]+$',
  },
  {
    id: 'DD-12-self-admin-escalation',
    collectionPath: '/admins/attacker_uid',
    operation: 'create',
    payload: { uid: 'attacker_uid', email: 'attacker@example.com' },
    expectedOutcome: 'PERMISSION_DENIED',
    enforcedByRule: 'allow create: if isAdmin()',
  },
];
