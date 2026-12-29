import { type Explanation, explainCampaign, explainMarket, explainVetting } from './explain';
import { campaignEditability, type Editability, type StageInfo, stageOf } from './lifecycle';
import type { RegistrationApi } from './sent-client';
import type { Brand, Campaign, SenderProfile, SmsMarket, Vetting } from './types';
import { tierOf, type VolumeTier, volumeOf } from './validate';

// The status board: one row for each market of the organization and of each of its sender profiles, read with GET requests only. Status lives on the market, so a
// profile live in one country and mid registration in another has two rows. A list read does not check a market's requirements (its `reason` says so), so a US
// TEN_DLC market that is not ACTIVE is read again on its own path, with the profile header, to get the checked reason.

export interface CampaignRow {
  id: string | null;
  status: string | null;
  inherit: boolean;
  useCases: string[];
  volume: string | null;
  tier: VolumeTier | null;
  headline: string;
  editability: Editability;
}

export interface BrandRow {
  businessName: string | null;
  inherit: boolean | null;
  entityType: string | null;
  // undefined: not registered yet. null: no vetting record. Otherwise the vet.
  vetting: Vetting | null | undefined;
  vettingHeadline: string;
}

export interface BoardRow {
  key: string;
  // Null for the organization itself.
  profileId: string | null;
  owner: string;
  shortName: string | null;
  country: string;
  numberType: string | null;
  status: string | null;
  reasonCode: string | null;
  // Sent's sentence, as it arrived.
  reason: string | null;
  stage: StageInfo;
  explanation: Explanation;
  brand: BrandRow | null;
  campaigns: CampaignRow[];
  numbers: { total: number; active: number };
  // True when the market is waiting on you.
  attention: boolean;
  // True when the row comes from the market's own read, with its requirements checked.
  checked: boolean;
  error: string | null;
}

export interface Board {
  rows: BoardRow[];
  profilesRead: number;
  profilesTotal: number | null;
  truncated: boolean;
  generatedAt: string;
}

export interface BoardOptions {
  // The most profiles to read. Default 50.
  maxProfiles?: number;
  pageSize?: number;
  concurrency?: number;
  now?: () => Date;
}

const RANK: Record<string, number> = { you: 0, registry: 1, sent: 2, nobody: 3 };

function brandRow(brand: Brand | null | undefined): BrandRow | null {
  if (!brand) return null;
  const vetting = brand.vetting;
  return {
    businessName: brand.business_name ?? null,
    inherit: brand.inherit ?? null,
    entityType: brand.entity_type ?? null,
    vetting,
    vettingHeadline: explainVetting(vetting).headline,
  };
}

export function campaignRow(campaign: Campaign): CampaignRow {
  const volume = volumeOf(campaign.volume);
  return {
    id: campaign.id ?? null,
    status: campaign.status ?? null,
    inherit: campaign.inherit === true,
    useCases: (campaign.use_cases ?? []).map((entry) => entry.use_case),
    volume: campaign.volume ?? null,
    tier: volume === null ? null : tierOf(volume),
    headline: explainCampaign(campaign).headline,
    editability: campaignEditability(campaign),
  };
}

function rowOf(input: { profile: SenderProfile | null; market: SmsMarket | null; brand?: SmsMarket['compliance'] | null; campaigns?: Campaign[]; checked: boolean }): BoardRow {
  const { profile, market } = input;
  const compliance = input.brand ?? market?.compliance ?? null;
  const campaigns = (input.campaigns ?? market?.compliance?.campaigns ?? []).map(campaignRow);
  const stage = stageOf(market);
  const numbers = market?.numbers ?? [];
  // A profile that holds no SMS market has not started: the console offers the US 10DLC registration for it.
  const country = market ? (market.country ?? '') : 'US';
  return {
    key: `${profile?.id ?? 'organization'}:${country}:${market?.number_type ?? (market ? 'none' : 'TEN_DLC')}`,
    profileId: profile?.id ?? null,
    owner: profile?.name ?? 'Your organization',
    shortName: profile?.short_name ?? null,
    country,
    numberType: market ? (market.number_type ?? null) : 'TEN_DLC',
    status: market?.status ?? null,
    reasonCode: market?.reason_code ?? null,
    reason: market?.reason ?? null,
    stage,
    explanation: explainMarket(market),
    brand: brandRow(compliance?.brand),
    campaigns,
    numbers: { total: numbers.length, active: numbers.filter((entry) => entry.status === 'ACTIVE').length },
    attention: stage.waitingOn === 'you',
    checked: input.checked,
    error: null,
  };
}

