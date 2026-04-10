/**
 * Canonical types shared across all DEX adapters.
 * DEX-specific response shapes are parsed into these.
 */

export interface OrderBookLevel {
	price: number;
	size: number;
}

export interface OrderBook {
	bids: OrderBookLevel[];
	asks: OrderBookLevel[];
	timestamp: number;
}

export type Prices = Record<string, string>;

export interface Trade {
	id: string;
	coin: string;
	side: 'buy' | 'sell';
	price: number;
	size: number;
	timestamp: number;
}

export interface Position {
	coin: string;
	size: string;
	side: 'LONG' | 'SHORT';
	entryPrice: string;
	unrealizedPnl: string;
	leverage: string;
}

export type ChannelDescriptor = Record<string, unknown>;
