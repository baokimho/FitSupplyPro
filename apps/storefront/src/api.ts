import type { User } from "./types";

export class ApiError extends Error {
  constructor(public readonly status: number, message: string, public readonly code = "REQUEST_FAILED", public readonly details?: unknown) { super(message); this.name = "ApiError"; }
  get uncertain(): boolean { return this.status === 0 || this.status >= 500 || this.code === "INVALID_RESPONSE" || this.code === "SESSION_CHANGED"; }
}

type Tokens = { accessToken: string; refreshToken: string };
export type Session = { user: User | null; ready: boolean };
export type RequestOptions = { method?: string; body?: unknown; auth?: boolean; idempotencyKey?: string };
type Fetcher = typeof fetch;
const refreshStorageKey = "fitsupply.refresh";

function storage(): Storage | null {
  try { return typeof window !== "undefined" ? window.sessionStorage : null; } catch { return null; }
}

function storedRefresh(): string | null {
  try { return storage()?.getItem(refreshStorageKey) ?? null; } catch { return null; }
}

function writeRefresh(token: string | null): void {
  try { if (token) storage()?.setItem(refreshStorageKey, token); else storage()?.removeItem(refreshStorageKey); } catch { /* A memory-only session remains usable until reload. */ }
}

export class ApiClient {
  private accessToken: string | null = null;
  private refreshToken: string | null = storedRefresh();
  private session: Session = { user: null, ready: false };
  private listeners = new Set<() => void>();
  private refreshFlight: Promise<void> | null = null;
  private initFlight: Promise<void> | null = null;
  private epoch = 0;
  constructor(private readonly fetcher: Fetcher = (...args) => fetch(...args)) {}

  snapshot = (): Session => this.session;
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  private publish(user: User | null, ready = true): void { this.session = { user, ready }; this.listeners.forEach((listener) => listener()); }
  private clear(): void {
    this.epoch += 1; this.accessToken = null; this.refreshToken = null; writeRefresh(null);
    // Request identities survive session loss, scoped by the verified user's ID.
    // Removing an uncertain checkout here could create a second order after login.
    this.publish(null);
  }

  private async raw<T>(path: string, options: RequestOptions = {}): Promise<T> {
    if (!/^\/(auth|catalog|cart|order|payment|shipping|notification|inventory)(\/|\?|$)/.test(path)) throw new ApiError(0, "Invalid API destination.", "INVALID_PATH");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    const headers: Record<string, string> = { Accept: "application/json" };
    if (options.body !== undefined) headers["Content-Type"] = "application/json";
    if (options.auth !== false && this.accessToken) headers.Authorization = `Bearer ${this.accessToken}`;
    if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;
    let response: Response;
    let result: unknown;
    try {
      response = await this.fetcher(`/api${path}`, { method: options.method ?? "GET", headers, body: options.body !== undefined ? JSON.stringify(options.body) : undefined, signal: controller.signal, cache: "no-store", credentials: "same-origin" });
      const text = await response.text();
      try { result = text ? JSON.parse(text) : null; }
      catch { throw new ApiError(response.status, "The store returned an unreadable response. Your request may have completed; check its status before starting again.", "INVALID_RESPONSE"); }
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(0, "We could not confirm the request. Check your connection, then review its status before retrying.", "NETWORK_ERROR");
    } finally { clearTimeout(timer); }
    if (!response.ok) {
      const detail = typeof result === "object" && result !== null && "error" in result ? result.error : null;
      const message = typeof detail === "object" && detail !== null && "message" in detail && typeof detail.message === "string" ? detail.message : `The request could not be completed (${response.status}).`;
      const code = typeof detail === "object" && detail !== null && "code" in detail && typeof detail.code === "string" ? detail.code : "REQUEST_FAILED";
      const details = typeof detail === "object" && detail !== null && "details" in detail ? detail.details : undefined;
      throw new ApiError(response.status, message, code, details);
    }
    return result as T;
  }

  private async refresh(): Promise<void> {
    if (this.refreshFlight) return this.refreshFlight;
    const refreshToken = this.refreshToken;
    if (!refreshToken) { this.clear(); throw new ApiError(401, "Please sign in to continue.", "UNAUTHORIZED"); }
    const epoch = this.epoch;
    const flight = (async () => {
      try {
        const tokens = await this.raw<Tokens>("/auth/refresh-token", { method: "POST", auth: false, body: { refreshToken } });
        if (epoch !== this.epoch) throw new ApiError(401, "Your session changed. Please sign in again.", "SESSION_CHANGED");
        if (!tokens.accessToken || !tokens.refreshToken) throw new ApiError(401, "Please sign in again.", "INVALID_SESSION");
        this.accessToken = tokens.accessToken; this.refreshToken = tokens.refreshToken; writeRefresh(tokens.refreshToken);
      } catch (error) { if (epoch === this.epoch) this.clear(); throw error; }
    })();
    this.refreshFlight = flight;
    try { await flight; } finally { if (this.refreshFlight === flight) this.refreshFlight = null; }
  }

  initialize(): Promise<void> {
    if (this.initFlight) return this.initFlight;
    const epoch = this.epoch;
    this.initFlight = (async () => {
      if (!this.refreshToken) { this.publish(null); return; }
      try {
        await this.refresh();
        const result = await this.request<{ user: User }>("/auth/me");
        if (this.epoch === epoch) this.publish(result.user);
      } catch { if (this.epoch === epoch) this.clear(); }
    })();
    return this.initFlight;
  }

  async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const authenticated = options.auth !== false;
    if (authenticated && !this.accessToken) {
      if (this.refreshToken) await this.refresh();
      else throw new ApiError(401, "Please sign in to continue.", "UNAUTHORIZED");
    }
    const token = this.accessToken;
    const epoch = this.epoch;
    try {
      const result = await this.raw<T>(path, options);
      if (authenticated && epoch !== this.epoch) throw new ApiError(401, "Your session changed. Please sign in again.", "SESSION_CHANGED");
      return result;
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401 || !authenticated || epoch !== this.epoch) throw error;
      if (token === this.accessToken) await this.refresh();
      const method = options.method ?? "GET";
      if (method !== "GET" && method !== "HEAD") throw new ApiError(401, "Your session was refreshed. Please review and submit again.", "SESSION_RENEWED");
      try {
        const result = await this.raw<T>(path, options);
        if (epoch !== this.epoch) throw new ApiError(401, "Your session changed. Please sign in again.", "SESSION_CHANGED");
        return result;
      } catch (retryError) {
        if (retryError instanceof ApiError && retryError.status === 401 && epoch === this.epoch) this.clear();
        throw retryError;
      }
    }
  }

  async authenticate(mode: "login" | "register", body: { email: string; password: string; name?: string }): Promise<User> {
    const epoch = ++this.epoch;
    const result = await this.raw<Tokens & { user: User }>(`/auth/${mode}`, { method: "POST", body, auth: false });
    if (epoch !== this.epoch) throw new ApiError(401, "Your session changed. Please try again.", "SESSION_CHANGED");
    this.accessToken = result.accessToken; this.refreshToken = result.refreshToken; writeRefresh(result.refreshToken);
    const verified = await this.request<{ user: User }>("/auth/me");
    if (epoch !== this.epoch) throw new ApiError(401, "Your session changed. Please try again.", "SESSION_CHANGED");
    this.publish(verified.user);
    return verified.user;
  }

  async logout(): Promise<void> {
    const refreshToken = this.refreshToken;
    this.clear();
    if (refreshToken) await this.raw("/auth/logout", { method: "POST", body: { refreshToken }, auth: false });
  }
}

export const api = new ApiClient();
