import React, { useState } from 'react';
import { Globe, Lock, ShieldCheck } from 'lucide-react';
import { useI18n } from '../i18n/translations.ts';
import { apiRequest, ApiError, setCsrfToken } from '../services/api.ts';
import { btnPrimary, ErrorBanner, inputBase } from '../components/UiPrimitives.tsx';
import { MANSOURKO_LOGO_URL, type ClientUser } from '../layouts/DashboardLayout.tsx';

export function AuthScreen({
  initialized,
  onAuthenticated,
}: {
  initialized: boolean;
  onAuthenticated: (payload: { user: ClientUser; csrfToken: string }) => void;
}) {
  const { t, toggleLang } = useI18n();
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!initialized) {
      if (password.length < 8) {
        setError(t.auth.passwordMin);
        return;
      }
      if (password !== confirmPassword) {
        setError(t.auth.passwordMismatch);
        return;
      }
    }

    setSubmitting(true);
    try {
      const endpoint = initialized ? '/api/auth/login' : '/api/auth/setup-owner';
      const body = initialized
        ? { username, password }
        : { username, displayName: displayName || username, password };

      const res = await apiRequest<{ user: ClientUser; csrfToken: string }>(endpoint, {
        method: 'POST',
        body,
      });

      setCsrfToken(res.csrfToken);
      onAuthenticated({ user: res.user, csrfToken: res.csrfToken });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Authentication failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#090807] text-[#F5F0E8] flex flex-col">
      <header className="h-16 px-6 border-b border-[#2B241D] flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-md overflow-hidden border border-[#52402E] bg-[#090807] shrink-0">
            <img
              src={MANSOURKO_LOGO_URL}
              alt="MANSOURKO"
              className="w-full h-full object-cover object-center scale-[3.1]"
            />
          </div>
          <span className="font-semibold text-sm tracking-tight text-[#F5F0E8]">{t.appName}</span>
        </div>
        <button
          type="button"
          onClick={toggleLang}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-[#12100E] hover:bg-[#1B1714] text-[#DED5C9] border border-[#2B241D] cursor-pointer"
        >
          <Globe className="w-3.5 h-3.5 text-[#D4A373]" />
          <span>{t.langToggle}</span>
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-[#12100E] border border-[#352C24] rounded-lg overflow-hidden shadow-2xl">

          <div className="relative h-36 w-full overflow-hidden border-b border-[#2B241D] bg-[#090807]">
            <img
              src={MANSOURKO_LOGO_URL}
              alt="MANSOURKO CONTROL Brand Banner"
              className="w-full h-full object-cover object-center"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#12100E] via-[#12100E]/20 to-transparent" />
          </div>

          <div className="p-7 pt-5">
            <div className="flex items-center gap-2.5 mb-2">
              {initialized ? (
                <Lock className="w-4 h-4 text-[#D4A373]" />
              ) : (
                <ShieldCheck className="w-4 h-4 text-[#D4A373]" />
              )}
              <h1 className="text-xl font-semibold text-[#F5F0E8]">
                {initialized ? t.auth.loginTitle : t.auth.setupTitle}
              </h1>
            </div>
            <p className="text-xs text-[#A89C8E] leading-5 mb-6">
              {initialized ? t.auth.loginSubtitle : t.auth.setupSubtitle}
            </p>

            {error && (
              <div className="mb-4">
                <ErrorBanner message={error} />
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#DED5C9] mb-1.5">{t.auth.username}</label>
                <input
                  type="text"
                  required
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className={inputBase}
                  placeholder="mansourko_owner"
                />
              </div>

              {!initialized && (
                <div>
                  <label className="block text-xs font-medium text-[#DED5C9] mb-1.5">{t.auth.displayName}</label>
                  <input
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className={inputBase}
                    placeholder="Mansourko"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#DED5C9] mb-1.5">{t.auth.password}</label>
                <input
                  type="password"
                  required
                  autoComplete={initialized ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className={inputBase}
                  placeholder="••••••••"
                />
              </div>

              {!initialized && (
                <div>
                  <label className="block text-xs font-medium text-[#DED5C9] mb-1.5">{t.auth.confirmPassword}</label>
                  <input
                    type="password"
                    required
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className={inputBase}
                    placeholder="••••••••"
                  />
                </div>
              )}

              <button type="submit" disabled={submitting} className={`${btnPrimary} w-full py-2.5 text-sm mt-2`}>
                {submitting ? t.loading : initialized ? t.auth.signIn : t.auth.createOwner}
              </button>
            </form>
          </div>
        </div>
      </main>
    </div>
  );
}
