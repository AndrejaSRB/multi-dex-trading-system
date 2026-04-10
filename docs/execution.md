# Execution Layer

## Strategy

All mutations (orders, cancels, leverage, withdrawals) go through REST. WebSocket is for reads only.

Why REST for writes:
- Deterministic responses (success or error, no ambiguity)
- Proper error codes and messages
- Retryable (idempotent order IDs)
- Clear execution lifecycle

## Signing Architecture

Each DEX has its own signing model. The execution layer abstracts this behind `DexExchange`:

```typescript
interface DexExchange {
  placeOrder(params): Promise<OrderResult>
  cancelOrder(params): Promise<void>
  modifyOrder(params): Promise<OrderResult>
  updateLeverage(params): Promise<void>
  closePosition(params): Promise<void>
  withdraw(params): Promise<void>
}
```

### Example: HyperLiquid (EIP-712 + Phantom Agent)

Two signing domains:

| Domain | Chain | Actions | Signer |
|---|---|---|---|
| User (Arbitrum) | 42161 | Agent approval, withdrawals, account settings | User's wallet |
| L1 (HyperLiquid) | 1337 | Orders, cancels, leverage, TP/SL | Phantom agent |

**Phantom agent:** User signs once to approve a disposable agent wallet (~90 days validity). Agent signs all subsequent trades. No wallet popup on every order.

**Order signing flow:**
1. Build action (asset index, price, size, time-in-force)
2. Msgpack encode the action
3. Append nonce + vault flag + expiry timestamp
4. Keccak256 hash the concatenation
5. Agent signs EIP-712 typed data with the hash
6. POST to exchange API with action + signature

### Chain Auto-Switch

Before any EIP-712 signing, the signer extracts `domain.chainId` from the typed data and switches the wallet if the user is on the wrong chain. One mechanism covers all signing actions - agent approval, withdrawals, abstraction mode.

## Asset Index Computation

Some DEXs use numeric asset indices instead of string identifiers. These indices can be non-sequential across token groups.

Example: HyperLiquid has multiple deployed exchanges (crypto perps, stocks, commodities). Each gets a unique offset:
- Main perps: offset 0 (BTC = 0, ETH = 1, SOL = 5)
- First deployed DEX: offset 110000 (xyz:XYZ100 = 110000, xyz:TSLA = 110001)
- Second deployed DEX: offset 120000

Offsets are computed dynamically from the `perpDexs` API at init - never hardcoded. Getting this wrong means orders silently route to the wrong market.

## Error Handling

- Parse per-order statuses in batch operations (cancel-all can partially fail)
- Validate agent expiry before every trade (5-minute buffer)
- Validate agent against server on app startup (remove stale, trigger re-onboarding)
- Surface specific errors to user ("2/3 orders canceled" not just "success" or "failed")
