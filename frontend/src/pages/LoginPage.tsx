import { useState, FormEvent } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { Lock, User, ShieldCheck, AlertCircle, Sparkles, Eye, EyeOff } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { DEMO_USERS, DEMO_PASSWORD } from '../services/api';

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { login } = useAuth();

  const [usernameOrEmail, setUsernameOrEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{
    usernameOrEmail?: string;
    password?: string;
  }>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Validate fields client-side
  const validateForm = (): boolean => {
    const errors: { usernameOrEmail?: string; password?: string } = {};

    const trimmedInput = usernameOrEmail.trim();
    if (!trimmedInput) {
      errors.usernameOrEmail = 'Username or email is required';
    } else if (trimmedInput.includes('@') && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedInput)) {
      // If the input looks like an email (contains @), validate the format
      errors.usernameOrEmail = 'Please enter a valid email address';
    }

    if (!password) {
      errors.password = 'Password is required';
    } else if (password.length < 8) {
      // FR-AUTH-04: minimum 8 characters
      errors.password = 'Password must be at least 8 characters';
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setServerError(null);

    if (!validateForm()) {
      return;
    }

    setIsSubmitting(true);

    try {
      const loggedUser = await login(usernameOrEmail, password);

      // FR-AUTH-01 & Gherkin: Valid login opens the role's home screen.
      // Ignore '/' (base address redirect from ProtectedRoute) so non-Admin roles land on their home screen instead of Dashboard (403).
      const fromPath = (location.state as { from?: { pathname?: string } })?.from?.pathname;

      if (fromPath && fromPath !== '/login' && fromPath !== '/') {
        navigate(fromPath, { replace: true });
      } else if (loggedUser.role === 'Sales Staff') {
        navigate('/sales', { replace: true });
      } else if (loggedUser.role === 'Store Staff') {
        navigate('/inventory', { replace: true });
      } else {
        navigate('/', { replace: true });
      }
    } catch (err: unknown) {
      // FR-AUTH-01 Acceptance Criteria: a wrong login shows one generic error that names no field
      const message = err instanceof Error ? err.message : 'Invalid username or password';
      setServerError(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  // Quick fill helper for QA and demo review
  const handleQuickFill = (username: string) => {
    setUsernameOrEmail(username);
    setPassword(DEMO_PASSWORD);
    setFieldErrors({});
    setServerError(null);
  };

  return (
    <div className="min-h-screen relative overflow-hidden bg-[#081218] bg-[radial-gradient(circle_at_15%_25%,rgba(20,184,166,0.22),transparent_48%),radial-gradient(circle_at_85%_80%,rgba(37,99,235,0.12),transparent_45%)] flex flex-col justify-center py-12 px-4 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-lg">
        <div className="flex justify-center">
          <div className="p-3.5 rounded-2xl bg-teal-500/10 text-teal-400 shadow-xl shadow-black/30 ring-1 ring-teal-400/30">
            <ShieldCheck className="w-10 h-10 text-teal-400" />
          </div>
        </div>
        <h1 className="mt-4 text-center text-3xl font-bold tracking-tight text-white">
          <span className="text-teal-400">Sign</span> In
        </h1>
      </div>

      <div className="mt-6 sm:mx-auto sm:w-full sm:max-w-lg">
        <div className="bg-[#0e1b22]/90 backdrop-blur-md py-10 px-7 shadow-2xl shadow-black/50 border border-teal-500/20 rounded-2xl sm:px-12">
          {/* FR-AUTH-01 Generic Server Error Banner */}
          {serverError && (
            <div
              role="alert"
              className="mb-5 p-3.5 rounded-xl bg-rose-950/60 border border-rose-500/40 text-rose-200 text-xs flex items-center gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
              <span className="font-medium">{serverError}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-5" noValidate>
            <div>
              <label
                htmlFor="login-username"
                className="block text-xs font-semibold text-slate-300 uppercase mb-1.5 tracking-wider"
              >
                Username or Email
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="login-username"
                  name="usernameOrEmail"
                  type="text"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  enterKeyHint="next"
                  value={usernameOrEmail}
                  onChange={(e) => {
                    setUsernameOrEmail(e.target.value);
                    if (fieldErrors.usernameOrEmail) {
                      setFieldErrors((prev) => ({ ...prev, usernameOrEmail: undefined }));
                    }
                  }}
                  placeholder="user@example.com"
                  aria-invalid={!!fieldErrors.usernameOrEmail}
                  className={`w-full pl-10 pr-3.5 py-2.5 text-sm border rounded-lg focus:outline-none focus:ring-2 transition-colors ${
                    fieldErrors.usernameOrEmail
                      ? 'border-rose-500/80 focus:ring-rose-500 bg-rose-950/30 text-rose-100 placeholder:text-rose-300/60'
                      : 'border-slate-600/70 focus:border-teal-400 focus:ring-teal-400/50 bg-[#16222c]/90 text-slate-100 placeholder:text-slate-400'
                  }`}
                />
              </div>
              {fieldErrors.usernameOrEmail && (
                <p className="mt-1.5 text-xs text-rose-400 font-medium">
                  {fieldErrors.usernameOrEmail}
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="block text-xs font-semibold text-slate-300 uppercase mb-1.5 tracking-wider"
              >
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="login-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  enterKeyHint="done"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (fieldErrors.password) {
                      setFieldErrors((prev) => ({ ...prev, password: undefined }));
                    }
                  }}
                  placeholder="••••••••"
                  aria-invalid={!!fieldErrors.password}
                  className={`w-full pl-10 pr-10 py-2.5 text-sm border rounded-lg focus:outline-none focus:ring-2 transition-colors ${
                    fieldErrors.password
                      ? 'border-rose-500/80 focus:ring-rose-500 bg-rose-950/30 text-rose-100 placeholder:text-rose-300/60'
                      : 'border-slate-600/70 focus:border-teal-400 focus:ring-teal-400/50 bg-[#16222c]/90 text-slate-100 placeholder:text-slate-400'
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-teal-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-400 rounded transition-colors cursor-pointer"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                >
                  {showPassword ? (
                    <EyeOff className="w-4 h-4 text-slate-400" />
                  ) : (
                    <Eye className="w-4 h-4 text-slate-400" />
                  )}
                </button>
              </div>
              {fieldErrors.password && (
                <p className="mt-1.5 text-xs text-rose-400 font-medium">{fieldErrors.password}</p>
              )}
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full mt-2 inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:bg-blue-800/60 text-white rounded-lg text-sm font-semibold shadow-lg shadow-blue-600/25 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0e1b22] transition-all cursor-pointer"
            >
              <span>{isSubmitting ? 'Signing in...' : 'Sign In'}</span>
            </button>
          </form>

          {/* Quick Demo Accounts Helper for Interns & QA Review */}
          <div className="mt-7 pt-5 border-t border-slate-700/60">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-400 mb-2.5">
              <Sparkles className="w-3.5 h-3.5 text-teal-400" />
              <span>Sprint 1 Demo Test Accounts (Password: {DEMO_PASSWORD}):</span>
            </div>
            <div className="grid grid-cols-3 gap-2.5 text-xs">
              {DEMO_USERS.map((demo) => (
                <button
                  key={demo.username}
                  type="button"
                  onClick={() => handleQuickFill(demo.username)}
                  className="p-2.5 bg-slate-800/60 border border-slate-700/80 hover:border-teal-400/60 hover:bg-slate-800 rounded-lg text-left transition-all group cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-400"
                >
                  <p className="font-semibold text-slate-100 group-hover:text-teal-300">
                    {demo.username}
                  </p>
                  <p className="text-[10px] text-slate-400 truncate">{demo.role}</p>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
