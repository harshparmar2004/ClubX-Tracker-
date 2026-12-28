"use client";

import {
  AlertCircle,
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  Trophy,
} from "lucide-react";
import {
  motion,
  useAnimate,
  useMotionValue,
  useReducedMotion,
  useSpring,
} from "framer-motion";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
} from "react";
import {
  LoginBrandScene,
  TOTAL_CITY_NODES,
  type SceneStatusUpdate,
} from "@/components/auth/LoginBrandScene";
import { BrandMark } from "@/components/ui/BrandMark";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { neonAuthClient } from "@/lib/auth/client";

type SubmitState = "idle" | "loading" | "success";

export default function LoginPage() {
  const router = useRouter();
  const prefersReducedMotion = useReducedMotion();
  const reduced = Boolean(prefersReducedMotion);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitState, setSubmitState] = useState<SubmitState>("idle");
  const [shakeScope, animateShake] = useAnimate();

  // Purely decorative state mirrored from the SVG scene (never fetches real data)
  const [sceneStatus, setSceneStatus] = useState<SceneStatusUpdate>({
    completedCount: 0,
    totalCount: TOTAL_CITY_NODES,
    activeLabel: null,
    activeStep: "idle",
  });

  const handleSceneStatus = useCallback((status: SceneStatusUpdate) => {
    setSceneStatus(status);
  }, []);

  const emailInputRef = useRef<HTMLInputElement>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);

  const [authInfo, setAuthInfo] = useState<{
    demoMode: boolean;
    localAuthEnabled: boolean;
    devQuickFillEnabled: boolean;
    neonAuthEnabled: boolean;
  } | null>(null);

  // Subtle mouse parallax for the left brand scene (strictly clamped to max +-8px)
  const rawParallaxX = useMotionValue(0);
  const rawParallaxY = useMotionValue(0);
  const parallaxX = useSpring(rawParallaxX, { stiffness: 100, damping: 24 });
  const parallaxY = useSpring(rawParallaxY, { stiffness: 100, damping: 24 });

  useEffect(() => {
    fetch("/api/auth/demo-login")
      .then((r) => r.json())
      .then((data) => {
        if (data.user) {
          router.replace("/");
          return;
        }
        setAuthInfo({
          demoMode: Boolean(data.demoMode),
          localAuthEnabled: Boolean(data.localAuthEnabled ?? true),
          devQuickFillEnabled: Boolean(data.devQuickFillEnabled),
          neonAuthEnabled: Boolean(data.neonAuthEnabled),
        });
      })
      .catch(() => {
        setAuthInfo({
          demoMode: false,
          localAuthEnabled: true,
          devQuickFillEnabled: process.env.NODE_ENV === "development",
          neonAuthEnabled: false,
        });
      });
  }, [router]);

  const handleSceneMouseMove = (e: MouseEvent<HTMLElement>) => {
    if (reduced) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const normX = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
    const normY = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
    rawParallaxX.set(Math.max(-8, Math.min(8, normX * 8)));
    rawParallaxY.set(Math.max(-8, Math.min(8, normY * 8)));
  };

  const handleSceneMouseLeave = () => {
    rawParallaxX.set(0);
    rawParallaxY.set(0);
  };

  const triggerError = (message: string) => {
    setError(message);
    setSubmitState("idle");
    if (!reduced && shakeScope.current) {
      animateShake(
        shakeScope.current,
        { x: [0, -8, 8, -6, 6, -3, 3, 0] },
        { duration: 0.36, ease: "easeInOut" }
      );
    }
  };

  const completeSignIn = () => {
    setSubmitState("success");
    setTimeout(() => {
      router.replace("/");
      router.refresh();
    }, reduced ? 80 : 360);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitState !== "idle") return;

    const trimmedEmail = email.trim();
    if (!trimmedEmail && !password) {
      triggerError("Please enter your work email and password.");
      emailInputRef.current?.focus();
      return;
    }
    if (!trimmedEmail) {
      triggerError("Please enter your work email.");
      emailInputRef.current?.focus();
      return;
    }
    if (!password) {
      triggerError("Please enter your password.");
      passwordInputRef.current?.focus();
      return;
    }

    setError(null);
    setSubmitState("loading");

    try {
      // Primary DB-backed Super Admin email + password authentication
      const dbRes = await fetch("/api/auth/demo-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: trimmedEmail,
          password,
        }),
      });
      const dbData = await dbRes.json().catch(() => ({}));

      if (dbRes.ok) {
        completeSignIn();
        return;
      }

      // Managed Neon Auth fallback when configured and email is authorized (not 403)
      if (authInfo?.neonAuthEnabled && dbRes.status !== 403) {
        const neonRes = await neonAuthClient.signIn.email({
          email: trimmedEmail,
          password,
        });
        if (!neonRes.error) {
          completeSignIn();
          return;
        }
      }

      triggerError(dbData.error || "Invalid email or password.");
    } catch (err) {
      triggerError(
        err instanceof Error ? err.message : "Unable to sign in right now."
      );
    }
  };

  const isBusy = submitState === "loading" || submitState === "success";
  const fieldMotion = (index: number) =>
    reduced
      ? {}
      : {
          initial: { opacity: 0, y: 12 },
          animate: { opacity: 1, y: 0 },
          transition: {
            duration: 0.36,
            delay: index * 0.07,
            ease: [0.22, 1, 0.36, 1] as const,
          },
        };

  return (
    <div className="flex min-h-[100dvh] w-full flex-col bg-login-panel text-fg lg:h-[100dvh] lg:flex-row lg:overflow-hidden">
      {/* Below 1024px: compact animated brand header */}
      <div className="lg:hidden">
        <LoginBrandScene variant="compact" />
      </div>

      {/* Desktop >=1024px: Left 68% animated brand scene */}
      <section
        aria-label="ClubX Tracker overview"
        onMouseMove={handleSceneMouseMove}
        onMouseLeave={handleSceneMouseLeave}
        className="glow-edge-r relative hidden flex-1 flex-col justify-between overflow-hidden border-r border-border bg-login-scene px-8 py-7 lg:flex xl:px-10 xl:py-8"
      >
        {/* Subtle top-left ambient tint */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -left-24 -top-24 h-80 w-80 rounded-full bg-primary-soft blur-3xl opacity-55"
        />

        {/* Top row: brand logo left + decorative live-cycle pill right */}
        <header className="relative z-10 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <BrandMark className="h-9 w-9 shrink-0" size={36} />
            <div className="leading-tight">
              <div className="font-display text-[17px] font-semibold tracking-tight text-fg">
                ClubX Tracker
              </div>
              <div className="text-[11px] font-medium text-fg-muted">
                Instagram Launch Ops
              </div>
            </div>
          </div>

          <div
            aria-hidden="true"
            className="glow-border glow-1 flex items-center gap-2.5 rounded-full border border-border-strong bg-surface-2 px-3.5 py-1.5"
          >
            <span className="relative flex h-2 w-2">
              {!reduced && (
                <motion.span
                  animate={{ scale: [1, 1.9, 1], opacity: [0.65, 0, 0.65] }}
                  transition={{
                    duration: 2.2,
                    repeat: Infinity,
                    ease: "easeInOut",
                  }}
                  className="absolute inline-flex h-full w-full rounded-full bg-primary"
                />
              )}
              <span className="relative inline-flex h-2 w-2 rounded-full bg-primary" />
            </span>
            <span className="text-xs font-medium text-fg-muted">
              Daily sync
            </span>
            <span className="h-3 w-px bg-border-strong" />
            <span className="text-xs font-semibold tabular-nums text-fg">
              {String(sceneStatus.completedCount).padStart(2, "0")} /{" "}
              {sceneStatus.totalCount} cities
            </span>
          </div>
        </header>

        {/* Centre expansive 20-city orbital brand scene */}
        <div className="relative z-0 my-1 flex min-h-0 flex-1 items-center justify-center">
          <LoginBrandScene
            variant="full"
            parallaxX={parallaxX}
            parallaxY={parallaxY}
            onStatusChange={handleSceneStatus}
          />
        </div>

        {/* Bottom row: clean editorial headline & subline */}
        <footer className="relative z-10 max-w-md pb-1">
          <h2 className="font-display text-[22px] font-semibold leading-[1.25] tracking-[-0.02em] text-fg xl:text-[25px]">
            20 cities. One daily target.
          </h2>
          <p className="mt-1.5 text-[14px] font-normal leading-[1.5] text-fg-muted">
            Stories and reels, tracked live in one place.
          </p>
        </footer>
      </section>

      {/* Right panel: open, borderless, ultra-clean Sign In + Company Leaderboard */}
      <main className="relative flex w-full flex-1 flex-col items-center justify-center bg-login-panel px-6 py-8 lg:w-[32%] lg:min-w-[430px] lg:flex-none lg:px-10 lg:py-0">
        {/* Top bar: mobile brand + Light/Dark theme switch */}
        <div className="mb-8 flex w-full max-w-[348px] items-center justify-between lg:absolute lg:right-6 lg:top-6 lg:mb-0 lg:w-auto lg:justify-end">
          <div className="flex items-center gap-2 lg:hidden">
            <BrandMark className="h-7 w-7 shrink-0" size={28} />
            <span className="font-display text-sm font-semibold text-fg">
              ClubX Tracker
            </span>
          </div>
          <ThemeToggle variant="segmented" />
        </div>

        <motion.div
          initial={reduced ? false : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: reduced ? 0 : 0.36, ease: [0.22, 1, 0.36, 1] }}
          className="w-full max-w-[348px]"
        >
          <div ref={shakeScope}>
            {/* Clean editorial header — zero outer box */}
            <motion.div {...fieldMotion(0)} className="mb-7">
              <h1 className="font-display text-[26px] font-semibold leading-tight tracking-[-0.025em] text-fg">
                Sign in
              </h1>
              <p className="mt-1.5 text-[13px] text-fg-muted">
                Authorized emails only
              </p>
            </motion.div>

            {/* Sign-in form */}
            <form onSubmit={handleSubmit} noValidate className="space-y-4">
              {error && (
                <div
                  role="alert"
                  aria-live="assertive"
                  className="flex items-start gap-2.5 rounded-xl border border-danger-border bg-danger-soft px-3.5 py-2.5 text-xs leading-relaxed text-danger"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {/* Work email */}
              <motion.div {...fieldMotion(1)}>
                <label
                  htmlFor="email"
                  className="mb-1.5 block text-[12.5px] font-medium text-fg-muted"
                >
                  Work email
                </label>
                <div className="relative">
                  <Mail
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle"
                  />
                  <input
                    ref={emailInputRef}
                    id="email"
                    name="email"
                    type="email"
                    required
                    autoComplete="email"
                    aria-invalid={Boolean(error && !email.trim())}
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="name@company.com"
                    className="input-dark h-11 w-full rounded-xl pl-10 pr-3.5 text-[13.5px]"
                  />
                </div>
              </motion.div>

              {/* Password */}
              <motion.div {...fieldMotion(2)}>
                <label
                  htmlFor="password"
                  className="mb-1.5 block text-[12.5px] font-medium text-fg-muted"
                >
                  Password
                </label>
                <div className="relative">
                  <Lock
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-subtle"
                  />
                  <input
                    ref={passwordInputRef}
                    id="password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    required
                    autoComplete="current-password"
                    aria-invalid={Boolean(error && !password)}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="Enter your password"
                    className="input-dark h-11 w-full rounded-xl pl-10 pr-10.5 text-[13.5px]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    aria-pressed={showPassword}
                    className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-fg-muted transition-colors duration-150 hover:bg-surface-3 hover:text-fg"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </motion.div>

              {/* Primary Sign-In Button */}
              <motion.div {...fieldMotion(3)} className="pt-1.5">
                <button
                  type="submit"
                  disabled={isBusy}
                  className="btn-primary-gradient flex h-11 w-full items-center justify-center gap-2 rounded-xl px-4 text-[13.5px] font-semibold"
                >
                  {submitState === "loading" && (
                    <>
                      <Loader2
                        className="h-4 w-4 animate-spin"
                        aria-hidden="true"
                      />
                      <span>Signing in...</span>
                    </>
                  )}
                  {submitState === "success" && (
                    <motion.span
                      initial={reduced ? false : { scale: 0.7, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                      className="flex items-center gap-2"
                    >
                      <Check
                        className="h-4 w-4 stroke-[2.5]"
                        aria-hidden="true"
                      />
                      <span>Signed in</span>
                    </motion.span>
                  )}
                  {submitState === "idle" && (
                    <>
                      <span>Sign in</span>
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </>
                  )}
                </button>
              </motion.div>
            </form>

            {/* Clean minimalist divider + 1-click Company Leaderboard Button */}
            <motion.div {...fieldMotion(4)} className="mt-6">
              <div className="mb-4 flex items-center gap-3">
                <div className="h-px flex-1 bg-border" />
                <span className="text-[11px] font-medium text-fg-faint">
                  Team Transparency
                </span>
                <div className="h-px flex-1 bg-border" />
              </div>

              <Link
                href="/board"
                className="btn-secondary-dark group flex h-11 w-full items-center justify-between rounded-xl px-4 text-[13.5px] font-semibold text-fg"
              >
                <span className="inline-flex items-center gap-2.5">
                  <Trophy className="h-4 w-4 text-primary-light" />
                  <span>Company Leaderboard</span>
                  <span className="inline-flex items-center gap-1 rounded-full border border-success-border bg-success-soft px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-wide text-success">
                    <span className="dot-live-glow h-1.5 w-1.5 rounded-full" />
                    Live
                  </span>
                </span>
                <ArrowRight className="h-4 w-4 text-fg-muted transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-fg" />
              </Link>

              <p className="mt-2.5 text-center text-[11.5px] text-fg-faint">
                Daily target levels &amp; monthly history &middot; No login required
              </p>
            </motion.div>

            {/* Subtle dev-only quick fill link — completely stripped from production builds */}
            {process.env.NODE_ENV === "development" &&
              authInfo?.devQuickFillEnabled && (
                <div className="mt-6 flex justify-center">
                  <button
                    type="button"
                    onClick={() => {
                      setEmail("admin@pagetracker.local");
                      setPassword("admin123");
                      setError(null);
                    }}
                    className="text-[11.5px] font-medium text-fg-subtle underline-offset-4 transition-colors duration-150 hover:text-primary-light hover:underline"
                  >
                    Fill local dev Super Admin
                  </button>
                </div>
              )}
          </div>
        </motion.div>
      </main>
    </div>
  );
}
