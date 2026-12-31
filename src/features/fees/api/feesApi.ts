import type { AdminSession } from '../../session/sessionApi';
import { apiRequest, DashboardApiError, uniqueFields } from '../../../shared/http/apiErrors';
import { decimalUnits, sameStoredAmount, validIncludedAmounts, type MinorUnits } from '../../../shared/utils/matchAmount';
import { validFeeGross, validateFeeAmounts } from '../feeAmounts';

export const configurableFeeTypes = ['Offer creator', 'Matcher', 'Transfer', 'Deposit', 'Withdrawal'] as const;
export type ConfigurableFeeType = typeof configurableFeeTypes[number];
export type FeeType = ConfigurableFeeType | 'Transaction';
export type FeeMethod = 'Percentage' | 'Flat';
export type FeeStatus = 'Draft' | 'Active' | 'Inactive';
export type FeeCollection = 'Send amount' | 'Receive amount' | 'Available wallet balance';
export type FeeCurrencySide = 'Sending currency' | 'Receiving currency';

export interface FeeConfiguration {
  id: string;
  type: FeeType;
  currency: string;
  method: FeeMethod;
  value: string;
  minFee?: string;
  maxFee?: string;
  collection?: FeeCollection;
  feeCurrency?: FeeCurrencySide;
  status: FeeStatus;
  effectiveFrom: string;
  effectiveTo?: string;
  version: number;
}

export type NewFeeConfiguration = Omit<FeeConfiguration, 'id' | 'version' | 'collection' | 'feeCurrency' | 'type' | 'status'> & {
  type: ConfigurableFeeType; status: 'Draft';
};
export interface FeePage<T> { content: T[]; number: number; size: number; totalElements: number; totalPages: number; }
export interface FeeCalculation {
  feeCalculationId: string; referenceId: string; referenceType: string; feeType: string; context: string;
  sourceCurrency: string; targetCurrency: string | null; grossAmount: string; feeAmount: string;
  feeCurrency: string | null; netAmount: string; totalDebitAmount: string | null; exchangeRate: string | null;
  feeConfigId: string | null; feeConfigVersion: number | null; status: string; calculatedAt: string;
  payerUserId: string | null; participantRole: string | null;
}

export class FeeApiError extends DashboardApiError {}

const types: Record<FeeType, string> = { 'Offer creator': 'OFFER_CREATOR_FEE', Matcher: 'MATCHER_FEE',
  Transfer: 'TRANSFER_FEE', Deposit: 'DEPOSIT_FEE', Withdrawal: 'WITHDRAWAL_FEE', Transaction: 'TRANSACTION_FEE' };
export const feeTypes: FeeType[] = [...configurableFeeTypes, 'Transaction'];
const methods: Record<FeeMethod, string> = { Percentage: 'PERCENTAGE', Flat: 'FLAT' };
const statuses: Record<FeeStatus, string> = { Draft: 'DRAFT', Active: 'ACTIVE', Inactive: 'INACTIVE' };
const sources: Record<FeeCollection, string> = { 'Send amount': 'SEND', 'Receive amount': 'RECEIVE', 'Available wallet balance': 'AVAILABLE' };
const sides: Record<FeeCurrencySide, string> = { 'Sending currency': 'SOURCE', 'Receiving currency': 'TARGET' };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Both exchange roles are priced independently in the currency the participant receives. */
export function isExchangeFee(type: FeeType): type is 'Offer creator' | 'Matcher' {
  return type === 'Offer creator' || type === 'Matcher';
}

/** Keep historical pricing read-only and reject malformed values before activation. */
export function activationRestriction(config: Pick<FeeConfiguration, 'type' | 'value'>): string | undefined {
  if (config.type === 'Transaction') return 'Historical transaction rules are read-only. Choose Offer creator or Matcher for a new rule.';
  if (!configurableFeeTypes.includes(config.type) || decimalUnits(config.value, 6, 13) === null) {
    return 'Choose a valid fee configuration.';
  }
}

/** Accept offset-aware service instants so effective windows and audit times stay unambiguous. */
function isInstant(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(value)
    && Number.isFinite(Date.parse(value));
}

/** Quote numeric tokens outside strings before parsing, preserving exact decimal text from JSON. */
export function parseLosslessJson(raw: string): unknown {
  let output = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < raw.length;) {
    const char = raw[i];
    if (inString) {
      output += char;
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      i++;
    } else if (char === '"') {
      inString = true;
      output += char;
      i++;
    } else if (char === '-' || (char >= '0' && char <= '9')) {
      const token = raw.slice(i).match(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/);
      if (!token) throw new Error('Invalid JSON number');
      output += `"${token[0]}"`;
      i += token[0].length;
    } else {
      output += char;
      i++;
    }
  }
  return JSON.parse(output) as unknown;
}

