import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Eye, EyeOff } from "lucide-react";
import { useTranslation } from 'react-i18next';
import { Button, Field, IconButton, Input } from "../../components/primitives/index.js";
import { useAuth } from "../../lib/auth.js";
import { getAuthErrorMessage } from "../../lib/auth-errors.js";
import type { ApiError } from "../../lib/api.js";

export function Login() {
  const navigate = useNavigate();
  const { login, isLoading } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const { t } = useTranslation('auth');
  const devAuth = import.meta.env.VITE_DEV_AUTH === "true";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setFieldErrors({});
    try {
      await login(email, password);
      navigate("/dashboard");
    } catch (err) {
      const apiErr = err as ApiError;
      if (apiErr?.errors) {
        const fields: Record<string, string> = {};
        for (const error of apiErr.errors) {
          fields[error.field] = error.message;
        }
        setFieldErrors(fields);
      }
      setError(getAuthErrorMessage(err));
    }
  };

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-4 py-10 text-ink">
      <div className="mb-6 flex flex-col items-center gap-2">
        <img src="/ecomAssistantLogo.svg" alt="" className="size-11" aria-hidden />
        <span className="text-lg font-semibold tracking-tight text-ink">EcomAssistant</span>
      </div>

      <div className="w-full max-w-[420px] rounded-panel border border-tabs-active bg-surface p-6 shadow-pop sm:p-8">
        <div className="mb-6 text-center">
          <h1 className="text-2xl font-semibold text-ink">{t('login.title')}</h1>
          <p className="mt-1 text-sm text-ink-muted">{t('login.subtitle')}</p>
        </div>

        {devAuth && (
          <div className="mb-4 rounded-card border border-info/20 bg-info-soft px-3 py-2 text-xs text-info">
            Dev auth enabled: any email and password work locally.
          </div>
        )}

        {error && !fieldErrors[Object.keys(fieldErrors)[0]] && (
          <div role="alert" className="mb-4 rounded-card border border-danger/20 bg-danger-soft px-4 py-3 text-sm text-danger">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <Input
            label={t('login.emailLabel')}
            type="email"
            autoComplete="email"
            placeholder={t('login.emailPlaceholder')}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={fieldErrors.email}
            required
          />

          <Field label={t('login.passwordLabel')} error={fieldErrors.password}>
            {({ inputId, describedBy, invalid }) => (
              <div className="relative">
                <input
                  id={inputId}
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  aria-invalid={invalid || undefined}
                  aria-describedby={describedBy}
                  className={`h-10 w-full rounded-input border bg-surface ps-3 pe-10 text-sm text-ink placeholder:text-ink-faint transition-colors focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/25 ${
                    invalid ? "border-danger focus:border-danger focus:ring-danger/20" : "border-line-strong"
                  }`}
                />
                <IconButton
                  type="button"
                  size="icon-sm"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowPassword((value) => !value)}
                  className="absolute end-1 top-1/2 -translate-y-1/2"
                >
                  {showPassword ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
                </IconButton>
              </div>
            )}
          </Field>

          <div className="flex items-center justify-end">
            <Link
              to="/forgot-password"
              className="text-[13px] font-medium text-brand-600 hover:underline dark:text-brand-300"
            >
              {t('login.forgotPassword')}
            </Link>
          </div>

          <Button type="submit" loading={isLoading} className="h-11 w-full">
            {t('login.submit')}
          </Button>
        </form>

        <div className="my-5 flex items-center gap-3">
          <div className="h-px flex-1 bg-line" />
          <span className="text-xs text-ink-faint">{t('login.or')}</span>
          <div className="h-px flex-1 bg-line" />
        </div>

        <button
          type="button"
          onClick={() => {
            window.location.href = '/auth/google';
          }}
          className="flex h-11 w-full items-center justify-center gap-2 rounded-btn border border-line-strong bg-surface text-sm font-medium text-ink transition-colors hover:bg-surface-sunken"
        >
          <svg viewBox="0 0 24 24" className="size-4" aria-hidden><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/></svg>
          {t('login.google')}
        </button>

        <p className="mt-6 text-center text-sm text-ink-muted">
          {t('login.noAccount')}{" "}
          <Link to="/signup" className="font-medium text-brand-600 hover:underline dark:text-brand-300">
            {t('login.createAccount')}
          </Link>
        </p>
      </div>
    </div>
  );
}
