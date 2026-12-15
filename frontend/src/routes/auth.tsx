import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useState, useEffect } from "react";
import {
  GraduationCap,
  Users,
  ArrowRight,
  CheckCircle2,
  AlertCircle,
  ArrowLeft,
  Mail,
  User as UserIcon,
  Hash,
  Eye,
  EyeOff,
  Sparkles,
  ShieldCheck,
  Loader2,
} from "lucide-react";
import {
  useAuth,
  requestPasswordReset,
  confirmPasswordReset,
  resendVerificationEmail,
} from "@/services/auth";
import { toast } from "@/components/common/ToastProvider";
import { DashboardMockup } from "@/features/auth/DashboardMockup";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Handover — Sign In & Student Registration" },
      {
        name: "description",
        content:
          "Sign in to your Handover Faculty or Student workspace, or register a verified student account.",
      },
    ],
  }),
  component: AuthPage,
});

type AuthMode = "signin" | "signup" | "forgot" | "reset";
type PortalRole = "teacher" | "student";

function AuthPage() {
  const {
    user,
    isLoading: authLoading,
    sessionExpiredMessage,
    clearSessionExpiredMessage,
    login,
    registerStudent,
  } = useAuth();
  const navigate = useNavigate();

  const [authMode, setAuthMode] = useState<AuthMode>("signin");

  // Sign In State
  const [signInRole, setSignInRole] = useState<PortalRole>("teacher");
  const [signInEmail, setSignInEmail] = useState("");
  const [signInPassword, setSignInPassword] = useState("");
  const [signInError, setSignInError] = useState<string | null>(null);
  const [isSubmittingSignIn, setIsSubmittingSignIn] = useState(false);

  // Student Sign Up State (public signup is strictly student-only)
  const [signUpName, setSignUpName] = useState("");
  const [signUpEmail, setSignUpEmail] = useState("");
  const [signUpRoll, setSignUpRoll] = useState("");
  const [signUpSectionCode, setSignUpSectionCode] = useState("");
  const [signUpPassword, setSignUpPassword] = useState("");
  const [signUpConfirmPassword, setSignUpConfirmPassword] = useState("");
  const [signUpError, setSignUpError] = useState<string | null>(null);
  const [verificationMessage, setVerificationMessage] = useState<string | null>(null);
  const [isSubmittingSignUp, setIsSubmittingSignUp] = useState(false);

  // Password Recovery & Verification Resend State
  const [recoveryEmail, setRecoveryEmail] = useState("");
  const [recoveryAccessToken, setRecoveryAccessToken] = useState("");
  const [resetNewPassword, setResetNewPassword] = useState("");
  const [resetConfirmPassword, setResetConfirmPassword] = useState("");
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [recoveryNotice, setRecoveryNotice] = useState<string | null>(null);
  const [isSubmittingRecovery, setIsSubmittingRecovery] = useState(false);
  const [isResendingVerification, setIsResendingVerification] = useState(false);

  // Password visibility toggle
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // Mobile preview toggle
  const [showMobilePreview, setShowMobilePreview] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const tabParam = params.get("tab");
      const modeParam = params.get("mode");
      const roleParam = params.get("role");

      // Parse Supabase Auth password recovery hash (#access_token=...&type=recovery)
      // and immediately scrub the token from window.location.hash so it never lingers in history.
      const rawHash = window.location.hash.replace(/^#/, "");
      if (rawHash) {
        const hashParams = new URLSearchParams(rawHash);
        const hashToken = hashParams.get("access_token");
        const hashType = hashParams.get("type");
        if (hashToken && (hashType === "recovery" || modeParam === "reset")) {
          setRecoveryAccessToken(hashToken);
          setAuthMode("reset");
          window.history.replaceState(null, "", `${window.location.pathname}?mode=reset`);
        }
      } else if (modeParam === "reset") {
        setAuthMode("reset");
      } else if (modeParam === "forgot") {
        setAuthMode("forgot");
      } else if (tabParam === "signup") {
        setAuthMode("signup");
      } else if (tabParam === "signin") {
        setAuthMode("signin");
      }

      if (roleParam === "student") {
        setSignInRole("student");
      } else if (roleParam === "teacher") {
        setSignInRole("teacher");
      }
    }
  }, []);

  useEffect(() => {
    if (!authLoading && user) {
      navigate({ to: "/dashboard" });
    }
  }, [authLoading, user, navigate]);

  const handleSignInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSignInError(null);
    clearSessionExpiredMessage();
    setIsSubmittingSignIn(true);

    try {
      const res = await login(signInEmail, signInPassword, signInRole);
      if (!res.success) {
        if (res.status === 403 && (res.error || "").toLowerCase().includes("verify")) {
          setSignInError(
            "Email verification required: please confirm the verification link sent to your inbox before signing in.",
          );
        } else {
          setSignInError(res.error || "Unable to sign in. Please check your email and password.");
        }
        return;
      }
      navigate({ to: "/dashboard" });
    } finally {
      setIsSubmittingSignIn(false);
    }
  };

  const handleSignUpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSignUpError(null);
    setVerificationMessage(null);
    clearSessionExpiredMessage();

    if (signUpPassword.length < 8) {
      setSignUpError("Password must be at least 8 characters long.");
      return;
    }

    if (signUpPassword !== signUpConfirmPassword) {
      setSignUpError("Passwords do not match. Please re-enter.");
      return;
    }

    setIsSubmittingSignUp(true);
    try {
      const res = await registerStudent({
        name: signUpName,
        email: signUpEmail,
        password: signUpPassword,
        rollNumber: signUpRoll || undefined,
        sectionId: signUpSectionCode || undefined,
      });

      if (!res.success) {
        setSignUpError(res.error || "Student registration failed. Please check your information.");
        return;
      }

      setVerificationMessage(
        `Verification email sent to ${signUpEmail.trim().toLowerCase()}. Please verify your email address before signing in—your class enrollment links automatically upon verification.`,
      );
      setSignUpPassword("");
      setSignUpConfirmPassword("");
    } finally {
      setIsSubmittingSignUp(false);
    }
  };

  const handleForgotPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRecoveryError(null);
    setRecoveryNotice(null);
    setIsSubmittingRecovery(true);
    try {
      const res = await requestPasswordReset(recoveryEmail);
      if (!res.success) {
        setRecoveryError(res.error || "Unable to send password reset link.");
        return;
      }
      const msg =
        res.message ||
        "If an account exists for that email address, a password reset link has been sent.";
      setRecoveryNotice(msg);
      toast.success("Password reset email requested");
    } finally {
      setIsSubmittingRecovery(false);
    }
  };

  const handleConfirmResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRecoveryError(null);
    setRecoveryNotice(null);

    if (!recoveryAccessToken.trim()) {
      setRecoveryError(
        "Reset link is missing or expired. Please request a new password reset link.",
      );
      return;
    }
    if (
      resetNewPassword.length < 8 ||
      !/[A-Z]/.test(resetNewPassword) ||
      !/[a-z]/.test(resetNewPassword) ||
      !/[0-9]/.test(resetNewPassword)
    ) {
      setRecoveryError(
        "New password must be at least 8 characters and include uppercase, lowercase, and a number.",
      );
      return;
    }
    if (resetNewPassword !== resetConfirmPassword) {
      setRecoveryError("Passwords do not match. Please re-enter.");
      return;
    }

    setIsSubmittingRecovery(true);
    try {
      const res = await confirmPasswordReset(recoveryAccessToken, resetNewPassword);
      if (!res.success) {
        setRecoveryError(res.error || "Password reset failed. Please request a new reset link.");
        return;
      }
      const msg = res.message || "Your password has been updated. Please sign in.";
      setRecoveryNotice(msg);
      setRecoveryAccessToken("");
      setResetNewPassword("");
      setResetConfirmPassword("");
      toast.success("Password updated", "All active sessions have been signed out.");
    } finally {
      setIsSubmittingRecovery(false);
    }
  };

  const handleResendVerification = async (targetEmail: string) => {
    const cleanEmail = targetEmail.trim().toLowerCase();
    if (!cleanEmail) {
      setSignInError("Enter your institutional email address first to resend verification.");
      return;
    }
    setIsResendingVerification(true);
    try {
      const res = await resendVerificationEmail(cleanEmail);
      if (!res.success) {
        toast.error("Resend failed", res.error || "Unable to resend verification email.");
        return;
      }
      setVerificationMessage(
        res.message ||
          "If an unverified account exists for that email address, a fresh verification email has been sent.",
      );
      toast.success("Verification email requested");
    } finally {
      setIsResendingVerification(false);
    }
  };

  return (
    <main className="min-h-screen bg-background text-foreground flex flex-col justify-between selection:bg-[#8FD9FB] selection:text-[#0B192C]">
      {/* Top Navbar */}
      <header className="w-full max-w-7xl mx-auto px-6 py-5 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Link to="/" className="flex items-center gap-2 group">
            <div className="w-8 h-8 rounded-lg bg-[#8FD9FB] text-[#0B192C] border border-[#6BC8F5]/70 font-bold flex items-center justify-center text-sm shadow-xs group-hover:scale-105 transition-transform">
              H
            </div>
            <span className="font-bold text-base tracking-tight text-neutral-900">Handover</span>
          </Link>
          <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-neutral-200/70 text-neutral-600 font-medium hidden sm:inline-block">
            Academic OS
          </span>
        </div>

        <div className="flex items-center gap-3 text-xs">
          <button
            type="button"
            onClick={() => setShowMobilePreview(!showMobilePreview)}
            className="xl:hidden inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-neutral-200/80 text-neutral-700 font-medium hover:bg-neutral-300 transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#0369A1]" />
            <span>{showMobilePreview ? "Show Form" : "Preview Dashboard"}</span>
          </button>

          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-neutral-600 hover:text-neutral-900 font-medium px-3 py-1.5 rounded-full hover:bg-neutral-200/60 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Home</span>
          </Link>
        </div>
      </header>

      {/* Main Content: Split Layout */}
      <div className="flex-1 w-full max-w-7xl mx-auto px-6 py-4 lg:py-8 flex flex-col xl:flex-row items-center xl:items-start justify-center xl:justify-between gap-10 xl:gap-14">
        {/* Left Column: Auth Form */}
        <div
          className={`w-full max-w-[440px] shrink-0 transition-all ${
            showMobilePreview ? "hidden xl:block" : "block"
          }`}
        >
          <div className="space-y-6">
            {/* Form Header */}
            <div className="space-y-2">
              <div className="text-[11px] font-mono tracking-widest text-neutral-500 uppercase font-semibold">
                {authMode === "signin"
                  ? "WELCOME BACK"
                  : authMode === "signup"
                    ? "STUDENT REGISTRATION"
                    : authMode === "forgot"
                      ? "ACCOUNT RECOVERY"
                      : "SET NEW PASSWORD"}
              </div>

              <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-neutral-900 leading-[1.15]">
                {authMode === "signin" ? (
                  <>
                    Sign in to{" "}
                    <span className="font-serif italic font-normal text-slate-800">your</span>{" "}
                    workspace.
                  </>
                ) : authMode === "signup" ? (
                  <>
                    Create{" "}
                    <span className="font-serif italic font-normal text-slate-800">your</span>{" "}
                    student account.
                  </>
                ) : authMode === "forgot" ? (
                  <>
                    Reset <span className="font-serif italic font-normal text-slate-800">your</span>{" "}
                    password.
                  </>
                ) : (
                  <>
                    Choose a{" "}
                    <span className="font-serif italic font-normal text-slate-800">new</span>{" "}
                    password.
                  </>
                )}
              </h1>

              <div className="text-xs text-neutral-500 pt-0.5">
                {authMode === "signin" ? (
                  <p>
                    New student?{" "}
                    <button
                      type="button"
                      onClick={() => {
                        setAuthMode("signup");
                        setSignInError(null);
                        setSignUpError(null);
                        setVerificationMessage(null);
                        setRecoveryError(null);
                        setRecoveryNotice(null);
                      }}
                      className="font-semibold text-neutral-900 hover:text-[#0369A1] underline underline-offset-4 transition-colors"
                    >
                      Register a Student Account
                    </button>
                  </p>
                ) : (
                  <p>
                    Remember your credentials?{" "}
                    <button
                      type="button"
                      onClick={() => {
                        setAuthMode("signin");
                        setSignInError(null);
                        setSignUpError(null);
                        setRecoveryError(null);
                        setRecoveryNotice(null);
                      }}
                      className="font-semibold text-neutral-900 hover:text-[#0369A1] underline underline-offset-4 transition-colors"
                    >
                      Back to Sign in
                    </button>
                  </p>
                )}
              </div>
            </div>

            {/* Session Expired Banner */}
            {sessionExpiredMessage && (
              <div
                role="alert"
                className="bg-amber-50 border border-amber-200/90 rounded-2xl p-3 text-xs text-amber-800 flex items-start gap-2.5"
              >
                <AlertCircle
                  className="w-4 h-4 text-amber-600 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="flex-1 leading-relaxed">{sessionExpiredMessage}</div>
              </div>
            )}

            {/* Portal Switcher Pill (Sign-In Only) */}
            {authMode === "signin" ? (
              <div
                role="group"
                aria-label="Select sign-in portal"
                className="bg-[#EFEFEA] p-1 rounded-full grid grid-cols-3 gap-1 text-xs font-medium"
              >
                <button
                  type="button"
                  aria-pressed={signInRole === "teacher"}
                  onClick={() => {
                    setSignInRole("teacher");
                    setSignInError(null);
                  }}
                  className={`py-2 rounded-full flex items-center justify-center gap-1.5 transition-all ${
                    signInRole === "teacher"
                      ? "bg-white text-neutral-900 shadow-2xs font-semibold"
                      : "text-neutral-600 hover:text-neutral-900"
                  }`}
                >
                  <GraduationCap className="w-3.5 h-3.5 text-[#0369A1]" aria-hidden="true" />
                  <span>Faculty</span>
                </button>

                <button
                  type="button"
                  aria-pressed={signInRole === "student"}
                  onClick={() => {
                    setSignInRole("student");
                    setSignInError(null);
                  }}
                  className={`py-2 rounded-full flex items-center justify-center gap-1.5 transition-all ${
                    signInRole === "student"
                      ? "bg-white text-neutral-900 shadow-2xs font-semibold"
                      : "text-neutral-600 hover:text-neutral-900"
                  }`}
                >
                  <Users className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                  <span>Student</span>
                </button>

                <Link
                  to="/admin"
                  className="py-2 rounded-full flex items-center justify-center gap-1.5 transition-all text-neutral-600 hover:text-neutral-900"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-amber-600" aria-hidden="true" />
                  <span>Admin</span>
                </Link>
              </div>
            ) : (
              <div className="bg-white border border-neutral-200/90 rounded-2xl p-3 text-xs text-neutral-600 flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 text-[#0369A1] shrink-0 mt-0.5" />
                <span>
                  Public signup is restricted to students and requires email verification before
                  accessing enrolled rosters. Faculty accounts are provisioned by institution
                  administrators.
                </span>
              </div>
            )}

            {/* Error & Verification Feedback */}
            {signInError && (
              <div
                role="alert"
                className="bg-rose-50 border border-rose-200/80 rounded-2xl p-3 text-xs text-rose-700 space-y-2"
              >
                <div className="flex items-start gap-2.5">
                  <AlertCircle
                    className="w-4 h-4 text-rose-600 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="flex-1 leading-relaxed">{signInError}</div>
                </div>
                {signInError.toLowerCase().includes("verification") && signInEmail.trim() && (
                  <button
                    type="button"
                    disabled={isResendingVerification}
                    onClick={() => void handleResendVerification(signInEmail)}
                    className="text-xs font-semibold text-rose-900 underline underline-offset-4 hover:text-rose-700 disabled:opacity-50"
                  >
                    {isResendingVerification
                      ? "Sending verification email..."
                      : "Resend verification email"}
                  </button>
                )}
              </div>
            )}

            {recoveryError && (
              <div
                role="alert"
                className="bg-rose-50 border border-rose-200/80 rounded-2xl p-3 text-xs text-rose-700 flex items-start gap-2.5"
              >
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="flex-1 leading-relaxed">{recoveryError}</div>
              </div>
            )}

            {recoveryNotice && (
              <div
                role="status"
                aria-live="polite"
                className="bg-emerald-50 border border-emerald-200/80 rounded-2xl p-3.5 text-xs text-emerald-800 space-y-2"
              >
                <div className="flex items-start gap-2">
                  <CheckCircle2
                    className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span className="leading-relaxed">{recoveryNotice}</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode("signin");
                    setRecoveryNotice(null);
                    setRecoveryError(null);
                  }}
                  className="text-xs font-semibold text-emerald-900 underline underline-offset-4 hover:text-emerald-700"
                >
                  Return to Sign In →
                </button>
              </div>
            )}

            {signUpError && (
              <div
                role="alert"
                className="bg-rose-50 border border-rose-200/80 rounded-2xl p-3 text-xs text-rose-700 flex items-start gap-2.5"
              >
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="flex-1 leading-relaxed">{signUpError}</div>
              </div>
            )}

            {verificationMessage && (
              <div
                role="status"
                aria-live="polite"
                className="bg-emerald-50 border border-emerald-200/80 rounded-2xl p-3.5 text-xs text-emerald-800 space-y-2"
              >
                <div className="flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{verificationMessage}</span>
                </div>
                <div className="flex flex-wrap items-center gap-4">
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode("signin");
                      setSignInRole("student");
                      setSignInEmail(signUpEmail.trim().toLowerCase());
                      setVerificationMessage(null);
                    }}
                    className="text-xs font-semibold text-emerald-900 underline underline-offset-4 hover:text-emerald-700"
                  >
                    Continue to Student Sign In →
                  </button>
                  {signUpEmail.trim() && (
                    <button
                      type="button"
                      disabled={isResendingVerification}
                      onClick={() => void handleResendVerification(signUpEmail)}
                      className="text-xs font-medium text-emerald-800 underline underline-offset-4 hover:text-emerald-700 disabled:opacity-50"
                    >
                      {isResendingVerification ? "Resending..." : "Resend verification email"}
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* MODE 1: SIGN IN FORM */}
            {authMode === "signin" && (
              <form onSubmit={handleSignInSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="auth-signin-email"
                    className="block text-[11px] font-mono tracking-wider text-neutral-600 uppercase font-semibold"
                  >
                    INSTITUTIONAL EMAIL
                  </label>
                  <div className="relative">
                    <input
                      id="auth-signin-email"
                      type="email"
                      value={signInEmail}
                      onChange={(e) => setSignInEmail(e.target.value)}
                      placeholder={
                        signInRole === "teacher"
                          ? "faculty@institution.edu"
                          : "student@institution.edu"
                      }
                      autoComplete="email"
                      required
                      aria-invalid={Boolean(signInError)}
                      className="w-full bg-[#EFEFEA] hover:bg-[#EAEAE5] focus:bg-white text-neutral-900 placeholder:text-neutral-500 text-xs h-11 px-4 rounded-xl border border-transparent focus:border-neutral-400 focus:outline-none focus:ring-2 focus:ring-neutral-900/15 transition-all shadow-inner/10"
                    />
                    <Mail
                      className="w-4 h-4 text-neutral-400 absolute right-3.5 top-3.5 pointer-events-none"
                      aria-hidden="true"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="auth-signin-password"
                      className="block text-[11px] font-mono tracking-wider text-neutral-600 uppercase font-semibold"
                    >
                      PASSWORD
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setAuthMode("forgot");
                        setRecoveryEmail(signInEmail.trim().toLowerCase());
                        setRecoveryError(null);
                        setRecoveryNotice(null);
                        setSignInError(null);
                      }}
                      className="text-[11px] font-medium text-slate-600 hover:text-slate-900 underline underline-offset-4"
                    >
                      Forgot password?
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      id="auth-signin-password"
                      type={showPassword ? "text" : "password"}
                      value={signInPassword}
                      onChange={(e) => setSignInPassword(e.target.value)}
                      placeholder="••••••••••••"
                      autoComplete="current-password"
                      required
                      aria-invalid={Boolean(signInError)}
                      className="w-full bg-[#EFEFEA] hover:bg-[#EAEAE5] focus:bg-white text-neutral-900 placeholder:text-neutral-500 text-xs h-11 px-4 pr-10 rounded-xl border border-transparent focus:border-neutral-400 focus:outline-none focus:ring-2 focus:ring-neutral-900/15 transition-all shadow-inner/10"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3.5 top-3.5 text-neutral-400 hover:text-neutral-700 transition-colors"
                      aria-label={showPassword ? "Hide password" : "Show password"}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isSubmittingSignIn}
                  className="w-full h-11 bg-[#8FD9FB] hover:bg-[#70CCF7] disabled:opacity-60 text-[#0B192C] border border-[#6BC8F5]/70 rounded-full text-xs font-semibold flex items-center justify-center gap-2 shadow-sm transition-all group mt-2"
                >
                  {isSubmittingSignIn ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Signing In...</span>
                    </>
                  ) : (
                    <>
                      <span>
                        Login to {signInRole === "teacher" ? "Faculty Workspace" : "Student Portal"}
                      </span>
                      <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                    </>
                  )}
                </button>
              </form>
            )}

            {/* MODE 3: FORGOT PASSWORD FORM */}
            {authMode === "forgot" && (
              <form onSubmit={handleForgotPasswordSubmit} className="space-y-4">
                <p className="text-xs text-slate-600 leading-relaxed">
                  Enter your institutional email address and we&apos;ll send a secure Supabase
                  password recovery link if an account exists.
                </p>
                <div className="space-y-1.5">
                  <label
                    htmlFor="auth-forgot-email"
                    className="block text-[11px] font-mono tracking-wider text-neutral-600 uppercase font-semibold"
                  >
                    INSTITUTIONAL EMAIL
                  </label>
                  <input
                    id="auth-forgot-email"
                    type="email"
                    value={recoveryEmail}
                    onChange={(e) => setRecoveryEmail(e.target.value)}
                    placeholder="user@institution.edu"
                    autoComplete="email"
                    required
                    className="w-full bg-white text-neutral-900 placeholder:text-neutral-500 text-xs h-11 px-4 rounded-xl border border-slate-200 focus:border-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0369A1]/15"
                  />
                </div>
                <button
                  type="submit"
                  disabled={isSubmittingRecovery}
                  className="w-full h-11 bg-[#8FD9FB] hover:bg-[#70CCF7] disabled:opacity-60 text-[#0B192C] border border-[#6BC8F5]/70 rounded-full text-xs font-semibold flex items-center justify-center gap-2 shadow-sm transition-all"
                >
                  {isSubmittingRecovery ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      <span>Sending Reset Link...</span>
                    </>
                  ) : (
                    <span>Send Password Reset Link</span>
                  )}
                </button>
              </form>
            )}

            {/* MODE 4: COMPLETE PASSWORD RESET FORM */}
            {authMode === "reset" && (
              <form onSubmit={handleConfirmResetSubmit} className="space-y-4">
                <p className="text-xs text-slate-600 leading-relaxed">
                  Choose a strong new password (8+ characters with uppercase, lowercase, and a
                  number). Completing reset automatically signs out all active sessions.
                </p>
                <div className="space-y-1.5">
                  <label
                    htmlFor="auth-reset-new-password"
                    className="block text-[11px] font-mono tracking-wider text-neutral-600 uppercase font-semibold"
                  >
                    NEW PASSWORD
                  </label>
                  <input
                    id="auth-reset-new-password"
                    type="password"
                    value={resetNewPassword}
                    onChange={(e) => setResetNewPassword(e.target.value)}
                    placeholder="Min 8 chars, upper, lower, number"
                    autoComplete="new-password"
                    required
                    minLength={8}
                    className="w-full bg-white text-neutral-900 placeholder:text-neutral-500 text-xs h-11 px-4 rounded-xl border border-slate-200 focus:border-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0369A1]/15"
                  />
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="auth-reset-confirm-password"
                    className="block text-[11px] font-mono tracking-wider text-neutral-600 uppercase font-semibold"
                  >
                    CONFIRM NEW PASSWORD
                  </label>
                  <input
                    id="auth-reset-confirm-password"
                    type="password"
                    value={resetConfirmPassword}
                    onChange={(e) => setResetConfirmPassword(e.target.value)}
                    placeholder="Repeat new password"
                    autoComplete="new-password"
                    required
                    minLength={8}
                    className="w-full bg-white text-neutral-900 placeholder:text-neutral-500 text-xs h-11 px-4 rounded-xl border border-slate-200 focus:border-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0369A1]/15"
                  />
                </div>
                <button
                  type="submit"
                  disabled={isSubmittingRecovery}
                  className="w-full h-11 bg-[#8FD9FB] hover:bg-[#70CCF7] disabled:opacity-60 text-[#0B192C] border border-[#6BC8F5]/70 rounded-full text-xs font-semibold flex items-center justify-center gap-2 shadow-sm transition-all"
                >
                  {isSubmittingRecovery ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      <span>Updating Password...</span>
                    </>
                  ) : (
                    <span>Update Password &amp; Sign Out All Devices</span>
                  )}
                </button>
              </form>
            )}

            {/* MODE 2: STUDENT SIGN UP FORM */}
            {authMode === "signup" && (
              <form onSubmit={handleSignUpSubmit} className="space-y-3.5">
                <div className="space-y-1">
                  <label
                    htmlFor="auth-signup-name"
                    className="block text-[11px] font-mono tracking-wider text-neutral-600 uppercase font-semibold"
                  >
                    FULL NAME
                  </label>
                  <div className="relative">
                    <input
                      id="auth-signup-name"
                      type="text"
                      value={signUpName}
                      onChange={(e) => setSignUpName(e.target.value)}
                      placeholder="Full legal name"
                      autoComplete="name"
                      required
                      className="w-full bg-[#EFEFEA] hover:bg-[#EAEAE5] focus:bg-white text-neutral-900 placeholder:text-neutral-500 text-xs h-10 px-4 rounded-xl border border-transparent focus:border-neutral-400 focus:outline-none focus:ring-2 focus:ring-neutral-900/15 transition-all"
                    />
                    <UserIcon
                      className="w-4 h-4 text-neutral-400 absolute right-3.5 top-3 pointer-events-none"
                      aria-hidden="true"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="auth-signup-email"
                    className="block text-[11px] font-mono tracking-wider text-neutral-600 uppercase font-semibold"
                  >
                    INSTITUTIONAL EMAIL
                  </label>
                  <div className="relative">
                    <input
                      id="auth-signup-email"
                      type="email"
                      value={signUpEmail}
                      onChange={(e) => setSignUpEmail(e.target.value)}
                      placeholder="student@institution.edu"
                      autoComplete="email"
                      required
                      className="w-full bg-[#EFEFEA] hover:bg-[#EAEAE5] focus:bg-white text-neutral-900 placeholder:text-neutral-500 text-xs h-10 px-4 rounded-xl border border-transparent focus:border-neutral-400 focus:outline-none focus:ring-2 focus:ring-neutral-900/15 transition-all"
                    />
                    <Mail
                      className="w-4 h-4 text-neutral-400 absolute right-3.5 top-3 pointer-events-none"
                      aria-hidden="true"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label
                      htmlFor="auth-signup-roll"
                      className="block text-[11px] font-mono tracking-wider text-neutral-600 uppercase font-semibold"
                    >
                      ROLL NUMBER (OPTIONAL)
                    </label>
                    <div className="relative">
                      <input
                        id="auth-signup-roll"
                        type="text"
                        value={signUpRoll}
                        onChange={(e) => setSignUpRoll(e.target.value)}
                        placeholder="2026-CS-001"
                        className="w-full bg-[#EFEFEA] hover:bg-[#EAEAE5] focus:bg-white text-neutral-900 placeholder:text-neutral-500 text-xs h-10 px-3.5 rounded-xl border border-transparent focus:border-neutral-400 focus:outline-none focus:ring-2 focus:ring-neutral-900/15 transition-all font-mono"
                      />
                      <Hash
                        className="w-3.5 h-3.5 text-neutral-400 absolute right-3 top-3.5 pointer-events-none"
                        aria-hidden="true"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="auth-signup-section"
                      className="block text-[11px] font-mono tracking-wider text-neutral-600 uppercase font-semibold"
                    >
                      SECTION ID (OPTIONAL)
                    </label>
                    <input
                      id="auth-signup-section"
                      type="text"
                      value={signUpSectionCode}
                      onChange={(e) => setSignUpSectionCode(e.target.value)}
                      placeholder="Provided by faculty"
                      className="w-full bg-[#EFEFEA] hover:bg-[#EAEAE5] focus:bg-white text-neutral-900 placeholder:text-neutral-500 text-xs h-10 px-3.5 rounded-xl border border-transparent focus:border-neutral-400 focus:outline-none focus:ring-2 focus:ring-neutral-900/15 transition-all font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label
                      htmlFor="auth-signup-password"
                      className="block text-[11px] font-mono tracking-wider text-neutral-600 uppercase font-semibold"
                    >
                      PASSWORD
                    </label>
                    <div className="relative">
                      <input
                        id="auth-signup-password"
                        type={showPassword ? "text" : "password"}
                        value={signUpPassword}
                        onChange={(e) => setSignUpPassword(e.target.value)}
                        placeholder="Min 8 chars"
                        autoComplete="new-password"
                        required
                        className="w-full bg-[#EFEFEA] hover:bg-[#EAEAE5] focus:bg-white text-neutral-900 placeholder:text-neutral-500 text-xs h-10 px-3 pr-8 rounded-xl border border-transparent focus:border-neutral-400 focus:outline-none focus:ring-2 focus:ring-neutral-900/15 transition-all"
                      />
                      <button
                        type="button"
                        aria-label={showPassword ? "Hide password" : "Show password"}
                        onClick={() => setShowPassword(!showPassword)}
                        className="absolute right-2.5 top-3 text-neutral-500 hover:text-neutral-800 transition-colors"
                      >
                        {showPassword ? (
                          <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="auth-signup-confirm"
                      className="block text-[11px] font-mono tracking-wider text-neutral-600 uppercase font-semibold"
                    >
                      CONFIRM
                    </label>
                    <div className="relative">
                      <input
                        id="auth-signup-confirm"
                        type={showConfirmPassword ? "text" : "password"}
                        value={signUpConfirmPassword}
                        onChange={(e) => setSignUpConfirmPassword(e.target.value)}
                        placeholder="Repeat password"
                        autoComplete="new-password"
                        required
                        className="w-full bg-[#EFEFEA] hover:bg-[#EAEAE5] focus:bg-white text-neutral-900 placeholder:text-neutral-500 text-xs h-10 px-3 pr-8 rounded-xl border border-transparent focus:border-neutral-400 focus:outline-none focus:ring-2 focus:ring-neutral-900/15 transition-all"
                      />
                      <button
                        type="button"
                        aria-label={
                          showConfirmPassword ? "Hide confirm password" : "Show confirm password"
                        }
                        onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                        className="absolute right-2.5 top-3 text-neutral-500 hover:text-neutral-800 transition-colors"
                      >
                        {showConfirmPassword ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isSubmittingSignUp}
                  className="w-full h-11 bg-[#8FD9FB] hover:bg-[#70CCF7] disabled:opacity-60 text-[#0B192C] border border-[#6BC8F5]/70 rounded-full text-xs font-semibold flex items-center justify-center gap-2 shadow-sm transition-all group mt-2"
                >
                  {isSubmittingSignUp ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Creating Account...</span>
                    </>
                  ) : (
                    <>
                      <span>Register Student Account</span>
                      <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
                    </>
                  )}
                </button>
              </form>
            )}

            {/* Footer inside Left Column */}
            <div className="pt-4 border-t border-neutral-200/60 flex items-center justify-between text-[11px] text-neutral-400">
              <div className="flex items-center gap-1.5">
                <div className="w-4 h-4 rounded-sm bg-[#8FD9FB] text-[#0B192C] border border-[#6BC8F5]/70 font-bold flex items-center justify-center text-[9px]">
                  H
                </div>
                <span>© 2026 HANDOVER</span>
              </div>
              <div className="flex items-center gap-3">
                <span className="font-mono text-[10px] text-neutral-500">
                  HttpOnly Cookie Session
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Floating Application Window Showcase */}
        <div
          className={`flex-1 w-full max-w-[840px] flex items-center justify-center transition-all ${
            showMobilePreview ? "block" : "hidden xl:flex"
          }`}
        >
          <DashboardMockup />
        </div>
      </div>

      {/* Global Minimal Bottom Strip */}
      <footer className="w-full max-w-7xl mx-auto px-6 py-4 flex flex-col sm:flex-row items-center justify-between text-xs text-neutral-400 border-t border-neutral-200/50">
        <div>Handover Academic OS — Continuous Evaluation & Collaboration Workspace</div>
        <div className="flex items-center gap-4 mt-2 sm:mt-0">
          <span>Multi-tenant Isolation Verified</span>
          <span>•</span>
          <span>Role-Based Access Control (RBAC)</span>
        </div>
      </footer>
    </main>
  );
}