/** Reject duplicate keys in financial evidence, including conflicting escaped property names. */
export function parseFinancialEvidence(raw: string): unknown {
  if (!uniqueFields(raw)) throw new Error('Duplicate evidence field.');
  return parseLosslessJson(raw);
}

/**
 * Read through the same-origin session only. Cancel stale reads even if the transport completes late.
 * @param signal owned by the active query and aborted when its page or grant is retired
 * @param parse response parser for the endpoint, preserving financial decimals by default
 */
async function readFee(url: string, signal?: AbortSignal, parse = parseFinancialEvidence) {
  const active = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(15000)]);
  active.throwIfAborted();
  const result = await apiRequest(url, { service: 'Fee', error: FeeApiError, parse, expectedStatus: 200,
    init: { method: 'GET', mode: 'same-origin', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
      referrerPolicy: 'no-referrer', headers: { Accept: 'application/json' }, signal: active },
  });
  active.throwIfAborted();
  return result;
}

/** Identify write failures where the service may have committed the request. */
export function uncertainFeeWrite(error: unknown): boolean {
  if (error instanceof FeeApiError && error.status === 503 && !error.ambiguous && error.code === 'ADMIN_IDENTITY_NOT_CONFIGURED') return false;
  return !(error instanceof FeeApiError) || error.ambiguous || error.status === 404 || error.status === undefined || error.status >= 500 || error.status === 408 || error.status === 429;
}

/** Convert a known API enum into its dashboard label, failing explicitly for unknown values. */
function fromEnum<T extends string>(mapping: Record<T, string>, value: string): T {
  const match = (Object.keys(mapping) as T[]).find((key) => mapping[key] === value);
  if (!match) throw new FeeApiError('Fee returned an unsupported configuration value.');
  return match;
}

interface ApiFeeConfiguration {
  id: string; feeType: string; calculationMethod: string; currency: string; value: string; minFee: string | null;
  maxFee: string | null; deductionSide: string | null; deductionSource: string | null; status: string;
  effectiveFrom: string; effectiveTo: string | null; version: string;
}

/** Validate the identity, version, amounts and receipt-side collection of a stored rule before rendering it. */
function mapConfiguration(config: ApiFeeConfiguration): FeeConfiguration {
  if (!config || typeof config.id !== 'string' || !uuid.test(config.id) || typeof config.currency !== 'string'
      || !/^[A-Z]{3}$/.test(config.currency) || typeof config.version !== 'string'
      || !/^[1-9]\d*$/.test(config.version) || !Number.isSafeInteger(Number(config.version))
      || !isInstant(config.effectiveFrom) || (config.effectiveTo != null && !isInstant(config.effectiveTo))
      || decimalUnits(config.value, 6, 13) === null
      || [config.minFee, config.maxFee].some(value => value != null && decimalUnits(value, 6, 13) === null)) {
    throw new FeeApiError('Fee configuration details are unavailable.');
  }
  const type = fromEnum(types, config.feeType);
  if (isExchangeFee(type) && (config.deductionSource !== 'RECEIVE' || config.deductionSide !== 'TARGET')) {
    throw new FeeApiError('The exchange rule does not use the receiving currency.');
  }
  return { id: config.id, type, method: fromEnum(methods, config.calculationMethod),
    currency: config.currency, value: config.value, minFee: config.minFee ?? undefined, maxFee: config.maxFee ?? undefined,
    collection: config.deductionSource ? fromEnum(sources, config.deductionSource) : undefined,
    feeCurrency: config.deductionSide ? fromEnum(sides, config.deductionSide) : undefined,
    status: fromEnum(statuses, config.status), effectiveFrom: config.effectiveFrom,
    effectiveTo: config.effectiveTo ?? undefined, version: Number(config.version) };
}

interface RawPage<T> {
  content: T[];
  page: { number: string; size: string; totalElements: string; totalPages: string };
}

