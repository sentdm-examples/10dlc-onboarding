import type { ComplianceCatalog, DocumentSpec, FieldSpec, NumberTypeEntry, TermEntry } from './types';

// Reads the answer of GET /v3/channels/{channel}/{country}/compliance into typed field specs. The catalog describes a market, not an account, so it
// answers before anything is registered: each value says whether it is required, the regex it must match, its options and its members.

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const count = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

function parseField(key: string, raw: unknown): FieldSpec {
  const field = isObject(raw) ? raw : {};
  const members = isObject(field.fields) ? Object.entries(field.fields).map(([name, value]) => parseField(name, value)) : [];
  return {
    key,
    type: text(field.type) ?? 'TEXT',
    required: field.required === true,
    regex: text(field.regex),
    regexMessage: text(field.regex_message),
    minLength: count(field.min_length),
    maxLength: count(field.max_length),
    options: Array.isArray(field.options) ? field.options.filter((option): option is string => typeof option === 'string') : [],
    fields: members,
  };
}

function parseDocument(raw: unknown): DocumentSpec | null {
  if (!isObject(raw) || typeof raw.key !== 'string') return null;
  const formats = Array.isArray(raw.accepted_formats) ? raw.accepted_formats.filter((value): value is string => typeof value === 'string') : [];
  return { key: raw.key, name: text(raw.name) ?? raw.key, description: text(raw.description) ?? '', required: raw.required === true, acceptedFormats: formats, hasTemplate: raw.has_template === true };
}

const term = (raw: unknown): TermEntry | null => (isObject(raw) ? (raw as TermEntry) : null);

function parseNumberType(raw: unknown): NumberTypeEntry | null {
  if (!isObject(raw) || typeof raw.type !== 'string') return null;
  const members = isObject(raw.compliance) ? Object.entries(raw.compliance) : [];
  const compliance = members.filter(([key]) => key !== 'documents').map(([key, value]) => parseField(key, value));
  const documents = members.flatMap(([key, value]) => (key === 'documents' && Array.isArray(value) ? value.map(parseDocument).filter((entry): entry is DocumentSpec => entry !== null) : []));
  return {
    type: raw.type,
    capabilities: Array.isArray(raw.capabilities) ? raw.capabilities.filter((value): value is string => typeof value === 'string') : [],
    twoWay: raw.two_way === true,
    senderIdRegex: text(raw.sender_id_regex),
    fees: Array.isArray(raw.fees) ? (raw.fees as NumberTypeEntry['fees']) : [],
    terms: Array.isArray(raw.terms) ? (raw.terms as TermEntry[]) : [],
    eta: term(raw.eta),
    compliance,
    documents,
  };
}

// `data` of the response. A country that offers nothing on the channel has an empty list of number types.
export function parseCatalog(data: unknown): ComplianceCatalog {
  const body = isObject(data) ? data : {};
  const numberTypes = Array.isArray(body.number_types) ? body.number_types.map(parseNumberType).filter((entry): entry is NumberTypeEntry => entry !== null) : [];
  return { channel: text(body.channel) ?? 'sms', country: text(body.country) ?? '', numberTypes };
}

export function findNumberType(catalog: ComplianceCatalog, type: string): NumberTypeEntry | null {
  const wanted = type.toUpperCase() === '10DLC' ? 'TEN_DLC' : type.toUpperCase();
  return catalog.numberTypes.find((entry) => entry.type.toUpperCase() === wanted) ?? null;
}

export interface TenDlcSpec {
  brand: FieldSpec[];
  campaign: FieldSpec[];
}

// The brand and campaign fields of the US TEN_DLC entry: each is one OBJECT whose members are the fields to send.
export function tenDlcSpec(catalog: ComplianceCatalog): TenDlcSpec | null {
  const entry = findNumberType(catalog, 'TEN_DLC');
  if (!entry) return null;
  const members = (key: string): FieldSpec[] => entry.compliance.find((field) => field.key === key)?.fields ?? [];
  const brand = members('brand');
  const campaign = members('campaign');
  return brand.length === 0 || campaign.length === 0 ? null : { brand, campaign };
}

export const fieldByKey = (fields: readonly FieldSpec[], key: string): FieldSpec | undefined => fields.find((field) => field.key === key);

// The regex of a field as JavaScript reads it. The catalog says a format implied by the type uses plain syntax that JavaScript and .NET read the
// same way, and one a market sets itself is a .NET expression, so a pattern JavaScript cannot compile is ignored and the API has the last word.
export function compileRegex(pattern: string | null): RegExp | null {
  if (!pattern) return null;
  try {
    return new RegExp(pattern);
  } catch {
    return null;
  }
}
