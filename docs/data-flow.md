# Data Flow

## Pipeline

```
WebSocket → Normalizer → Atoms → Hooks → UI
```

Each step has a single responsibility:

### 1. WebSocket (Transport)
Receives raw bytes. Calls `deserialize()` then `parseMessage()` from the normalizer. Routes payload to subscribers by channel key. Caches last message per channel.

### 2. Normalizer (Transform)
Converts DEX-specific response shapes into canonical types. `parseOrderBook(raw) → OrderBook`, `parsePrices(raw) → Prices`, `parseUserPositions(raw) → Position[]`. Framework-agnostic - pure functions.

### 3. Atoms (State)
Store raw data. Numbers, not formatted strings. Derived atoms compute values:
- `activeTokenPriceAtom` - one token's price from the full map
- `activeAggregationAtom` - effective aggregation from user preference + token context

### 4. Hooks (Orchestration)
**Tier 1** (global, in providers): subscribe to WS channels, pump raw data into atoms.
**Tier 2** (feature-specific, in components): read atoms, format via normalizer, return display-ready data.

### 5. UI (Render)
Receives formatted data from Tier 2 hooks. Renders. No imports from normalizer, atoms, or services.

## Performance Patterns

### rAF Batching
Order book and prices update hundreds of times per second. Instead of writing to atoms on every message, accumulate updates in a ref and flush once per animation frame.

### Granular Selectors
`pricesAtom` holds all prices (hundreds of tokens). Components that need one price use `activeTokenPriceAtom`. The derived atom only triggers re-render when that specific token's price changes.

### Stable References
`useCallback` for event handlers passed to memoized children. `memo()` on list items (order book rows, trade entries, route cards). Without stable references, `memo()` is useless - function identity changes every render.

### Derived State
Aggregation level, effective chain ID, token selection - all derived during render via `useMemo` or derived atoms. No `useEffect` setting state. Correct value on first render, no extra render cycle.

## Read vs Write

| Direction | Transport | Why |
|---|---|---|
| Read (market data, user state) | WebSocket | Real-time, efficient, low latency |
| Write (orders, cancels, leverage) | REST | Deterministic, retryable, proper errors |
| Reconcile (after reconnect) | REST | Bridge the gap, source of truth |