/** Validate Spring's page metadata without converting financial amounts to floating point. */
function mapPage<T, U>(response: RawPage<T>, map: (value: T) => U): FeePage<U> {
  const metadata = response?.page;
  const rawNumbers = [metadata?.number, metadata?.size, metadata?.totalElements, metadata?.totalPages];
  const number = Number(metadata?.number), size = Number(metadata?.size);
  const totalElements = Number(metadata?.totalElements), totalPages = Number(metadata?.totalPages);
  if (!Array.isArray(response?.content) || !rawNumbers.every((value) => typeof value === 'string' && /^\d+$/.test(value))
      || ![number, size, totalElements, totalPages].every(Number.isSafeInteger)
      || number < 0 || size < 1 || totalElements < 0 || totalPages < 0
      || totalPages !== Math.ceil(totalElements / size) || response.content.length > size) {
    throw new FeeApiError('The Fee service returned invalid pagination information.');
  }
  return { content: response.content.map(map), number, size, totalElements, totalPages };
}

export interface FeeConfigFilters {
  feeType?: FeeType;
  currency?: string;
  status?: FeeStatus;
  calculationMethod?: FeeMethod;
  page?: number;
  size?: number;
}

/**
 * Return the requested configuration page with exact amounts and stable server-side sorting.
 * @param filters include deposits by default or restrict the response to a particular fee type
 * @param signal cancels a superseded filter, page or session
 * @throws FeeApiError for an inconsistent page or a row outside the requested filters
 */
export async function listFeeConfigs(filters: FeeConfigFilters, signal?: AbortSignal): Promise<FeePage<FeeConfiguration>> {
  const query = new URLSearchParams({ page: String(filters.page ?? 0), size: String(filters.size ?? 20) });
  query.append('sort', 'createdAt,desc');
  query.append('sort', 'id,asc');
  if (filters.feeType) query.set('feeType', types[filters.feeType]);
  else query.set('includeDeposits', 'true');
  if (filters.currency) query.set('currency', filters.currency);
  if (filters.status) query.set('status', statuses[filters.status]);
  if (filters.calculationMethod) query.set('calculationMethod', methods[filters.calculationMethod]);
  const { body } = await readFee(`/api/v1/admin/fees/configs?${query}`, signal);
  const result = mapPage(body as RawPage<ApiFeeConfiguration>, mapConfiguration);
  if (result.number !== (filters.page ?? 0) || result.size !== (filters.size ?? 20)
      || result.content.length !== Math.max(0, Math.min(result.size, result.totalElements - result.number * result.size))
      || result.content.some(config => (filters.feeType && config.type !== filters.feeType)
        || (filters.currency && config.currency !== filters.currency)
        || (filters.status && config.status !== filters.status)
        || (filters.calculationMethod && config.method !== filters.calculationMethod))) {
    throw new FeeApiError('Fee returned configurations outside the requested filters. Refresh before continuing.');
  }
  return result;
}

export interface FundingPreview {
  grossAmount: string; feeAmount: string; netAmount: string; totalDebitAmount: string;
}

/** Preview an effective funding rule once. Reject legacy additive pricing and changes of active version. */
export async function previewFunding(config: FeeConfiguration, amount: string): Promise<FundingPreview> {
  if (config.status !== 'Active' || (config.type !== 'Deposit' && config.type !== 'Withdrawal' && config.type !== 'Transfer')) {
    throw new FeeApiError('Select an active deposit, withdrawal or transfer fee.');
  }
  return previewIncludedFee(config.type, config.currency, amount, config);
}

type FundingType = 'Deposit' | 'Transfer' | 'Withdrawal';
type PreviewRule = { feeConfigId: string; feeConfigVersion: string };

/** Require a real rule and positive version before showing or accepting a price. */
function hasPreviewRule(value: unknown): value is PreviewRule {
  const rule = value as Partial<PreviewRule> | null;
  return typeof rule?.feeConfigId === 'string' && uuid.test(rule.feeConfigId)
    && typeof rule.feeConfigVersion === 'string' && /^[1-9]\d*$/.test(rule.feeConfigVersion);
}

/** Build the Fee product pair for both the simulator and the existing deposit review. */
function fundingBody(type: FundingType, currency: string, amount: string) {
  return JSON.stringify({ context: type === 'Transfer' ? 'SEND' : type.toUpperCase(),
    feeType: types[type], sourceCurrency: currency, amount });
}

/** Verify the exact included fee and current version for a customer review or a selected active rule. */
export async function previewIncludedFee(type: FundingType, currency: string, amount: string,
  selected?: FeeConfiguration): Promise<FundingPreview> {
  const { body, correlationId } = await apiRequest('/api/v1/fees/preview', {
    service: 'Fee', parse: parseFinancialEvidence, expectedStatus: 200, error: FeeApiError, uncertain: '',
    init: { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: fundingBody(type, currency, amount) },
  });
  return fundingReceipt(body, type, currency, amount, correlationId, selected);
}

