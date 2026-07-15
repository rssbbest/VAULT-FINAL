import React from 'react';
import { Shield, ArrowLeft } from 'lucide-react';

export default function PrivacyPolicy({ onBack }: { onBack?: () => void }) {
  const updated = 'June 2025';
  return (
    <div className="min-h-screen bg-[var(--color-paper)] text-[var(--color-ink)] font-sans antialiased">
      {/* Header */}
      <header className="border-b border-[var(--color-rule)] py-4 px-6 sm:px-8 sticky top-0 bg-[var(--color-paper)]/95 backdrop-blur-sm z-40">
        <div className="max-w-4xl mx-auto flex items-center gap-4">
          {onBack && (
            <button onClick={onBack} className="flex items-center gap-1.5 text-[11px] text-[var(--color-ink-soft)] hover:text-[var(--color-ink)] font-bold font-tape transition-colors">
              <ArrowLeft className="w-3.5 h-3.5" /> Back
            </button>
          )}
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-[var(--color-brass)]" />
            <h1 className="font-display text-lg font-bold">Privacy Policy</h1>
          </div>
          <span className="ml-auto text-[10px] text-[var(--color-ink-soft)] font-tape">Last updated: {updated}</span>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-6 sm:px-8 py-12 space-y-10">

        {/* Intro */}
        <section className="bg-[var(--color-brass-soft)] border border-[var(--color-brass)]/20 rounded-2xl p-6 space-y-2">
          <p className="text-sm font-bold text-[var(--color-ink)]">Plain English Summary</p>
          <p className="text-xs text-[var(--color-ink-soft)] leading-relaxed">
            Vault collects only what is necessary to run the platform — your email for authentication, your watchlist to personalise your experience, and anonymous usage data to improve the product. We do not sell your data. We do not show personalised ads based on your financial activity. We do not share your information with third parties except as described below.
          </p>
        </section>

        {[
          {
            title: '1. Who We Are',
            body: `Vault ("we", "us", "our") is a financial intelligence platform for Indian equity markets, accessible at this website. Vault is an independent, non-SEBI-registered educational tool built for retail investors. For questions about this policy, contact us at vault.financials@gmail.com.`,
          },
          {
            title: '2. What Information We Collect',
            body: `We collect the following categories of information:\n\n**Account Information:** When you sign in with Google or email/password via Firebase Authentication, we receive your name, email address, and profile photo (for Google sign-in). We do not store your password — authentication is handled entirely by Firebase.\n\n**Watchlist Data:** The stocks you add to your watchlist are stored in Firebase Firestore, linked to your user ID. This is necessary to provide the watchlist feature.\n\n**Usage Data:** We collect anonymous, aggregated data about how the platform is used (pages viewed, features used, error rates) to improve the product. This data cannot be linked to any individual user.\n\n**Communication Data:** If you contact us via the contact form, we store your name, email, and message content to respond to your enquiry.`,
          },
          {
            title: '3. How We Use Your Information',
            body: `We use your information solely to:\n- Authenticate your identity and maintain your session\n- Store and sync your watchlist across devices\n- Send service-related emails (email verification, password reset)\n- Respond to support enquiries\n- Analyse anonymous usage patterns to improve the platform\n\nWe do not use your financial activity, watchlist, or browsing behaviour for advertising targeting.`,
          },
          {
            title: '4. Cookies and Tracking',
            body: `Vault uses the following cookies:\n\n**Essential Cookies:** Firebase Authentication sets session cookies necessary for you to remain logged in. These cannot be disabled without breaking the login functionality.\n\n**Analytics Cookies:** We may use Google Analytics to collect anonymous, aggregated data about site traffic. This data does not identify individual users.\n\n**Advertising Cookies:** We display Google AdSense advertisements on this site. Google AdSense may use cookies to show relevant ads based on your browsing history across the web. You can opt out of personalised advertising at google.com/settings/ads. We do not control Google's cookie practices — please refer to Google's Privacy Policy for full details.\n\nYou can manage or delete cookies at any time through your browser settings.`,
          },
          {
            title: '5. Third-Party Services',
            body: `Vault uses the following third-party services:\n\n**Firebase (Google):** Authentication and database. Subject to Google's Privacy Policy.\n\n**Google AdSense:** Advertising. May collect cookies and browsing data for ad personalisation.\n\n**OpenRouter:** Powers the VaultGPT feature. Your conversation messages are sent to OpenRouter's API to generate responses. Do not share sensitive personal or financial information in VaultGPT.\n\n**Market Data Providers:** We fetch publicly available market data to display stock prices, indices, and financial information. We do not share your personal data with these providers.\n\n**RSS News Feeds:** Economic Times, Livemint, and Moneycontrol RSS feeds are fetched server-side to display financial news. Your personal data is not shared with these publishers.`,
          },
          {
            title: '6. Data Storage and Security',
            body: `Your account data and watchlist are stored on Firebase servers located in the United States (Google Cloud infrastructure). Firebase applies industry-standard encryption at rest and in transit. We implement reasonable technical measures to protect your data but cannot guarantee absolute security.\n\nWe retain your data for as long as your account is active. You may request deletion of your account and all associated data by emailing vault.financials@gmail.com.`,
          },
          {
            title: '7. Your Rights',
            body: `You have the right to:\n- **Access** the personal data we hold about you\n- **Correct** inaccurate data\n- **Delete** your account and all associated data\n- **Export** your watchlist data\n- **Opt out** of personalised advertising via Google's ad settings\n\nTo exercise any of these rights, contact us at vault.financials@gmail.com. We will respond within 30 days.`,
          },
          {
            title: '8. Children\'s Privacy',
            body: `Vault is not directed at children under 13. We do not knowingly collect personal information from children under 13. If you believe a child has provided us personal information, contact us immediately and we will delete it.`,
          },
          {
            title: '9. Financial Disclaimer',
            body: `Vault is an educational tool only. We are not registered with the Securities and Exchange Board of India (SEBI) as a Research Analyst, Investment Adviser, or Stock Broker. Nothing on this platform constitutes investment advice, a recommendation to buy or sell any security, or a solicitation to invest. Market data displayed may be delayed and may not reflect real-time prices. Always verify data independently and consult a SEBI-registered financial adviser before making investment decisions.`,
          },
          {
            title: '10. Changes to This Policy',
            body: `We may update this Privacy Policy from time to time. We will notify you of significant changes by updating the "Last updated" date at the top of this page. Continued use of Vault after changes constitutes acceptance of the updated policy.`,
          },
          {
            title: '11. Contact Us',
            body: `For any questions, data requests, or concerns regarding this Privacy Policy:\n\nEmail: vault.financials@gmail.com\n\nWe aim to respond to all enquiries within 5 business days.`,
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

        {/* Bottom note */}
        <div className="border-t border-[var(--color-rule)] pt-8 text-center">
          <p className="text-[10px] text-[var(--color-ink-soft)] font-tape">
            © {new Date().getFullYear()} Vault Financial Intelligence · vault.financials@gmail.com
          </p>
        </div>
      </main>
    </div>
  );
}
