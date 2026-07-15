import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Lock } from 'lucide-react';
import type { RatometerResult } from '../utils/stockUtils';

interface VaultWheelProps {
  result: RatometerResult | null;
  loading: boolean;
}

function recommendationFor(score: number): { label: string; color: string; soft: string; glow: string } {
  if (score >= 80) return { label: 'Bullish',          color: '#1F6F50', soft: '#E7F0EA', glow: 'rgba(31,111,80,0.4)' };
  if (score >= 65) return { label: 'Mildly Bullish',   color: '#2E9D6A', soft: '#E7F0EA', glow: 'rgba(46,157,106,0.35)' };
  if (score >= 45) return { label: 'Neutral / Hold',   color: '#B8932A', soft: '#F5EDD8', glow: 'rgba(184,147,42,0.35)' };
  if (score >= 30) return { label: 'Mildly Bearish',   color: '#C05E2A', soft: '#F6E9E7', glow: 'rgba(192,94,42,0.35)' };
  return              { label: 'Bearish',               color: '#9A2B2B', soft: '#F6E9E7', glow: 'rgba(154,43,43,0.35)' };
}

// Realistic 3D metallic vault door — heavy steel, depth, proper shadow & bevel
function VaultDoorSVG({ score, rec, isOpen }: { score: number; rec: ReturnType<typeof recommendationFor>; isOpen: boolean }) {
  const doorRotation = isOpen ? -110 : 0;

  return (
    <svg
      viewBox="0 0 200 200"
      className="w-full h-full"
      style={{ overflow: 'visible' }}
    >
      <defs>
        {/* Wall ring — warm paper/parchment, matching --color-paper-raised */}
        <radialGradient id="wallGrad" cx="38%" cy="32%" r="62%">
          <stop offset="0%"   stopColor="#EDE8DC"/>
          <stop offset="50%"  stopColor="#D8D2C0"/>
          <stop offset="100%" stopColor="#B8B0A0"/>
        </radialGradient>
        {/* Wall rim inner step */}
        <radialGradient id="wallRim" cx="38%" cy="32%" r="55%">
          <stop offset="0%"   stopColor="#E2DDD0"/>
          <stop offset="60%"  stopColor="#C8C2AE"/>
          <stop offset="100%" stopColor="#A8A090"/>
        </radialGradient>
        {/* Interior — warm cream glow, matching --color-paper */}
        <radialGradient id="interiorGrad" cx="50%" cy="45%" r="55%">
          <stop offset="0%"   stopColor="#FDFAF4"/>
          <stop offset="60%"  stopColor="#F7F5EF"/>
          <stop offset="100%" stopColor="#EDE8DC"/>
        </radialGradient>
        {/* Door face — warm taupe/stone, cohesive with paper theme */}
        <radialGradient id="doorFace" cx="38%" cy="30%" r="65%">
          <stop offset="0%"   stopColor="#D4CCBA"/>
          <stop offset="40%"  stopColor="#B8B0A0"/>
          <stop offset="75%"  stopColor="#8C8578"/>
          <stop offset="100%" stopColor="#6A6358"/>
        </radialGradient>
        {/* Door inner ring — slightly darker warm tone */}
        <radialGradient id="innerRing" cx="40%" cy="35%" r="60%">
          <stop offset="0%"   stopColor="#A8A090"/>
          <stop offset="60%"  stopColor="#706860"/>
          <stop offset="100%" stopColor="#504840"/>
        </radialGradient>
        {/* Bolt — polished brass, matching --color-brass */}
        <radialGradient id="boltGrad" cx="35%" cy="30%" r="60%">
          <stop offset="0%"   stopColor="#F0D060"/>
          <stop offset="50%"  stopColor="#C9A035"/>
          <stop offset="100%" stopColor="#7A5A10"/>
        </radialGradient>
        {/* Dial — brick red, matching --color-brick */}
        <radialGradient id="dialGrad" cx="35%" cy="30%" r="60%">
          <stop offset="0%"   stopColor="#C84050"/>
          <stop offset="50%"  stopColor="#9A2B2B"/>
          <stop offset="100%" stopColor="#601010"/>
        </radialGradient>
        {/* Dial inner */}
        <radialGradient id="dialInner" cx="35%" cy="30%" r="65%">
          <stop offset="0%"   stopColor="#B03040"/>
          <stop offset="100%" stopColor="#500010"/>
        </radialGradient>
        {/* Handle — warm brass */}
        <radialGradient id="handleGrad" cx="35%" cy="25%" r="65%">
          <stop offset="0%"   stopColor="#E8D080"/>
          <stop offset="50%"  stopColor="#B8932A"/>
          <stop offset="100%" stopColor="#705010"/>
        </radialGradient>
        {/* Hinge — warm taupe */}
        <linearGradient id="hingeGrad" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%"   stopColor="#908878"/>
          <stop offset="40%"  stopColor="#C8C0B0"/>
          <stop offset="70%"  stopColor="#A09888"/>
          <stop offset="100%" stopColor="#706860"/>
        </linearGradient>
        {/* Soft warm shadows — not harsh black */}
        <filter id="vaultShadow" x="-10%" y="-10%" width="120%" height="120%">
          <feDropShadow dx="3" dy="5" stdDeviation="5" floodColor="#5B5648" floodOpacity="0.30"/>
        </filter>
        <filter id="boltShadow" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="1" dy="2" stdDeviation="2" floodColor="#5B5648" floodOpacity="0.25"/>
        </filter>
        <filter id="dialShadow" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="2" dy="3" stdDeviation="3" floodColor="#5B5648" floodOpacity="0.30"/>
        </filter>
      </defs>

      {/* ── VAULT WALL / SURROUND ── */}
      {/* Outer drop shadow ring */}
      <circle cx="100" cy="103" r="92" fill="rgba(91,86,72,0.18)" />
      {/* Main wall */}
      <circle cx="100" cy="100" r="92" fill="url(#wallGrad)" />
      {/* Wall bevel highlight top-left */}
      <circle cx="100" cy="100" r="92" fill="none" stroke="rgba(255,255,255,0.25)" strokeWidth="3" />
      {/* Inner step */}
      <circle cx="100" cy="100" r="84" fill="url(#wallRim)" />
      <circle cx="100" cy="100" r="84" fill="none" stroke="rgba(0,0,0,0.4)" strokeWidth="2"/>
      {/* Wall rivets */}
      {[20,70,110,160,200,250,290,340].map(angle => {
        const rad = (angle * Math.PI) / 180;
        const cx = 100 + Math.cos(rad) * 88;
        const cy = 100 + Math.sin(rad) * 88;
        return (
          <g key={angle}>
            <circle cx={cx} cy={cy} r="4.5" fill="url(#boltGrad)" />
            <circle cx={cx-1} cy={cy-1} r="1.8" fill="rgba(255,255,255,0.45)" />
          </g>
        );
      })}

      {/* Interior (visible behind door when open) */}
      <circle cx="100" cy="100" r="78" fill="url(#interiorGrad)" />
      {/* Interior walls grid lines */}
      {isOpen && (
        <g opacity="0.15">
          <line x1="50" y1="100" x2="150" y2="100" stroke="#886600" strokeWidth="0.8"/>
          <line x1="100" y1="50" x2="100" y2="150" stroke="#886600" strokeWidth="0.8"/>
          <line x1="65" y1="65" x2="135" y2="135" stroke="#886600" strokeWidth="0.5"/>
          <line x1="135" y1="65" x2="65" y2="135" stroke="#886600" strokeWidth="0.5"/>
        </g>
      )}
      {/* Score inside when open */}
      {isOpen && (
        <g style={{ opacity: isOpen ? 1 : 0, transition: 'opacity 0.5s ease 0.6s' }}>
          <text
            x="100" y="88"
            textAnchor="middle"
            fontSize="40"
            fontFamily="'Fraunces', Georgia, serif"
            fontWeight="800"
            fill={rec.color}
          >
            {score}
          </text>
          <text
            x="100" y="107"
            textAnchor="middle"
            fontSize="10"
            fontFamily="'DM Mono', 'Courier New', monospace"
            fontWeight="700"
            fill={rec.color}
            opacity="0.7"
            letterSpacing="2"
          >
            / 100
          </text>
          <text
            x="100" y="126"
            textAnchor="middle"
            fontSize="8.5"
            fontFamily="'DM Mono', 'Courier New', monospace"
            fontWeight="700"
            fill={rec.color}
            opacity="0.9"
            letterSpacing="1.5"
          >
            {rec.label.toUpperCase()}
          </text>
        </g>
      )}

      {/* ── VAULT DOOR — pivots from left hinge ── */}
      <g
        filter="url(#vaultShadow)"
        style={{
          transformOrigin: '22px 100px',
          transform: `rotate(${doorRotation}deg)`,
          transition: isOpen
            ? 'transform 1.1s cubic-bezier(0.25, 0.1, 0.25, 1.6)'
            : 'transform 0.7s cubic-bezier(0.55, 0, 0.45, 1)',
        }}
      >
        {/* Door body */}
        <circle cx="100" cy="100" r="78" fill="url(#doorFace)" />
        {/* Door face highlight edge (top-left) */}
        <circle cx="100" cy="100" r="78" fill="none" stroke="rgba(255,250,240,0.30)" strokeWidth="2.5" />
        {/* Door face shadow edge (bottom-right) */}
        <circle cx="100" cy="100" r="76" fill="none" stroke="rgba(80,72,60,0.25)" strokeWidth="1.5" />

        {/* Inner ring step */}
        <circle cx="100" cy="100" r="62" fill="url(#innerRing)" />
        <circle cx="100" cy="100" r="62" fill="none" stroke="rgba(255,250,240,0.22)" strokeWidth="2" />
        <circle cx="100" cy="100" r="60" fill="none" stroke="rgba(80,72,60,0.30)" strokeWidth="1.5" />

        {/* 4 bolt arms */}
        {[0, 90, 180, 270].map(angle => {
          const rad = (angle * Math.PI) / 180;
          const x1 = 100 + Math.cos(rad) * 46;
          const y1 = 100 + Math.sin(rad) * 46;
          const x2 = 100 + Math.cos(rad) * 67;
          const y2 = 100 + Math.sin(rad) * 67;
          const bx2 = 100 + Math.cos(rad) * (isOpen ? 50 : 68);
          const by2 = 100 + Math.sin(rad) * (isOpen ? 50 : 68);
          const tipX = 100 + Math.cos(rad) * (isOpen ? 50 : 70);
          const tipY = 100 + Math.sin(rad) * (isOpen ? 50 : 70);
          return (
            <g key={angle} filter="url(#boltShadow)">
              {/* Track channel */}
              <line x1={x1} y1={y1} x2={x2} y2={y2}
                stroke="rgba(80,72,64,0.55)" strokeWidth="14" strokeLinecap="round" />
              <line x1={x1} y1={y1} x2={x2} y2={y2}
                stroke="rgba(70,62,54,0.85)" strokeWidth="11" strokeLinecap="round" />
              {/* Track highlight */}
              <line x1={x1-Math.sin(rad)*1.5} y1={y1+Math.cos(rad)*1.5}
                    x2={x2-Math.sin(rad)*1.5} y2={y2+Math.cos(rad)*1.5}
                stroke="rgba(255,255,255,0.18)" strokeWidth="2" strokeLinecap="round" />
              {/* Bolt bar */}
              <line
                x1={100 + Math.cos(rad) * 50} y1={100 + Math.sin(rad) * 50}
                x2={bx2} y2={by2}
                stroke="url(#boltGrad)" strokeWidth="9" strokeLinecap="round"
                style={{ transition: 'all 0.3s ease' }}
              />
              {/* Bolt tip cap */}
              <circle cx={tipX} cy={tipY} r="6.5"
                fill="url(#boltGrad)" style={{ transition: 'all 0.3s ease' }} />
              <circle cx={tipX-1.5} cy={tipY-1.5} r="2.5"
                fill="rgba(255,255,255,0.5)" style={{ transition: 'all 0.3s ease' }} />
            </g>
          );
        })}

        {/* Center dial housing */}
        <circle cx="100" cy="100" r="27" fill="rgba(60,50,40,0.35)" filter="url(#dialShadow)" />
        <circle cx="100" cy="100" r="26" fill="url(#dialGrad)" />
        <circle cx="100" cy="100" r="26" fill="none" stroke="rgba(255,255,255,0.22)" strokeWidth="1.5" />
        {/* Dial inner knob */}
        <circle cx="100" cy="100" r="17" fill="url(#dialInner)" />
        <circle cx="100" cy="100" r="17" fill="none" stroke="rgba(60,50,40,0.35)" strokeWidth="1.5" />
        {/* Dial tick marks */}
        {Array.from({ length: 12 }, (_, i) => {
          const a = (i * 30 * Math.PI) / 180;
          const isMain = i % 3 === 0;
          const r1 = isMain ? 13 : 14.5;
          const r2 = 18.5;
          return (
            <line key={i}
              x1={100 + Math.cos(a) * r1} y1={100 + Math.sin(a) * r1}
              x2={100 + Math.cos(a) * r2} y2={100 + Math.sin(a) * r2}
              stroke={isMain ? 'rgba(255,220,120,0.8)' : 'rgba(255,255,255,0.3)'}
              strokeWidth={isMain ? "2" : "1"}
              strokeLinecap="round"
            />
          );
        })}
        {/* Dial indicator dot */}
        <circle cx="100" cy="83.5" r="3" fill="#FFD23F" />
        <circle cx="100" cy="83.5" r="1.2" fill="rgba(255,255,255,0.7)" />

        {/* Handle / T-bar — raised brass */}
        <rect x="91" y="89" width="18" height="22" rx="6"
          fill="rgba(80,60,20,0.30)" />
        <rect x="90" y="88" width="18" height="22" rx="6"
          fill="url(#handleGrad)" />
        <rect x="86" y="84" width="28" height="10" rx="5"
          fill="rgba(80,60,20,0.22)" />
        <rect x="85.5" y="83.5" width="28" height="10" rx="5"
          fill="url(#handleGrad)" />
        <rect x="86.5" y="84.5" width="12" height="3" rx="1.5"
          fill="rgba(255,255,255,0.3)" />

        {/* Rim rivets around door */}
        {[0, 45, 90, 135, 180, 225, 270, 315].map(angle => {
          const rad = (angle * Math.PI) / 180;
          const cx = 100 + Math.cos(rad) * 71;
          const cy = 100 + Math.sin(rad) * 71;
          return (
            <g key={angle}>
              <circle cx={cx} cy={cy} r="5" fill="rgba(80,72,60,0.30)" />
              <circle cx={cx} cy={cy} r="4.5" fill="url(#boltGrad)" />
              <circle cx={cx-1} cy={cy-1} r="1.8" fill="rgba(255,255,255,0.45)" />
            </g>
          );
        })}

        {/* Hinge (left side) */}
        <rect x="12" y="68" width="14" height="64" rx="7" fill="url(#hingeGrad)" />
        <circle cx="19" cy="82" r="5" fill="url(#boltGrad)" />
        <circle cx="19" cy="82" r="2" fill="rgba(255,255,255,0.4)" />
        <circle cx="19" cy="118" r="5" fill="url(#boltGrad)" />
        <circle cx="19" cy="118" r="2" fill="rgba(255,255,255,0.4)" />
      </g>
    </svg>
  );
}

