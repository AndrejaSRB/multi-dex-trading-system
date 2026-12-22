# Multi-DEX Trading System Architecture

[![CI](https://github.com/AndrejaSRB/multi-dex-trading-system/actions/workflows/ci.yml/badge.svg)](https://github.com/AndrejaSRB/multi-dex-trading-system/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![License: MIT](https://img.shields.io/badge/License-MIT-green)

How I design real-time frontends that connect to multiple trading backends: streaming WebSocket data, recovery after dropped connections, and pluggable adapters so a new backend plugs in without touching the UI.

> ### ▶ See it running: [Tegra](https://github.com/AndrejaSRB/defi-terminal)
> The core patterns below (DEX adapters, WebSocket pipeline, reconnect recovery) running in a live, CI-tested trading terminal.
> **[Open the live demo →](https://defi-terminal-seven.vercel.app/)** · [Source code](https://github.com/AndrejaSRB/defi-terminal) · [Tests](https://github.com/AndrejaSRB/defi-terminal#testing)

This repository distills that system into design docs, diagrams, and small tested examples. It focuses on real-world constraints:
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

```mermaid
%%{init: {'theme': 'dark'}}%%
flowchart TB
    subgraph Backends["Exchanges"]
        A["DEX A<br/>WS + REST"]
        B["DEX B<br/>WS + REST"]
    end

    subgraph Services["Services: transport, framework-agnostic"]
        Proxy["WS proxy<br/>(one client interface)"]
        Single["Single-connection client<br/>all channels on one socket"]
        Multi["Multi-stream client<br/>one socket per channel"]
        Life["heartbeat · backoff<br/>online/offline · visibility<br/>cache · send queue"]
    end

    subgraph Adapters["Normalizer: adapters behind one port"]
        Port{{"DexNormalizer port<br/>+ ProtocolHooks"}}
        AdA["DEX A adapter"]
        AdB["DEX B adapter"]
    end

    subgraph App["React app"]
        Hooks["Hooks: subscribe,<br/>reconcile on reconnect"]
        Atoms["Atoms: raw state"]
        UI["UI: render only"]
    end

    A <--> Single
    B <--> Multi
    Single --- Proxy
    Multi --- Proxy
    Life -.- Single
    Life -.- Multi

    AdA --> Port
    AdB --> Port
    Port -. "wire format" .-> Proxy

    Proxy -- "messages" --> Hooks
    Port -- "parse · format · REST" --> Hooks
    Hooks -- "writes + reconnect snapshots (REST)" --> Backends
    Hooks --> Atoms --> UI
```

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
// Read side: market data + protocol (excerpt, see examples/dex-adapter/normalizer.ts)
interface DexNormalizer {
  channels: {
    prices(): ChannelDescriptor;
    orderBook(coin: string): ChannelDescriptor;
    userPositions(address: string): ChannelDescriptor;
  };
  channelKey(descriptor: ChannelDescriptor): string;
  formatSubscribe(descriptor: ChannelDescriptor): object;
  parseWsMessage(raw: unknown): { channel: string; payload: unknown } | null;
  parseOrderBook(raw: unknown): OrderBook;
  formatPrice(value: number, coin: string): string;
}

// Write side: execution over REST
interface DexExchange {
  placeOrder(params: PlaceOrderParams): Promise<OrderResult>;
  cancelOrder(params: CancelOrderParams): Promise<void>;
  modifyOrder(params: ModifyOrderParams): Promise<OrderResult>;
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
- **Integration-level protocol testing** - reconnect logic is unit-tested against a fake socket; next step is a mock WS server for message ordering and stale-data scenarios

---

## Code Examples

Stripped-down implementations showing core patterns. Focused, readable in 2-3 minutes.

- **[WebSocket Client](examples/websocket-client/)** - protocol-agnostic client with reconnect and per-channel callbacks
- **[DEX Adapter](examples/dex-adapter/)** - `DexNormalizer` interface + mock implementation

### Tests

WebSockets have no delivery guarantees, so the code most likely to fail silently is the recovery path. [`trading-ws.test.ts`](examples/websocket-client/trading-ws.test.ts) runs the client against a fake socket and fake timers, with the mock adapter supplying the protocol:

- Reconciliation fires exactly once per reconnect, never on first connect, manual disconnect, or a normal close
- Every channel is resubscribed before reconciliation starts, so no update falls between snapshot and stream
- A silent connection is caught by the heartbeat and recovered
- Backoff doubles, caps at 30s, resets on success, and gives up after 10 attempts
- Adapter-parsed messages route to the right subscribers after a reconnect

```bash
bun install
bun run test       # vitest
bun run typecheck  # tsc --strict
```

The production suite, including order book snapshot + delta reconciliation, lives in [Tegra](https://github.com/AndrejaSRB/defi-terminal#testing).

---

## Technologies

TypeScript, React, Jotai, WebSocket, EIP-712, Viem, Tailwind CSS

---

## License

[MIT](LICENSE)
