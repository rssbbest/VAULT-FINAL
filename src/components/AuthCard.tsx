import React, { useState, useEffect, useRef } from 'react';
import { auth } from '../firebaseAuth';
import {
  signInWithPopup,
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  updateProfile,
  sendEmailVerification,
  sendPasswordResetEmail,
  signOut,
  reload,
} from 'firebase/auth';
import { Loader2, Mail, Lock, User, Eye, EyeOff, ArrowLeft, CheckCircle, RefreshCw } from 'lucide-react';

interface AuthCardProps {
  onAuthSuccess: () => void;
}

type AuthMode = 'choose' | 'email-signin' | 'email-signup' | 'verify-pending' | 'forgot-password' | 'reset-sent';

async function saveUserToFirestore(user: any) {
  try {
    const { db, doc, setDoc } = await import('../firestoreClient');
    if (auth.currentUser?.uid !== user.uid) return;
    await setDoc(doc(db, 'users', user.uid), {
      uid: user.uid,
      email: user.email,
      displayName: user.displayName || 'Vault Member',
      updatedAt: new Date().toISOString(),
    }, { merge: true });
  } catch (e) {
    console.error('Firestore user save failed:', e);
  }
}

export default function AuthCard({ onAuthSuccess }: AuthCardProps) {
  const [mode, setMode] = useState<AuthMode>('choose');
  const [loading, setLoading] = useState(false);
  const [checkingVerification, setCheckingVerification] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showPass, setShowPass] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Email form fields
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  // Coin toss state
  const [coinTossing, setCoinTossing] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setCoinTossing(false), 1600);
    return () => clearTimeout(t);
  }, []);

  // Poll Firebase every 3s while on the verify-pending screen
  useEffect(() => {
    if (mode !== 'verify-pending') {
      if (pollRef.current) clearInterval(pollRef.current);
      return;
    }
    pollRef.current = setInterval(async () => {
      const user = auth.currentUser;
      if (!user) return;
      try {
        await reload(user);
        await user.getIdToken(true);
        if (user.emailVerified) {
          clearInterval(pollRef.current!);
          await saveUserToFirestore(user);
          onAuthSuccess();
        }
      } catch {
        // ignore transient errors during polling
      }
    }, 3000);
    return () => { if (pollRef.current) clearInterval(pollRef.current); };
  }, [mode]);

  const resetError = () => setError(null);

  /* ── Google ── */
  const handleGoogle = async () => {
    setLoading(true);
    resetError();
    const provider = new GoogleAuthProvider();
    try {
      const result = await signInWithPopup(auth, provider);
      await saveUserToFirestore(result.user);
      onAuthSuccess();
    } catch (err: any) {
      if (err.code !== 'auth/popup-closed-by-user') {
        setError(friendlyError(err.code));
      }
    } finally {
      setLoading(false);
    }
  };

  /* ── Email sign-in ── */
  const handleEmailSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    resetError();
    try {
      const result = await signInWithEmailAndPassword(auth, email, password);
      if (!result.user.emailVerified) {
        // Don't sign them out — just move to the verify screen
        setMode('verify-pending');
        return;
      }
      await saveUserToFirestore(result.user);
      onAuthSuccess();
    } catch (err: any) {
      setError(friendlyError(err.code));
    } finally {
      setLoading(false);
    }
  };

  /* ── Email sign-up ── */
  const handleEmailSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password.length < 6) { setError('Password must be at least 6 characters.'); return; }
    setLoading(true);
    resetError();
    try {
      const result = await createUserWithEmailAndPassword(auth, email, password);
      if (name.trim()) await updateProfile(result.user, { displayName: name.trim() });
      await sendEmailVerification(result.user);
      // Stay signed in but move to verify screen — polling will detect when they click the link
      setMode('verify-pending');
    } catch (err: any) {
      setError(friendlyError(err.code));
    } finally {
      setLoading(false);
    }
  };

  /* ── Manual "I've verified" check ── */
  const handleCheckVerification = async () => {
    const user = auth.currentUser;
    if (!user) return;
    setCheckingVerification(true);
    setError(null);
    try {
      // Force a fresh token from Firebase — this re-evaluates emailVerified
      await reload(user);
      await user.getIdToken(true);
      if (user.emailVerified) {
        await saveUserToFirestore(user);
        // Sign out and back in to force onAuthStateChanged to re-fire in App.tsx
        // so it sees emailVerified: true and renders the dashboard
        const currentEmail = user.email!;
        // Instead of signing out/in (needs password), just directly call onAuthSuccess
        // App.tsx's onAuthStateChanged will now see emailVerified:true on next check
        onAuthSuccess();
      } else {
        setError('Not verified yet — please click the link in your email first, then try again.');
      }
    } catch (err: any) {
      setError('Could not check verification. Try again.');
    } finally {
      setCheckingVerification(false);
    }
  };

  /* ── Forgot password ── */
  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email) { setError('Please enter your email address above first.'); return; }
    setLoading(true);
    resetError();
    try {
      await sendPasswordResetEmail(auth, email);
      setMode('reset-sent');
    } catch (err: any) {
      setError(friendlyError(err.code));
    } finally {
      setLoading(false);
    }
  };

  /* ── Resend verification email ── */
  const handleResend = async () => {
    const user = auth.currentUser;
    if (!user) return;
    try {
      await sendEmailVerification(user);
      setError(null);
    } catch {
      setError('Could not resend. Please wait a moment and try again.');
    }
  };

  return (
    <div className="w-full max-w-sm">
      {/* ── BIG COIN ── */}
      <div className="flex flex-col items-center mb-4">
        <div
          className={`relative cursor-pointer select-none ${coinTossing ? 'coin-toss' : 'coin-float'}`}
          style={{ width: 96, height: 96 }}
          onClick={() => { if (!coinTossing) { setCoinTossing(true); setTimeout(() => setCoinTossing(false), 1600); } }}
          title="Click to flip!"
        >
          <svg viewBox="0 0 110 110" xmlns="http://www.w3.org/2000/svg" className="w-full h-full drop-shadow-[0_8px_24px_rgba(184,147,42,0.55)]">
            <circle cx="55" cy="55" r="52" fill="url(#coinGrad2)" />
            <circle cx="55" cy="55" r="52" fill="none" stroke="#8B6914" strokeWidth="2.5" />
            <circle cx="55" cy="55" r="43" fill="none" stroke="#C8A22A" strokeWidth="1.5" opacity="0.6" />
            <path id="topArc2" d="M 20,55 A 35,35 0 0,1 90,55" fill="none" />
            <text fontSize="9" fontFamily="'IBM Plex Mono', monospace" fontWeight="700" fill="#5C3D00" letterSpacing="3">
              <textPath href="#topArc2" startOffset="12%">VAULT · INDIA</textPath>
            </text>
            <text x="55" y="62" textAnchor="middle" fontSize="32" fontFamily="'Fraunces', serif" fontWeight="700" fill="#7A5200">₹</text>
            <ellipse cx="40" cy="38" rx="14" ry="8" fill="white" opacity="0.18" transform="rotate(-30 40 38)" className="vault-shine" />
            <defs>
              <radialGradient id="coinGrad2" cx="38%" cy="35%" r="65%">
                <stop offset="0%" stopColor="#F5D060" />
                <stop offset="40%" stopColor="#D4A820" />
                <stop offset="75%" stopColor="#B8860B" />
                <stop offset="100%" stopColor="#8B6914" />
              </radialGradient>
            </defs>
          </svg>
        </div>
        <p className="text-[10px] text-[var(--color-ink-soft)] font-tape mt-1 opacity-60">click to flip</p>
      </div>

      {/* ── CARD ── */}
      <div className="bg-[var(--color-paper-raised)] border rule-line rounded-2xl shadow-xl p-6 text-[var(--color-ink)]">
        {error && (
          <div className="mb-4 bg-[var(--color-brick-soft)] border border-[var(--color-brick)]/30 text-[var(--color-brick)] p-3 rounded-xl text-xs font-medium leading-relaxed">
            <span className="font-bold">Oops:</span> {error}
          </div>
        )}

        {/* ── MODE: choose ── */}
        {mode === 'choose' && (
          <div className="space-y-3">
            <div className="text-center mb-4">
              <h2 className="text-lg font-display font-semibold tracking-tight">Sign in to Vault</h2>
              <p className="text-[var(--color-ink-soft)] text-[11px] mt-1">Your watchlist, synced across every device.</p>
            </div>

            <button
              onClick={handleGoogle}
              disabled={loading}
              className="w-full bg-[var(--color-ink)] hover:bg-black text-white font-semibold py-2.5 px-4 rounded-xl text-xs transition-all flex items-center justify-center gap-2.5 cursor-pointer shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : (
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
                  <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                  <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                  <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" />
                  <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
                </svg>
              )}
              <span>Continue with Google</span>
            </button>

            <div className="flex items-center gap-3 my-1">
              <div className="flex-1 h-px bg-[var(--color-rule)]" />
              <span className="text-[10px] text-[var(--color-ink-soft)] font-tape font-bold">OR</span>
              <div className="flex-1 h-px bg-[var(--color-rule)]" />
            </div>

            <button
              onClick={() => { setMode('email-signin'); resetError(); }}
              className="w-full border rule-line bg-[var(--color-paper)] hover:bg-white text-[var(--color-ink)] font-semibold py-2.5 px-4 rounded-xl text-xs transition-all flex items-center justify-center gap-2 cursor-pointer"
            >
              <Mail className="w-4 h-4 text-[var(--color-ink-soft)]" />
              <span>Sign in with Email</span>
            </button>
            <button
              onClick={() => { setMode('email-signup'); resetError(); }}
              className="w-full border rule-line bg-[var(--color-brass-soft)] hover:bg-[var(--color-brass-soft)]/80 text-[var(--color-brass)] font-bold py-2.5 px-4 rounded-xl text-xs transition-all flex items-center justify-center gap-2 cursor-pointer border-[var(--color-brass)]/30"
            >
              <User className="w-4 h-4" />
              <span>Create Account</span>
            </button>
          </div>
        )}

        {/* ── MODE: verify-pending ── */}
        {mode === 'verify-pending' && (
          <div className="space-y-5 text-center">
            <div className="w-14 h-14 rounded-full bg-[var(--color-ledger-green-soft)] border border-[var(--color-ledger-green)]/30 flex items-center justify-center mx-auto">
              <Mail className="w-6 h-6 text-[var(--color-ledger-green)]" />
            </div>
            <div>
              <h3 className="text-base font-display font-semibold">Check your inbox</h3>
              <p className="text-[var(--color-ink-soft)] text-[11px] mt-1.5 leading-relaxed">
                We sent a verification link to <span className="font-bold text-[var(--color-ink)]">{auth.currentUser?.email}</span>.
                Click it, then come back here.
              </p>
            </div>

            {/* Spam warning */}
            <div className="bg-[var(--color-brass-soft)] border border-[var(--color-brass)]/30 rounded-xl px-3 py-2.5 text-left space-y-0.5">
              <p className="text-[10px] font-bold text-[var(--color-brass)] font-tape uppercase tracking-wide">⚠ Check your spam folder</p>
              <p className="text-[10px] text-[var(--color-ink-soft)] leading-relaxed">
                Gmail sometimes marks this email as spam. If you don't see it in your inbox within a minute, look in <span className="font-bold">Spam</span> or <span className="font-bold">Promotions</span> and mark it as "Not spam".
              </p>
            </div>

            <div className="flex items-center gap-1.5 justify-center text-[10px] text-[var(--color-ink-soft)] font-tape animate-pulse">
              <Loader2 className="w-3 h-3 animate-spin" />
              Waiting for verification…
            </div>

            <button
              onClick={handleCheckVerification}
              disabled={checkingVerification}
              className="w-full bg-[var(--color-ink)] hover:bg-black text-white font-bold py-2.5 rounded-xl text-xs transition-all flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
            >
              {checkingVerification
                ? <Loader2 className="w-4 h-4 animate-spin" />
                : <CheckCircle className="w-4 h-4" />}
              I've verified my email
            </button>

            <div className="flex items-center justify-between pt-1">
              <button
                onClick={handleResend}
                className="text-[10px] text-[var(--color-ink-soft)] hover:text-[var(--color-ink)] font-tape font-bold flex items-center gap-1 transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" /> Resend email
              </button>
              <button
                onClick={async () => { await signOut(auth); setMode('choose'); resetError(); }}
                className="text-[10px] text-[var(--color-ink-soft)] hover:text-[var(--color-ink)] font-tape font-bold flex items-center gap-1 transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3 h-3" /> Use different account
              </button>
            </div>
          </div>
        )}

        {/* ── MODE: email sign-in ── */}
        {mode === 'email-signin' && (
          <form onSubmit={handleEmailSignIn} className="space-y-3 form-slide-in">
            <button type="button" onClick={() => { setMode('choose'); resetError(); }}
              className="flex items-center gap-1.5 text-[11px] text-[var(--color-ink-soft)] hover:text-[var(--color-ink)] mb-2 font-bold font-tape transition-colors">
              <ArrowLeft className="w-3 h-3" /> Back
            </button>
            <h3 className="text-base font-display font-semibold">Sign in with email</h3>

            <div className="space-y-2">
              <label className="text-[10px] font-bold font-tape uppercase tracking-wider text-[var(--color-ink-soft)]">Email</label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--color-ink-soft)]" />
                <input type="email" required value={email} onChange={e => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full pl-9 pr-3 py-2.5 bg-[var(--color-paper)] border rule-line rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-[var(--color-ledger-green)]/20 focus:border-[var(--color-ledger-green)] transition-all" />
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-[10px] font-bold font-tape uppercase tracking-wider text-[var(--color-ink-soft)]">Password</label>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--color-ink-soft)]" />
                <input type={showPass ? 'text' : 'password'} required value={password} onChange={e => setPassword(e.target.value)}
                  placeholder="Your password"
                  className="w-full pl-9 pr-10 py-2.5 bg-[var(--color-paper)] border rule-line rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-[var(--color-ledger-green)]/20 focus:border-[var(--color-ledger-green)] transition-all" />
                <button type="button" onClick={() => setShowPass(p => !p)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--color-ink-soft)] hover:text-[var(--color-ink)]">
                  {showPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            <button type="submit" disabled={loading}
              className="w-full bg-[var(--color-ink)] hover:bg-black text-white font-bold py-2.5 rounded-xl text-xs transition-all flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer mt-1">
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              Sign In
            </button>

            <div className="flex items-center justify-between text-[10px] text-[var(--color-ink-soft)]">
              <button type="button" onClick={() => { setMode('forgot-password'); resetError(); }}
                className="font-bold hover:text-[var(--color-ink)] underline cursor-pointer transition-colors">
                Forgot password?
              </button>
              <span>
                No account?{' '}
                <button type="button" onClick={() => { setMode('email-signup'); resetError(); }}
                  className="font-bold text-[var(--color-ink)] underline cursor-pointer">Create one</button>
              </span>
            </div>
          </form>
        )}

        {/* ── MODE: email sign-up ── */}
        {mode === 'email-signup' && (
          <form onSubmit={handleEmailSignUp} className="space-y-3 form-slide-in">
            <button type="button" onClick={() => { setMode('choose'); resetError(); }}
              className="flex items-center gap-1.5 text-[11px] text-[var(--color-ink-soft)] hover:text-[var(--color-ink)] mb-2 font-bold font-tape transition-colors">
              <ArrowLeft className="w-3 h-3" /> Back
            </button>
            <h3 className="text-base font-display font-semibold">Create your Vault</h3>

            <div className="space-y-2">
              <label className="text-[10px] font-bold font-tape uppercase tracking-wider text-[var(--color-ink-soft)]">Name</label>
              <div className="relative">
                <User className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--color-ink-soft)]" />
                <input type="text" value={name} onChange={e => setName(e.target.value)}
                  placeholder="Your name"
                  className="w-full pl-9 pr-3 py-2.5 bg-[var(--color-paper)] border rule-line rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-[var(--color-ledger-green)]/20 focus:border-[var(--color-ledger-green)] transition-all" />
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-[10px] font-bold font-tape uppercase tracking-wider text-[var(--color-ink-soft)]">Email</label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--color-ink-soft)]" />
                <input type="email" required value={email} onChange={e => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full pl-9 pr-3 py-2.5 bg-[var(--color-paper)] border rule-line rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-[var(--color-ledger-green)]/20 focus:border-[var(--color-ledger-green)] transition-all" />
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-[10px] font-bold font-tape uppercase tracking-wider text-[var(--color-ink-soft)]">Password</label>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--color-ink-soft)]" />
                <input type={showPass ? 'text' : 'password'} required value={password} onChange={e => setPassword(e.target.value)}
                  placeholder="Min 6 characters"
                  className="w-full pl-9 pr-10 py-2.5 bg-[var(--color-paper)] border rule-line rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-[var(--color-ledger-green)]/20 focus:border-[var(--color-ledger-green)] transition-all" />
                <button type="button" onClick={() => setShowPass(p => !p)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--color-ink-soft)] hover:text-[var(--color-ink)]">
                  {showPass ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            <button type="submit" disabled={loading}
              className="w-full bg-[var(--color-ink)] hover:bg-black text-white font-bold py-2.5 rounded-xl text-xs transition-all flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer mt-1">
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              Create Account
            </button>

            <p className="text-center text-[10px] text-[var(--color-ink-soft)]">
              Have an account?{' '}
              <button type="button" onClick={() => { setMode('email-signin'); resetError(); }}
                className="font-bold text-[var(--color-ink)] underline cursor-pointer">Sign in</button>
            </p>
          </form>
        )}
        {/* ── MODE: forgot-password ── */}
        {mode === 'forgot-password' && (
          <form onSubmit={handleForgotPassword} className="space-y-3 form-slide-in">
            <button type="button" onClick={() => { setMode('email-signin'); resetError(); }}
              className="flex items-center gap-1.5 text-[11px] text-[var(--color-ink-soft)] hover:text-[var(--color-ink)] mb-2 font-bold font-tape transition-colors">
              <ArrowLeft className="w-3 h-3" /> Back
            </button>
            <div>
              <h3 className="text-base font-display font-semibold">Reset your password</h3>
              <p className="text-[var(--color-ink-soft)] text-[11px] mt-1">Enter your email and we'll send a reset link.</p>
            </div>

            <div className="space-y-2">
              <label className="text-[10px] font-bold font-tape uppercase tracking-wider text-[var(--color-ink-soft)]">Email</label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--color-ink-soft)]" />
                <input type="email" required value={email} onChange={e => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full pl-9 pr-3 py-2.5 bg-[var(--color-paper)] border rule-line rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-[var(--color-ledger-green)]/20 focus:border-[var(--color-ledger-green)] transition-all" />
              </div>
            </div>

            <button type="submit" disabled={loading}
              className="w-full bg-[var(--color-ink)] hover:bg-black text-white font-bold py-2.5 rounded-xl text-xs transition-all flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer mt-1">
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              Send Reset Link
            </button>
          </form>
        )}

        {/* ── MODE: reset-sent ── */}
        {mode === 'reset-sent' && (
          <div className="space-y-5 text-center">
            <div className="w-14 h-14 rounded-full bg-[var(--color-brass-soft)] border border-[var(--color-brass)]/30 flex items-center justify-center mx-auto">
              <Mail className="w-6 h-6 text-[var(--color-brass)]" />
            </div>
            <div>
              <h3 className="text-base font-display font-semibold">Reset link sent!</h3>
              <p className="text-[var(--color-ink-soft)] text-[11px] mt-1.5 leading-relaxed">
                Check your inbox at <span className="font-bold text-[var(--color-ink)]">{email}</span> for the reset link.
                <br />
                <span className="text-[10px] opacity-70">If you don't see it, check your spam folder.</span>
              </p>
            </div>
            <button
              onClick={() => { setMode('email-signin'); resetError(); }}
              className="w-full bg-[var(--color-ink)] hover:bg-black text-white font-bold py-2.5 rounded-xl text-xs transition-all flex items-center justify-center gap-2 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" /> Back to Sign In
            </button>
          </div>
        )}

      </div>
    </div>
  );
}

function friendlyError(code: string): string {
  const map: Record<string, string> = {
    'auth/user-not-found': 'No account found with that email.',
    'auth/wrong-password': 'Incorrect password. Please try again.',
    'auth/email-already-in-use': 'An account already exists with this email.',
    'auth/invalid-email': 'That email address doesn\'t look right.',
    'auth/weak-password': 'Password must be at least 6 characters.',
    'auth/too-many-requests': 'Too many attempts. Please wait a moment.',
    'auth/network-request-failed': 'Network error. Check your connection.',
    'auth/unauthorized-domain': 'This domain isn\'t authorised in Firebase — add it to your Firebase Console under Authentication → Settings → Authorized Domains.',
    'auth/invalid-credential': 'Email or password is incorrect.',
  };
  return map[code] || 'Something went wrong. Please try again.';
}
