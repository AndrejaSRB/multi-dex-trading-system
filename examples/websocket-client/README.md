# WebSocket Client Example

Protocol-agnostic WebSocket client (~280 lines). Handles connection lifecycle, heartbeat, reconnection, message routing, and per-channel reconnect callbacks.

**What to look for:**
- `subscribe()` with optional `onReconnect` - consumer-driven reconciliation
- `ProtocolHooks` interface - all protocol decisions delegated to the normalizer
- `isReconnect` flag - single source of truth for reconnect detection
- `createConnection()` → `onopen` - resubscribe channels, fire callbacks only on reconnect

**Tests:** [`trading-ws.test.ts`](trading-ws.test.ts) covers reconnect detection, reconciliation timing, heartbeat recovery, and backoff. Run with `bun run test`.
