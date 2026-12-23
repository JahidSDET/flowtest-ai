/** A small client for the FlowTest REST API, authenticated with an API token. */
export class FlowTestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export class FlowTestClient {
  private readonly base: string;
  constructor(
    baseUrl: string,
    private readonly token: string,
    private readonly fetchFn: FetchLike = fetch,
  ) {
    this.base = baseUrl.replace(/\/+$/, '');
  }

  async request<T>(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT',
    path: string,
    opts: {
      query?: Record<string, string | number | undefined>;
      body?: unknown;
      tool?: string;
    } = {},
  ): Promise<T> {
    const url = new URL(`${this.base}/api/v1${path}`);
    for (const [k, v] of Object.entries(opts.query ?? {})) {
      if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
    }
    let res: Response;
    try {
      res = await this.fetchFn(url.toString(), {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          Accept: 'application/json',
          'X-FlowTest-Client': opts.tool ? `mcp/${opts.tool}` : 'mcp',
          ...(opts.body !== undefined && { 'Content-Type': 'application/json' }),
        },
        ...(opts.body !== undefined && { body: JSON.stringify(opts.body) }),
      });
    } catch (e) {
      throw new FlowTestError(
        `Could not reach FlowTest at ${this.base}. Check FLOWTEST_URL and that this computer can open it in a browser. (${(e as Error).message})`,
        0,
      );
    }
    const text = await res.text();
    let json: unknown;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = undefined;
    }
    if (!res.ok) {
      const msg =
        (json as { error?: { message?: string } } | undefined)?.error?.message ??
        `FlowTest answered ${res.status}.`;
      throw new FlowTestError(
        res.status === 401
          ? `${msg} Create a new token in FlowTest under Settings, API tokens.`
          : msg,
        res.status,
      );
    }
    return json as T;
  }

  get<T>(path: string, query?: Record<string, string | number | undefined>, tool?: string) {
    return this.request<T>('GET', path, { query, tool });
  }
  post<T>(path: string, body: unknown, tool?: string) {
    return this.request<T>('POST', path, { body, tool });
  }
  put<T>(path: string, body: unknown, tool?: string) {
    return this.request<T>('PUT', path, { body, tool });
  }
  patch<T>(path: string, body: unknown, tool?: string) {
    return this.request<T>('PATCH', path, { body, tool });
  }
}
