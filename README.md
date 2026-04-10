# Multi-DEX Trading System Architecture

This repository documents how I design and build high-performance frontend systems for decentralized trading platforms.

It focuses on real-world constraints:
- Multi-DEX integration (HyperLiquid, Solana, EVM)
- Real-time data pipelines (WebSockets)
- Unreliable connections and reconciliation
- Execution flows with wallet signing and async confirmation

Based on experience building production trading systems.

Relevant for engineers building trading systems, frontend devs working with WebSockets and real-time data, or teams designing multi-DEX execution layers.

---

## Design Principles

- **Protocol-agnostic core** - DEX logic isolated in adapters, shared code never changes
- **Real-time first** - WebSocket is the primary data path, REST for reconciliation
- **Deterministic state** - derived state over effects, computed during render
- **Failure-aware design** - reconnect detection, REST snapshots, per-channel recovery
- **UI decoupled from execution** - components render, adapters execute, hooks orchestrate

---

## Real Problems Encountered

### 1. Asset index mismatch across DEX groups
- **Problem:** non-sequential group IDs caused orders to route to wrong markets silently
- **Impact:** incorrect trades, no visible error
- **Solution:** dynamic offset computation from `perpDexs` API at init

### 2. Data gap on WebSocket reconnect
- **Problem:** positions and orders stale after network drop, WS has no replay
- **Impact:** user sees frozen PnL, outdated orders
- **Solution:** per-channel `onReconnect` callbacks, consumer decides what to reconcile via REST

### 3. Stale aggregation across token switches
- **Problem:** order book showed 3 levels instead of 11, aggregation persisted from previous token
- **Impact:** misleading depth display
- **Solution:** derived atom replaces `useEffect` reset, correct on first render

### 4. Wrong chain during signing
- **Problem:** EIP-712 signing failed when wallet was on Ethereum instead of Arbitrum
- **Impact:** "Enable Trading" and all on-chain actions broke with cryptic error
- **Solution:** extract `domain.chainId` from typed data, auto-switch wallet before signing

### 5. Expired agent with no recovery path
- **Problem:** phantom agent expired server-side, localStorage stale, cryptic API errors
- **Impact:** user couldn't trade, no way to fix without dev tools
- **Solution:** server validation on startup, automatic re-onboarding

---

## Architecture Overview

Hexagonal (Ports & Adapters). One interface per DEX, zero shared code changes to add a new exchange.

<img src="diagrams/architecture-overview.png" alt="Architecture Overview" width="600" />

Each layer has strict boundaries. Services and normalizers are framework-agnostic. Atoms store raw data. Hooks orchestrate. UI renders. If logic is in the wrong layer, it moves downward.

[Detailed architecture doc](docs/architecture.md)

---

## Data Flow

<img src="diagrams/data-flow.png" alt="Data Flow" width="500" />

**Performance:** rAF batching on order book/prices. Granular selectors (`activeTokenPriceAtom`) prevent recomputation. Derived atoms over `useEffect`. Stable references via `useCallback`.

[Detailed data flow doc](docs/data-flow.md)

---

## WebSocket System

Protocol-agnostic singleton. The normalizer plugs in via `ProtocolHooks` - the client never knows what protocol it speaks.

<img src="diagrams/websocket-system.png" alt="WebSocket System" width="500" />

Two client types (single-connection, multi-stream) behind one interface. Proxy delegates to whichever is active.

[Detailed WebSocket doc](docs/websocket-system.md) | [Code example](examples/websocket-client/)

---

## Reconnect & Reconciliation

<img src="diagrams/reconnect-lifecycle.png" alt="Reconnect Lifecycle" width="600" />

Per-channel callbacks. Transport signals, consumer decides. Full-snapshot channels: one REST call. Delta channels: accumulator pattern (buffer, snapshot, replay).

[Detailed reconciliation doc](docs/websocket-system.md#reconnect-reconciliation)

---

## Execution Layer

All writes go through REST. Deterministic, retryable, proper errors.

<img src="diagrams/execution-flow.png" alt="Execution Flow" width="600" />

Phantom agent pattern: user signs once, agent signs all trades. Auto chain switch before signing.

[Detailed execution doc](docs/execution.md)

---

## Multi-DEX Abstraction

```typescript
interface DexNormalizer {
  channels: { prices(), orderBook(coin), positions(address) }
  parseOrderBook(raw): OrderBook
  formatPrice(value, coin): string
  channelKey(descriptor): string
  formatSubscribe(descriptor): object
  parseMessage(raw): { channel, payload }
}

interface DexExchange {
  placeOrder(params): Promise<OrderResult>
  cancelOrder(params): Promise<void>
  modifyOrder(params): Promise<OrderResult>
}
```

UI doesn't know which DEX is active. Hooks call normalizer methods. Normalizer delegates to the active adapter. Adding a new DEX: implement the interfaces, register, done.

[Code example](examples/dex-adapter/)

---

## What I'd Do Differently

- **Sequence-aware reconciliation** - generation counters for delta channels to handle rapid reconnects
- **AbortController on reconnect fetches** - cancel stale in-flight REST requests
- **Pure state layer outside React** - framework-agnostic state machine for orchestration
- **Better observability** - structured WS lifecycle logging, reconnect metrics, per-channel latency
- **Formal protocol testing** - mock WS server for reconnect, message ordering, stale data scenarios

---

## Code Examples

Stripped-down implementations showing core patterns. Focused, readable in 2-3 minutes.

- **[WebSocket Client](examples/websocket-client/)** - protocol-agnostic client with reconnect and per-channel callbacks
- **[DEX Adapter](examples/dex-adapter/)** - `DexNormalizer` interface + mock implementation

---

## Technologies

TypeScript, React, Jotai, WebSocket, EIP-712, Viem, Tailwind CSS