const isTenDlc = (market: SmsMarket): boolean => market.country === 'US' && market.number_type === 'TEN_DLC';

async function pool<T, R>(items: readonly T[], size: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const at = next++;
      out[at] = await work(items[at] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
  return out;
}

// Sorts what is waiting on you first, then what is with the registry, then Sent, then what is live.
export function sortRows(rows: readonly BoardRow[]): BoardRow[] {
  return [...rows].sort((a, b) => (RANK[a.stage.waitingOn] ?? 9) - (RANK[b.stage.waitingOn] ?? 9) || a.owner.localeCompare(b.owner) || a.country.localeCompare(b.country));
}

export async function buildBoard(api: RegistrationApi, options: BoardOptions = {}): Promise<Board> {
  const maxProfiles = options.maxProfiles ?? 50;
  const pageSize = Math.min(options.pageSize ?? 100, 100);
  const concurrency = options.concurrency ?? 3;
  const rows: BoardRow[] = [];

  const channels = await api.getChannels();
  const organizationMarkets = channels.sms ?? [];
  const checkedOrganization = await pool(organizationMarkets, concurrency, async (market) => {
    if (isTenDlc(market) && market.status !== 'ACTIVE') return (await api.getMarket('US', 'TEN_DLC')) ?? market;
    return market;
  });
  organizationMarkets.forEach((market, index) => {
    const checked = checkedOrganization[index] ?? market;
    rows.push(rowOf({ profile: null, market: checked, checked: checked !== market }));
  });

  const profiles: SenderProfile[] = [];
  let total: number | null = null;
  let truncated = false;
  for (let page = 1; ; page++) {
    const answer = await api.listSenderProfiles(page, pageSize);
    total = answer.pagination.total_count ?? total;
    profiles.push(...answer.profiles);
    if (profiles.length >= maxProfiles) {
      truncated = profiles.length > maxProfiles || answer.pagination.has_more === true;
      profiles.length = Math.min(profiles.length, maxProfiles);
      break;
    }
    if (!answer.pagination.has_more || answer.profiles.length === 0) break;
  }

  const work = profiles.flatMap((profile) => {
    const markets = profile.channels?.sms ?? [];
    return markets.length === 0 ? [{ profile, market: null as SmsMarket | null }] : markets.map((market) => ({ profile, market: market as SmsMarket | null }));
  });
  const built = await pool(work, concurrency, async ({ profile, market }): Promise<BoardRow> => {
    if (!market) return rowOf({ profile, market: null, brand: profile.compliance, campaigns: profile.compliance?.campaigns ?? [], checked: false });
    try {
      const listed = market;
      const detail = isTenDlc(listed) && listed.status !== 'ACTIVE' ? await api.getMarket('US', 'TEN_DLC', profile.id) : null;
      const used = detail ?? listed;
      return rowOf({ profile, market: used, brand: used.compliance?.brand ? used.compliance : profile.compliance, campaigns: used.compliance?.campaigns ?? profile.compliance?.campaigns ?? [], checked: detail !== null });
    } catch (error) {
      const row = rowOf({ profile, market, brand: profile.compliance, campaigns: profile.compliance?.campaigns ?? [], checked: false });
      return { ...row, error: error instanceof Error ? error.message : String(error) };
    }
  });
  rows.push(...built);

  return { rows: sortRows(rows), profilesRead: profiles.length, profilesTotal: total, truncated, generatedAt: (options.now?.() ?? new Date()).toISOString() };
}

// One market read on its own path, as a row: the read the campaign editor and the wizard make for the owner they work on. Null profile id reads the organization. A profile
// that is not passed in is read, so the row carries the name of the business and not the name of the organization.
export async function readMarketRow(api: RegistrationApi, profileId: string | null, profile?: SenderProfile | null): Promise<{ row: BoardRow; market: SmsMarket | null }> {
  const [market, owner] = await Promise.all([api.getMarket('US', 'TEN_DLC', profileId ?? undefined), profile !== undefined || profileId === null ? profile : api.getSenderProfile(profileId)]);
  return { row: rowOf({ profile: owner ?? (profileId ? { id: profileId } : null), market, checked: market !== null }), market };
}

// A market that is already in hand, as a row. The answer of a sandbox write is such a market: Sent made it up, so reading the stored one would show something else.
export const marketRow = (profile: SenderProfile | null, market: SmsMarket): BoardRow => rowOf({ profile, market, checked: true });
