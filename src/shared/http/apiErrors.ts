type Fields = Record<string, string>;
type ObjectBody = Record<string, unknown>;

/** Only use plain JSON records as error envelopes and field maps. */
function record(value: unknown): value is ObjectBody {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** A financial receipt cannot have conflicting keys. The caller's JSON reader checks syntax and preserves amounts. */
export function uniqueFields(raw: string, httpError = false): boolean {
  const scopes: Set<string>[] = [];
  // Consume complete strings so braces and escaped names inside user data cannot affect the scan.
  for (const match of raw.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}]/g)) {
    const token = match[0];
    if (token === '{') scopes.push(new Set());
    else if (token === '}') scopes.pop();
    else if (token.endsWith(':')) {
      const key = JSON.parse(token.slice(0, -1)) as string;
      const keys = scopes[scopes.length - 1];
      if (!keys || keys.has(key)) return false;
      keys.add(key);
      // Never round a decimal or exponent to a trusted HTTP status with JSON.parse.
      if (httpError && scopes.length === 1 && key === 'status'
        && !/^\s*[1-5]\d\d\s*[,}]/.test(raw.slice(match.index + token.length))) return false;
    }
  }
  return true;
}

/** Ignore malformed or ambiguous errors, including duplicate keys written with different escapes. */
export function parseErrorBody(raw: string): unknown {
  if (raw.length > 65536) return null;
  try {
    const body: unknown = JSON.parse(raw);
    return record(body) && uniqueFields(raw, true) ? body : null;
  } catch { return null; }
}

/** Exclude credentials, ambiguous header lists and the private retry key from visible support references. */
export function isSafeReference(trace: unknown, retryKey?: string): trace is string {
  return typeof trace === 'string' && /^[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,127}$/.test(trace)
    && !/^(?:bearer|basic|eyJ.*\.)/i.test(trace)
    && (!retryKey || !trace.toLowerCase().includes(retryKey.toLowerCase()));
}

/** Use the generated request trace when the service supplies no safe response reference. */
export function safeReference(response: Response, fallback: string, retryKey?: string): string {
  const trace = response.headers.get('X-Correlation-ID');
  return isSafeReference(trace, retryKey) ? trace : fallback;
}

/** Conflicting legacy aliases or inconsistent body statuses cannot establish a service decision. */
function validEnvelope(body: unknown, status: number): body is ObjectBody {
  if (!record(body) || ('status' in body && body.status !== status)) return false;
  if ('code' in body && 'errorCode' in body && body.code !== body.errorCode) return false;
  const code = body.errorCode ?? body.code;
  if (code != null && (typeof code !== 'string' || !/^[A-Z][A-Z0-9_]{0,79}$/.test(code))) return false;
  if ('detail' in body && (typeof body.detail !== 'string' || ('type' in body && body.type !== 'about:blank')
    || ('message' in body && body.message !== body.detail))) return false;
  return !('message' in body) || typeof body.message === 'string';
}

const fields = new Set([
  'firstName', 'lastName', 'email', 'phoneNumber', 'countryOfResidence', 'nationality', 'dateOfBirth', 'status',
  'amount', 'confirmedAmount', 'adminNote', 'rejectionReason', 'reason', 'currency', 'currencies', 'userId', 'matchId',
  'fromCurrency', 'toCurrency', 'fromAmount', 'toAmount', 'sendAmount', 'expectedReceiveAmount', 'sourceAmount', 'sourceCurrency', 'targetCurrency',
  'minMatchAmount', 'maxMatchAmount', 'exchangeRate', 'rate', 'expiresAt', 'allowPartial', 'autoExpire',
  'feeType', 'value', 'minFee', 'maxFee', 'effectiveFrom', 'effectiveTo', 'deductionSource', 'deductionSide',
]);
const guidance = new Set(['invalid', 'must not be blank', 'must not be null', 'is required',
  'Must be at least 0.01 before fees.', 'The largest permitted match exceeds the receiving amount limit.',
  'The calculated rate must be positive and fit 11 whole and 8 decimal places.',
  'The rate must be positive with up to 11 whole and 8 decimal places.',
  'must be a well-formed email address', 'must be a valid E.164 phone number', 'must be greater than 0', 'must be at least 0.01', 'must be greater than zero',
  'must be greater than or equal to 0.01', 'must be a future date', 'must be in the future', 'must be a 3-letter ISO currency code']);

/** Allow only documented precision guidance with a bounded scale and a three-letter currency code. */
function precisionGuidance(text: string): boolean {
  return /^Use up to 15 whole and [0-4] decimal places for [A-Z]{3}\.$/.test(text)
    || /^The largest permitted match must convert to at least 0\.01 [A-Z]{3} before fees\.$/.test(text)
    || /^(?:amount )?allows at most 15 whole digits and [0-4] fractional digits for [A-Z]{3}$/.test(text)
    || /^(?:amount )?must be at least 0\.01 with at most 13 whole digits and [0-4] fractional digits for [A-Z]{3}$/.test(text)
    || /^Deposit amount must be between \d{1,15}(?:\.\d{1,4})? and \d{1,15}(?:\.\d{1,4})? [A-Z]{3}$/.test(text)
    || /^(?:Flat|Minimum|Maximum) fee must fit 13 whole digits and [0-4] decimal places for [A-Z]{3}$/.test(text);
}

