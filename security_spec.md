# Security Specification & Threat Model — Kestrel & Loom

## 1. Data Invariants
1. **Product Integrity & Stock Math**: Every product document must have `totalStock == stockXS + stockS + stockM + stockL + stockXL`, non-negative integer size stocks, and `priceCents >= 100`. Non-admin verified buyers may ONLY decrement stock fields during checkout (`incoming().totalStock < existing().totalStock`) and can never alter price, SKU, name, or active flags.
2. **Order Ownership & PII Isolation**: Every order belongs to `userId == request.auth.uid`. Customers can only `get` or `list` their own orders (`resource.data.userId == request.auth.uid`); admins can read and advance fulfillment status (`paid -> preparing -> shipped -> delivered`). Orders cannot be deleted.
3. **Order Line-Item Master Gate**: `/orders/{orderId}/items/{itemId}` inherits access strictly from its parent `/orders/{orderId}` document via `get()` and requires `exists(/products/{productId})` on creation.
4. **Append-Only Inventory Ledger**: `/inventoryMovements/{movementId}` is immutable once written (`update: false`, `delete: false`). Customers may only write negative `sale` deductions tied to an existing product and their own `actorId == request.auth.uid`; only admins may read the ledger or log `restock`, `adjustment`, `initial`, or `return` entries.
5. **Private Shipping Profile Isolation**: `/users/{userId}/private/{docId}` is readable and writable exclusively by the owning verified user (`request.auth.uid == userId`).
6. **Admin Privilege Hardening**: Admin role checks rely strictly on verified email (`request.auth.token.email_verified == true && request.auth.token.email == 'fayemekonen4@gmail.com'`) or membership in `/admins/{uid}`. Clients can never self-promote into `/admins`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Shadow Field Injection on Product Create**: `{ ..., "isFeaturedHack": true }` -> Rejected by `keys().hasOnly(...)`.
2. **Price Tampering on Customer Checkout**: Customer updates `/products/wool-coat` changing `priceCents` from `54000` to `100` -> Rejected by `affectedKeys().hasOnly(['stockXS', ...])`.
3. **Stock Inflation by Customer**: Customer updates `/products/wool-coat` setting `stockM: 999` -> Rejected by `incoming().stockM <= existing().stockM && incoming().totalStock < existing().totalStock`.
4. **Stock Sum Desynchronization**: Customer sets `stockM: 2` while leaving `totalStock` unchanged -> Rejected by `totalStock == stockXS + stockS + stockM + stockL + stockXL`.
5. **Unverified Email Purchase**: Unverified auth token attempts to create `/orders/{id}` -> Rejected by `request.auth.token.email_verified == true`.
6. **Order Identity Spoofing**: User A creates `/orders/ord_1` with `userId: "user_B"` -> Rejected by `incoming().userId == request.auth.uid`.
7. **PII Blanket Order Scrape**: User A runs `list` on `/orders` without filtering by `userId == userA` -> Rejected by `resource.data.userId == request.auth.uid`.
8. **Customer Fulfillment Status Escalation**: User A updates their own `/orders/ord_1` from `paid` to `delivered` or lowers `totalCents` -> Rejected because only `isAdmin()` can update orders.
9. **Orphaned Order Line Item**: User creates `/orders/nonexistent/items/item_1` -> Rejected by `exists(/orders/{orderId})` Master Gate.
10. **Client-Spoofed Timestamp**: Payload passes backdated `createdAt` instead of `request.time` -> Rejected by `incoming().createdAt == request.time`.
11. **Path ID Poisoning**: Document ID contains spaces, slashes, or >128 chars -> Rejected by `isValidId()`.
12. **Self-Admin Privilege Escalation**: Non-admin user writes `/admins/{uid}` -> Rejected by `isAdmin()`.