export default function VaultWheel({ result, loading }: VaultWheelProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [autoOpenedForScore, setAutoOpenedForScore] = useState<number | null>(null);
  const userToggledRef = useRef(false);

  const score = result?.score ?? 50;
  const rec = recommendationFor(score);

  useEffect(() => {
    if (!result || loading) return;
    if (autoOpenedForScore === result.score) return;
    const timer = setTimeout(() => {
      setIsOpen(true);
      setAutoOpenedForScore(result.score);
      userToggledRef.current = false;
    }, 400);
    return () => clearTimeout(timer);
  }, [result, loading, autoOpenedForScore]);

  useEffect(() => {
    if (!result) {
      setIsOpen(false);
      setAutoOpenedForScore(null);
      userToggledRef.current = false;
    }
  }, [result]);

  const toggleVault = () => {
    userToggledRef.current = true;
    setIsOpen(v => !v);
  };

  if (loading) {
    return (
      <div className="bg-[var(--color-paper-raised)] border rule-line rounded-xl p-5 flex items-center justify-center gap-2 text-[var(--color-ink-soft)] h-48">
        <Loader2 className="w-4 h-4 animate-spin" />
        <span className="text-[11px] font-bold font-tape uppercase tracking-wider">Unlocking the vault…</span>
      </div>
    );
  }

  if (!result) {
    return (
      <div className="bg-[var(--color-paper-raised)] border rule-line rounded-xl p-5 text-center space-y-1 h-48 flex flex-col items-center justify-center">
        <Lock className="w-6 h-6 text-[var(--color-rule-strong)] mx-auto" />
        <p className="text-xs font-bold text-[var(--color-ink)]">Vault needs more history</p>
        <p className="text-[10px] text-[var(--color-ink-soft)] max-w-xs mx-auto leading-relaxed">
          We need at least one month of real daily closes to compute the score.
        </p>
      </div>
    );
  }

  return (
    <div className="bg-[var(--color-paper-raised)] border rule-line rounded-xl p-5 space-y-3 animate-stampIn select-none">
      {/* Title row */}
      <div className="flex items-center justify-between">
        <div>
          <h5 className="text-[11px] font-bold text-[var(--color-ink-soft)] uppercase tracking-wider font-tape">
            Vault Score
          </h5>
          <p className="text-[10px] text-[var(--color-ink-soft)] mt-0.5">Price momentum · real data only</p>
        </div>
        {/* Signal badge — above/next to vault */}
        <span
          className="text-[10px] font-tape font-black px-2.5 py-1 rounded-full border"
          style={{ color: rec.color, borderColor: rec.color + '40', background: rec.soft }}
        >
          {rec.label}
        </span>
      </div>

      {/* Vault door — centred, no extra badge below */}
      <div className="flex items-center justify-center py-1">
        <div
          className="relative cursor-pointer"
          style={{ width: 130, height: 130 }}
          onClick={toggleVault}
          title={isOpen ? 'Click to close vault' : 'Click to open vault'}
        >
          <VaultDoorSVG score={score} rec={rec} isOpen={isOpen} />
        </div>
      </div>

      {/* Bear / score / Bull row */}
      <div className="flex items-center justify-between px-1">
        <span className="text-[8px] font-tape text-[var(--color-brick)] font-bold uppercase">Bear</span>
        <div className="text-center">
          <span className="text-sm font-black font-tape tabular-nums" style={{ color: rec.color }}>
            {score}<span className="text-[9px] text-[var(--color-ink-soft)] font-bold">/100</span>
          </span>
          <p className="text-[8px] text-[var(--color-ink-soft)] font-tape mt-0.5">
            {isOpen ? 'Click door to close' : 'Click door to open'}
          </p>
        </div>
        <span className="text-[8px] font-tape text-[var(--color-ledger-green)] font-bold uppercase">Bull</span>
      </div>

      <p className="text-[9px] text-[var(--color-ink-soft)] leading-relaxed pt-2 border-t rule-line">
        Score derived from 1M + 3M price momentum — real closes only, no fabricated ratings.
        The vault opens to reveal the Ratometer result.{' '}
        <span className="font-bold">Not SEBI registered. Not financial advice.</span>
      </p>
    </div>
  );
}