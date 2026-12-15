// Minimal HTTP client for Edgewit's OpenSearch-compatible API.
// The auth token is sent as HTTP Basic (user + token as password), which
// Edgewit accepts like OpenSearch's security plugin. It is never logged.

export interface EdgewitConnection {
  url: string;
  username: string;
  token: string | null;
}

export interface EdgewitResponse {
  status: number;
  body: any;
}

export class EdgewitError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly type: string | null,
  ) {
    super(message);
    this.name = "EdgewitError";
  }
}

type FetchLike = typeof fetch;

export class EdgewitClient {
  private readonly baseUrl: string;
  private readonly authHeader: string | null;

  constructor(
    connection: EdgewitConnection,
    private readonly fetchImpl: FetchLike = fetch,
  ) {
    this.baseUrl = connection.url.replace(/\/+$/, "");
    this.authHeader = connection.token
      ? "Basic " +
        Buffer.from(`${connection.username}:${connection.token}`).toString(
          "base64",
        )
      : null;
  }

  // Sends a request and returns the status and parsed body, whatever the
  // status. `body` that is a string is sent as NDJSON (for `_bulk`).
  async send(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<EdgewitResponse> {
    const headers: Record<string, string> = {};
    let payload: string | undefined;
    if (typeof body === "string") {
      headers["content-type"] = "application/x-ndjson";
      payload = body;
    } else if (body !== undefined) {
      headers["content-type"] = "application/json";
      payload = JSON.stringify(body);
    }
    if (this.authHeader) {
      headers["authorization"] = this.authHeader;
    }

    const init: RequestInit = { method, headers };
    if (payload !== undefined) {
      init.body = payload;
    }
    const response = await this.fetchImpl(`${this.baseUrl}${path}`, init);
    const text = await response.text();
    return { status: response.status, body: text ? safeJson(text) : null };
  }

  // Like `send`, but throws an EdgewitError unless the status is 2xx or listed.
  async expect(
    method: string,
    path: string,
    body?: unknown,
    alsoOk: number[] = [],
  ): Promise<EdgewitResponse> {
    const response = await this.send(method, path, body);
    const ok =
      (response.status >= 200 && response.status < 300) ||
      alsoOk.includes(response.status);
    if (!ok) {
      const error = response.body?.error;
      throw new EdgewitError(
        `${method} ${path} failed with ${response.status}: ${error?.reason ?? "no reason"}`,
        response.status,
        error?.type ?? null,
      );
    }
    return response;
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
