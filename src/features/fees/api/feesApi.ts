export type FeeType = 'Transaction' | 'Transfer' | 'Withdrawal' | 'FX spread';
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

export type NewFeeConfiguration = Omit<FeeConfiguration, 'id' | 'version'>;
export interface FeePage<T> { content: T[]; number: number; size: number; totalElements: number; totalPages: number; }
export interface FeeCalculation {
  feeCalculationId: string; referenceId: string; referenceType: string; feeType: string; context: string;
  sourceCurrency: string; targetCurrency: string | null; grossAmount: string; feeAmount: string;
  feeCurrency: string; netAmount: string; totalDebitAmount: string | null; exchangeRate: string | null;
  feeConfigId: string | null; feeConfigVersion: number | null; status: string; calculatedAt: string;
  payerUserId: string | null; participantRole: string | null;
}

export class FeeApiError extends Error {
  /** Preserve service error details so callers can distinguish a rejected write from an unknown outcome. */
  constructor(message: string, public status?: number, public code?: string) { super(message); }
}

const types: Record<FeeType, string> = { Transaction: 'TRANSACTION_FEE', Transfer: 'TRANSFER_FEE', Withdrawal: 'WITHDRAWAL_FEE', 'FX spread': 'FX_SPREAD' };
const methods: Record<FeeMethod, string> = { Percentage: 'PERCENTAGE', Flat: 'FLAT' };
const statuses: Record<FeeStatus, string> = { Draft: 'DRAFT', Active: 'ACTIVE', Inactive: 'INACTIVE' };
const sources: Record<FeeCollection, string> = { 'Send amount': 'SEND', 'Receive amount': 'RECEIVE', 'Available wallet balance': 'AVAILABLE' };
const sides: Record<FeeCurrencySide, string> = { 'Sending currency': 'SOURCE', 'Receiving currency': 'TARGET' };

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

/** Send a Fee request and retain exact numeric tokens and service error codes. */
async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try { response = await fetch(url, init); }
  catch { throw new FeeApiError('The Fee service could not be reached. The request outcome may be unknown.'); }
  let body: unknown;
  try { body = parseLosslessJson(await response.text()); }
  catch {
    if (!response.ok) throw new FeeApiError(`Fee service request failed (${response.status}).`, response.status);
    throw new FeeApiError('The Fee service returned an unreadable response. The request outcome may be unknown.');
  }
  if (!response.ok) {
    const error = body as { message?: string; code?: string };
    throw new FeeApiError(error?.message || `Fee service request failed (${response.status}).`, response.status, error?.code);
  }
  return body as T;
}

/** Identify write failures where the service may have committed the request. */
export function uncertainFeeWrite(error: unknown): boolean {
  if (error instanceof FeeApiError && error.code === 'ADMIN_IDENTITY_NOT_CONFIGURED') return false;
  return !(error instanceof FeeApiError) || error.status === undefined || error.status >= 500 || error.status === 408 || error.status === 429;
}

/** Convert a known API enum into its dashboard label, failing explicitly for unknown values. */
function fromEnum<T extends string>(mapping: Record<T, string>, value: string): T {
  const match = (Object.keys(mapping) as T[]).find((key) => mapping[key] === value);
  if (!match) throw new FeeApiError(`Unsupported Fee service value: ${value}`);
  return match;
}

interface ApiFeeConfiguration {
  id: string; feeType: string; calculationMethod: string; currency: string; value: string; minFee: string | null;
  maxFee: string | null; deductionSide: string | null; deductionSource: string | null; status: string;
  effectiveFrom: string; effectiveTo: string | null; version: string;
}

/** Map a service configuration without converting financial decimals to floating point. */
function mapConfiguration(config: ApiFeeConfiguration): FeeConfiguration {
  return { id: config.id, type: fromEnum(types, config.feeType), method: fromEnum(methods, config.calculationMethod),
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

/** Fetch one page of fee rules with service-side filters and deterministic ordering. */
export async function listFeeConfigs(filters: { feeType?: FeeType; currency?: string; status?: FeeStatus; calculationMethod?: FeeMethod; page?: number; size?: number }): Promise<FeePage<FeeConfiguration>> {
  const query = new URLSearchParams({ page: String(filters.page ?? 0), size: String(filters.size ?? 20) });
  query.append('sort', 'createdAt,desc');
  query.append('sort', 'id,asc');
  if (filters.feeType) query.set('feeType', types[filters.feeType]);
  if (filters.currency) query.set('currency', filters.currency);
  if (filters.status) query.set('status', statuses[filters.status]);
  if (filters.calculationMethod) query.set('calculationMethod', methods[filters.calculationMethod]);
  const page = await request<RawPage<ApiFeeConfiguration>>(`/api/v1/admin/fees/configs?${query}`);
  return mapPage(page, mapConfiguration);
}

/** Create a draft using exact decimal strings; the local bridge supplies the development admin ID. */
export async function createFeeConfig(input: NewFeeConfiguration): Promise<FeeConfiguration> {
  const body = { feeType: types[input.type], calculationMethod: methods[input.method], currency: input.currency,
    value: input.value, minFee: input.minFee ?? null, maxFee: input.maxFee ?? null,
    deductionSide: input.feeCurrency ? sides[input.feeCurrency] : null,
    deductionSource: input.type === 'Transaction' && input.collection ? sources[input.collection] : null,
    effectiveFrom: input.effectiveFrom, effectiveTo: input.effectiveTo ?? null, status: 'DRAFT' };
  return mapConfiguration(await request<ApiFeeConfiguration>('/api/v1/admin/fees/configs', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }));
}

/** Activate a fee configuration; an uncertain response must be reconciled before another activation. */
export async function activateFeeConfig(id: string): Promise<FeeConfiguration> {
  return mapConfiguration(await request<ApiFeeConfiguration>(`/api/v1/admin/fees/configs/${encodeURIComponent(id)}/activate`, { method: 'PATCH' }));
}

/** Look up a page of saved calculation snapshots by their exact reference. */
export async function listFeeCalculations(referenceId: string, referenceType: string, page = 0): Promise<FeePage<FeeCalculation>> {
  const query = new URLSearchParams({ referenceId, referenceType, page: String(page), size: '20' });
  query.append('sort', 'calculatedAt,desc');
  const result = await request<RawPage<Omit<FeeCalculation, 'feeConfigVersion'> & { feeConfigVersion: string | null }>>(`/api/v1/admin/fees/calculations?${query}`);
  return mapPage(result, (item) => ({ ...item, feeConfigVersion: item.feeConfigVersion === null ? null : Number(item.feeConfigVersion),
    payerUserId: item.payerUserId ?? null, participantRole: item.participantRole ?? null }));
}