/** Check the funding split against the original gross amount and optional selected configuration. */
function fundingReceipt(body: unknown, type: FundingType, currency: string, amount: string, correlationId: string,
  selected?: FeeConfiguration) {
  const preview = body as FundingPreview & PreviewRule & { feeCurrency: string; feeType: string; deductionSide: string;
    feeCalculationId: string; calculatedAt: string };
  if (!preview || (selected ? preview.feeConfigId !== selected.id || preview.feeConfigVersion !== String(selected.version)
      : !hasPreviewRule(preview))
      || preview.feeType !== types[type] || preview.feeCurrency !== currency || preview.deductionSide !== 'SOURCE'
      || !sameStoredAmount(amount, preview.grossAmount) || !sameStoredAmount(amount, preview.totalDebitAmount)
      || !validIncludedAmounts(preview.grossAmount, preview.feeAmount, preview.netAmount)) {
    throw new FeeApiError('Included fee preview unavailable. Check the active version and pricing policy.',
      undefined, undefined, undefined, correlationId);
  }
  return preview;
}

/** Check that the send debit is unchanged and the fee is included in the gross receipt. */
export function participantReceipt(body: unknown, send: string, receive: string, currency: string, scale: number) {
  const price = body as PreviewRule & { feeCurrency: string; deductionSource: string;
    totalSendDebitAmount: string; feeAmount: string; netReceiveAmount: string };
  if (!hasPreviewRule(price) || price.feeCurrency !== currency || price.deductionSource !== 'RECEIVE'
      || !sameStoredAmount(send, price.totalSendDebitAmount)
      || decimalUnits(price.feeAmount, scale, 15) === null || decimalUnits(price.netReceiveAmount, scale, 15) === null
      || !validIncludedAmounts(receive, price.feeAmount, price.netReceiveAmount)) return;
  return price;
}

export const feePricingPermission = 'fee.pricing.preview';
export const feeParticipantPermission = 'fee.participant.preview';
export const feePreviewPermission = 'fee.config.preview';
export const feeCreatePermission = 'fee.config.create';
export const feeActivatePermission = 'fee.config.activate';
export const feeUpdatePermission = 'fee.rounding.update';

/**
 * Build a single same-origin attempt. Only the separate development rehearsal uses its local proxy.
 * @param session current Gateway session whose CSRF proof never enters the URL or stored command
 * @param key stable UUID for one deliberate creation, independent of the per-attempt correlation ID
 */
function command(method: 'POST' | 'PATCH', permission: string, session: AdminSession | undefined,
  body: string | undefined, key?: string): RequestInit {
  if (!session && import.meta.env.DEV && import.meta.env.MODE !== 'fee-history-verification') {
    return body === undefined ? { method } : { method, body, headers: { 'Content-Type': 'application/json' } };
  }
  if (!session?.csrf || !session.permissions.includes(permission)) {
    throw new FeeApiError('You no longer have permission for this action.', 403);
  }
  if (body === undefined || (permission === feeCreatePermission && (!key || !uuid.test(key)))) {
    throw new FeeApiError('Review the command before submitting.', 400);
  }
  return {
    method, body, mode: 'same-origin', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
    signal: AbortSignal.timeout(15000), referrerPolicy: 'no-referrer',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-CSRF-TOKEN': session.csrf,
      ...(key ? { 'Idempotency-Key': key } : {}) },
  };
}

export interface FeeScenario {
  type: ConfigurableFeeType;
  currency: string;
  amount: string;
  receiveCurrency: string;
  receiveAmount: string;
}

/** Validate only the applicable fields. Funding never carries exchange amounts or participant identities. */
export function validScenario(input: FeeScenario, units: MinorUnits): boolean {
  return configurableFeeTypes.includes(input.type) && validFeeGross(input.amount, units[input.currency])
    && (!isExchangeFee(input.type) || (input.currency !== input.receiveCurrency
      && validFeeGross(input.receiveAmount, units[input.receiveCurrency])));
}

/**
 * Request a single indicative price using only the signed-in administrator's current session.
 * @param input gross amounts as exact decimal strings in the selected active currencies
 * @param units active currency scales from the pinned Fee catalogue
 * @param signal retire the request on edits or when leaving this session
 * @returns verified amounts and rule evidence, including a calculation ID only for funding
 * @throws FeeApiError on missing authority, invalid terms, refusal or an unverifiable receipt
 */
