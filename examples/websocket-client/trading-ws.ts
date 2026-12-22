/**
 * Protocol-agnostic WebSocket client.
 *
 * Handles connection lifecycle, heartbeat, reconnection, message routing,
 * and caching. Knows nothing about the protocol - all protocol decisions
 * are delegated to ProtocolHooks provided by the DEX normalizer.
 */

// ── Types ──

export interface ProtocolHooks {
	channelKey(descriptor: ChannelDescriptor): string;
	formatSubscribe(descriptor: ChannelDescriptor): object;
	formatUnsubscribe(descriptor: ChannelDescriptor): object;
	parseMessage(raw: unknown): { channel: string; payload: unknown } | null;
	deserialize(data: unknown): unknown;
	formatPing(): object;
	isPong(message: unknown): boolean;
}

export type ChannelDescriptor = Record<string, unknown>;
export type DataCallback = (data: unknown) => void;
export type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

export interface SubscribeOptions {
	onReconnect?: () => void;
}

// ── Client ──

const DEFAULTS = {
	heartbeatInterval: 10_000,
	pongTimeout: 5_000,
	maxReconnectAttempts: 10,
} as const;

export class TradingWebSocket {
	private ws: WebSocket | null = null;
	private protocol: ProtocolHooks;
	private url: string;
	private state: ConnectionState = 'disconnected';

	// Subscribers: channelKey → callbacks
	private subscribers = new Map<string, Set<DataCallback>>();
	private channelDescriptors = new Map<string, ChannelDescriptor>();
	private lastMessages = new Map<string, unknown>();

	// Reconnect
	private reconnectCallbacks = new Map<string, Set<() => void>>();
	private isReconnect = false;
	private reconnectAttempt = 0;
	private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

	// Heartbeat
	private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
	private pongTimer: ReturnType<typeof setTimeout> | null = null;

	constructor(url: string, protocol: ProtocolHooks) {
		this.url = url;
		this.protocol = protocol;
	}

	// ── Public API ──

	connect() {
		if (this.ws?.readyState === WebSocket.OPEN) return;
		this.createConnection();
	}

	getState(): ConnectionState {
		return this.state;
	}

	disconnect() {
		this.clearTimers();
		this.isReconnect = false;
		if (this.ws) {
			this.ws.onopen = null;
			this.ws.onmessage = null;
			this.ws.onclose = null;
			this.ws.close(1000);
			this.ws = null;
		}
		this.state = 'disconnected';
	}

	subscribe(
		descriptor: ChannelDescriptor,
		callback: DataCallback,
		options?: SubscribeOptions,
	): () => void {
		const key = this.protocol.channelKey(descriptor);

		if (!this.subscribers.has(key)) {
			this.subscribers.set(key, new Set());
			this.channelDescriptors.set(key, descriptor);
			this.sendDirect(this.protocol.formatSubscribe(descriptor));
		}

		this.subscribers.get(key)!.add(callback);

		// Store reconnect callback for REST reconciliation
		if (options?.onReconnect) {
			if (!this.reconnectCallbacks.has(key)) {
				this.reconnectCallbacks.set(key, new Set());
			}
			this.reconnectCallbacks.get(key)!.add(options.onReconnect);
		}

		// Replay cached value so subscriber doesn't flash loading
		const cached = this.lastMessages.get(key);
		if (cached !== undefined) {
			queueMicrotask(() => callback(cached));
		}

		const onReconnectRef = options?.onReconnect;
		return () => this.unsubscribe(key, callback, onReconnectRef);
	}

	// ── Private: Connection ──

