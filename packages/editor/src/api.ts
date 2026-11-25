import { parseUpdateNote } from '@mmorpg/shared';

/** A refused request: its status, the server's body, and a sentence for the designer. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: Record<string, unknown>,
  ) {
    super(describe(status, body));
  }

  get code(): string {
    return typeof this.body.error === 'string' ? this.body.error : `http_${this.status}`;
  }
}

const MESSAGES: Record<string, string> = {
  conflict: 'Someone else changed this row since you opened it.',
  leased: 'Someone else is editing this.',
  lease_required: 'Editing this needs its edit lock.',
  invalid: 'Some fields are not valid.',
  key_mismatch: 'The key field does not match the row being saved.',
  invalid_content: 'Publish found errors. Fix them and publish again.',
  rollback_refused: 'That version cannot be made active.',
  unknown_type: 'That content type is not registered.',
  bad_request: 'The request was not understood.',
  invalid_credentials: 'The email or password is not right.',
  totp_required: 'Enter the code from your authenticator app.',
  totp_invalid: 'That code is not right.',
  locked: 'Too many attempts. Try again in a moment.',
  unverified: 'Confirm your email first.',
  mfa_required: 'This needs two-step sign-in: log in with your authenticator code.',
  code_required: 'This needs your authenticator code.',
  bad_origin: 'This change must come from the editor itself.',
  secrets_unavailable: 'The server has no SECRETS_KEY, so secrets cannot be stored.',
  not_found: 'That is not there any more.',
  not_saved: 'Nothing was saved: some rows have problems. See the report.',
  no_sheet: 'This type holds map layers or secrets, which have their own editors.',
  too_many_rows: 'That is more rows than one save may hold (the bulkMaxRows setting).',
  too_large: 'That file is too large: a sheet may be up to 8 MB.',
  unknown_context: 'That formula context is not registered.',
  // Play from here (B4.8b).
  no_map: 'That map is not in the drafts. Save it first.',
  bad_spot: 'The start is outside the map.',
  spot_blocked: 'The start is inside a wall. Pick an open spot with the Start tool.',
  map_invalid: 'The map’s layers do not load. Fix them, save, and try again.',
  not_owner: 'Only the person who started a test play can stop it.',
  // Moving a game between servers (B4.8b).
  nothing_published: 'Nothing is published on this server yet: publish first, then export.',
  part_out_of_order: 'The upload went wrong. Choose the file again.',
};

function describe(status: number, body: Record<string, unknown>): string {
  const code = typeof body.error === 'string' ? body.error : '';
  if (MESSAGES[code]) return MESSAGES[code]!;
  // A game file the server cannot read says why (B4.8b).
  if (typeof body.message === 'string' && body.message) return body.message;
  if (status === 401) return 'Log in again.';
  if (status === 403) return 'Your roles do not allow this.';
  if (status === 429) return 'Too many tries in a row. Wait a few seconds and try again.';
  if (status >= 500 || status === 0) return 'The server cannot be reached. Try again in a moment.';
  return `That did not work (${code || status}).`;
}

/**
 * Asks the person for their authenticator code (the editor's two-step prompt, B3.1e): true
 * when it was entered and accepted. The app sets it; a call the server refuses with
 * `code_required` (publishing on a trusted device) waits for it and tries once more.
 */
let askCode: (() => Promise<boolean>) | null = null;
export function setCodePrompt(ask: (() => Promise<boolean>) | null): void {
  askCode = ask;
}

/** Calls the server's API; the session cookie goes along. */
export async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  try {
    return await send<T>(method, path, body);
  } catch (err) {
    if (err instanceof ApiError && err.code === 'code_required' && askCode && (await askCode())) {
      return send<T>(method, path, body);
    }
    throw err;
  }
}

async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, {});
  }
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    // A gateway error page.
  }
  if (!res.ok) throw new ApiError(res.status, data);
  return data as T;
}

/** Sends raw bytes (a part of a game file, B4.8b) and reads the JSON answer. */
export async function sendBytes<T>(method: string, path: string, data: Blob): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: { 'content-type': 'application/octet-stream' },
      body: data,
    });
  } catch {
    throw new ApiError(0, {});
  }
  const text = await res.text();
  let body: Record<string, unknown> = {};
  try {
    body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    // A gateway error page.
  }
  if (!res.ok) throw new ApiError(res.status, body);
  return body as T;
}

export const editorApi = {
  get: <T>(path: string) => call<T>('GET', `/editor${path}`),
  put: <T>(path: string, body: unknown) => call<T>('PUT', `/editor${path}`, body),
  post: <T>(path: string, body: unknown = {}) => call<T>('POST', `/editor${path}`, body),
  del: <T>(path: string) => call<T>('DELETE', `/editor${path}`),
};

export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function when(at: string | null | undefined): string {
  return at ? new Date(at).toLocaleString() : '';
}

/**
 * How many rows of the opening an update published (E12), read from the note the opening
 * writes (shared, so both sides agree). Undefined for any other version.
 */
export const updateRows = parseUpdateNote;

/** The sentence the editor shows for an update's publish. */
export function updateNotice(rows: number): string {
  return `An update published ${rows} ${rows === 1 ? 'row' : 'rows'} of the opening. Your other drafts were not published and are unchanged.`;
}