export async function simulateFee(input: FeeScenario, units: MinorUnits, session: AdminSession, signal: AbortSignal) {
  const { type, currency, amount, receiveCurrency, receiveAmount } = input;
  const participant = isExchangeFee(type);
  const permission = participant ? feeParticipantPermission : feePricingPermission;
  if (!session?.csrf) throw new FeeApiError('Sign in to preview fees.', 401);
  if (!validScenario(input, units)) throw new FeeApiError('Check the amounts and currencies.', 400);
  const payload = participant
    ? JSON.stringify({ role: type === 'Offer creator' ? 'CREATOR' : 'MATCHER', sendCurrency: currency,
        sendAmount: amount, receiveCurrency, receiveAmount })
    : fundingBody(type, currency, amount);
  const init = command('POST', permission, session, payload);
  const active = AbortSignal.any([signal, init.signal!]);
  active.throwIfAborted();
  const path = participant ? '/api/v1/fees/settlements/participant-preview' : '/api/v1/fees/preview';
  const { body, correlationId } = await apiRequest(path, {
    service: 'Fee', error: FeeApiError, parse: parseFinancialEvidence, expectedStatus: 200,
    init: { ...init, signal: active },
  });
  active.throwIfAborted();
  if (participant) {
    const price = participantReceipt(body, amount, receiveAmount, receiveCurrency, units[receiveCurrency]);
    if (price && !Object.hasOwn(price, 'feeCalculationId') && !Object.hasOwn(price, 'status')) {
      return { feeConfigId: price.feeConfigId, version: price.feeConfigVersion, debit: price.totalSendDebitAmount,
        gross: receiveAmount, fee: price.feeAmount, net: price.netReceiveAmount };
    }
  } else {
    const price = fundingReceipt(body, type, currency, amount, correlationId);
    if (typeof price.feeCalculationId === 'string' && uuid.test(price.feeCalculationId) && isInstant(price.calculatedAt)
        && !Object.hasOwn(price, 'status') && decimalUnits(price.feeAmount, units[currency], 13) !== null
        && decimalUnits(price.netAmount, units[currency], 13) !== null) {
      return { feeConfigId: price.feeConfigId, version: price.feeConfigVersion, debit: price.totalDebitAmount,
        gross: price.grossAmount, fee: price.feeAmount, net: price.netAmount,
        calculationId: price.feeCalculationId, calculatedAt: price.calculatedAt };
    }
  }
  throw new FeeApiError('Could not verify the price.', undefined, undefined, undefined, correlationId, true);
}

/** Share the exact proposed terms between preview and creation. Collection follows the fee type. */
function draftBody(input: NewFeeConfiguration, scale: number, replay = false) {
  if (!configurableFeeTypes.includes(input.type) || !Object.hasOwn(methods, input.method)
      || input.status !== 'Draft' || !/^[A-Z]{3}$/.test(input.currency)
      || !isInstant(input.effectiveFrom) || (!replay && Date.parse(input.effectiveFrom) <= Date.now())
      || (input.effectiveTo != null && (!isInstant(input.effectiveTo) || Date.parse(input.effectiveTo) <= Date.parse(input.effectiveFrom)))) {
    throw new FeeApiError('Review the fee type, currency and effective dates.', 400);
  }
  const problem = Object.values(validateFeeAmounts(input, { [input.currency]: scale }))[0];
  if (problem) throw new FeeApiError(problem, 400);
  const exchange = isExchangeFee(input.type);
  return { feeType: types[input.type], calculationMethod: methods[input.method], currency: input.currency,
    value: input.value, minFee: input.minFee ?? null, maxFee: input.maxFee ?? null,
    deductionSide: exchange ? 'TARGET' : 'SOURCE', deductionSource: exchange ? 'RECEIVE' : null,
    effectiveFrom: input.effectiveFrom, effectiveTo: input.effectiveTo ?? null, status: 'DRAFT' };
}

export interface DraftPreview {
  currency: string; grossAmount: string; feeAmount: string; netAmount: string; activationSupported: boolean;
}

