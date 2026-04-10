# DEX Adapter Example

Shows the port (interface) and adapter (implementation) pattern for multi-DEX support (~150 lines total).

**Files:**
- `types.ts` - canonical types shared across all DEXs (OrderBook, Trade, Position)
- `normalizer.ts` - `DexNormalizer` interface (the port)
- `mock-normalizer.ts` - mock implementation (the adapter)

**What to look for:**
- Channel factories return descriptors, not WS messages - decouples subscription intent from protocol
- Protocol hooks (`channelKey`, `formatSubscribe`, `parseMessage`) - plugged into the WS client
- Parsers convert DEX-specific shapes into canonical types - UI never sees raw responses
