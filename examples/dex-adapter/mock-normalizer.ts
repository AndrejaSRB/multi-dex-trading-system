/**
 * Mock DEX normalizer - demonstrates implementing the DexNormalizer interface.
 *
 * A real implementation would connect to actual DEX APIs.
 * This mock shows the shape and contract.
 */

import type { DexNormalizer } from './normalizer';
import type { ChannelDescriptor, OrderBook, Prices, Trade, Position } from './types';

export const mockNormalizer: DexNormalizer = {
	name: 'MockDEX',
	wsUrl: 'wss://mock-dex.example.com/ws',
	wsType: 'single',
	defaultToken: 'BTC',
	orderBookDepth: 11,

	async init() {
		// Fetch metadata, populate size/price decimal caches
		return new Map();
	},

	// ── Channel Factories ──
	// Each returns a descriptor that the WS client uses for routing

	channels: {
		prices: () => ({ type: 'allPrices' }),
		orderBook: (coin: string) => ({ type: 'orderBook', coin }),
		trades: (coin: string) => ({ type: 'trades', coin }),
		userPositions: (address: string) => ({ type: 'positions', user: address }),
		userOpenOrders: (address: string) => ({ type: 'orders', user: address }),
	},

	// ── Protocol Hooks ──
	// Plugged into the WS client - defines how to speak this DEX's protocol

	channelKey(descriptor: ChannelDescriptor): string {
		const desc = descriptor as { type: string; coin?: string; user?: string };
		if (desc.coin) return `${desc.type}:${desc.coin}`;
		if (desc.user) return `${desc.type}:${desc.user}`;
		return desc.type;
	},

	formatSubscribe(descriptor: ChannelDescriptor) {
		return { action: 'subscribe', channel: descriptor };
	},

	formatUnsubscribe(descriptor: ChannelDescriptor) {
		return { action: 'unsubscribe', channel: descriptor };
	},

	// Must return the same key channelKey() built at subscribe time,
	// otherwise the message never reaches its subscribers.
	parseWsMessage(raw: unknown) {
		const msg = raw as { type?: string; coin?: string; user?: string; data?: unknown };
		if (!msg.type || msg.data === undefined) return null;
		const { data, ...descriptor } = msg;
		return { channel: mockNormalizer.channelKey(descriptor), payload: data };
	},

	deserialize: (data: unknown) =>
		typeof data === 'string' ? JSON.parse(data) : data,

	formatPing: () => ({ type: 'ping' }),

	isPong: (message: unknown) =>
		(message as { type?: string }).type === 'pong',

	// ── Parsers ──
	// Convert DEX-specific response shapes into canonical types

	parseOrderBook(raw: unknown): OrderBook {
		const data = raw as { bids: [string, string][]; asks: [string, string][] };
		return {
			bids: data.bids.map(([price, size]) => ({
				price: parseFloat(price),
				size: parseFloat(size),
			})),
			asks: data.asks.map(([price, size]) => ({
				price: parseFloat(price),
				size: parseFloat(size),
			})),
			timestamp: Date.now(),
		};
	},

	parsePrices(raw: unknown): Prices {
		return raw as Prices;
	},

	parseTrades(raw: unknown): Trade[] {
		const data = raw as { id: string; coin: string; side: string; px: string; sz: string; time: number }[];
		return data.map((trade) => ({
			id: trade.id,
			coin: trade.coin,
			side: trade.side === 'buy' ? 'buy' as const : 'sell' as const,
			price: parseFloat(trade.px),
			size: parseFloat(trade.sz),
			timestamp: trade.time,
		}));
	},

	parseUserPositions(raw: unknown): Position[] {
		const data = raw as { coin: string; size: string; side: string; entryPx: string; pnl: string; leverage: string }[];
		return data.map((position) => ({
			coin: position.coin,
			size: position.size,
			side: parseFloat(position.size) >= 0 ? 'LONG' as const : 'SHORT' as const,
			entryPrice: position.entryPx,
			unrealizedPnl: position.pnl,
			leverage: position.leverage,
		}));
	},

	// ── Formatters ──

	formatPrice(value: number, _coin: string, options?) {
		const formatted = value.toFixed(2);
		return options?.hasDollarSign === false ? formatted : `$${formatted}`;
	},

	formatSize(value: number, _coin: string) {
		return value.toFixed(4);
	},

	// ── REST Fetchers ──

	async fetchOrderBook(_coin: string): Promise<OrderBook> {
		return { bids: [], asks: [], timestamp: Date.now() };
	},

	async fetchUserPositions(_address: string): Promise<Position[]> {
		return [];
	},
};