/** Preview one proposed fee without saving or locking it. Reject any missing, mismatched or nonpositive receipt. */
export async function previewFeeConfig(input: NewFeeConfiguration, gross: string, scale: number,
  session?: AdminSession): Promise<DraftPreview> {
  const config = draftBody(input, scale);
  if (!validFeeGross(gross, scale)) throw new FeeApiError('Enter a valid gross amount.', 400);
  // The wire value is a number. Only validated decimal digits enter this token, never a JS float.
  const amount = gross.replace(/^0+(?=\d)/, '');
  const { body, correlationId } = await apiRequest('/api/v1/admin/fees/configs/preview', {
    service: 'Fee', error: FeeApiError, expectedStatus: 200, parse: parseLosslessJson, uncertain: '',
    init: command('POST', feePreviewPermission, session,
      '{"config":' + JSON.stringify(config) + ',"grossAmount":' + amount + '}'),
  });
  const result = body as DraftPreview | null;
  if (!result || result.currency !== input.currency || typeof result.activationSupported !== 'boolean'
      || !sameStoredAmount(gross, result.grossAmount)
      || decimalUnits(result.feeAmount, scale, 13) === null || decimalUnits(result.netAmount, scale, 13) === null
      || !validIncludedAmounts(result.grossAmount, result.feeAmount, result.netAmount)) {
    throw new FeeApiError('Fee preview unavailable. Check the currency and gross amount.', undefined, undefined, undefined, correlationId);
  }
  return result;
}

/** Match the complete instant, including the sub-millisecond precision returned by Fee. */
function sameInstant(left?: string, right?: string): boolean {
  const fraction = (value: string) => (value.match(/[.](\d+)/)?.[1] ?? '').padEnd(9, '0');
  return left === right || (!!left && !!right && Date.parse(left) === Date.parse(right)
    && fraction(left) === fraction(right));
}

/** Confirm the entire write receipt before retiring recovery state. */
async function writeConfiguration(input: NewFeeConfiguration | FeeConfiguration, init: RequestInit): Promise<FeeConfiguration> {
  const activation = init.method === 'PATCH' && 'id' in input;
  const path = '/api/v1/admin/fees/configs' + (activation ? '/' + input.id + '/activate' : '');
  const { body, correlationId } = await apiRequest(path, { service: 'Fee', error: FeeApiError,
    expectedStatus: activation ? 200 : 201, parse: parseFinancialEvidence, init,
  });
  try {
    const config = mapConfiguration(body as ApiFeeConfiguration);
    if (config.type === input.type && config.currency === input.currency && config.method === input.method
        && config.feeCurrency === (isExchangeFee(input.type) ? 'Receiving currency' : 'Sending currency')
        && config.collection === (isExchangeFee(input.type) ? 'Receive amount' : undefined)
        && (['value', 'minFee', 'maxFee'] as const).every(key =>
          decimalUnits(config[key], 6, 13) === decimalUnits(input[key], 6, 13))
        && sameInstant(config.effectiveFrom, input.effectiveFrom) && sameInstant(config.effectiveTo, input.effectiveTo)
        && (activation ? config.id === input.id && config.version === input.version && config.status === 'Active'
          : config.status === 'Draft')) return config;
  } catch { /* An incomplete or contradictory write receipt requires reconciliation. */ }
  throw new FeeApiError('Check fee configurations before continuing.', undefined, undefined, undefined, correlationId, true);
}

/**
 * Send one reviewed draft, or explicitly recover the original receipt with the same key and terms.
 * @param replay allow a saved request to be checked even after its effective date
 */
export async function createFeeConfig(input: NewFeeConfiguration, scale: number, session?: AdminSession,
  key?: string, replay = false): Promise<FeeConfiguration> {
  const terms = JSON.stringify(draftBody(input, scale, replay));
  return writeConfiguration(input, command('POST', feeCreatePermission, session, terms, key));
}

/** Read the complete active set before asking for approval. An empty result must be authoritative. */
export async function activePredecessor(draft: FeeConfiguration, signal?: AbortSignal) {
  const page = await listFeeConfigs({ feeType: draft.type, currency: draft.currency, status: 'Active' }, signal);
  if (page.totalElements > 1 || page.content[0]?.id === draft.id) {
    throw new FeeApiError('The current rule is inconsistent. Refresh configurations before approval.');
  }
  return page.content[0] ?? null;
}

/** Locate a target across all pages after uncertain delivery. Never infer success from a missing row. */
export async function findConfiguration(target: Pick<FeeConfiguration, 'type' | 'currency' | 'id'>,
  signal?: AbortSignal): Promise<FeeConfiguration> {
  let page = 0;
  let total: number | undefined;
  while (total === undefined || page * 50 < total) {
    const result = await listFeeConfigs({ feeType: target.type, currency: target.currency, page, size: 50 }, signal);
    if (total !== undefined && total !== result.totalElements) break;
    total = result.totalElements;
    const match = result.content.find(item => item.id === target.id);
    if (match) return match;
    page++;
  }
  throw new FeeApiError('The rule could not be verified. Check the configuration list and audit record.');
}

