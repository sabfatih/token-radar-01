// Token Radar scoring model, second revision (radar-2).
//
// This file turns one sealed snapshot of the protocol universe into the
// ranked board the dashboard shows. Only protocols that have never had a
// token, and that are not a wrapped, staked or bridged form of something
// that already trades, can appear on the board at all. Everything else is
// set aside: live-token protocols are listed separately, with their real
// market caps, because their prices are facts rather than estimates.
//
// A protocol's implied launch value is priced from the snapshot alone, in
// four factors the dashboard prints next to every row:
//
//   peer factor    the median market-cap-to-TVL ratio of live-token
//                  protocols in the same category. Lending is priced like
//                  lending and exchanges like exchanges. A category with
//                  fewer than three live peers borrows the median of the
//                  whole market instead. The factor is held between 0.05
//                  and 0.80, so no thin category can dominate the board.
//   growth factor  the seven-day TVL move, held between -60 and +120
//                  percent, counted at half strength.
//   age factor     how long the protocol has run without a token: 0.6 plus
//                  up to 0.4 for as much as three years listed. A protocol
//                  with no listing date is treated as one year old.
//   reach factor   how many chains it runs on: 5 percent for each chain
//                  past the first, up to 20 percent, because a launch that
//                  already has users on several chains reaches more
//                  farmers.
//
//   implied = round(tvl_usd * peer * growth * age * reach)
//
// No name is ever singled out. One function prices every row, and the peer
// factors are worked out from the snapshot while the program runs, never
// typed in by hand.

/** One protocol as the sealed input lists it: ten fields, no more. */
export interface ProtocolRecord {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The snapshot document as a whole. */
export interface SnapshotDoc {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: ProtocolRecord[];
  watchlist: string[];
}

/** The model's tuning values, printed on the dashboard beside the formula. */
export interface ModelSettings {
  min_peers: number;
  peer_floor: number;
  peer_cap: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  breadth_step: number;
  breadth_cap: number;
}

export const MODEL: ModelSettings = {
  min_peers: 3,
  peer_floor: 0.05,
  peer_cap: 0.8,
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
  breadth_step: 0.05,
  breadth_cap: 0.2,
};

/** The model's version tag, shown on the dashboard. */
export const MODEL_VERSION = 'radar-2';

/** One row of board.json. */
export interface BoardEntry {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    peer_multiple: number;
    peer_category: string;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    breadth_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's slimmed-down view of one board row. */
export interface DashboardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  peer_multiple: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
  watchlist: boolean;
}

/** A protocol whose token already trades, shown at its real market value. */
export interface LiveEntry {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** One category's peer factor, for the dashboard's method table. */
export interface PeerMultipleRow {
  category: string;
  peers: number;
  multiple: number;
  fallback: boolean;
}

/** Everything the dashboard needs in order to render. */
export interface DashboardData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelSettings;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  unpriced_live_size: number;
  overall_peer: number;
  peers: PeerMultipleRow[];
  rows: DashboardRow[];
  live: LiveEntry[];
}

/** Thrown when the snapshot is not shaped the way this model scores it. */
export class SnapshotFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotFormatError';
  }
}

const MS_PER_DAY = 86_400_000;