/** Read known field and precision errors without echoing arbitrary submitted values. */
function validationFields(body: ObjectBody): Fields {
  const result: Fields = {};
  /** Keep the affected field even when the server supplies a diagnostic instead of public guidance. */
  function add(field: unknown, message: unknown) {
    if (typeof field !== 'string' || !fields.has(field) || typeof message !== 'string') return;
    const text = message.startsWith(field + ' ') ? message.slice(field.length + 1) : message;
    result[field] = guidance.has(text) || precisionGuidance(text) ? text : 'Check this value.';
  }
  if (record(body.validationErrors)) Object.entries(body.validationErrors).forEach(([name, text]) => add(name, text));
  for (const list of [body.fieldErrors, body.errors, body.details]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (record(item)) add(item.field, item.message);
      else if (typeof item === 'string') add(item.split(':', 1)[0], item.slice(item.indexOf(':') + 1).trim());
    }
  }
  if (typeof body.detail === 'string' && body.title === 'Validation failed') {
    add(body.detail.split(' ', 1)[0], body.detail);
  }
  return result;
}

// Only display known public wording. Free-form transport, provider and exception messages stay private.
const publicText = new Map<number, Set<string>>([
  [400, new Set(['Unsupported currency', 'Request validation failed', 'Invalid selected offers or source amount',
    'Amount must be at least 0.01', 'Amount must have at most four decimal places', 'Effective date must not be in the past',
    'Minimum fee cannot be greater than maximum fee', 'Effective to must be after effective from',
    'A future fee configuration cannot replace the active configuration yet', 'A zero fee cannot have a positive minimum',
    'Fee must leave a positive net amount', 'Amount must fit the currency precision and fee storage limits',
    'An expired fee configuration cannot be activated', 'Source and target currencies must be different'])],
  [404, new Set(['Offer not found', 'Deposit not found', 'Transaction not found', 'Transfer not found'])],
  [409, new Set(['Confirmed amount does not match deposit amount', 'Existing Wallet credit evidence requires investigation',
    'Provider funding is unavailable. No deposit was created.', 'An active customer and matching active wallet are required.',
    'Deposit amounts have changed. Preview and confirm the deposit again.',
    'Credit status checks require an unresolved credit', 'Insufficient wallet balance', 'Offer has expired',
    'Offer cannot be quoted', 'Selected offers cannot cover any of the requested source amount',
    'Fee configuration version already exists. Refresh configurations before retrying.',
    'Active fee config already exists for this fee type and currency', 'Fee config was updated by another transaction',
    'Only FAILED transfers can be refunded.',
    'Latest payout outcome is unresolved; reconcile it before refunding.',
    'Transfer was not debited, so it cannot be refunded.'])],
  [422, new Set(['Wallet has insufficient available balance.', 'Fee configuration is missing for the requested transfer.'])],
]);
const knownCodes = new Map<string, string>([
  ['400 USER_IDENTITY_NOT_CONFIGURED', 'Select a valid user.'],
  ['503 ADMIN_IDENTITY_NOT_CONFIGURED', 'Configure the local administrator identity before submitting.'],
  ['400 VALIDATION_ERROR', 'Check the request fields.'],
  ['400 MISSING_HEADER', 'A required request header is missing.'],
  ['400 BAD_REQUEST', 'Check the request details.'],
  ['404 USER_NOT_FOUND', 'User not found.'], ['404 WALLET_NOT_FOUND', 'Wallet not found.'],
  ['404 FEE_CONFIG_NOT_FOUND', 'Fee configuration not found.'], ['409 USER_ALREADY_EXISTS', 'A user with this email already exists.'],
  ['409 PROFILE_UPDATE_CONFLICT', 'The profile changed. Refresh the user before editing.'],
  ['409 CONCURRENT_STATUS_UPDATE', 'The status changed. Refresh the user before editing.'],
  ['409 INSUFFICIENT_FEE_BALANCE', 'Insufficient available balance for the fee.'],
  ['403 ACCOUNT_SUSPENDED', 'This account is suspended.'], ['403 ACCOUNT_NOT_ACTIVE', 'This account is inactive.'],
]);