/** Bind approval to the draft and the exact predecessor reviewed, including explicit absence. */
export async function activateFeeConfig(config: FeeConfiguration, session?: AdminSession,
  expectedActiveConfigId?: string | null): Promise<FeeConfiguration> {
  const restriction = activationRestriction(config);
  if (restriction || !uuid.test(config.id) || config.status !== 'Draft'
      || (session && (config.id !== config.id.toLowerCase() || (expectedActiveConfigId !== null
        && (!expectedActiveConfigId || !uuid.test(expectedActiveConfigId) || expectedActiveConfigId === config.id))))) {
    throw new FeeApiError(restriction ?? 'Review a draft and its current active rule.', 400);
  }
  return writeConfiguration(config, command('PATCH', feeActivatePermission, session,
    session ? JSON.stringify({ expectedActiveConfigId }) : undefined));
}

export interface RoundingSetting { enabled: boolean; version: number; changedAt: string; changedBy: string | null }
export interface RoundingChange { enabled: boolean; expectedVersion: number }

/** Reject duplicate fields and non-integer numeric literals before JSON parsing can round a version. */
function parseRounding(raw: string): unknown {
  // Fractional seconds in changedAt belong to a quoted timestamp, not a JSON number.
  const outsideStrings = raw.replace(/"(?:[^"\\]|\\.)*"/g, '""');
  return uniqueFields(raw) && !/:\s*-?\d+[.eE]/.test(outsideStrings) ? JSON.parse(raw) : null;
}

/** Require the decision and its audit fields, plus an exact next version for a change receipt. */
function mapRounding(body: unknown, correlationId?: string, change?: RoundingChange): RoundingSetting {
  const result = body as RoundingSetting | null;
  if (!result || typeof result.enabled !== 'boolean' || !Number.isSafeInteger(result.version) || result.version < 1
      || !isInstant(result.changedAt) || !(result.changedBy === null && result.version === 1
        || typeof result.changedBy === 'string' && uuid.test(result.changedBy))
      || (change && (change.enabled !== result.enabled || result.version !== change.expectedVersion + 1))) {
    throw new FeeApiError('Refresh the rounding setting to check its current value.', undefined, undefined, undefined, correlationId, !!change);
  }
  return result;
}

/** Read the current rounding decision without inferring a default if the query fails or is cancelled. */
export async function readRoundingSetting(signal?: AbortSignal): Promise<RoundingSetting> {
  const { body, correlationId } = await readFee('/api/v1/admin/fees/rounding', signal, parseRounding);
  return mapRounding(body, correlationId);
}

/** Check the reviewed version and authenticated actor on a conditional change. Never retry a stale edit. */
export async function roundingSetting(change?: RoundingChange, session?: AdminSession): Promise<RoundingSetting> {
  if (!change) return readRoundingSetting();
  if (!Number.isSafeInteger(change.expectedVersion) || change.expectedVersion < 1 || typeof change.enabled !== 'boolean') {
    throw new FeeApiError('Refresh the rounding setting before saving.', 400);
  }
  const { body, correlationId } = await apiRequest('/api/v1/admin/fees/rounding', {
    service: 'Fee', error: FeeApiError, expectedStatus: 200, parse: parseRounding,
    init: command('PATCH', feeUpdatePermission, session,
      JSON.stringify({ enabled: change.enabled, expectedVersion: change.expectedVersion })),
  });
  const setting = mapRounding(body, correlationId, change);
  if (session && setting.changedBy !== session.account.id) {
    throw new FeeApiError('Check the recorded rounding change.', undefined, undefined, undefined, correlationId, true);
  }
  return setting;
}

export const feeConfigPermission = 'fee.config.read';
export const feeRoundingPermission = 'fee.rounding.read';
export const feeHistoryPermission = 'fee.history.read';
export const historyReferences = {
  TRANSACTION_PARTICIPANT: 'Exchange participant fees',
  TRANSACTION_SETTLEMENT: 'Legacy exchange settlement',
  TRANSFER: 'Transfer',
  DEPOSIT: 'Deposit',
  WITHDRAWAL: 'Withdrawal',
};

