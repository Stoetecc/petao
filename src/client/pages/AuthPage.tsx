import { useState, type FormEvent } from 'react';
import { Dumbbell, Lock } from 'lucide-react';
import { apiFetch } from '../lib/api.js';
import { useI18n } from '../i18n/index.js';

interface AuthPageProps {
  setupRequired: boolean;
  username: string;
  onSuccess: () => void;
}

export function AuthPage({ setupRequired, username, onSuccess }: AuthPageProps) {
  const { locale, t, setLocale } = useI18n();
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (setupRequired && password !== confirmPassword) {
      setError(t('auth.passwordMismatch'));
      return;
    }

    setLoading(true);
    try {
      await apiFetch(setupRequired ? '/api/auth/setup' : '/api/auth/login', {
        method: 'POST',
        body: JSON.stringify(setupRequired ? { password, locale } : { password }),
      });
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.genericError'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-zinc-950 flex items-center justify-center px-4">
      <div className="w-full max-w-sm rounded-2xl bg-zinc-900/80 border border-zinc-800 p-6 sm:p-7 shadow-2xl">
        <div className="flex items-start justify-between gap-3 mb-6">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
              <Dumbbell className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg font-semibold text-zinc-100">Petao</h1>
              <p className="text-xs text-zinc-400 truncate">
                {setupRequired
                  ? t('auth.setupSubtitle', { username })
                  : t('auth.loginSubtitle', { username })}
              </p>
            </div>
          </div>

          <div
            role="group"
            aria-label={t('auth.languageSwitcherAria')}
            className="inline-flex rounded-lg bg-zinc-950 border border-zinc-800 p-0.5 shrink-0"
          >
            <button
              type="button"
              onClick={() => setLocale('es', { preAuthOverride: true })}
              className={`min-h-9 min-w-10 px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                locale === 'es'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              ES
            </button>
            <button
              type="button"
              onClick={() => setLocale('en', { preAuthOverride: true })}
              className={`min-h-9 min-w-10 px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                locale === 'en'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              EN
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="auth-password" className="block text-xs font-medium text-zinc-400 mb-1.5">
              {setupRequired ? t('auth.newPassword') : t('auth.password')}
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id="auth-password"
                name="password"
                type="password"
                required
                minLength={4}
                autoFocus
                autoComplete={setupRequired ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-emerald-500/60"
              />
            </div>
          </div>

          {setupRequired && (
            <div>
              <label htmlFor="auth-confirm-password" className="block text-xs font-medium text-zinc-400 mb-1.5">
                {t('auth.confirmPassword')}
              </label>
              <input
                id="auth-confirm-password"
                name="confirm-password"
                type="password"
                required
                minLength={4}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full px-3 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-emerald-500/60"
              />
            </div>
          )}

          {error && (
            <p className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded-lg px-3 py-2">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold text-sm transition-colors cursor-pointer"
          >
            {loading
              ? t('auth.submitting')
              : setupRequired
                ? t('auth.createAndEnter')
                : t('auth.enter')}
          </button>
        </form>
      </div>
    </div>
  );
}
