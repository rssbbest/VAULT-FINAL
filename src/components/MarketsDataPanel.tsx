import React, { useEffect, useState, useRef } from 'react';
import {
  TrendingUp, TrendingDown, Loader2, RefreshCw,
  Activity, BarChart2, ArrowUpCircle, ArrowDownCircle, Zap, Handshake, Eye
} from 'lucide-react';

// ─── Types ────────────────────────────────────────────────────────────────────
interface StockRow { symbol: string; name: string; price?: number; pct?: number; change?: number; volume?: number; value?: number; high52?: number; low52?: number; }
import type { FlowDay as FiiDiiDay } from '../utils/institutionalFlows';
interface Sector { name: string; value: number; pct: number; advances?: number; declines?: number }
interface DealRow { date: string; symbol: string; name: string; clientName: string; buySell: string; qty: number; price: number; value: number; remarks?: string; isNews?: boolean; url?: string }
interface InsiderRow { symbol: string; name: string; category: string; buySell: string; qty: number; valueCr: number; date: string; isNews?: boolean; url?: string; exchange?: string }

// ─── Helpers ──────────────────────────────────────────────────────────────────
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function fmtNum(n?: number) {
  if (n == null || isNaN(n)) return '—';
  if (Math.abs(n) >= 1e9) return `₹${(n / 1e9).toFixed(2)}B`;
  if (Math.abs(n) >= 1e7) return `₹${(n / 1e7).toFixed(2)}Cr`;
  if (Math.abs(n) >= 1e5) return `₹${(n / 1e5).toFixed(2)}L`;
  return `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}
function fmtVol(n?: number) {
  if (n == null || isNaN(n)) return '—';
  if (n >= 1e7) return `${(n / 1e7).toFixed(2)}Cr`;
  if (n >= 1e5) return `${(n / 1e5).toFixed(2)}L`;
  if (n >= 1000) return `${(n / 1000).toFixed(0)}K`;
  return `${n}`;
}
function fmtCr(n?: number | null) {
  if (n == null || !Number.isFinite(n)) return '—';
  return `${n < 0 ? '−' : ''}₹${Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })} Cr`;
}
function PctBadge({ pct }: { pct?: number }) {
  if (pct == null) return <span className="text-[var(--color-ink-soft)] text-[12px]">—</span>;
  const up = pct >= 0;
  return (
    <span className="flex items-center gap-0.5 tabular-nums text-[12px] font-bold font-tape"
      style={{ color: up ? 'var(--color-ledger-green)' : 'var(--color-brick)' }}>
      {up ? <TrendingUp className="w-3 h-3 shrink-0" /> : <TrendingDown className="w-3 h-3 shrink-0" />}
      {up ? '+' : ''}{pct.toFixed(2)}%
    </span>
  );
}

// ─── Section Header ───────────────────────────────────────────────────────────
function SectionHead({ icon, label, color }: { icon: React.ReactNode; label: string; color: string }) {
  return (
    <div className="flex items-center gap-2 mb-2">
      <span style={{ color }}>{icon}</span>
      <span className="text-[12px] font-bold uppercase tracking-widest font-tape text-[var(--color-ink)]">{label}</span>
    </div>
  );
}

// ─── Stock Table Row ──────────────────────────────────────────────────────────
function StockRow({ row, extra }: { row: StockRow; extra?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between py-2 px-2.5 rounded-lg hover:bg-[var(--color-paper)] transition-colors group">
      <div className="flex-1 min-w-0">
        <div className="text-[12px] font-bold font-tape text-[var(--color-ink)] truncate">{row.symbol}</div>
        <div className="text-[10px] font-tape text-[var(--color-ink-soft)] truncate">{row.name}</div>
      </div>
      <div className="flex items-center gap-3 shrink-0">
        {extra}
        {row.price != null && (
          <span className="text-[12px] font-black font-tape tabular-nums text-[var(--color-ink)]">
            ₹{row.price.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
          </span>
        )}
        <PctBadge pct={row.pct} />
      </div>
    </div>
  );
}

// ─── Block / Bulk Deal Row ─────────────────────────────────────────────────────
function DealRowItem({ row }: { row: DealRow }) {
  const isBuy = row.buySell === 'BUY' || row.buySell === 'B';
  if (row.isNews) {
    return (
      <a href={row.url ?? '#'} target="_blank" rel="noopener noreferrer"
        className="block py-2 px-2.5 rounded-lg hover:bg-[var(--color-paper)] transition-colors">
        <div className="text-[11px] font-tape text-[var(--color-ink)] leading-snug line-clamp-2">{row.name}</div>
        <div className="text-[10px] font-tape text-[var(--color-ink-soft)] mt-0.5">{row.clientName} · {row.date}</div>
      </a>
    );
  }
  return (
    <div className="flex items-center justify-between py-2 px-2.5 rounded-lg hover:bg-[var(--color-paper)] transition-colors group">
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="text-[12px] font-bold font-tape text-[var(--color-ink)] truncate">{row.symbol || row.name}</span>
          {row.buySell && <span className={`text-[9px] font-bold font-tape px-1 py-0.5 rounded uppercase ${isBuy ? 'bg-[var(--color-ledger-green)]/15 text-[var(--color-ledger-green)]' : 'bg-[var(--color-brick)]/15 text-[var(--color-brick)]'}`}>
            {row.buySell}
          </span>}
        </div>
        <div className="text-[10px] font-tape text-[var(--color-ink-soft)] truncate">{row.clientName}</div>
      </div>
      <div className="flex flex-col items-end gap-0.5 shrink-0">
        <span className="text-[12px] font-black font-tape tabular-nums text-[var(--color-ink)]">
          {row.value > 0 ? fmtNum(row.value) : '—'}
        </span>
        <span className="text-[10px] font-tape text-[var(--color-ink-soft)] tabular-nums">
          {row.qty > 0 ? fmtVol(row.qty) : ''}{row.price > 0 ? ` @ ₹${row.price?.toLocaleString('en-IN', { maximumFractionDigits: 2 })}` : ''}
        </span>
      </div>
    </div>
  );
}

// ─── Insider Trading Row ───────────────────────────────────────────────────────
function InsiderRowItem({ row }: { row: InsiderRow }) {
  const isBuy = row.buySell.includes('BUY') || row.buySell.includes('ACQUI') || row.buySell === 'B' || row.buySell === 'P';
  const isSell = row.buySell.includes('SELL') || row.buySell.includes('DISP') || row.buySell === 'S';
  if (row.isNews) {
    return (
      <a href={row.url ?? '#'} target="_blank" rel="noopener noreferrer"
        className="block py-2 px-2.5 rounded-lg hover:bg-[var(--color-paper)] transition-colors">
        <div className="text-[11px] font-tape text-[var(--color-ink)] leading-snug line-clamp-2">{row.name}</div>
        <div className="text-[10px] font-tape text-[var(--color-ink-soft)] mt-0.5">{row.category} · {row.date}</div>
      </a>
    );
  }
  return (
    <div className="flex items-center justify-between py-2 px-2.5 rounded-lg hover:bg-[var(--color-paper)] transition-colors group">
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="text-[12px] font-bold font-tape text-[var(--color-ink)] truncate">{row.symbol || '—'}</span>
          {(isBuy || isSell) && (
            <span className={`text-[9px] font-bold font-tape px-1 py-0.5 rounded uppercase ${isBuy ? 'bg-[var(--color-ledger-green)]/15 text-[var(--color-ledger-green)]' : 'bg-[var(--color-brick)]/15 text-[var(--color-brick)]'}`}>
              {isBuy ? 'BUY' : 'SELL'}
            </span>
          )}
          {row.exchange && row.exchange !== 'NEWS' && <span className="text-[9px] font-tape text-[var(--color-ink-soft)]">{row.exchange}</span>}
        </div>
        <div className="text-[10px] font-tape text-[var(--color-ink-soft)] truncate">{row.name}</div>
      </div>
      <div className="flex flex-col items-end gap-0.5 shrink-0">
        <span className="text-[12px] font-black font-tape tabular-nums text-[var(--color-ink)]">
          {row.valueCr > 0 ? fmtCr(row.valueCr) : (row.qty > 0 ? fmtVol(row.qty) : '—')}
        </span>
        <span className="text-[10px] font-tape text-[var(--color-ink-soft)] truncate">{row.date}</span>
      </div>
    </div>
  );
}


function TabPill({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} className={`text-[11px] font-bold font-tape px-2 py-0.5 rounded-full transition-all cursor-pointer ${active ? 'bg-[var(--color-ink)] text-white' : 'text-[var(--color-ink-soft)] hover:text-[var(--color-ink)]'}`}>
      {children}
    </button>
  );
}

// ─── FII DII Bar ─────────────────────────────────────────────────────────────
function FiiDiiCard({ data, source }: { data: FiiDiiDay | null; source?: string }) {
  if (!data) return <span className="text-[12px] text-[var(--color-ink-soft)] font-tape">No data</span>;
  const { fii, dii } = data;
  const colorFor = (net: number | null) => net == null || net === 0 ? 'var(--color-ink-soft)' : net > 0 ? 'var(--color-ledger-green)' : 'var(--color-brick)';
  return (
    <div className="space-y-3">
      <div className="text-[10px] font-tape text-[var(--color-ink-soft)] font-bold">{data.date}{source ? ` · ${source === 'nse' ? 'NSE' : source === 'trendlyne' ? 'Trendlyne (net only)' : source}` : ''}</div>
      {[
        { label: 'FII / FPI', buy: fii.buy, sell: fii.sell, net: fii.net, color: colorFor(fii.net) },
        { label: 'DII', buy: dii.buy, sell: dii.sell, net: dii.net, color: colorFor(dii.net) },
      ].map(({ label, buy, sell, net, color }) => (
        <div key={label} className="space-y-1">
          <div className="flex justify-between items-center">
            <span className="text-[11px] font-bold font-tape text-[var(--color-ink-soft)] uppercase">{label}</span>
            <span className="text-[12px] font-black font-tape tabular-nums" style={{ color }}>
              {net != null && net > 0 ? '+' : ''}{fmtCr(net)}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-lg bg-[var(--color-ledger-green)]/10 p-1.5">
              <div className="text-[10px] font-tape text-[var(--color-ledger-green)] font-bold">BUY</div>
              <div className="text-[12px] font-black font-tape text-[var(--color-ledger-green)] tabular-nums">{fmtCr(buy)}</div>
            </div>
            <div className="rounded-lg bg-[var(--color-brick)]/10 p-1.5">
              <div className="text-[10px] font-tape text-[var(--color-brick)] font-bold">SELL</div>
              <div className="text-[12px] font-black font-tape text-[var(--color-brick)] tabular-nums">{fmtCr(sell)}</div>
            </div>
          </div>
          {/* Net bar requires both gross amounts and the net flow. */}
          {net != null && buy != null && sell != null && <div className="h-1 rounded-full bg-[var(--color-paper)] overflow-hidden">
            <div className="h-full rounded-full transition-all duration-700"
              style={{
                width: `${Math.min(Math.abs(net / Math.max(Math.abs(buy), Math.abs(sell), 1)) * 100, 100)}%`,
                backgroundColor: color,
                marginLeft: net < 0 ? 'auto' : undefined,
              }} />
          </div>}
        </div>
      ))}
    </div>
  );
}

// ─── Sector Heatmap ───────────────────────────────────────────────────────────
// Redesigned for clarity over the typical finance-site heatmap:
//   1. Sorted DESCENDING (biggest gainer first) — every major site (ET
//      Markets, Moneycontrol, Investing.com) leads with the winner, not the
//      loser. The old ascending sort buried the day's best sector at the
//      bottom-right, which reads backwards to anyone scanning left-to-right.
//   2. A "Leading / Lagging" summary strip up top — most sites make you
//      scan the whole grid to find the extremes; we call them out directly,
//      which most competitor heatmaps don't do at all.
//   3. Advances/declines as an actual proportional bar instead of tiny
//      same-opacity "▲12 ▼38" text that was nearly unreadable on the
//      darkest (highest-intensity) tiles — now it's a two-color bar with
//      the winning side's count bolded next to it, readable at any
//      intensity since the bar sits on a neutral strip, not the tile's
//      own background color.
function SectorHeatmap({ sectors }: { sectors: Sector[] }) {
  if (!sectors.length) return <span className="text-[12px] text-[var(--color-ink-soft)] font-tape">No data</span>;
  // Descending: biggest gainer first, biggest loser last — matches how
  // every major market heatmap orders its leaderboard.
  const sorted = [...sectors].sort((a, b) => b.pct - a.pct);
  const maxAbs = Math.max(...sorted.map(s => Math.abs(s.pct)), 0.1);
  const leader = sorted[0];
  const laggard = sorted[sorted.length - 1];

  return (
    <div className="space-y-3">
      {/* Leading / Lagging summary strip */}
      {sorted.length > 1 && (
        <div className="grid grid-cols-2 gap-2">
          <div className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 bg-[var(--color-ledger-green)]/10 border border-[var(--color-ledger-green)]/25">
            <TrendingUp className="w-3.5 h-3.5 text-[var(--color-ledger-green)] shrink-0" />
            <div className="min-w-0">
              <div className="text-[9px] font-bold font-tape uppercase tracking-wide text-[var(--color-ledger-green)]/70">Leading</div>
              <div className="text-[12px] font-black font-tape text-[var(--color-ledger-green)] truncate">
                {leader.name} <span className="tabular-nums">{leader.pct >= 0 ? '+' : ''}{leader.pct.toFixed(2)}%</span>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 bg-[var(--color-brick)]/10 border border-[var(--color-brick)]/25">
            <TrendingDown className="w-3.5 h-3.5 text-[var(--color-brick)] shrink-0" />
            <div className="min-w-0">
              <div className="text-[9px] font-bold font-tape uppercase tracking-wide text-[var(--color-brick)]/70">Lagging</div>
              <div className="text-[12px] font-black font-tape text-[var(--color-brick)] truncate">
                {laggard.name} <span className="tabular-nums">{laggard.pct.toFixed(2)}%</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Heatmap grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
        {sorted.map(s => {
          const intensity = Math.min(Math.abs(s.pct) / maxAbs, 1);
          const up = s.pct >= 0;
          // Site palette only — ledger-green (#1F6F50) / brick (#9A2B2B) —
          // previously this used raw rgba(16,185,129,...) / rgba(220,38,38,...)
          // (generic Tailwind emerald/red), which doesn't match the muted,
          // newspaper-ledger tone used everywhere else on the site. Tinting
          // those two hex values directly keeps the heatmap visually
          // consistent with the rest of the UI instead of looking like a
          // different app pasted in.
          const GREEN = '31,111,80';   // #1F6F50 as r,g,b
          const RED   = '154,43,43';   // #9A2B2B as r,g,b
          const bg = up
            ? `rgba(${GREEN},${0.10 + intensity * 0.62})`
            : `rgba(${RED},${0.10 + intensity * 0.62})`;
          const textColor = intensity > 0.55
            ? '#fff'
            : up ? 'var(--color-ledger-green)' : 'var(--color-brick)';
          const subColor = intensity > 0.55 ? 'rgba(255,255,255,0.8)' : (up ? 'var(--color-ledger-green)' : 'var(--color-brick)');
          const border = up
            ? `rgba(${GREEN},${0.25 + intensity * 0.35})`
            : `rgba(${RED},${0.25 + intensity * 0.35})`;
          const hasBreadth = s.advances != null && s.declines != null;
          const total = hasBreadth ? (Number(s.advances) + Number(s.declines)) : 0;
          // Honest proportions — no clamping. AUTO ▲13 ▼2 = 87% green bar.
          // The bar track uses a high-contrast white/dark background so both
          // segments are always readable regardless of tile intensity.
          const rawAdvPct = hasBreadth && total > 0 ? (Number(s.advances) / total) * 100 : 50;
          const advPct = rawAdvPct;
          return (
            <div key={s.name}
              className="rounded-xl p-2.5 flex flex-col gap-1.5"
              style={{ background: bg, border: `1px solid ${border}` }}>
              <div className="text-[9px] font-extrabold font-tape tracking-wide truncate uppercase"
                style={{ color: textColor, opacity: intensity > 0.55 ? 0.85 : 0.8 }}>
                {s.name}
              </div>
              <div className="text-[16px] font-black font-tape tabular-nums leading-none flex items-center gap-1"
                style={{ color: textColor }}>
                {up ? <TrendingUp className="w-3 h-3 shrink-0" /> : <TrendingDown className="w-3 h-3 shrink-0" />}
                {s.pct >= 0 ? '+' : ''}{s.pct.toFixed(2)}%
              </div>
              {/* Advance/decline breadth bar — sits on its own neutral
                  track so it stays readable regardless of tile intensity,
                  unlike the old same-color "▲12 ▼38" text. */}
              {hasBreadth && (
                <div className="space-y-0.5">
                  <div className="h-2 w-full rounded-full overflow-hidden flex"
                    style={{ background: 'rgba(0,0,0,0.15)' }}>
                    {/* Two segments always sum to 100% — no min-width tricks that break overflow */}
                    <div className="h-full transition-all duration-500"
                      style={{ width: `${advPct}%`, background: 'var(--color-ledger-green)', opacity: 0.9 }} />
                    <div className="h-full transition-all duration-500"
                      style={{ width: `${100 - advPct}%`, background: 'var(--color-brick)', opacity: 0.9 }} />
                  </div>
                  <div className="text-[9px] font-bold font-tape tabular-nums flex items-center justify-between"
                    style={{ color: subColor }}>
                    <span>▲ {s.advances}</span>
                    <span>▼ {s.declines}</span>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Legend */}
      <div className="flex items-center justify-center gap-3 text-[9px] font-tape text-[var(--color-ink-soft)]/60 pt-0.5">
        <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[var(--color-ledger-green)]" /> Advancing stocks</span>
        <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-[var(--color-brick)]" /> Declining stocks</span>
        <span>· tile shade = magnitude of move</span>
      </div>
    </div>
  );
}

// ─── Empty State ──────────────────────────────────────────────────────────────
function Empty({ msg }: { msg?: string }) {
  return (
    <div className="py-4 text-center">
      <p className="text-[12px] text-[var(--color-ink-soft)] font-tape">{msg || 'Market data unavailable'}</p>
      <p className="text-[11px] text-[var(--color-ink-soft)]/60 font-tape mt-0.5">NSE may be closed · showing last available session</p>
    </div>
  );
}

// ─── Loading Skeleton ───────────────────────────────────────────────────────
// Distinct from <Empty/> on purpose. Previously every card checked only
// `data?.success` — on first render, before the very first fetch had even
// resolved, that's just as falsy as a real failure, so every card showed
// "Market data unavailable" immediately while a separate top-level banner
// still said "Loading market data…" right above them (confusing: looks
// broken before it's even had a chance to load). Cards now check `loading`
// first and show this skeleton instead, only falling through to <Empty/>
// once a fetch has actually completed and come back empty/failed.
function CardSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-2 py-1 animate-pulse">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center justify-between py-2 px-2.5">
          <div className="space-y-1.5 flex-1">
            <div className="h-2.5 w-16 rounded bg-[var(--color-ink-soft)]/15" />
            <div className="h-2 w-24 rounded bg-[var(--color-ink-soft)]/10" />
          </div>
          <div className="h-2.5 w-12 rounded bg-[var(--color-ink-soft)]/15" />
        </div>
      ))}
    </div>
  );
}

// Stagger the independent NSE calls instead of firing everything at once —
// hitting NSE with several concurrent requests every poll cycle is a
// plausible trigger for the rate-limiting/timeout pattern seen in the logs.
// IMPORTANT: movers / most-active / 52week all read from ONE shared,
// in-flight-locked universe fetch on the server (fetchNseUniverse() —
// see server.ts), so staggering those three against each other added pure
// latency with no rate-limit benefit: the first call does the real NSE
// round-trip and the other two just await the same shared promise. They're
// now fired together; only the genuinely independent endpoints (fii-dii,
// sectors, block-deals, insider-trading — each hits NSE on its own) are
// staggered, and the gap is trimmed from 250ms to 120ms since 4 staggered
// hops at 250ms was adding up to 1s of pure wait before the slowest card
// even started its own NSE round-trip.
const STAGGER_MS = 120;

// ─── Main Component ───────────────────────────────────────────────────────────
export default function MarketsDataPanel() {
  const [moversData, setMoversData]         = useState<{ gainers: StockRow[]; losers: StockRow[]; success: boolean; source?: string; universe?:string; count?:number; fetchedAt?:string;marketAsOf?:string|null;sessionDate?:string|null;mode?:string;provider?:string;partial?:boolean } | null>(null);
  const [activeData, setActiveData]         = useState<{ byVolume: StockRow[]; byValue: StockRow[]; success: boolean; source?:string; universe?:string; count?:number; fetchedAt?:string;marketAsOf?:string|null;sessionDate?:string|null;mode?:string;provider?:string;partial?:boolean } | null>(null);
  const [weekData, setWeekData]             = useState<{ highs: StockRow[]; lows: StockRow[]; success: boolean; source?:string; universe?:string; count?:number; fetchedAt?:string;marketAsOf?:string|null;sessionDate?:string|null;mode?:string;provider?:string;partial?:boolean } | null>(null);
  const [fiiData, setFiiData]               = useState<{ latest: FiiDiiDay | null; history: FiiDiiDay[]; success: boolean; source?: string } | null>(null);
  const [sectorData, setSectorData]         = useState<{ sectors: Sector[]; success: boolean; source?: string } | null>(null);
  const [dealsData, setDealsData]           = useState<{ block: DealRow[]; bulk: DealRow[]; success: boolean } | null>(null);
  const [insiderData, setInsiderData]       = useState<{ trades: InsiderRow[]; success: boolean } | null>(null);
  const [loading, setLoading]               = useState(true);
  // True once the FIRST fetchAll() has finished (success or failure). Cards
  // use this — not `loading` alone — to decide between showing a loading
  // skeleton vs. the "Market data unavailable" empty state. Without it,
  // every card showed "unavailable" from the very first render (state was
  // null before any fetch had resolved, which looked identical to a real
  // failure) even while the page-level "Loading market data…" banner was
  // still showing above them.
  const [hasLoadedOnce, setHasLoadedOnce]   = useState(false);
  const [lastUpdated, setLastUpdated]       = useState<Date | null>(null);
  const [retryKey, setRetryKey]             = useState(0);

  // Active tabs
  const [moversTab, setMoversTab]   = useState<'gainers' | 'losers'>('gainers');
  const [activeTab, setActiveTab]   = useState<'volume' | 'value'>('volume');
  const [weekTab, setWeekTab]       = useState<'high' | 'low'>('high');
  // (fiiTab removed — FII/DII shows today only)
  const [dealsTab, setDealsTab] = useState<'block' | 'bulk'>('bulk');

  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const [finished,setFinished] = useState<Record<string,boolean>>({});
  useEffect(() => {
    const controller = new AbortController();
    const {signal} = controller;
    let busy = false;
    const cards = [
      ['movers',setMoversData,0], ['most-active',setActiveData,0],
      ['52week',setWeekData,0], ['fii-dii',setFiiData,1],
      ['sectors',setSectorData,2], ['block-deals',setDealsData,3],
      ['insider-trading',setInsiderData,4]
    ] as const;
    async function refresh() {
      if (busy || signal.aborted || document.hidden) return;
      busy = true;
      setLoading(true);
      await Promise.allSettled(cards.map(async ([path,update,offset]) => {
        if (offset) await delay(offset * STAGGER_MS);
        if (signal.aborted) return;
        try {
          const response = await fetch('/api/market/'+path,{
            signal:AbortSignal.any([signal,AbortSignal.timeout(60000)])
          });
          const data = response.ok ? await response.json() : null;
          if (!signal.aborted) {
            update(data);
            if (data?.success) setLastUpdated(new Date());
          }
        } catch {
          if (!signal.aborted) update(null);
        } finally {
          if (!signal.aborted) setFinished(old=>({...old,[path]:true}));
        }
      }));
      busy = false;
      if (!signal.aborted) { setLoading(false); setHasLoadedOnce(true); }
    }
    void refresh();
    intervalRef.current = setInterval(refresh,300000);
    document.addEventListener('visibilitychange',refresh);
    return () => {
      controller.abort();
      document.removeEventListener('visibilitychange',refresh);
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  },[retryKey]);

  const fmtTime = (d: Date) => d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });

  // Show "prev session / fallback" badge when not using NSE live data
  const fallbackSources = new Set(['yahoo-fallback']);
  const isYahooFallback = [moversData?.source, sectorData?.source, (activeData as any)?.source, (weekData as any)?.source]
    .some(src => src && fallbackSources.has(src));

  const coverage = (data:{universe?:string;count?:number;fetchedAt?:string;marketAsOf?:string|null;sessionDate?:string|null;mode?:string;provider?:string;partial?:boolean}|null) => data?.universe ? <p className="text-[10px] text-[var(--color-ink-soft)] mb-2">{data.provider?data.provider+' · ':''}{data.universe} · {data.count ?? '—'} returned{data.partial?' (partial)':''} · {data.mode==='eod'?'EOD':data.mode==='delayed'?'Delayed':data.mode==='live'?'Provider live':'Timing unverified'} · session {data.sessionDate??'unknown'}{data.fetchedAt ? ' · fetched '+new Date(data.fetchedAt).toLocaleTimeString('en-IN',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit'})+' IST' : ''}</p> : null;
  return (
    <div className="space-y-4">

      {/* ── Header ──────────────────────────────────────────────────────── */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Activity className="w-4 h-4 text-[var(--color-brass)]" />
          <h5 className="text-[13px] font-bold text-[var(--color-ink)] uppercase tracking-widest font-tape">
            Market Pulse
          </h5>
          {lastUpdated && !loading && (
            <span className="text-[10px] text-[var(--color-ink-soft)] font-tape">{fmtTime(lastUpdated)}</span>
          )}
          {isYahooFallback && !loading && (
            <span className="text-[10px] font-bold font-tape px-1.5 py-0.5 rounded-full bg-[var(--color-brass)]/15 text-[var(--color-brass)] uppercase tracking-wide">
              Yahoo fallback
            </span>
          )}
        </div>
        <button onClick={() => setRetryKey(c => c + 1)} title="Refresh"
          className="text-[var(--color-ink-soft)] hover:text-[var(--color-ink)] transition-colors cursor-pointer">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {loading && !hasLoadedOnce && !Object.keys(finished).length && (
        <div className="flex items-center gap-2 py-6 justify-center text-[var(--color-ink-soft)]">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span className="text-xs font-tape">Loading market data…</span>
        </div>
      )}

      {/* ── Grid Layout ─────────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">

        {/* ── TOP GAINERS / LOSERS ──────────────────────────────────────── */}
        <div className="bg-[var(--color-paper-raised)] border rule-line rounded-2xl p-4">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center">
              <SectionHead icon={<TrendingUp className="w-4 h-4" />} label="Top Movers" color="var(--color-ledger-green)" />
            </div>
            <div className="flex gap-1">
              <TabPill active={moversTab === 'gainers'} onClick={() => setMoversTab('gainers')}>Gainers</TabPill>
              <TabPill active={moversTab === 'losers'} onClick={() => setMoversTab('losers')}>Losers</TabPill>
            </div>
          </div>
          {coverage(moversData)}
          {!finished['movers'] ? <CardSkeleton /> : moversData?.success ? (
            <div className="space-y-0.5 overflow-y-auto max-h-[320px]">
              {(moversTab === 'gainers' ? moversData.gainers : moversData.losers).slice(0, 15).map(r => (
                <StockRow key={r.symbol} row={r}
                  extra={r.volume != null ? (
                    <span className="text-[10px] font-tape text-[var(--color-ink-soft)] tabular-nums hidden sm:block">{fmtVol(r.volume)}</span>
                  ) : undefined}
                />
              ))}
              {(moversTab === 'gainers' ? moversData.gainers : moversData.losers).length === 0 && <Empty />}
            </div>
          ) : <Empty />}
        </div>

        {/* ── MOST ACTIVE ───────────────────────────────────────────────── */}
        <div className="bg-[var(--color-paper-raised)] border rule-line rounded-2xl p-4">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center">
              <SectionHead icon={<Zap className="w-4 h-4" />} label="Most Active" color="#F97316" />
            </div>
            <div className="flex gap-1">
              <TabPill active={activeTab === 'volume'} onClick={() => setActiveTab('volume')}>Volume</TabPill>
              <TabPill active={activeTab === 'value'} onClick={() => setActiveTab('value')}>Value</TabPill>
            </div>
          </div>
          {coverage(activeData)}
          {!finished['most-active'] ? <CardSkeleton /> : activeData?.success ? (
            <div className="space-y-0.5 overflow-y-auto max-h-[320px]">
              {(activeTab === 'volume' ? activeData.byVolume : activeData.byValue).slice(0, 12).map(r => (
                <StockRow key={r.symbol} row={r}
                  extra={activeTab === 'volume' && r.volume != null ? (
                    <span className="text-[10px] font-tape text-[var(--color-ink-soft)] tabular-nums hidden sm:block">{fmtVol(r.volume)}</span>
                  ) : activeTab === 'value' && r.value != null ? (
                    <span className="text-[10px] font-tape text-[var(--color-ink-soft)] tabular-nums hidden sm:block">{fmtNum(r.value)}</span>
                  ) : undefined}
                />
              ))}
              {(activeTab === 'volume' ? activeData.byVolume : activeData.byValue).length === 0 && <p className="text-xs text-[var(--color-ink-soft)] py-4">No reported {activeTab === 'value' ? 'traded value' : 'volume'} available.</p>}
            </div>
          ) : <Empty />}
        </div>

        {/* ── 52-WEEK HIGH / LOW ────────────────────────────────────────── */}
        <div className="bg-[var(--color-paper-raised)] border rule-line rounded-2xl p-4">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center">
              <SectionHead icon={<BarChart2 className="w-4 h-4" />} label="52-Week" color="#8B5CF6" />
            </div>
            <div className="flex gap-1">
              <TabPill active={weekTab === 'high'} onClick={() => setWeekTab('high')}>Near highs (2%)</TabPill>
              <TabPill active={weekTab === 'low'} onClick={() => setWeekTab('low')}>Near lows (2%)</TabPill>
            </div>
          </div>
          {coverage(weekData)}
          {!finished['52week'] ? <CardSkeleton /> : weekData?.success ? (
            <div className="space-y-0.5 overflow-y-auto max-h-[320px]">
              {(weekTab === 'high' ? weekData.highs : weekData.lows).slice(0, 12).map(r => (
                <StockRow key={r.symbol} row={r}
                  extra={weekTab === 'high' && r.high52 != null ? (
                    <span className="text-[10px] font-tape text-[var(--color-ink-soft)] tabular-nums hidden sm:block">
                      H: ₹{r.high52.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                    </span>
                  ) : r.low52 != null ? (
                    <span className="text-[10px] font-tape text-[var(--color-ink-soft)] tabular-nums hidden sm:block">
                      L: ₹{r.low52.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                    </span>
                  ) : undefined}
                />
              ))}
              {(weekTab === 'high' ? weekData.highs : weekData.lows).length === 0 && <p className="text-xs text-[var(--color-ink-soft)] py-4">No stocks in the returned universe within 2% of this extreme.</p>}
            </div>
          ) : <Empty />}
        </div>

        {/* ── FII / DII ─────────────────────────────────────────────────── */}
        <div className="bg-[var(--color-paper-raised)] border rule-line rounded-2xl p-4">
          <div className="flex items-center justify-between mb-3">
            <SectionHead icon={<ArrowUpCircle className="w-4 h-4" />} label="FII / DII Activity" color="#3B82F6" />
          </div>
          {!finished['fii-dii'] ? <CardSkeleton rows={2} /> : fiiData?.success ? (
            <FiiDiiCard data={fiiData.latest} source={fiiData.source} />
          ) : <Empty />}
        </div>

        {/* ── BLOCK / BULK DEALS ────────────────────────────────────── */}
        <div className="bg-[var(--color-paper-raised)] border rule-line rounded-2xl p-4">
          <div className="flex items-center justify-between mb-3">
            <SectionHead icon={<Handshake className="w-4 h-4" />} label="Block / Bulk Deals" color="#0EA5E9" />
            <div className="flex gap-1">
              <TabPill active={dealsTab === 'bulk'} onClick={() => setDealsTab('bulk')}>
                Bulk {dealsData?.bulk?.length ? `(${dealsData.bulk.length})` : ''}
              </TabPill>
              <TabPill active={dealsTab === 'block'} onClick={() => setDealsTab('block')}>
                Block {dealsData?.block?.length ? `(${dealsData.block.length})` : ''}
              </TabPill>
            </div>
          </div>
          {!finished['block-deals'] ? <CardSkeleton /> : dealsData?.success ? (
            <div className="space-y-0.5 overflow-auto max-h-[400px]">
              {(dealsTab === 'bulk'
                ? dealsData.bulk
                : dealsData.block
              ).map((r, idx) => (
                <DealRowItem key={`${r.symbol}-${idx}`} row={r} />
              ))}
              {(dealsTab === 'bulk' ? dealsData.bulk : dealsData.block).length === 0 && <Empty />}
            </div>
          ) : <Empty />}
        </div>

        {/* ── INSIDER TRADING ──────────────────────────────────────────── */}
        <div className="bg-[var(--color-paper-raised)] border rule-line rounded-2xl p-4">
          <div className="flex items-center justify-between mb-3">
            <SectionHead icon={<Eye className="w-4 h-4" />} label="Insider Trading" color="#DB2777" />
          </div>
          {!finished['insider-trading'] ? <CardSkeleton rows={3} /> : insiderData?.success ? (
            <div className="space-y-0.5 overflow-auto max-h-[400px]">
              {insiderData.trades.map((r, idx) => (
                <InsiderRowItem key={`${r.symbol}-${idx}`} row={r} />
              ))}
              {insiderData.trades.length === 0 && <Empty />}
            </div>
          ) : <Empty />}
        </div>
      </div>

      {/* ── SECTOR HEATMAP ────────────────────────────────────────────────── */}
      <div className="bg-[var(--color-paper-raised)] border rule-line rounded-2xl p-4">
        <div className="mb-3">
          <SectionHead icon={<BarChart2 className="w-4 h-4" />} label="Sector Heatmap · NIFTY Indices" color="var(--color-brass)" />
        </div>
        {!finished['sectors'] ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 animate-pulse">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className="h-[68px] rounded-xl bg-[var(--color-ink-soft)]/8" />
            ))}
          </div>
        ) : sectorData?.success ? (
          <SectorHeatmap sectors={sectorData.sectors} />
        ) : (
          <Empty />
        )}
      </div>

    </div>
  );
}