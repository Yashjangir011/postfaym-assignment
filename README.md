# User Payout Management System LLD

## 1. Problem Summary

The system manages affiliate sales and user payouts with three core flows:

1. Advance payout for pending sales at 10% of earnings.
2. Final reconciliation when the sale becomes approved or rejected.
3. Withdrawal initiation with 24-hour throttling and recovery when the withdrawal later fails.

The design must be idempotent because jobs and reconciliation requests can be retried.

## 2. Core Design Principles

- Use a ledger-based wallet so every credit, debit, reserve, and reversal is auditable.
- Make advance payout idempotent at the sale level.
- Make final reconciliation idempotent by storing the last settled amount per sale and only applying the delta.
- Separate settlement money from withdrawal money. Sales create wallet balance; withdrawals reserve it; failed withdrawals release it back.
- Store money in the smallest currency unit to avoid floating-point errors.

## 3. Database Schema

### users

| column     | type      | notes       |
| ---------- | --------- | ----------- |
| user_id    | varchar   | primary key |
| created_at | timestamp |             |

### brands

| column     | type      | notes       |
| ---------- | --------- | ----------- |
| brand_id   | varchar   | primary key |
| created_at | timestamp |             |

### sales

| column             | type             | notes                                   |
| ------------------ | ---------------- | --------------------------------------- |
| sale_id            | varchar          | primary key                             |
| user_id            | varchar          | FK -> users.user_id                     |
| brand_id           | varchar          | FK -> brands.brand_id                   |
| earning_minor      | bigint           | currency in minor units                 |
| status             | enum             | pending, approved, rejected             |
| advance_payout_id  | varchar nullable | FK -> advance_payouts.advance_payout_id |
| advance_paid_minor | bigint           | amount already paid as advance          |
| settled_status     | enum nullable    | last reconciled status                  |
| settled_net_minor  | bigint           | last net settlement applied to wallet   |
| created_at         | timestamp        |                                         |
| updated_at         | timestamp        |                                         |

### advance_payouts

| column            | type      | notes                      |
| ----------------- | --------- | -------------------------- |
| advance_payout_id | varchar   | primary key                |
| sale_id           | varchar   | unique FK -> sales.sale_id |
| user_id           | varchar   | FK -> users.user_id        |
| amount_minor      | bigint    | 10% of sale earning        |
| status            | enum      | transferred, failed        |
| transferred_at    | timestamp |                            |

Unique index on `sale_id` ensures a sale never receives more than one advance payout.

### final_settlements

| column          | type          | notes                                           |
| --------------- | ------------- | ----------------------------------------------- |
| settlement_id   | varchar       | primary key                                     |
| sale_id         | varchar       | FK -> sales.sale_id                             |
| user_id         | varchar       | FK -> users.user_id                             |
| previous_status | enum nullable |                                                 |
| new_status      | enum          | approved or rejected                            |
| amount_minor    | bigint        | approved: earning - advance, rejected: -advance |
| delta_minor     | bigint        | applied to wallet for this reconciliation event |
| created_at      | timestamp     |                                                 |

### wallets

| column                       | type               | notes                                |
| ---------------------------- | ------------------ | ------------------------------------ |
| user_id                      | varchar            | primary key, FK -> users.user_id     |
| available_minor              | bigint             | withdrawable balance                 |
| locked_minor                 | bigint             | reserved for an initiated withdrawal |
| last_withdrawal_requested_at | timestamp nullable | rate-limit enforcement               |

### withdrawals

| column        | type               | notes                                                         |
| ------------- | ------------------ | ------------------------------------------------------------- |
| withdrawal_id | varchar            | primary key                                                   |
| user_id       | varchar            | FK -> users.user_id                                           |
| amount_minor  | bigint             | requested payout amount                                       |
| status        | enum               | requested, processing, completed, failed, cancelled, rejected |
| requested_at  | timestamp          |                                                               |
| updated_at    | timestamp          |                                                               |
| completed_at  | timestamp nullable |                                                               |
| failed_at     | timestamp nullable |                                                               |

### wallet_ledger

| column              | type      | notes                                        |
| ------------------- | --------- | -------------------------------------------- |
| ledger_id           | varchar   | primary key                                  |
| user_id             | varchar   | FK -> users.user_id                          |
| type                | enum      | credit, debit, reserve, release              |
| reference_type      | varchar   | advance_payout, final_settlement, withdrawal |
| reference_id        | varchar   | id of related object                         |
| amount_minor        | bigint    |                                              |
| balance_after_minor | bigint    | audit snapshot                               |
| created_at          | timestamp |                                              |

