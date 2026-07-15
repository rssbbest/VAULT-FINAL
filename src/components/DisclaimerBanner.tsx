import React, { useState, useEffect } from 'react';
import { AlertTriangle, X } from 'lucide-react';

/**
 * DisclaimerBanner
 * ─────────────────
 * Sticky site-wide disclaimer bar required by Google AdSense for finance sites.
 * Shows once per session (dismissed state stored in sessionStorage).
 * Add this as the FIRST child inside your root <div> in App.tsx, above everything.
 *
 * Usage in App.tsx:
 *   import DisclaimerBanner from './components/DisclaimerBanner';
 *   // Inside your return: <DisclaimerBanner onLegalPage={setLegalPage} />
 */
interface DisclaimerBannerProps {
  onLegalPage?: (page: 'privacy' | 'terms') => void;
}

export default function DisclaimerBanner({ onLegalPage }: DisclaimerBannerProps) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const dismissed = sessionStorage.getItem('vault_disclaimer_dismissed');
    if (!dismissed) setVisible(true);
  }, []);

  const dismiss = () => {
    sessionStorage.setItem('vault_disclaimer_dismissed', '1');
    setVisible(false);
  };

  if (!visible) return null;

  return (
    <div
      role="alert"
      aria-live="polite"
      style={{
        position: 'sticky',
        top: 0,
        zIndex: 9998,
        background: 'var(--color-ink)',
        borderBottom: '1px solid rgba(184,147,42,0.3)',
        padding: '8px 16px',
        display: 'flex',
        alignItems: 'center',
        gap: 10,
      }}
    >
      <AlertTriangle
        style={{ width: 13, height: 13, color: 'var(--color-brass)', flexShrink: 0 }}
      />
      <p style={{
        flex: 1,
        fontSize: 11,
        color: 'rgba(255,255,255,0.65)',
        fontFamily: 'var(--font-sans)',
        lineHeight: 1.4,
        margin: 0,
      }}>
        <strong style={{ color: 'rgba(255,255,255,0.9)', fontWeight: 700 }}>Educational use only.</strong>
        {' '}Vault is not SEBI-registered. Nothing here is investment advice. Market data may be delayed.
        {' '}
        <button
          onClick={() => onLegalPage?.('privacy')}
          style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: 'var(--color-brass)', textDecoration: 'underline', fontWeight: 600, fontSize: 11, fontFamily: 'inherit' }}
        >
          Privacy Policy
        </button>
        {' · '}
        <button
          onClick={() => onLegalPage?.('terms')}
          style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: 'var(--color-brass)', textDecoration: 'underline', fontWeight: 600, fontSize: 11, fontFamily: 'inherit' }}
        >
          Terms
        </button>
      </p>
      <button
        onClick={dismiss}
        aria-label="Dismiss disclaimer"
        style={{
          background: 'none', border: 'none', cursor: 'pointer',
          color: 'rgba(255,255,255,0.35)', padding: 2, flexShrink: 0,
          display: 'flex', alignItems: 'center',
        }}
      >
        <X style={{ width: 13, height: 13 }} />
      </button>
    </div>
  );
}