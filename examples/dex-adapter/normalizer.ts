/**
 * DexNormalizer interface - the port that every DEX adapter implements.
 *
 * Defines how the app reads data from a DEX: channel subscriptions,
 * message parsing, price/size formatting, and protocol hooks for
 * the WebSocket client.
 */

import type {
	ChannelDescriptor,
	OrderBook,
	Prices,
	Trade,
	Position,
} from './types';

export interface FormatPriceOptions {
	hasDollarSign?: boolean;
}

export interface DexNormalizer {
	/** Display name (e.g. "HyperLiquid") */
	name: string;
	/** WebSocket endpoint URL */
	wsUrl: string;
	/** Single multiplexed connection or one socket per channel */
	wsType: 'single' | 'multi-stream';
	/** Default token to show on load (e.g. "BTC") */
	defaultToken: string;
	/** Max order book levels per side */
	orderBookDepth: number;

	/** Fetch metadata, populate caches (szDecimals, universe order). Called once on DEX switch. */
	init(): Promise<Map<string, unknown>>;

	/** Channel factories - return descriptors used by the WS client for routing */
	channels: {
		/** All token mid prices */
		prices(): ChannelDescriptor;
		/** Order book for a specific token */
		orderBook(coin: string): ChannelDescriptor;
		/** Recent trades for a specific token */
		trades(coin: string): ChannelDescriptor;
		/** User's open positions */
		userPositions(address: string): ChannelDescriptor;
		/** User's open orders */
		userOpenOrders(address: string): ChannelDescriptor;
	};

	/** Generate unique routing key from a channel descriptor (e.g. "l2Book:BTC:5") */
	channelKey(descriptor: ChannelDescriptor): string;
	/** Build the subscribe message for this DEX's WS protocol */
	formatSubscribe(descriptor: ChannelDescriptor): object;
	/** Build the unsubscribe message for this DEX's WS protocol */
	formatUnsubscribe(descriptor: ChannelDescriptor): object;
	/** Extract channel key + payload from a raw WS message. Return null to skip. */
	parseWsMessage(raw: unknown): { channel: string; payload: unknown } | null;
	/** Parse raw WS data (e.g. JSON.parse for text, msgpack for binary) */
	deserialize(data: unknown): unknown;
	/** Build the heartbeat ping message */
	formatPing(): object;
	/** Check if a message is a pong response */
	isPong(message: unknown): boolean;

	/** Parse raw order book response into canonical OrderBook */
	parseOrderBook(raw: unknown): OrderBook;
	/** Parse raw prices response into { coin: priceString } map */
	parsePrices(raw: unknown): Prices;
	/** Parse raw trades response into canonical Trade[] */
	parseTrades(raw: unknown): Trade[];
	/** Parse raw positions response into canonical Position[] */
	parseUserPositions(raw: unknown): Position[];

	/** Format a number as a display price (e.g. "$71,544.50") */
	formatPrice(value: number, coin: string, options?: FormatPriceOptions): string;
	/** Format a number as a display size (e.g. "0.0025") */
	formatSize(value: number, coin: string): string;

	/** Fetch order book snapshot via REST (used for initial load or accumulator seeding) */
	fetchOrderBook(coin: string): Promise<OrderBook>;
	/** Fetch positions via REST (used for reconnect reconciliation) */
	fetchUserPositions?(address: string): Promise<Position[]>;
}