	private createConnection() {
		this.state = 'connecting';
		const ws = new WebSocket(this.url);
		this.ws = ws;

		ws.onopen = () => {
			const wasReconnect = this.isReconnect;
			this.isReconnect = false;
			this.reconnectAttempt = 0;
			this.state = 'connected';

			// Resubscribe all active channels
			for (const descriptor of this.channelDescriptors.values()) {
				this.sendDirect(this.protocol.formatSubscribe(descriptor));
			}

			// Fire per-channel reconnect callbacks (REST reconciliation)
			if (wasReconnect) {
				for (const callbackSet of this.reconnectCallbacks.values()) {
					for (const cb of callbackSet) {
						try {
							cb();
						} catch (e) {
							console.error('[TradingWS] Reconnect callback error:', e);
						}
					}
				}
			}

			this.startHeartbeat();
		};

		ws.onmessage = (event) => {
			const message = this.protocol.deserialize(event.data);
			this.handleMessage(message);
		};

		ws.onclose = (event) => {
			this.stopHeartbeat();
			// 1000 = intentional close, 1008 = policy violation (e.g. auth):
			// retrying either would loop, so stay disconnected.
			if (event.code === 1000 || event.code === 1008) {
				this.isReconnect = false;
				this.state = 'disconnected';
			} else {
				this.scheduleReconnect();
			}
		};
	}

	// ── Private: Message Handling ──

	private handleMessage(message: unknown) {
		if (this.protocol.isPong(message)) {
			this.clearPongTimeout();
			return;
		}

		const parsed = this.protocol.parseMessage(message);
		if (!parsed) return;

		const { channel, payload } = parsed;
		this.lastMessages.set(channel, payload);

		const callbacks = this.subscribers.get(channel);
		if (callbacks) {
			for (const cb of callbacks) {
				cb(payload);
			}
		}
	}

	// ── Private: Subscription Cleanup ──

	private unsubscribe(key: string, callback: DataCallback, onReconnect?: () => void) {
		const callbacks = this.subscribers.get(key);
		if (!callbacks) return;

		callbacks.delete(callback);

		if (onReconnect) {
			const reconnectSet = this.reconnectCallbacks.get(key);
			if (reconnectSet) {
				reconnectSet.delete(onReconnect);
				if (reconnectSet.size === 0) this.reconnectCallbacks.delete(key);
			}
		}

		if (callbacks.size === 0) {
			this.subscribers.delete(key);
			this.reconnectCallbacks.delete(key);
			const descriptor = this.channelDescriptors.get(key);
			this.channelDescriptors.delete(key);
			if (descriptor) {
				this.sendDirect(this.protocol.formatUnsubscribe(descriptor));
			}
			this.lastMessages.delete(key);
		}
	}

	// ── Private: Reconnection ──

	private scheduleReconnect() {
		if (this.reconnectAttempt >= DEFAULTS.maxReconnectAttempts) {
			this.state = 'disconnected';
			return;
		}
		this.isReconnect = true;
		this.state = 'reconnecting';
		const delay = Math.min(1000 * 2 ** this.reconnectAttempt, 30_000);
		this.reconnectAttempt++;
		this.reconnectTimer = setTimeout(() => this.connect(), delay);
	}

	// ── Private: Heartbeat ──

	private startHeartbeat() {
		this.stopHeartbeat();
		this.heartbeatTimer = setInterval(() => {
			if (this.ws?.readyState === WebSocket.OPEN) {
				this.ws.send(JSON.stringify(this.protocol.formatPing()));
				this.setPongTimeout();
			}
		}, DEFAULTS.heartbeatInterval);
	}

	private stopHeartbeat() {
		if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
		this.heartbeatTimer = null;
		this.clearPongTimeout();
	}

	private setPongTimeout() {
		this.clearPongTimeout();
		this.pongTimer = setTimeout(() => {
			if (this.ws?.readyState === WebSocket.OPEN) {
				this.ws.close(4001, 'pong timeout');
			}
		}, DEFAULTS.pongTimeout);
	}

	private clearPongTimeout() {
		if (this.pongTimer) clearTimeout(this.pongTimer);
		this.pongTimer = null;
	}

	// ── Private: Helpers ──

	private sendDirect(data: object) {
		if (this.ws?.readyState === WebSocket.OPEN) {
			this.ws.send(JSON.stringify(data));
		}
	}

	private clearTimers() {
		this.stopHeartbeat();
		if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
		this.reconnectTimer = null;
	}
}
