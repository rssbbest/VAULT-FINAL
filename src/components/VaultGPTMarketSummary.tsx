import React, { useState, useEffect, useRef } from 'react';
import { Sparkles, RefreshCw, ChevronRight } from 'lucide-react';

interface VaultGPTMarketSummaryProps {
  onOpenChat: () => void;
}

// LLM calls now go through our own backend (/api/chat) — see server.ts.
// No provider key lives in this file anymore.

function VaultMark({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" fill="none">
      <circle cx="50" cy="50" r="48" stroke="#fff" strokeWidth="4" />
      <text x="50" y="68" textAnchor="middle" fontSize="52" fontWeight="900"
        fontFamily="Georgia, serif" fill="#fff">V</text>
    </svg>
  );
}

// Best-effort live data fetch. Each section (indices/sectors/FII-DII) is
// wrapped independently so a shape mismatch or error in ONE section can't
// silently wipe out the other two — previously a single bad field reference
// inside the try block threw, was caught by the outer catch, and returned ''
// even when 2 of the 3 sections had fetched perfectly fine.
async function tryFetchLiveData(): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4000);

  const [indicesRes, sectorsRes, fiiRes] = await Promise.allSettled([
    fetch('/api/indices', { signal: controller.signal }).then(r => r.json()),
    fetch('/api/market/sectors', { signal: controller.signal }).then(r => r.json()),
    fetch('/api/market/fii-dii', { signal: controller.signal }).then(r => r.json()),
  ]);
  clearTimeout(timeout);

  const lines: string[] = [];

  try {
    if (indicesRes.status === 'fulfilled' && Array.isArray(indicesRes.value?.indices)) {
      const idxLines: string[] = [];
      for (const idx of indicesRes.value.indices as { name: string; value: number; pct: number; success?: boolean }[]) {
        if (idx.success !== false && idx.name && idx.value) {
          idxLines.push(`  ${idx.name}: ${idx.value.toFixed(2)} (${idx.pct >= 0 ? '+' : ''}${idx.pct?.toFixed(2)}%)`);
        }
      }
      if (idxLines.length > 0) lines.push('INDICES:', ...idxLines);
    } else {
      console.log('[VaultGPTMarketSummary] indices section unavailable:', indicesRes.status === 'rejected' ? indicesRes.reason : indicesRes.value);
    }
  } catch (e) {
    console.warn('[VaultGPTMarketSummary] indices section threw:', e);
  }

  try {
    if (sectorsRes.status === 'fulfilled' && Array.isArray(sectorsRes.value?.sectors) && sectorsRes.value.sectors.length > 0) {
      lines.push('TOP SECTORS:');
      for (const s of (sectorsRes.value.sectors as { name: string; pct: number }[]).slice(0, 5)) {
        lines.push(`  ${s.name}: ${s.pct >= 0 ? '+' : ''}${s.pct?.toFixed(2)}%`);
      }
    } else {
      console.log('[VaultGPTMarketSummary] sectors section unavailable:', sectorsRes.status === 'rejected' ? sectorsRes.reason : sectorsRes.value);
    }
  } catch (e) {
    console.warn('[VaultGPTMarketSummary] sectors section threw:', e);
  }

  try {
    if (fiiRes.status === 'fulfilled' && fiiRes.value?.latest) {
      const f = fiiRes.value.latest as { fii?: { net?: number }; dii?: { net?: number }; date?: string };
      const fiiNet = f.fii?.net;
      const diiNet = f.dii?.net;
      if (fiiNet != null || diiNet != null) {
        lines.push(`FII: ₹${fiiNet?.toFixed(0) ?? 'N/A'}Cr | DII: ₹${diiNet?.toFixed(0) ?? 'N/A'}Cr (${f.date ?? ''})`);
      }
    } else {
      console.log('[VaultGPTMarketSummary] FII/DII section unavailable:', fiiRes.status === 'rejected' ? fiiRes.reason : fiiRes.value);
    }
  } catch (e) {
    console.warn('[VaultGPTMarketSummary] FII/DII section threw:', e);
  }

  return lines.length >= 2 ? lines.join('\n') : '';
}

