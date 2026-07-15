import React from 'react';
import { FileText, ArrowLeft } from 'lucide-react';

export default function TermsOfService({ onBack }: { onBack?: () => void }) {
  const updated = 'June 2025';
  return (
    <div className="min-h-screen bg-[var(--color-paper)] text-[var(--color-ink)] font-sans antialiased">
      <header className="border-b border-[var(--color-rule)] py-4 px-6 sm:px-8 sticky top-0 bg-[var(--color-paper)]/95 backdrop-blur-sm z-40">
        <div className="max-w-4xl mx-auto flex items-center gap-4">
          {onBack && (
            <button onClick={onBack} className="flex items-center gap-1.5 text-[11px] text-[var(--color-ink-soft)] hover:text-[var(--color-ink)] font-bold font-tape transition-colors">
              <ArrowLeft className="w-3.5 h-3.5" /> Back
            </button>
          )}
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-[var(--color-brass)]" />
            <h1 className="font-display text-lg font-bold">Terms of Service</h1>
          </div>
          <span className="ml-auto text-[10px] text-[var(--color-ink-soft)] font-tape">Last updated: {updated}</span>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-6 sm:px-8 py-12 space-y-10">

        <section className="bg-[var(--color-brass-soft)] border border-[var(--color-brass)]/20 rounded-2xl p-6 space-y-2">
          <p className="text-sm font-bold text-[var(--color-ink)]">Important: Educational Use Only</p>
          <p className="text-xs text-[var(--color-ink-soft)] leading-relaxed">
            Vault is a free educational tool for learning about Indian equity markets. It is not a brokerage, investment adviser, or research analyst. Nothing on this platform is financial advice. By using Vault, you agree to these Terms.
          </p>
        </section>

        {[
          {
            title: '1. Acceptance of Terms',
            body: `By accessing or using Vault ("the Platform"), you agree to be bound by these Terms of Service ("Terms"). If you do not agree, do not use the Platform. We reserve the right to modify these Terms at any time. Continued use of the Platform after changes constitutes acceptance of the updated Terms.`,
          },
          {
            title: '2. Description of Service',
            body: `Vault is a web-based financial intelligence platform that provides:\n- Live and near-live Indian equity market data for educational purposes\n- A stock screener and watchlist tool\n- AI-powered market analysis via VaultGPT\n- Financial news aggregation\n- A Ratometer scoring tool for educational stock evaluation\n\nVault is provided free of charge, supported by advertising revenue. We reserve the right to introduce premium features in the future.`,
          },
          {
            title: '3. Eligibility',
            body: `You must be at least 18 years of age to use Vault. By using the Platform, you represent that you are 18 or older and have the legal capacity to enter into these Terms. Vault is intended for users in India, though access from other jurisdictions is not prohibited.`,
          },
          {
            title: '4. Account Registration',
            body: `You may register for a Vault account using Google Sign-In or email/password. You are responsible for maintaining the security of your account and for all activity that occurs under your account. You must provide accurate information during registration. We reserve the right to suspend or terminate accounts that violate these Terms.`,
          },
          {
            title: '5. Disclaimer — Not Financial Advice',
            body: `VAULT IS NOT A SEBI-REGISTERED RESEARCH ANALYST, INVESTMENT ADVISER, OR STOCK BROKER. NOTHING ON THIS PLATFORM CONSTITUTES FINANCIAL ADVICE, INVESTMENT ADVICE, TRADING ADVICE, OR ANY OTHER TYPE OF ADVICE.\n\nMarket data displayed on Vault may be delayed and may not reflect real-time prices. The Ratometer score, VaultGPT responses, technical analysis, and any other analysis provided by the Platform are for educational and informational purposes only.\n\nYou acknowledge that:\n- All investment decisions are solely your own responsibility\n- Past performance is not indicative of future results\n- Investing in equities involves significant risk including loss of capital\n- You should consult a SEBI-registered financial adviser before making investment decisions\n- Vault bears no responsibility for any financial loss resulting from reliance on Platform content`,
          },
          {
            title: '6. Advertising',
            body: `Vault displays third-party advertisements through Google AdSense. These advertisements are served by Google and are subject to Google's advertising policies. We are not responsible for the content of third-party advertisements. We do not endorse any products or services advertised on the Platform.`,
          },
          {
            title: '7. VaultGPT — AI Feature',
            body: `VaultGPT is an AI-powered assistant for educational market discussion. By using VaultGPT:\n- You acknowledge that AI responses may be inaccurate, incomplete, or outdated\n- You must not rely on VaultGPT for actual investment decisions\n- Do not share sensitive personal or financial information with VaultGPT\n- VaultGPT is powered by a third-party AI provider; your messages are transmitted to their API\n\nVaultGPT responses do not constitute financial advice under any circumstances.`,
          },
          {
            title: '8. Prohibited Uses',
            body: `You agree not to:\n- Use the Platform for any unlawful purpose\n- Scrape, copy, or redistribute any data from the Platform\n- Attempt to reverse-engineer or access the Platform's underlying systems\n- Use the Platform to spread false or misleading financial information\n- Engage in market manipulation or fraudulent activity\n- Create multiple accounts to circumvent any restrictions\n- Use automated bots or scripts to access the Platform`,
          },
          {
            title: '9. Intellectual Property',
            body: `The Vault brand, logo, Ratometer scoring methodology, UI design, and original software code are the intellectual property of Vault Financial Intelligence. Market data displayed on the Platform is sourced from public exchanges and third-party providers and is subject to their respective terms.`,
          },
          {
            title: '10. Limitation of Liability',
            body: `TO THE MAXIMUM EXTENT PERMITTED BY LAW, VAULT AND ITS OPERATORS SHALL NOT BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, OR CONSEQUENTIAL DAMAGES ARISING FROM YOUR USE OF THE PLATFORM, INCLUDING BUT NOT LIMITED TO FINANCIAL LOSSES FROM INVESTMENT DECISIONS.\n\nThe Platform is provided "as is" without warranty of any kind, express or implied. We do not warrant that the Platform will be uninterrupted, error-free, or that data will be accurate or current.`,
          },
          {
            title: '11. Governing Law',
            body: `These Terms are governed by the laws of India. Any disputes arising from these Terms or your use of the Platform shall be subject to the exclusive jurisdiction of the courts of India.`,
          },
          {
            title: '12. Contact',
            body: `For any questions about these Terms, contact us at vault.financials@gmail.com.`,
          },
        ].map(({ title, body }) => (
          <section key={title} className="space-y-3">
            <h2 className="font-display text-base font-bold text-[var(--color-ink)]">{title}</h2>
            <div className="text-xs text-[var(--color-ink-soft)] leading-relaxed space-y-2">
              {body.split('\n\n').map((para, i) => (
                <p key={i} dangerouslySetInnerHTML={{
                  __html: para
                    .replace(/\*\*(.+?)\*\*/g, '<strong class="text-[var(--color-ink)]">$1</strong>')
                    .replace(/\n/g, '<br/>')
                }} />
              ))}
            </div>
          </section>
        ))}

        <div className="border-t border-[var(--color-rule)] pt-8 text-center">
          <p className="text-[10px] text-[var(--color-ink-soft)] font-tape">
            © {new Date().getFullYear()} Vault Financial Intelligence · vault.financials@gmail.com
          </p>
        </div>
      </main>
    </div>
  );
}