/** Choose approved field and amount guidance by status. This never decides retry eligibility. */
export function safeMessage(body: unknown, status: number, fallback: string): string {
  if (validEnvelope(body, status)) {
    const code = body.errorCode ?? body.code;
    if (status === 400 || status === 422) {
      const errors = Object.entries(validationFields(body));
      if (errors.length) return errors.map(([key, text]) => key + ' — ' + text).join(' · ');
    }
    if (status === 409 && body.detail === 'Idempotency-Key was already used with a different request payload.') {
      return 'This request conflicts with an earlier submission. Review the original transfer.';
    }
    const message = body.message ?? body.detail;
    if (typeof message === 'string' && (publicText.get(status)?.has(message)
        || (status === 400 && precisionGuidance(message)))) return message;
    const known = knownCodes.get(status + ' ' + code);
    if (known) return known;
  }
  if (status === 404) return 'The requested route or record could not be found.';
  if (status === 401 || status === 403) return 'Access denied. Check your permissions.';
  if (status === 400) return 'Check the request details.';
  return fallback;
}

/** Preserve machine decisions separately from safe notification text and its support reference. */
export class DashboardApiError extends Error {
  /** Include one reference in the visible message while keeping the unadorned guidance for local checks. */
  constructor(public readonly guidance: string, public readonly status?: number, public readonly code?: string,
    public readonly validationErrors?: Fields, public readonly correlationId?: string, public readonly ambiguous = false,
    public readonly confirmedRefusal = false) {
    super(correlationId ? guidance + ' Reference ' + correlationId : guidance);
  }
}

interface RequestOptions {
  service: string;
  init?: RequestInit;
  parse?: (text: string) => unknown;
  error?: typeof DashboardApiError;
  expectedStatus?: number;
  uncertain?: string;
  confirmsRefusal?: (body: ObjectBody, status: number) => boolean;
}

/** Send once through the dashboard fetch interceptor. Parse only successful responses with the feature's decimal reader. */
export async function apiRequest(path: string, options: RequestOptions) {
  const { service, init = {}, parse = JSON.parse, error: Failure = DashboardApiError, expectedStatus } = options;
  const headers = new Headers(init.headers);
  const requestId = headers.get('X-Correlation-ID') ?? crypto.randomUUID();
  const key = headers.get('Idempotency-Key') ?? undefined;
  headers.set('X-Correlation-ID', requestId);
  const outgoing = init.headers instanceof Headers || Array.isArray(init.headers) ? headers : { ...init.headers, 'X-Correlation-ID': requestId };
  const writing = init.method && init.method !== 'GET';
  const unknown = writing && options.uncertain !== '' ? ' ' + (options.uncertain ?? 'The outcome may be unknown.') : '';
  let response: Response;
  try { response = await fetch(path, { ...init, headers: outgoing }); }
  catch {
    throw new Failure('Unable to reach ' + service + '.' + unknown, undefined, undefined, undefined, requestId, true);
  }
  const correlationId = safeReference(response, requestId, key);
  const status = response.status;
  let raw: string;
  try { raw = await response.text(); }
  catch { raw = ''; }
  if (!response.ok) {
    const payload = parseErrorBody(raw);
    const valid = validEnvelope(payload, status);
    const body = valid ? payload : {};
    const candidate = body.errorCode ?? body.code;
    const code = typeof candidate === 'string' ? candidate : undefined;
    const fields = status === 400 || status === 422 ? validationFields(body) : undefined;
    const ambiguous = !valid || status >= 500 || [404, 408, 429].includes(status)
      || (!code && !body.message && !body.detail && !Object.keys(fields ?? {}).length);
    const text = safeMessage(payload, status, service + ' request failed (' + status + ').');
    // Display aliases are never sufficient to retire a command. Ask the owning client about its exact contract.
    const refused = valid && options.confirmsRefusal?.(body, status);
    const proxyRefusal = (status === 503 && body.code === 'ADMIN_IDENTITY_NOT_CONFIGURED')
      || (status === 400 && body.code === 'USER_IDENTITY_NOT_CONFIGURED');
    throw new Failure(text + (ambiguous && !proxyRefusal ? unknown : ''), status, code, fields,
      correlationId, ambiguous && !proxyRefusal, refused);
  }
  if (expectedStatus !== undefined && status !== expectedStatus) {
    throw new Failure(service + ' returned an unexpected status.' + unknown, status, undefined, undefined, correlationId, true);
  }
  let body: unknown;
  try {
    body = expectedStatus === 204 ? null : parse(raw);
    if (writing && !uniqueFields(raw)) throw new Error('Duplicate response field');
  }
  catch {
    throw new Failure(service + ' returned an unreadable response.' + unknown, undefined, undefined, undefined, correlationId, true);
  }
  return { body, status, correlationId };
}

/**
 * Read a fixed business path using only the same-origin browser session.
 * Keep the service's parser and error type. Discard late replies even after body parsing.
 */
export async function adminGet(path: string, options: Pick<RequestOptions, 'service' | 'error' | 'parse'>, signal?: AbortSignal) {
  const active = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(15000)]);
  active.throwIfAborted();
  const result = await apiRequest(path, { ...options, expectedStatus: 200,
    init: { method: 'GET', mode: 'same-origin', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
      referrerPolicy: 'no-referrer', headers: { Accept: 'application/json' }, signal: active },
  });
  active.throwIfAborted();
  return result;
}
