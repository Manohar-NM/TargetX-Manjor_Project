import { useEffect } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { ArrowRight, Dna, ShieldCheck, Flask, Sparkle } from "@phosphor-icons/react";

/**
 * APK-only Entry screen rendered at "/" when isNativeApk() is true.
 * Handles Entry -> Auth (/login or /register) -> Home Hub (/home).
 */
export default function MobileEntry() {
  const { isAuthenticated, loading } = useAuth();
  const [, setLocation] = useLocation();

  useEffect(() => {
    if (!loading && isAuthenticated) {
      setLocation("/home");
    }
  }, [loading, isAuthenticated, setLocation]);

  if (loading) {
    return (
      <div className="apk-shell min-h-[100dvh] circuit-bg apk-safe-top apk-safe-bottom flex items-center justify-center px-5">
        <div className="flex items-center gap-3 text-sm font-sans font-medium text-zinc-600">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-zinc-300 border-t-[#0F766E]" />
          <span>Initializing TargetX...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="apk-shell min-h-[100dvh] circuit-bg apk-safe-top apk-safe-bottom flex flex-col justify-between px-4 py-6">
      {/* Top Brand Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-zinc-950 flex items-center justify-center text-white shadow-xs">
            <Dna size={20} weight="regular" className="text-[#0F766E]" />
          </div>
          <div>
            <span className="font-sans font-semibold text-zinc-950 text-base tracking-tight block">
              TargetX
            </span>
            <span className="text-[11px] text-zinc-500 block leading-tight font-sans">
              CRISPR Design Platform
            </span>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white border border-zinc-200/80 text-[11px] font-mono text-zinc-600 shadow-2xs">
          <span className="w-1.5 h-1.5 rounded-full bg-[#0F766E] status-pulse-teal" />
          v1.0 Mobile
        </span>
      </div>

      {/* Main Entry Card */}
      <div className="my-auto py-6">
        <div className="tx-card p-6">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-zinc-50 border border-zinc-200/80 mb-4">
            <span className="w-1.5 h-1.5 rounded-full bg-[#0F766E]" />
            <span className="text-[11px] font-sans font-medium text-zinc-700">
              SpCas9 Computational Research Suite
            </span>
          </div>

          <h1 className="font-sans text-3xl font-semibold tracking-tight leading-[1.1] text-zinc-950 mb-3">
            Guide RNA design, verified against the{" "}
            <span className="text-[#0F766E]">genome</span>.
          </h1>

          <p className="font-sans text-sm text-zinc-600 leading-relaxed mb-6">
            Run the 8-stage CRISPR workflow, score candidate efficiency with the tree ensemble and
            DeepSpCas9 v2, and export verified research reports directly from your device.
          </p>

          <div className="space-y-3 mb-6">
            {[
              {
                icon: Flask,
                text: "Multi-model ensemble (50% LGB · 35% GBR · 15% RF)",
              },
              {
                icon: ShieldCheck,
                text: "Honest genomic validation & off-target risk gate",
              },
              {
                icon: Sparkle,
                text: "Empirical TreeSHAP sequence feature attribution",
              },
            ].map((item, idx) => (
              <div key={idx} className="flex items-center gap-3 text-xs font-sans text-zinc-700">
                <div className="w-8 h-8 rounded-lg bg-zinc-100 flex items-center justify-center shrink-0">
                  <item.icon size={16} className="text-[#0F766E]" />
                </div>
                <span>{item.text}</span>
              </div>
            ))}
          </div>

          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => setLocation(isAuthenticated ? "/home" : "/login")}
              className="tx-btn-primary w-full min-h-[48px] px-5 text-sm font-medium flex items-center justify-center gap-2 shadow-sm"
            >
              {isAuthenticated ? "Enter Home Hub" : "Sign In"}
              <ArrowRight size={16} />
            </button>
            {!isAuthenticated && (
              <button
                type="button"
                onClick={() => setLocation("/register")}
                className="tx-btn-secondary w-full min-h-[48px] px-5 text-sm font-medium flex items-center justify-center"
              >
                Create Research Account
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Footer Note */}
      <p className="text-center font-mono text-[10px] text-zinc-500">
        TargetX Research Workspace · Live Cloud Backend
      </p>
    </div>
  );
}
