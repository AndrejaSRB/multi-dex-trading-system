# Architecture

## Hexagonal (Ports & Adapters)

The system separates what the app does from how each DEX works. The `DexNormalizer` interface is the port. Each DEX implements it as an adapter. Adding a new DEX means implementing one interface - zero changes to shared code.

## Layer Boundaries

### Services
Transport only. WebSocket clients, REST calls, connection lifecycle. Framework-agnostic - no React, no state library.

### Normalizer (Data Layer)
DEX adapters. Parse raw responses into canonical types. Format prices and sizes. Provide protocol hooks for WebSocket. Pure TypeScript.

### Atoms (State)
Raw state via Jotai. Numbers only, never formatted strings. Derived atoms for computed values (e.g., `activeTokenPriceAtom` extracts one token's price from the full map - prevents recomputation when other tokens update).

### Hooks (Orchestration)
Bind services to state. Two tiers:
- **Tier 1** (in providers) - global data pumps, always running (prices, positions, order book)
- **Tier 2** (in components) - feature-specific, read atoms + format via normalizer

### UI (Presentation)
Render only. No API calls, no normalizer imports, no business logic. Consumes hooks.

## Rules

- Services and normalizers must be framework-agnostic
- Atoms store raw data, hooks format for display
- UI components never import normalizer or atoms directly
- If logic is in the wrong layer, move it downward (UI → hooks → data layer → services)
- Derived state over useEffect for computed values
- Each component gets its own file

## State Management

**Derived over effects.** If a value can be computed during render, compute it. Atoms store user intent, derived atoms resolve effective values.

Example: aggregation level. The atom stores what the user picked. A derived atom checks if that pick is valid for the current token and falls back to the finest level if not. No effect resets state on token switch - the derived value is always correct on first render.

**Granular selectors.** Don't subscribe a component to all prices when it only needs one. `activeTokenPriceAtom` derives a single price, so consumers only recompute when that specific price changes.

**Performance patterns:**
- `requestAnimationFrame` batching on high-frequency channels
- `memo()` on components, `useCallback` for stable references
- Atom families for per-token state (order book, trades)
