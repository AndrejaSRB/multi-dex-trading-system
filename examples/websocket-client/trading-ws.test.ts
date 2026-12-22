import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockNormalizer } from '../dex-adapter/mock-normalizer';
import { type ProtocolHooks, TradingWebSocket } from './trading-ws';

/**
 * Reconnect + reconciliation tests for the example client.
 *
 * Runs against a fake WebSocket and fake timers: no network, fully
 * deterministic. The protocol comes from the mock DEX adapter, the same
 * way a real adapter plugs into the client.
 */

// ── Fake WebSocket ───────────────────────────────────────────────────

class FakeWebSocket {
	static readonly CONNECTING = 0;
	static readonly OPEN = 1;
	static readonly CLOSED = 3;
	static instances: FakeWebSocket[] = [];

	readyState = FakeWebSocket.CONNECTING;
	sent: unknown[] = [];
	onopen: (() => void) | null = null;
	onmessage: ((event: { data: string }) => void) | null = null;
	onclose: ((event: { code: number }) => void) | null = null;

	constructor() {
		FakeWebSocket.instances.push(this);
	}

	send(data: string) {
		this.sent.push(JSON.parse(data));
	}

	/** Client-initiated close, still reported through onclose. */
	close(code = 1000) {
		this.readyState = FakeWebSocket.CLOSED;
		this.onclose?.({ code });
	}

	// ── Server side, driven by the tests ──

	serverOpen() {
		this.readyState = FakeWebSocket.OPEN;
		this.onopen?.();
	}

	serverMessage(data: unknown) {
		this.onmessage?.({ data: JSON.stringify(data) });
	}

	/** Connection lost: network drop, server restart, etc. */
	drop(code = 1006) {
		this.readyState = FakeWebSocket.CLOSED;
		this.onclose?.({ code });
	}
}

// ── Setup ────────────────────────────────────────────────────────────

const protocol: ProtocolHooks = {
	channelKey: mockNormalizer.channelKey,
	formatSubscribe: mockNormalizer.formatSubscribe,
	formatUnsubscribe: mockNormalizer.formatUnsubscribe,
	parseMessage: mockNormalizer.parseWsMessage,
	deserialize: mockNormalizer.deserialize,
	formatPing: mockNormalizer.formatPing,
	isPong: mockNormalizer.isPong,
};

const wallet = '0xabc';
const positions = mockNormalizer.channels.userPositions(wallet);
const orders = mockNormalizer.channels.userOpenOrders(wallet);

let client: TradingWebSocket;

const sockets = () => FakeWebSocket.instances;
const latestSocket = () => sockets()[sockets().length - 1];

const subscriptions = (socket: FakeWebSocket) =>
	socket.sent.filter((msg) => (msg as { action?: string }).action === 'subscribe');

const connectOpen = () => {
	client.connect();
	latestSocket().serverOpen();
	return latestSocket();
};

/** Drop the live socket and let the backoff timer open a new one. */
const dropAndReconnect = () => {
	latestSocket().drop();
	vi.runOnlyPendingTimers();
	latestSocket().serverOpen();
	return latestSocket();
};

beforeEach(() => {
	vi.useFakeTimers();
	vi.stubGlobal('WebSocket', FakeWebSocket);
	FakeWebSocket.instances = [];
	client = new TradingWebSocket('wss://test', protocol);
});