/** Round to four places after the point, so peer factors print cleanly. */
function roundTo4dp(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/** A finite number, or `fallback` when the value is missing or not a number. */
function asFiniteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Whole days from `listed` to `asOf`, never below zero; null for a missing or unreadable date. */
export function daysSinceListing(asOf: string, listed: string | null): number | null {
  if (listed === null) return null;
  const start = Date.parse(`${asOf}T00:00:00Z`);
  const end = Date.parse(`${listed}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return Math.max(0, Math.floor((start - end) / MS_PER_DAY));
}

/** The middle value of a list of numbers; 0 when the list is empty. */
function medianOf(values: number[]): number {
  if (values.length === 0) return 0;
  const ordered = [...values].sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 === 1 ? ordered[middle]! : (ordered[middle - 1]! + ordered[middle]!) / 2;
}

/** A trailing release marker in a name: a version, not a protocol of its own. */
const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Categories that are, by their nature, a wrapped, staked or bridged product. */
const WRAPPED_KINDS = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

/** Exchange names that mark a wrapped product when they lead a name. */
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** Whether a protocol has no token recorded anywhere. */
export function hasNoToken(p: ProtocolRecord): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol is a wrapped, staked or bridged form of a token that trades. */
export function isWrappedOrStaked(p: ProtocolRecord): boolean {
  if (p.category !== null && WRAPPED_KINDS.has(p.category)) return true;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return true;
  if (EXCHANGE_PREFIXES.some((e) => p.name.startsWith(e))) return true;
  if (VERSION_SUFFIX.test(p.name)) return true;
  return false;
}

/** Whether a protocol may be ranked: no token, and not a wrapped product. */
export function canRank(p: ProtocolRecord): boolean {
  return hasNoToken(p) && !isWrappedOrStaked(p);
}

/**
 * The peer factor for every category: the median market-cap-to-TVL ratio
 * of the live-token protocols in that category, when at least `min_peers`
 * of them report both figures. A category with fewer live peers than that
 * falls back to the whole market's median. Every factor is held inside the
 * model's peer range before it is used.
 */
export function computePeerMultiples(snapshot: SnapshotDoc, model: ModelSettings = MODEL): { byCategory: Map<string, number>; overall: number; peers: PeerMultipleRow[] } {
  const live = snapshot.protocols.filter(
    (p) => !hasNoToken(p) && p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && p.category !== 'CEX',
  );
  const marketRaw = medianOf(live.map((p) => (p.mcap_usd as number) / p.tvl_usd));
  const market = roundTo4dp(Math.min(model.peer_cap, Math.max(model.peer_floor, marketRaw)));
  const byCategory = new Map<string, number>();
  const peers: PeerMultipleRow[] = [];
  const categories = [...new Set(snapshot.protocols.map((p) => p.category).filter((c): c is string => c !== null))].sort();
  for (const category of categories) {
    const ratios = live.filter((p) => p.category === category).map((p) => (p.mcap_usd as number) / p.tvl_usd);
    if (ratios.length >= model.min_peers) {
      const factor = roundTo4dp(Math.min(model.peer_cap, Math.max(model.peer_floor, medianOf(ratios))));
      byCategory.set(category, factor);
      peers.push({ category, peers: ratios.length, multiple: roundTo4dp(factor), fallback: false });
    } else {
      byCategory.set(category, market);
      peers.push({ category, peers: ratios.length, multiple: roundTo4dp(market), fallback: true });
    }
  }
  return { byCategory, overall: roundTo4dp(market), peers };
}

/** The four factors and the implied value one protocol is priced at. */
export function scoreProtocol(
  protocol: ProtocolRecord,
  asOf: string,
  peer: number,
  model: ModelSettings,
): { implied: number; growthPct: number; growthMult: number; maturityMult: number; breadthMult: number; age: number | null } {
  const age = daysSinceListing(asOf, protocol.listed_at);
  const rawGrowth = asFiniteNumber(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = model.maturity_floor + (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const extraChains = Math.min(Math.max(protocol.chains.length - 1, 0), Math.floor(model.breadth_cap / model.breadth_step));
  const breadthMult = 1 + extraChains * model.breadth_step;
  const implied = Math.max(1, Math.round(protocol.tvl_usd * peer * growthMult * maturityMult * breadthMult));
  return { implied, growthPct, growthMult, maturityMult, breadthMult, age };
}

/** The ranked board: every rankable protocol, strongest implied value first, ranks 1..n. */
export function assembleBoard(snapshot: SnapshotDoc, model: ModelSettings = MODEL): BoardEntry[] {
  const { byCategory, overall } = computePeerMultiples(snapshot, model);
  const rankable = snapshot.protocols.filter((p) => canRank(p));
  const scored = rankable.map((p) => {
    const peer = byCategory.get(p.category ?? '') ?? overall;
    const { implied, growthPct, growthMult, maturityMult, breadthMult, age } = scoreProtocol(p, snapshot.as_of, peer, model);
    return { p, peer, implied, growthPct, growthMult, maturityMult, breadthMult, age };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      peer_multiple: roundTo4dp(s.peer),
      peer_category: s.p.category ?? 'Overall',
      growth_pct: s.growthPct,
      growth_multiplier: roundTo4dp(s.growthMult),
      maturity_multiplier: roundTo4dp(s.maturityMult),
      breadth_multiplier: roundTo4dp(s.breadthMult),
      age_days: s.age,
    },
    farm_steps: planFarmSteps(s.p, s.age).map(renderStep),
  }));
}

/** One farm step as a single string, inside the gate's 20 to 600 characters. */
export function renderStep(step: { text: string; cost: string; time: string }): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase when it names none. */
function firstChain(p: ProtocolRecord): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** The capital one farm position needs, sized from the protocol's own TVL. */
function capitalForTvl(p: ProtocolRecord): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer window. */
function holdDaysForAge(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's one action, in words a farmer can follow. */
function actionForCategory(p: ProtocolRecord, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Lend $${capital} of USDC on ${name} on ${chain} and leave the supply open.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Add $${capital} of liquidity to ${name}'s main pool on ${chain} and leave the position open.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} with ${name}, then use the bridged funds inside its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt token.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Post $${capital} of USDC as margin on ${name} and open one small hedged trade.`;
  if (c.includes('prediction')) return `Fund $${capital} and take one market position on ${name}.`;
  if (c.includes('curator') || c.includes('allocator')) return `Put $${capital} into a ${name} vault on ${chain} and hold the vault shares.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield-bearing asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy live.`;
  if (c.includes('perpetual') || c.includes('option')) return `Post $${capital} of USDC as margin on ${name} and open one small position.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and leave the position open.`;
}

/**
 * A protocol's farm plan: six steps, each an action with a cost and a time.
 * Every step is derived from the protocol's own record (category, chains,
 * TVL, age), never from a hand-written list of names.
 */
export function planFarmSteps(p: ProtocolRecord, age: number | null): { text: string; cost: string; time: string }[] {
  const chain = firstChain(p);
  const capital = capitalForTvl(p);
  const hold = holdDaysForAge(age);
  return [
    {
      text: `Open a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline on paper.`,
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: actionForCategory(p, capital, chain),
      cost: `$${capital} of capital and about $${capital >= 150 ? 8 : 4} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: `Do one qualifying action every week, such as a deposit, a borrow, a swap or a vote.`,
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Keep the position open for at least ${hold} days so the activity lands in more than one snapshot.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Before you withdraw, open the protocol's own points or rewards page from its official site and claim only from the link it publishes.`,
      cost: 'no fee to check, and never pay anyone to claim',
      time: '10 minutes',
    },
    {
      text: `Write the wallet, the dates and every transaction in a farm log, so you can repeat the position or unwind it cleanly.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

/** The live-token protocols, by market cap, for the dashboard's Live tab. */
export function liveTokenRows(snapshot: SnapshotDoc): LiveEntry[] {
  return snapshot.protocols
    .filter((p) => !hasNoToken(p) && p.category !== 'CEX' && p.mcap_usd !== null && p.mcap_usd > 0)
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** Everything the dashboard renders, built from the snapshot in one pass. */
export function assembleRadar(snapshot: SnapshotDoc, model: ModelSettings = MODEL): { board: BoardEntry[]; radar: DashboardData } {
  const board = assembleBoard(snapshot, model);
  const live = liveTokenRows(snapshot);
  const { overall, peers } = computePeerMultiples(snapshot, model);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const unpricedLive = snapshot.protocols.filter(
    (p) => !hasNoToken(p) && (p.mcap_usd === null || p.mcap_usd <= 0),
  ).length;
  const radar: DashboardData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    unpriced_live_size: unpricedLive,
    overall_peer: overall,
    peers,
    rows: board.map((row) => ({
      rank: row.rank,
      slug: row.slug,
      name: row.name,
      category: row.category,
      chains: row.chains,
      tvl_usd: row.tvl_usd,
      change_7d: row.change_7d,
      mcap_usd: row.mcap_usd,
      listed_at: row.listed_at,
      age_days: row.age_days,
      implied_value_usd: row.implied_value_usd,
      peer_multiple: row.model.peer_multiple,
      growth_multiplier: row.model.growth_multiplier,
      maturity_multiplier: row.model.maturity_multiplier,
      breadth_multiplier: row.model.breadth_multiplier,
      watchlist: snapshot.watchlist.includes(row.slug),
    })),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function readSnapshot(text: string): SnapshotDoc {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotFormatError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotFormatError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotFormatError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotFormatError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotFormatError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotFormatError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotFormatError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotFormatError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotFormatError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null when it is sound. */
export function validateBoard(board: BoardEntry[], snapshot: SnapshotDoc): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function renderDataScript(radar: DashboardData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
