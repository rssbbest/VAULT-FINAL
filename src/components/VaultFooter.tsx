import React, { useState } from 'react';
import {
  Mail,
  Phone,
  MapPin,
  Twitter,
  Linkedin,
  Github,
  Send,
  Shield,
  TrendingUp,
  Bell,
  Layers,
  BookOpen,
  HelpCircle,
  FileText,
  Lock,
  CheckCircle,
  Loader2,
  ExternalLink,
} from 'lucide-react';

interface VaultFooterProps {
  onLegalPage?: (page: 'privacy' | 'terms' | 'glossary' | 'learnhub') => void;
}

export default function VaultFooter({ onLegalPage }: VaultFooterProps) {
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactMsg, setContactMsg] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  const handleContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contactName.trim() || !contactEmail.trim() || !contactMsg.trim()) return;
    setSending(true);
    setSendError(null);

    try {
      const res = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: contactName,
          email: contactEmail,
          message: contactMsg,
        }),
      });
      const data = await res.json();

      if (res.ok && data.success) {
        setSent(true);
        setContactName('');
        setContactEmail('');
        setContactMsg('');
      } else {
        setSendError(data.error || 'Failed to send message. Please try again.');
      }
    } catch {
      setSendError('Network error. Please check your connection and try again.');
    } finally {
      setSending(false);
    }
  };

  return (
    <footer id="contact" className="bg-[var(--color-ink)] text-white mt-16">
      {/* Main footer grid */}
      <div className="max-w-7xl mx-auto px-6 sm:px-8 pt-14 pb-10">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-10">

          {/* Brand column */}
          <div className="lg:col-span-4 space-y-5">
            <div className="flex items-center gap-3">
              <img src="/vault-logo.webp" alt="Vault" className="w-10 h-10 rounded-xl object-cover" />
              <div>
                <h2 className="font-display text-lg font-bold text-white">Vault</h2>
                <p className="text-white/50 text-[9px] font-tape font-bold uppercase tracking-wider">Become Financially Intelligent</p>
              </div>
            </div>
            <p className="text-white/60 text-xs leading-relaxed max-w-xs">
              Vault is your intelligent financial companion for Indian equity markets. Track live NSE prices,
              monitor real exchange filings, and make smarter decisions — all from one place.
            </p>
            <div className="flex gap-3">
              <a href="https://twitter.com" target="_blank" rel="noopener noreferrer" className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center transition-colors">
                <Twitter className="w-3.5 h-3.5 text-white/70" />
              </a>
              <a href="https://linkedin.com" target="_blank" rel="noopener noreferrer" className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center transition-colors">
                <Linkedin className="w-3.5 h-3.5 text-white/70" />
              </a>
              <a href="https://github.com" target="_blank" rel="noopener noreferrer" className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center transition-colors">
                <Github className="w-3.5 h-3.5 text-white/70" />
              </a>
            </div>
          </div>

          {/* Products */}
          <div className="lg:col-span-2 space-y-4">
            <h3 className="text-[10px] font-tape font-bold uppercase tracking-wider text-white/40">Products</h3>
            <ul className="space-y-2.5">
              {[
                { icon: Bell, label: 'Filings Stream', href: '#features' },
                { icon: TrendingUp, label: 'Screener Terminal', href: '#features' },
                { icon: Layers, label: 'Vault Ratometer', href: '#features' },
                { icon: Shield, label: 'Watchlist', href: '#features' },
              ].map(({ icon: Icon, label, href }) => (
                <li key={label}>
                  <a href={href} className="flex items-center gap-2 text-[11px] text-white/60 hover:text-white transition-colors">
                    <Icon className="w-3 h-3 text-white/30" />
                    {label}
                  </a>
                </li>
              ))}
            </ul>
          </div>

          {/* Resources */}
          <div className="lg:col-span-2 space-y-4">
            <h3 className="text-[10px] font-tape font-bold uppercase tracking-wider text-white/40">Resources</h3>
            <ul className="space-y-2.5">
              {[
                { icon: BookOpen, label: 'Documentation', href: 'https://github.com/vault-financials/vault#readme' },
                { icon: HelpCircle, label: 'Help Centre', href: '#contact' },
                { icon: ExternalLink, label: 'NSE India', href: 'https://www.nseindia.com' },
                { icon: ExternalLink, label: 'BSE India', href: 'https://www.bseindia.com' },
                { icon: ExternalLink, label: 'SEBI', href: 'https://www.sebi.gov.in' },
              ].map(({ icon: Icon, label, href }) => (
                <li key={label}>
                  <a href={href} target={href.startsWith('http') ? '_blank' : undefined} rel="noopener noreferrer" className="flex items-center gap-2 text-[11px] text-white/60 hover:text-white transition-colors">
                    <Icon className="w-3 h-3 text-white/30" />
                    {label}
                  </a>
                </li>
              ))}
            </ul>
          </div>

          {/* Legal */}
          <div className="lg:col-span-2 space-y-4">
            <h3 className="text-[10px] font-tape font-bold uppercase tracking-wider text-white/40">Legal</h3>
            <ul className="space-y-2.5">
              {[
                { icon: Lock, label: 'Privacy Policy', page: 'privacy' as const },
                { icon: FileText, label: 'Terms of Service', page: 'terms' as const },
                { icon: BookOpen, label: 'Glossary', page: 'glossary' as const },
              ].map(({ icon: Icon, label, page }) => (
                <li key={label}>
                  <button onClick={() => onLegalPage?.(page)} className="flex items-center gap-2 text-[11px] text-white/60 hover:text-white transition-colors">
                    <Icon className="w-3 h-3 text-white/30" />
                    {label}
                  </button>
                </li>
              ))}
            </ul>

            <div className="pt-2 border-t border-white/10 space-y-1.5">
              <h3 className="text-[10px] font-tape font-bold uppercase tracking-wider text-white/40">Contact Info</h3>
              <a href="mailto:vault.financials@gmail.com" className="flex items-center gap-2 text-[11px] text-white/60 hover:text-white transition-colors">
                <Mail className="w-3 h-3 text-white/30" />
                vault.financials@gmail.com
              </a>
            </div>
          </div>

          {/* Contact form */}
          <div className="lg:col-span-2 space-y-4">
            <h3 className="text-[10px] font-tape font-bold uppercase tracking-wider text-white/40">Message Us</h3>

            {sent ? (
              <div className="bg-[var(--color-ledger-green)]/20 border border-[var(--color-ledger-green)]/30 rounded-xl p-4 flex flex-col items-center gap-2 text-center">
                <CheckCircle className="w-6 h-6 text-[var(--color-ledger-green)]" />
                <p className="text-xs font-bold text-white">Message sent!</p>
                <p className="text-[10px] text-white/60">We'll get back to you soon.</p>
                <button onClick={() => setSent(false)} className="text-[9px] text-white/40 hover:text-white/70 underline font-tape mt-1">
                  Send another
                </button>
              </div>
            ) : (
              <form onSubmit={handleContact} className="space-y-2.5">
                <input
                  type="text"
                  placeholder="Your name"
                  value={contactName}
                  onChange={e => setContactName(e.target.value)}
                  required
                  className="w-full bg-white/8 border border-white/15 rounded-lg px-3 py-2 text-[11px] text-white placeholder-white/30 focus:outline-none focus:border-white/40 focus:bg-white/12 transition-all"
                />
                <input
                  type="email"
                  placeholder="your@email.com"
                  value={contactEmail}
                  onChange={e => setContactEmail(e.target.value)}
                  required
                  className="w-full bg-white/8 border border-white/15 rounded-lg px-3 py-2 text-[11px] text-white placeholder-white/30 focus:outline-none focus:border-white/40 focus:bg-white/12 transition-all"
                />
                <textarea
                  placeholder="Your message…"
                  value={contactMsg}
                  onChange={e => setContactMsg(e.target.value)}
                  required
                  rows={3}
                  className="w-full bg-white/8 border border-white/15 rounded-lg px-3 py-2 text-[11px] text-white placeholder-white/30 focus:outline-none focus:border-white/40 focus:bg-white/12 transition-all resize-none"
                />
                {sendError && (
                  <p className="text-[10px] text-red-400 font-semibold">{sendError}</p>
                )}
                <button
                  type="submit"
                  disabled={sending}
                  className="w-full bg-white text-[var(--color-ink)] font-bold text-[11px] py-2 rounded-lg hover:bg-white/90 transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {sending ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  {sending ? 'Sending…' : 'Send Message'}
                </button>
              </form>
            )}
          </div>
        </div>

        {/* Divider */}
        <div className="border-t border-white/10 mt-10 pt-6 flex flex-col sm:flex-row justify-between items-center gap-3">
          <p className="text-[10px] text-white/30 font-tape">
            © {new Date().getFullYear()} Vault Financial Intelligence. All rights reserved.
          </p>
          <div className="flex items-center gap-4">
            <span className="text-[9px] text-white/25 font-tape">PRICES VIA NSE FEED</span>
            <span className="text-white/15">·</span>
            <span className="text-[9px] text-white/25 font-tape">FILINGS VIA NSE</span>
            <span className="text-white/15">·</span>
            <span className="text-[9px] text-white/25 font-tape">SECURED BY FIREBASE</span>
          </div>
          <p className="text-[9px] text-white/25 font-tape italic">
            Not SEBI registered. For informational purposes only.
          </p>
        </div>
      </div>
    </footer>
  );
}