afterEach(() => {
	client.disconnect();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

// ── Reconciliation ───────────────────────────────────────────────────

describe('reconnect reconciliation', () => {
	it('does not reconcile on the first connection', () => {
		const onReconnect = vi.fn();
		client.subscribe(positions, () => {}, { onReconnect });

		connectOpen();

		expect(onReconnect).not.toHaveBeenCalled();
	});

	it('reconciles exactly once per reconnect', () => {
		const onReconnect = vi.fn();
		client.subscribe(positions, () => {}, { onReconnect });
		connectOpen();

		dropAndReconnect();
		expect(onReconnect).toHaveBeenCalledTimes(1);

		dropAndReconnect();
		expect(onReconnect).toHaveBeenCalledTimes(2);
		expect(client.getState()).toBe('connected');
	});

	it('resubscribes every channel before reconciliation starts', () => {
		let subscribedAtReconcile = 0;
		client.subscribe(positions, () => {}, {
			onReconnect: () => {
				subscribedAtReconcile = subscriptions(latestSocket()).length;
			},
		});
		client.subscribe(orders, () => {});
		connectOpen();

		dropAndReconnect();

		// Live updates are already flowing when the REST snapshot is requested,
		// so nothing can fall into the gap between snapshot and stream.
		expect(subscribedAtReconcile).toBe(2);
	});

	it('reconciles once even when several attempts fail first', () => {
		const onReconnect = vi.fn();
		client.subscribe(positions, () => {}, { onReconnect });
		connectOpen();

		latestSocket().drop();
		vi.runOnlyPendingTimers();
		latestSocket().drop(); // retry fails before opening
		vi.runOnlyPendingTimers();
		latestSocket().serverOpen();

		expect(onReconnect).toHaveBeenCalledTimes(1);
	});

	it('skips channels that were unsubscribed', () => {
		const onReconnect = vi.fn();
		const unsubscribe = client.subscribe(positions, () => {}, { onReconnect });
		connectOpen();
		unsubscribe();

		const socket = dropAndReconnect();

		expect(onReconnect).not.toHaveBeenCalled();
		expect(subscriptions(socket)).toEqual([]);
	});

	it('does not reconcile after a manual disconnect', () => {
		const onReconnect = vi.fn();
		client.subscribe(positions, () => {}, { onReconnect });
		connectOpen();

		client.disconnect();
		connectOpen();

		expect(onReconnect).not.toHaveBeenCalled();
	});

	it.each([
		[1000, 'normal close'],
		[1008, 'policy violation'],
	])('does not retry after %i (%s)', (code) => {
		connectOpen();

		latestSocket().drop(code);
		vi.runAllTimers();

		expect(sockets()).toHaveLength(1);
		expect(client.getState()).toBe('disconnected');
	});

	it('detects a silent connection through the heartbeat and recovers', () => {
		const onReconnect = vi.fn();
		client.subscribe(positions, () => {}, { onReconnect });
		const first = connectOpen();

		vi.advanceTimersByTime(10_000);
		expect(first.sent).toContainEqual({ type: 'ping' });

		vi.advanceTimersByTime(5_000); // no pong
		expect(client.getState()).toBe('reconnecting');

		vi.runOnlyPendingTimers();
		latestSocket().serverOpen();

		expect(onReconnect).toHaveBeenCalledTimes(1);
	});

	it('keeps the connection when the pong arrives in time', () => {
		const first = connectOpen();

		vi.advanceTimersByTime(10_000);
		first.serverMessage({ type: 'pong' });
		vi.advanceTimersByTime(5_000);

		expect(sockets()).toHaveLength(1);
		expect(client.getState()).toBe('connected');
	});
});

// ── Backoff ──────────────────────────────────────────────────────────

describe('backoff', () => {
	const expectNextAttemptAfter = (ms: number) => {
		const before = sockets().length;
		latestSocket().drop();
		vi.advanceTimersByTime(ms - 1);
		expect(sockets()).toHaveLength(before);
		vi.advanceTimersByTime(1);
		expect(sockets()).toHaveLength(before + 1);
	};

	it('doubles the delay between attempts', () => {
		connectOpen();

		expectNextAttemptAfter(1_000);
		expectNextAttemptAfter(2_000);
		expectNextAttemptAfter(4_000);
		expectNextAttemptAfter(8_000);
	});

	it('caps the delay at 30s', () => {
		connectOpen();

		for (const delay of [1_000, 2_000, 4_000, 8_000, 16_000]) {
			expectNextAttemptAfter(delay);
		}
		expectNextAttemptAfter(30_000); // would be 32s uncapped
		expectNextAttemptAfter(30_000);
	});

	it('resets after a successful connection', () => {
		connectOpen();
		expectNextAttemptAfter(1_000);
		expectNextAttemptAfter(2_000);
		latestSocket().serverOpen();

		expectNextAttemptAfter(1_000);
	});

	it('gives up after 10 failed attempts', () => {
		connectOpen();
		latestSocket().drop();

		for (let attempt = 0; attempt < 10; attempt++) {
			vi.runOnlyPendingTimers();
			latestSocket().drop();
		}
		vi.runAllTimers();

		expect(sockets()).toHaveLength(11); // first connection + 10 retries
		expect(client.getState()).toBe('disconnected');
	});
});

// ── Routing through the adapter ──────────────────────────────────────

describe('message routing', () => {
	it('routes adapter-parsed messages to the right channel after a reconnect', () => {
		const onPositions = vi.fn();
		const onOrders = vi.fn();
		client.subscribe(positions, onPositions);
		client.subscribe(orders, onOrders);
		connectOpen();

		const socket = dropAndReconnect();
		socket.serverMessage({ type: 'positions', user: wallet, data: [{ coin: 'BTC' }] });

		expect(onPositions).toHaveBeenCalledWith([{ coin: 'BTC' }]);
		expect(onOrders).not.toHaveBeenCalled();
	});

	it('replays the last message to a late subscriber', async () => {
		client.subscribe(positions, () => {});
		connectOpen().serverMessage({ type: 'positions', user: wallet, data: [{ coin: 'ETH' }] });

		const late = vi.fn();
		client.subscribe(positions, late);
		await Promise.resolve();

		expect(late).toHaveBeenCalledWith([{ coin: 'ETH' }]);
	});
});