// Different angles to rotate through so refreshing doesn't read near-identical
// every time, even when the underlying data has barely moved — same fix
// pattern as the watchlist summary card.
const MARKET_ANGLES = [
  'Lead with index direction (Nifty/Sensex), then name the strongest sector move.',
  'Lead with the FII/DII flow if given, then connect it to index direction.',
  'Lead with the standout sector (best or worst), then mention index direction as context.',
  'Open with the overall market mood in one phrase, then back it with the most specific number you have.',
];

export default function VaultGPTMarketSummary({ onOpenChat }: VaultGPTMarketSummaryProps) {
  const [summary, setSummary] = useState('');
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [lastFetched, setLastFetched] = useState<Date | null>(null);
  const done = useRef(false);
  const angleIndex = useRef(0);

  const run = async () => {
    setLoading(true);
    setFailed(false);
    setSummary('');

    try {
      const today = new Date().toLocaleDateString('en-IN', {
        weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
      });

      // Try to get live data — but don't block if it fails
      const liveData = await tryFetchLiveData();
      console.log('[VaultGPTMarketSummary] liveData fetched:', liveData || '(empty)');

      // No real data at all — do NOT let the model invent today's market
      // direction from "general knowledge". An LLM guessing at live index
      // levels is exactly the hallucination problem this card used to have.
      if (!liveData) {
        setFailed(true);
        setLoading(false);
        return;
      }

      const angle = MARKET_ANGLES[angleIndex.current % MARKET_ANGLES.length];
      angleIndex.current += 1;

      const userContent = `Today is ${today}. Here is live Indian market data:\n${liveData}\n\nWrite a 2-sentence market snapshot using this data. ${angle} Vary your wording each time — avoid reusing the same phrasing as previous snapshots.`;

      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stream: false,
          maxTokens: 100,
          temperature: 0.8,
          messages: [
            {
              role: 'system',
              content: 'You are Vault GPT, an elite Indian market analyst. Write exactly 2 crisp, confident sentences. No markdown, no bullets, no headers. Plain text only.',
            },
            { role: 'user', content: userContent },
          ],
        }),
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        console.log('[VaultGPTMarketSummary] /api/chat HTTP error', res.status, errBody);
        throw new Error(`chat ${res.status}`);
      }
      const data = await res.json();
      const text: string = data.content?.trim() ?? '';
      console.log('[VaultGPTMarketSummary] provider used:', data.provider, '| text:', text);
      if (!text) throw new Error('empty');

      setSummary(text);
      setLastFetched(new Date());
    } catch (err) {
      console.error('[VaultGPTMarketSummary] run() failed:', err);
      setFailed(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!done.current) { done.current = true; run(); }
  }, []);

  return (
    <div style={{
      background: 'var(--color-paper-raised, #f5f3ed)',
      border: '1px solid var(--color-rule, #dedad1)',
      borderLeft: '3px solid var(--color-brass, #B8932A)',
      borderRadius: 12,
      padding: '13px 16px',
      display: 'flex',
      alignItems: 'flex-start',
      gap: 12,
      boxShadow: '0 1px 4px rgba(11,14,20,0.05)',
    }}>

      {/* Gold avatar */}
      <div style={{
        width: 32, height: 32, borderRadius: '50%', flexShrink: 0,
        background: 'linear-gradient(135deg,#C9A035,#E8C84A)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        boxShadow: '0 0 0 2px rgba(232,200,74,.25), 0 2px 8px rgba(184,147,42,.2)',
        marginTop: 1,
      }}>
        <VaultMark size={18} />
      </div>

      {/* Body */}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 5 }}>
          <span style={{
            fontSize: 9, fontWeight: 800, fontFamily: 'var(--font-mono)',
            color: 'var(--color-brass, #B8932A)',
            letterSpacing: '.1em', textTransform: 'uppercase',
          }}>Vault GPT</span>
          <span style={{ fontSize: 9, color: 'var(--color-ink-soft, #999)', fontFamily: 'var(--font-mono)' }}>
            · Market Snapshot
          </span>
          {lastFetched && (
            <span style={{ fontSize: 9, color: 'var(--color-ink-soft, #999)', fontFamily: 'var(--font-mono)', opacity: 0.6 }}>
              · {lastFetched.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
            </span>
          )}
        </div>

        {loading && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            {[0, 1, 2].map(i => (
              <div key={i} style={{
                width: 4, height: 4, borderRadius: '50%',
                background: 'var(--color-brass, #B8932A)',
                animation: `vgmsDot 1.1s ease-in-out ${i * 0.16}s infinite`,
              }} />
            ))}
            <span style={{ fontSize: 11, color: 'var(--color-ink-soft, #999)', fontFamily: 'var(--font-mono)' }}>
              Analyzing markets…
            </span>
          </div>
        )}

        {failed && !loading && (
          <span style={{ fontSize: 12, color: 'var(--color-ink-soft, #999)', fontStyle: 'italic' }}>
            Could not load snapshot.{' '}
            <button onClick={run} style={{
              background: 'none', border: 'none', padding: 0, cursor: 'pointer',
              color: 'var(--color-brass, #B8932A)', fontWeight: 700, fontSize: 12,
            }}>Retry</button>
          </span>
        )}

        {summary && !loading && (
          <p style={{
            margin: 0, fontSize: 12.5, lineHeight: 1.65,
            color: 'var(--color-ink, #1a1a1a)',
            fontFamily: 'var(--font-sans)',
          }}>{summary}</p>
        )}
      </div>

      {/* Right actions */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexShrink: 0, marginTop: 1 }}>
        <button
          onClick={run} disabled={loading} title="Refresh"
          style={{
            background: 'none', border: '1px solid var(--color-rule, #dedad1)',
            borderRadius: 6, padding: '3px 6px',
            cursor: loading ? 'default' : 'pointer',
            color: 'var(--color-ink-soft, #999)',
            display: 'flex', alignItems: 'center', transition: 'all .15s',
          }}
          onMouseEnter={e => {
            if (!loading) {
              (e.currentTarget as HTMLButtonElement).style.borderColor = 'var(--color-brass, #B8932A)';
              (e.currentTarget as HTMLButtonElement).style.color = 'var(--color-brass, #B8932A)';
            }
          }}
          onMouseLeave={e => {
            (e.currentTarget as HTMLButtonElement).style.borderColor = 'var(--color-rule, #dedad1)';
            (e.currentTarget as HTMLButtonElement).style.color = 'var(--color-ink-soft, #999)';
          }}
        >
          <RefreshCw size={10} style={{ animation: loading ? 'vgmsSpin 1s linear infinite' : 'none' }} />
        </button>

        <button
          onClick={onOpenChat}
          style={{
            display: 'flex', alignItems: 'center', gap: 4,
            background: 'var(--color-ink, #0B0E14)', border: 'none',
            borderRadius: 7, padding: '5px 10px', cursor: 'pointer',
            color: '#fff', fontSize: 9.5, fontWeight: 700,
            fontFamily: 'var(--font-mono)',
            letterSpacing: '.06em', textTransform: 'uppercase',
            whiteSpace: 'nowrap', transition: 'opacity .15s',
          }}
          onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.opacity = '0.8'; }}
          onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.opacity = '1'; }}
        >
          <Sparkles size={9} style={{ color: '#E8C84A', flexShrink: 0 }} />
          Know more
          <ChevronRight size={9} style={{ opacity: 0.5 }} />
        </button>
      </div>

      <style>{`
        @keyframes vgmsDot {
          0%,100% { opacity:.25; transform:scale(.7); }
          50% { opacity:1; transform:scale(1); }
        }
        @keyframes vgmsSpin {
          from { transform:rotate(0deg); }
          to { transform:rotate(360deg); }
        }
      `}</style>
    </div>
  );
}