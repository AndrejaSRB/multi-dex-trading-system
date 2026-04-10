# WebSocket System

## Protocol-Agnostic Client

The WS client is a singleton that manages one persistent connection. It handles connection lifecycle, heartbeat, reconnection, message routing, and caching - but knows nothing about the protocol being spoken.

The normalizer plugs in via `ProtocolHooks`:

| Hook | Purpose |
|---|---|
| `channelKey` | Generate unique key from channel descriptor for routing |
| `formatSubscribe` / `formatUnsubscribe` | Build protocol-specific subscription messages |
| `parseMessage` | Extract channel key + payload from raw WS messages |
| `formatPing` / `isPong` | Heartbeat protocol (format differs per DEX) |
| `deserialize` | Parse raw bytes into structured data (JSON, msgpack, etc.) |

The WS client calls these hooks at the right moments. The normalizer provides the implementation. The client defines what it needs (port), the normalizer provides it (adapter).

## Client Types

| Type | Pattern | When to use |
|---|---|---|
| Single-connection | One socket, all channels multiplexed | Most DEXs (HyperLiquid) |
| Multi-stream | One socket per channel | DEXs requiring separate streams |

Both implement the same `TradingWsClient` interface. A proxy delegates to whichever is active. Hooks import the proxy, never the client directly.

## Connection Management

- **Heartbeat:** configurable interval (default 10s), pong timeout (5s)
- **Reconnection:** exponential backoff with jitter, configurable max attempts
- **Visibility:** stops heartbeat when tab hidden, reconnects if hidden beyond threshold
- **Online/Offline:** listens to browser events, reconnects on network restore
- **Cache:** stores last message per channel, replays to new subscribers (prevents loading flash)
- **Send queue:** buffers messages while disconnected, flushes on reconnect

## Reconnect Reconciliation

WS has no delivery guarantees. If the pipe breaks, messages are lost. No server-side queue, no sequence numbers.

### Design: per-channel callbacks

`subscribe()` accepts an optional `onReconnect` callback. After reconnecting and resubscribing all channels, the client fires registered callbacks. It doesn't know what they do - just calls them.

```typescript
ws.subscribe(channel, handleData, {
  onReconnect: () => {
    fetchPositions(wallet).then(setPositions);
  },
});
```

### Why per-channel, not global?

Positions need REST reconciliation after reconnect. Trades don't (they accumulate). That's a consumer decision, not a transport decision. The callback pattern keeps the knowledge in the right layer.

### Detection

Single `isReconnect` boolean flag:
- Set `true` in: `scheduleReconnect()`, `handleOnline()`, `handleVisibilityChange()`
- Consumed and cleared in: `onopen` (fires callbacks, then resets)
- Cleared without firing in: `disconnect()`, `reconfigure()`, normal close (code 1000)

### Full-snapshot channels
One REST call replaces state entirely. Next WS message takes over. No merge logic.

### Delta channels
Accumulator pattern: buffer WS deltas during snapshot fetch, seed with REST snapshot, replay buffered deltas, resume live.