This table is optional if the wallet is computed elsewhere, but it is strongly recommended for auditability.

## 4. Relationships

- A user has many sales.
- A brand has many sales.
- A sale has at most one advance payout.
- A sale can have multiple settlement attempts, but only the net delta should affect the wallet each time.
- A user has one wallet.
- A user has many withdrawals.
- A user has many ledger entries.

## 5. Class Design

### PayoutSystem

Responsibilities:

- Create users, brands, and sales.
- Run the advance payout job.
- Reconcile sales.
- Initiate withdrawals.
- Update withdrawal status and recover failed payouts.

Key methods:

- `createSale(...)`
- `runAdvancePayoutJob()`
- `reconcileSale(saleId, status)`
- `initiateWithdrawal(userId, amount)`
- `updateWithdrawalStatus(withdrawalId, status)`

### InMemoryStore

Holds the repositories for the demo implementation:

- users
- brands
- sales
- wallets
- advance payouts
- settlements
- withdrawals
- ledger entries

In a real system these would be database-backed repositories.

## 6. API Design

### Sales

`POST /sales`

Request:

```json
{
  "userId": "john_doe",
  "brandId": "brand_1",
  "earning": 40,
  "status": "pending"
}
```

`POST /sales/advance-payouts/run`

Runs the advance payout worker for all pending sales.

`POST /sales/{saleId}/reconcile`

Request:

```json
{
  "status": "approved"
}
```

### Withdrawals

`POST /withdrawals`

Request:

```json
{
  "userId": "john_doe",
  "amount": 68
}
```

`PATCH /withdrawals/{withdrawalId}`

Request:

```json
{
  "status": "failed"
}
```

### Wallet

`GET /users/{userId}/wallet`

Returns available and locked balance along with recent sales and withdrawals.

## 7. Workflows

### Advance Payout Job

1. Fetch all sales with status `pending`.
2. For each sale, check if an advance payout already exists.
3. If not, compute `10%` of earnings.
4. Credit the amount to the user wallet.
5. Create a unique advance payout record for the sale.

Idempotency is guaranteed by the unique sale-level advance payout record.

### Final Reconciliation

For a sale with earnings `E` and advance already paid `A`:

- If approved, the final net effect is `E - A`.
- If rejected, the final net effect is `-A`.

The system stores the last settled net amount on the sale and applies only the delta when reconciliation is repeated or corrected.

### Withdrawal Flow

1. Ensure the user has enough available balance.
2. Enforce one withdrawal request per 24 hours.
3. Move money from `available` to `locked`.
4. If the transfer completes, keep the debit.
5. If it fails, cancels, or is rejected, move the amount back to `available`.

## 8. Edge Cases and Failure Scenarios

- Duplicate advance payout runs: prevented by the one-record-per-sale rule.
- Reconciliation retried multiple times: safe because the wallet is updated using deltas only.
- Sale status corrected after reconciliation: delta logic handles the correction.
- Withdrawal failure after initiation: locked funds are released back to available balance.
- Withdrawal failure plus retry: the amount becomes available again, but the 24-hour request policy still applies.
- Insufficient balance on withdrawal request: reject the request.
- Race conditions: production code should wrap sale settlement and withdrawal operations in a transaction with row-level locks.
- Currency precision: store all amounts in minor units.

## 9. Trade-offs

### Ledger vs direct balance only

Direct balance updates are simpler, but a ledger gives auditability and replay/debugging support. For payout systems, the ledger is the safer design.

### Wallet reserved balance

Keeping `locked_minor` avoids double-spending during withdrawal processing and makes failed payout recovery explicit.

### Idempotent reconciliation via delta

The system can safely reprocess a sale without duplicating credits or debits. The trade-off is one extra field on the sale and slightly more logic during updates.

### 24-hour withdrawal throttling

The design enforces the business rule strictly. If the product later wants a more flexible policy, the rate-limit logic can be moved to a rules engine or feature flag.

## 10. JavaScript Implementation Notes

The implementation is organized as:

- `src/utils` for money and time helpers
- `src/store` for the in-memory repository
- `src/services` for the payout workflow
- `examples` for the runnable demo

It is in-memory for clarity, but the same class boundaries map cleanly to repository-backed services.
