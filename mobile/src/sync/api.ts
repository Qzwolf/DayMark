import type { Box, Vault } from '../crypto/index.ts';

export type Tokens = { accessToken: string; refreshToken: string; kdfSalt: string; expiresIn: number };
export type Change = Box & { id: string; baseVersion: number; isDeleted: boolean };
export type Remote = Box & { id: string; syncVersion: number; isDeleted: boolean };
export type Page = { changes: Remote[]; nextCursor: string; hasMore: boolean };
export type PushResult = { newVersion: number; conflicts: string[] };
export class HttpError extends Error {
  status: number;
  constructor(status: number) {
    super('HTTP ' + status);
    this.status = status;
  }
}

async function request<T>(url: string, options: RequestInit, read: (response: Response) => Promise<T>) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45000);
  try {
    const response = await fetch(url, {
      ...options,
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
    });
    if (!response.ok) throw new HttpError(response.status);
    return await read(response);
  } finally {
    clearTimeout(timeout);
  }
}

function json<T>(url: string, body?: unknown, bearer?: string): Promise<T> {
  return request(
    url,
    {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(bearer ? { Authorization: 'Bearer ' + bearer } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    async (response) => {
      const text = await response.text();
      return text ? JSON.parse(text) : undefined;
    },
  );
}

function validate(tokens: Tokens) {
  if (!tokens?.accessToken || !tokens.refreshToken || !tokens.kdfSalt)
    throw new Error('Invalid session');
  return tokens;
}

export async function authenticate(
  endpoint: string,
  email: string,
  password: string,
  register: boolean,
) {
  const credentials = { email, password };
  if (register) await json(endpoint + '/api/v1/auth/register', credentials);
  return validate(await json<Tokens>(endpoint + '/api/v1/auth/login', credentials));
}

// Requests in one session run serially. No Bearer credential ever goes to object storage.
export function client(
  endpoint: string,
  initial: Tokens,
  saveTokens: (tokens: Tokens) => Promise<void>,
) {
  const base = endpoint + '/api/v1';
  let tokens = validate(initial);
  async function api<T>(path: string, body?: unknown): Promise<T> {
    try {
      return await json<T>(base + path, body, tokens.accessToken);
    } catch (e) {
      if (!(e instanceof HttpError && e.status === 401)) throw e;
      const next = validate(
        await json<Tokens>(base + '/auth/refresh', { refreshToken: tokens.refreshToken }),
      );
      if (next.kdfSalt !== tokens.kdfSalt) throw new HttpError(401);
      await saveTokens(next);
      tokens = next;
      return json<T>(base + path, body, tokens.accessToken);
    }
  }
  function checkURL(url: string) {
    if (!/^https?:\/\//i.test(url) || (endpoint.startsWith('https:') && !url.startsWith('https:')))
      throw new Error('Invalid storage endpoint');
    return url;
  }
  return {
    async vault(): Promise<Vault | null> {
      try {
        const v = await api<Vault>('/sync/vault');
        if (!v?.passwordWrap || !v.recoveryWrap) throw new Error('Invalid vault');
        return v;
      } catch (e) {
        if (e instanceof HttpError && e.status === 404) return null;
        throw e;
      }
    },
    createVault: (v: Vault) =>
      api<void>('/sync/vault', { passwordWrap: v.passwordWrap, recoveryWrap: v.recoveryWrap }),
    push: (changes: Change[]) => api<PushResult>('/sync/push', { changes }),
    pull: (cursor: string, limit = 50) =>
      api<Page>('/sync/pull?cursor=' + encodeURIComponent(cursor) + '&limit=' + limit),
    async upload(diaryId: string, fileIv: string, bytes: Uint8Array) {
      const signed = await api<{ id: string; ossKey: string; uploadUrl: string }>(
        '/media/presign-upload',
        { diaryId, fileIv, sizeBytes: bytes.byteLength },
      );
      // ArrayBuffer makes the native transport set the exact signed Content-Length.
      await request(
        checkURL(signed.uploadUrl),
        {
          method: 'PUT',
          body: new Uint8Array(bytes).buffer,
          headers: { 'Content-Type': 'application/octet-stream' },
        },
        async (r) => {
          await r.text();
        },
      );
      return { id: signed.id, ossKey: signed.ossKey };
    },
    async download(id: string) {
      const signed = await api<{ downloadUrl: string }>(
        '/media/' + encodeURIComponent(id) + '/presign-download',
      );
      return request(
        checkURL(signed.downloadUrl),
        {},
        async (r) => new Uint8Array(await r.arrayBuffer()),
      );
    },
  };
}
export type Client = ReturnType<typeof client>;
