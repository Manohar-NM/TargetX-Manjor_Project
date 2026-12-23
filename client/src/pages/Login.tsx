import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation } from "wouter";
import { motion, AnimatePresence } from "framer-motion";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle,
  CircleNotch,
  Dna,
  Eye,
  EyeSlash,
  WarningCircle,
} from "@phosphor-icons/react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { setStoredAuthToken } from "@/lib/authToken";
import { Component as GradientBackground } from "@/components/ui/gradient-background-4";

interface LoginProps {
  initialMode?: "login" | "register";
}

export default function Login({ initialMode = "login" }: LoginProps) {
  const [, setLocation] = useLocation();
  const [isRegister, setIsRegister] = useState(initialMode === "register");
  const [showLoginPw, setShowLoginPw] = useState(false);
  const [showRegPw, setShowRegPw] = useState(false);

  const [loginUsername, setLoginUsername] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(true);
  const [regUsername, setRegUsername] = useState("");
  const [regEmail, setRegEmail] = useState("");
  const [regPassword, setRegPassword] = useState("");

  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  const loginPwRef = useRef<HTMLInputElement | null>(null);
  const regPwRef = useRef<HTMLInputElement | null>(null);

  const utils = trpc.useUtils();
  const loginMutation = trpc.auth.login.useMutation();
  const registerMutation = trpc.auth.register.useMutation();

  useEffect(() => {
    setIsRegister(initialMode === "register");
    setFormError(null);
    setFormSuccess(null);
  }, [initialMode]);

  const switchMode = (registerMode: boolean) => {
    setIsRegister(registerMode);
    setFormError(null);
    setFormSuccess(null);
  };

  const handleLoginSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFormError(null);
    setFormSuccess(null);
    const user = loginUsername.trim();
    try {
      const result = await loginMutation.mutateAsync({
        username: user,
        password: loginPassword,
        rememberMe,
      });
      if (result?.sessionToken) {
        setStoredAuthToken(result.sessionToken);
      }
      await utils.auth.me.invalidate();
      const verifiedUser = await utils.auth.me.fetch(undefined, { staleTime: 0 });
      if (!verifiedUser) {
        const msg = "Session could not be verified. Please try again.";
        setFormError(msg);
        toast.error(msg);
        return;
      }
      const successMsg = `Welcome back, ${verifiedUser.name || user || "member"}. Redirecting...`;
      setFormSuccess(successMsg);
      toast.success(successMsg);
      setLoginUsername("");
      setLoginPassword("");
      setLocation("/home");
    } catch (err) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : "Invalid username or password.";
      setFormError(message);
      toast.error(message);
    }
  };

  const handleRegisterSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFormError(null);
    setFormSuccess(null);
    const user = regUsername.trim();
    try {
      const result = await registerMutation.mutateAsync({
        username: user,
        email: regEmail.trim(),
        password: regPassword,
        rememberMe: true,
      });
      if (result?.sessionToken) {
        setStoredAuthToken(result.sessionToken);
      }
      await utils.auth.me.invalidate();
      const verifiedUser = await utils.auth.me.fetch(undefined, { staleTime: 0 });
      setRegUsername("");
      setRegEmail("");
      setRegPassword("");
      if (verifiedUser) {
        const successMsg = `Welcome to TargetX, ${verifiedUser.name || user || "member"}. Redirecting...`;
        setFormSuccess(successMsg);
        toast.success(successMsg);
        setLocation("/home");
        return;
      }
      const successMsg = `Account created for ${user || "new member"}. Please sign in.`;
      setFormSuccess(successMsg);
      toast.success(successMsg);
      window.setTimeout(() => switchMode(false), 650);
    } catch (err) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : "Unable to create account. Please check your details.";
      setFormError(message);
      toast.error(message);
    }
  };

  return (
    <div className="relative min-h-screen overflow-hidden bg-background font-sans text-zinc-950 flex flex-col">
      <GradientBackground />

      <div className="relative z-10 flex flex-1 flex-col justify-between px-4 py-6 sm:px-8">
        {/* Top Return Link */}
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-600 transition-colors hover:bg-white/80 hover:text-zinc-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F766E]"
          >
            <ArrowLeft size={14} />
            Back to TargetX
          </Link>
          <span className="font-mono text-[11px] text-zinc-500">
            TargetX Research Workspace
          </span>
        </div>

        {/* Auth Card */}
        <motion.main
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
          className="mx-auto my-8 w-full max-w-md"
        >
          <div className="tx-card overflow-hidden bg-white/95 backdrop-blur-sm p-6 sm:p-8">
            {/* Brand Header */}
            <div className="mb-6 flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-zinc-950 text-white shadow-xs">
                <Dna size={20} weight="regular" className="text-[#0F766E]" />
              </div>
              <div>
                <h1 className="text-lg font-semibold tracking-tight text-zinc-950">
                  TargetX
                </h1>
                <p className="text-xs text-zinc-500">
                  CRISPR-Cas9 Guide RNA Design Platform
                </p>
              </div>
            </div>

            {/* Mode Switcher */}
            <div
              role="tablist"
              aria-label="Authentication mode"
              className="mb-6 grid grid-cols-2 rounded-xl border border-zinc-200/80 bg-zinc-100/80 p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={!isRegister}
                onClick={() => switchMode(false)}
                className={`rounded-lg py-2 text-xs font-semibold transition-all focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#0F766E] ${
                  !isRegister
                    ? "bg-white text-zinc-950 shadow-2xs"
                    : "text-zinc-600 hover:text-zinc-900"
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={isRegister}
                onClick={() => switchMode(true)}
                className={`rounded-lg py-2 text-xs font-semibold transition-all focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#0F766E] ${
                  isRegister
                    ? "bg-white text-zinc-950 shadow-2xs"
                    : "text-zinc-600 hover:text-zinc-900"
                }`}
              >
                Register
              </button>
            </div>

            {/* Inline Error / Success Feedback */}
            <AnimatePresence mode="wait">
              {formError && (
                <motion.div
                  key="auth-error"
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  role="alert"
                  className="mb-5 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50/80 px-3.5 py-2.5 text-xs text-rose-900"
                >
                  <WarningCircle size={16} weight="fill" className="mt-0.5 shrink-0 text-rose-600" />
                  <span>{formError}</span>
                </motion.div>
              )}
              {formSuccess && !formError && (
                <motion.div
                  key="auth-success"
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  role="status"
                  className="mb-5 flex items-start gap-2.5 rounded-xl border border-[#0F766E]/25 bg-[#f0fdfa] px-3.5 py-2.5 text-xs text-[#0F766E]"
                >
                  <CheckCircle size={16} weight="fill" className="mt-0.5 shrink-0 text-[#0F766E]" />
                  <span>{formSuccess}</span>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Forms */}
            <AnimatePresence mode="wait">
              {!isRegister ? (
                <motion.form
                  key="login-form"
                  id="loginForm"
                  initial={{ opacity: 0, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 8 }}
                  transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                  onSubmit={handleLoginSubmit}
                  className="space-y-4"
                >
                  <div>
                    <label
                      htmlFor="loginUsername"
                      className="mb-1.5 block text-xs font-medium text-zinc-700"
                    >
                      Username or Email
                    </label>
                    <input
                      type="text"
                      id="loginUsername"
                      name="username"
                      required
                      autoComplete="username"
                      placeholder="Enter your username or email"
                      value={loginUsername}
                      onChange={(e) => setLoginUsername(e.target.value)}
                      className="h-10 w-full rounded-xl border border-zinc-200 bg-white px-3.5 text-sm text-zinc-950 placeholder:text-zinc-400 transition-colors focus:border-[#0F766E] focus:outline-none focus:ring-2 focus:ring-[#0F766E]/15"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="loginPassword"
                      className="mb-1.5 block text-xs font-medium text-zinc-700"
                    >
                      Password
                    </label>
                    <div className="relative">
                      <input
                        ref={loginPwRef}
                        type={showLoginPw ? "text" : "password"}
                        id="loginPassword"
                        name="password"
                        required
                        autoComplete="current-password"
                        placeholder="Enter your password"
                        value={loginPassword}
                        onChange={(e) => setLoginPassword(e.target.value)}
                        className="h-10 w-full rounded-xl border border-zinc-200 bg-white pl-3.5 pr-10 text-sm text-zinc-950 placeholder:text-zinc-400 transition-colors focus:border-[#0F766E] focus:outline-none focus:ring-2 focus:ring-[#0F766E]/15"
                      />
                      <button
                        type="button"
                        aria-label={showLoginPw ? "Hide password" : "Show password"}
                        aria-pressed={showLoginPw}
                        onClick={() => {
                          setShowLoginPw((prev) => !prev);
                          loginPwRef.current?.focus();
                        }}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-zinc-400 transition-colors hover:text-zinc-700 focus-visible:outline-2 focus-visible:outline-[#0F766E]"
                      >
                        {showLoginPw ? <EyeSlash size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-0.5">
                    <label
                      htmlFor="rememberMe"
                      className="inline-flex cursor-pointer items-center gap-2 text-xs text-zinc-600 select-none"
                    >
                      <input
                        id="rememberMe"
                        type="checkbox"
                        checked={rememberMe}
                        onChange={(e) => setRememberMe(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-zinc-300 accent-[#0F766E]"
                      />
                      <span>Keep me signed in</span>
                    </label>
                  </div>

                  <button
                    type="submit"
                    disabled={loginMutation.isPending}
                    className="tx-btn-primary mt-2 flex h-10 w-full items-center justify-center gap-2 text-sm font-medium disabled:opacity-60"
                  >
                    {loginMutation.isPending ? (
                      <>
                        <CircleNotch size={16} className="animate-spin" />
                        <span>Signing In...</span>
                      </>
                    ) : (
                      <>
                        <span>Sign In</span>
                        <ArrowRight size={15} />
                      </>
                    )}
                  </button>

                  <p className="pt-1 text-center text-xs text-zinc-500">
                    Don&apos;t have an account?{" "}
                    <button
                      type="button"
                      id="toRegister"
                      onClick={() => switchMode(true)}
                      className="font-semibold text-[#0F766E] hover:underline focus-visible:outline-2 focus-visible:outline-[#0F766E]"
                    >
                      Register
                    </button>
                  </p>
                </motion.form>
              ) : (
                <motion.form
                  key="register-form"
                  id="registerForm"
                  initial={{ opacity: 0, x: 8 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -8 }}
                  transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                  onSubmit={handleRegisterSubmit}
                  className="space-y-4"
                >
                  <div>
                    <label
                      htmlFor="regUsername"
                      className="mb-1.5 block text-xs font-medium text-zinc-700"
                    >
                      Username
                    </label>
                    <input
                      type="text"
                      id="regUsername"
                      name="username"
                      required
                      autoComplete="username"
                      placeholder="Choose a username"
                      value={regUsername}
                      onChange={(e) => setRegUsername(e.target.value)}
                      className="h-10 w-full rounded-xl border border-zinc-200 bg-white px-3.5 text-sm text-zinc-950 placeholder:text-zinc-400 transition-colors focus:border-[#0F766E] focus:outline-none focus:ring-2 focus:ring-[#0F766E]/15"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="regEmail"
                      className="mb-1.5 block text-xs font-medium text-zinc-700"
                    >
                      Email
                    </label>
                    <input
                      type="email"
                      id="regEmail"
                      name="email"
                      required
                      autoComplete="email"
                      placeholder="researcher@institute.org"
                      value={regEmail}
                      onChange={(e) => setRegEmail(e.target.value)}
                      className="h-10 w-full rounded-xl border border-zinc-200 bg-white px-3.5 text-sm text-zinc-950 placeholder:text-zinc-400 transition-colors focus:border-[#0F766E] focus:outline-none focus:ring-2 focus:ring-[#0F766E]/15"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="regPassword"
                      className="mb-1.5 block text-xs font-medium text-zinc-700"
                    >
                      Password
                    </label>
                    <div className="relative">
                      <input
                        ref={regPwRef}
                        type={showRegPw ? "text" : "password"}
                        id="regPassword"
                        name="password"
                        required
                        autoComplete="new-password"
                        placeholder="Create a password"
                        value={regPassword}
                        onChange={(e) => setRegPassword(e.target.value)}
                        className="h-10 w-full rounded-xl border border-zinc-200 bg-white pl-3.5 pr-10 text-sm text-zinc-950 placeholder:text-zinc-400 transition-colors focus:border-[#0F766E] focus:outline-none focus:ring-2 focus:ring-[#0F766E]/15"
                      />
                      <button
                        type="button"
                        aria-label={showRegPw ? "Hide password" : "Show password"}
                        aria-pressed={showRegPw}
                        onClick={() => {
                          setShowRegPw((prev) => !prev);
                          regPwRef.current?.focus();
                        }}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-zinc-400 transition-colors hover:text-zinc-700 focus-visible:outline-2 focus-visible:outline-[#0F766E]"
                      >
                        {showRegPw ? <EyeSlash size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={registerMutation.isPending}
                    className="tx-btn-primary mt-2 flex h-10 w-full items-center justify-center gap-2 text-sm font-medium disabled:opacity-60"
                  >
                    {registerMutation.isPending ? (
                      <>
                        <CircleNotch size={16} className="animate-spin" />
                        <span>Creating Account...</span>
                      </>
                    ) : (
                      <>
                        <span>Create Account</span>
                        <ArrowRight size={15} />
                      </>
                    )}
                  </button>

                  <p className="pt-1 text-center text-xs text-zinc-500">
                    Already have an account?{" "}
                    <button
                      type="button"
                      id="toLogin"
                      onClick={() => switchMode(false)}
                      className="font-semibold text-[#0F766E] hover:underline focus-visible:outline-2 focus-visible:outline-[#0F766E]"
                    >
                      Sign In
                    </button>
                  </p>
                </motion.form>
              )}
            </AnimatePresence>
          </div>
        </motion.main>

        <div className="text-center text-[11px] text-zinc-500">
          TargetX — Deterministic CRISPR Guide RNA Design &amp; Analysis
        </div>
      </div>
    </div>
  );
}
