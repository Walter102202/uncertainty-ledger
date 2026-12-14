// A fake Jira REST for the adapter tests: requestJira (from asApp or asUser) lands here.
// Each test registers replies by method and path; every call is recorded (who, method, path, body).
// A call with no registered reply fails loudly.

export type Actor = 'app' | 'user';
export interface Call { actor: Actor; method: string; path: string; body: unknown }
export interface Reply { status?: number; body?: unknown; headers?: Record<string, string> }
export type Handler = Reply | ((c: Call) => Reply | Promise<Reply>);

interface Route { method: string; path: string | RegExp; replies: Handler[]; served: number }

export interface FakeResponse {
  ok: boolean; status: number; statusText: string;
  headers: { get: (name: string) => string | null };
  json: () => Promise<unknown>; text: () => Promise<string>;
}

export class FakeRest {
  readonly calls: Call[] = [];
  private routes: Route[] = [];

  /** Replies to method + path (exact, with its query, or a regex). With several replies it gives them in order and repeats the last. The last one registered wins */
  on(method: string, path: string | RegExp, ...replies: Handler[]): this {
    this.routes.push({ method, path, replies, served: 0 });
    return this;
  }

  async handle(actor: Actor, path: string, init?: { method?: string; body?: unknown }): Promise<FakeResponse> {
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body;
    const call: Call = { actor, method, path, body };
    this.calls.push(call);
    const route = [...this.routes].reverse().find((r) => r.method === method && (typeof r.path === 'string' ? r.path === path : r.path.test(path)));
    if (!route) throw new Error(`FakeRest: no reply for ${actor} ${method} ${path}`);
    const handler = route.replies[Math.min(route.served++, route.replies.length - 1)]!;
    const reply = typeof handler === 'function' ? await handler(call) : handler;
    const status = reply.status ?? 200;
    const headers = Object.fromEntries(Object.entries(reply.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    const text = reply.body === undefined ? '' : JSON.stringify(reply.body);
    return {
      ok: status >= 200 && status < 300, status, statusText: '',
      headers: { get: (name) => headers[name.toLowerCase()] ?? null },
      json: async () => JSON.parse(text),
      text: async () => text,
    };
  }

  /** The calls as short text: `app GET /rest/api/3/...` */
  lines(): string[] {
    return this.calls.map((c) => `${c.actor} ${c.method} ${c.path}`);
  }

  /** The calls with a method whose path starts with that prefix */
  to(method: string, prefix: string | RegExp): Call[] {
    return this.calls.filter((c) => c.method === method && (typeof prefix === 'string' ? c.path.startsWith(prefix) : prefix.test(c.path)));
  }
}