/** Check a user-entered UUID before starting a search or accepting a deep link. */
export function validHistoryReference(id: string): boolean {
  return uuid.test(id);
}

type HistoryRow = Omit<FeeCalculation, 'feeConfigVersion'> & { feeConfigVersion: string | null };

/** Accept only complete snapshots for this search. Preserve decimal tokens and nullable legacy values. */
function historyRecord(row: HistoryRow, id: string, type: string): FeeCalculation {
  const { feeCalculationId, referenceId, referenceType, feeType, context, sourceCurrency, targetCurrency,
    grossAmount, feeAmount, feeCurrency, netAmount, totalDebitAmount, exchangeRate, feeConfigId, feeConfigVersion,
    status, calculatedAt, payerUserId, participantRole } = row;
  if (referenceId !== id.toLowerCase() || referenceType !== type
      || [feeCalculationId, feeConfigId, payerUserId].some(value => value !== null && (typeof value !== 'string' || !uuid.test(value)))
      || !feeCalculationId || (feeConfigVersion !== null && (typeof feeConfigVersion !== 'string'
        || !/^[1-9]\d*$/.test(feeConfigVersion) || !Number.isSafeInteger(Number(feeConfigVersion))))
      || !isInstant(calculatedAt) || !Object.values(types).includes(feeType)
      || !['SETTLEMENT', 'DEPOSIT', 'SEND', 'WITHDRAWAL'].includes(context)
      || !['PREVIEWED', 'LOCKED', 'CALCULATED'].includes(status)
      || (participantRole !== null && participantRole !== 'CREATOR' && participantRole !== 'MATCHER')
      || typeof sourceCurrency !== 'string' || !/^[A-Z]{3}$/.test(sourceCurrency)
      || [feeCurrency, targetCurrency].some(code => code !== null && (typeof code !== 'string' || !/^[A-Z]{3}$/.test(code)))
      || [grossAmount, feeAmount, netAmount].some(value => decimalUnits(value, 6, 13) === null)
      || (totalDebitAmount !== null && decimalUnits(totalDebitAmount, 6, 13) === null)
      || (exchangeRate !== null && (typeof exchangeRate !== 'string' || !/^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(exchangeRate)))) {
    throw new FeeApiError('Unable to verify fee history.');
  }
  return { feeCalculationId, referenceId, referenceType, feeType, context, sourceCurrency, targetCurrency,
    grossAmount, feeAmount, feeCurrency, netAmount, totalDebitAmount, exchangeRate, feeConfigId,
    feeConfigVersion: feeConfigVersion === null ? null : Number(feeConfigVersion), status, calculatedAt,
    payerUserId, participantRole };
}

/**
 * Read a single page through the same-origin Gateway with the browser session only.
 * Check the current grant here as well as in navigation so prefetches cannot skip it.
 * @param signal cancels obsolete searches when the query or session changes
 * @throws FeeApiError with fixed guidance, never selectors or the upstream payload
 */
export async function listFeeCalculations(referenceId: string, referenceType: string, page: number,
  permissions: readonly string[], signal?: AbortSignal): Promise<FeePage<FeeCalculation>> {
  if (!permissions.includes(feeHistoryPermission)) throw new FeeApiError('Access denied.', 403);
  if (!validHistoryReference(referenceId) || !Object.hasOwn(historyReferences, referenceType)
      || !Number.isSafeInteger(page) || page < 0) throw new FeeApiError('Invalid history search.', 400);
  const query = new URLSearchParams({ referenceId, referenceType, page: String(page), size: '20', sort: 'calculatedAt,desc' });
  try {
    const { body } = await readFee(`/api/v1/admin/fees/calculations?${query}`, signal);
    const history = mapPage(body as RawPage<HistoryRow>, row => historyRecord(row, referenceId, referenceType));
    if (history.number !== page || history.size !== 20 || history.content.length !==
        Math.max(0, Math.min(history.size, history.totalElements - page * history.size))) {
      throw new FeeApiError('Unable to verify fee history.');
    }
    return history;
  } catch (error) {
    signal?.throwIfAborted();
    const status = error instanceof FeeApiError ? error.status : undefined;
    if (status === 401) throw new FeeApiError('Sign in again to view fee history.', status);
    if (status === 403) throw new FeeApiError('You do not have permission to view fee history.', status);
    if (status === 400) throw new FeeApiError('Check the reference type and ID and try again.', status);
    throw new FeeApiError('Fee history is temporarily unavailable.', status);
  }
}
