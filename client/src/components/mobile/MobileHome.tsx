import { useMemo } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { useProject } from "@/contexts/ProjectContext";
import { formatProjectRunId } from "@/lib/executionStudioHelpers";
import { trpc } from "@/lib/trpc";
import { Badge } from "@/components/ui/badge";
import MobileBottomNav from "./MobileBottomNav";
import {
  ArrowRight,
  ArrowSquareOut,
  ChartBar,
  Dna,
  Eye,
  FileText,
  SignOut,
} from "@phosphor-icons/react";

/**
 * APK-only Home Hub rendered at "/home" when isNativeApk() is true.
 * Preserves exact TargetX colors, surfaces, auth state, and latest record quick access.
 */
export default function MobileHome() {
  const { user, logout } = useAuth();
  const { activeProjectId, setActiveProjectId } = useProject();
  const [, setLocation] = useLocation();

  const projectsListQuery = trpc.projects.list.useQuery(
    { limit: 5, offset: 0 },
    { retry: 1 }
  );

  const recentProjects = projectsListQuery.data?.projects || [];

  const latestProject = useMemo(() => {
    if (recentProjects.length > 0) {
      return recentProjects[0];
    }
    return null;
  }, [recentProjects]);

  const fallbackActiveQuery = trpc.projects.get.useQuery(
    { projectId: activeProjectId },
    { enabled: !latestProject && activeProjectId > 0, retry: 1 }
  );

  const featuredRecord = latestProject ?? fallbackActiveQuery.data ?? null;
  const featuredRunId = useMemo(
    () => formatProjectRunId(featuredRecord as any, featuredRecord?.id),
    [featuredRecord]
  );

  const openRecord = (projectId: number, destination: "results" | "execution") => {
    setActiveProjectId(projectId);
    setLocation(
      destination === "results"
        ? `/results?projectId=${projectId}`
        : `/pipeline/execution?projectId=${projectId}`
    );
  };

  return (
    <div className="apk-shell min-h-[100dvh] circuit-bg flex flex-col pb-24">
      {/* Top Safe-Area Bar */}
      <header className="sticky top-0 z-30 border-b border-zinc-200/80 bg-white/90 backdrop-blur-md apk-safe-top">
        <div className="flex h-14 items-center justify-between px-4">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-zinc-950 flex items-center justify-center text-white shadow-2xs">
              <Dna size={18} weight="regular" className="text-[#0F766E]" />
            </div>
            <div>
              <span className="font-sans font-semibold text-zinc-950 text-sm tracking-tight block leading-tight">
                TargetX
              </span>
              <span className="text-[10px] text-zinc-500 block leading-tight font-sans">
                {user?.name ? `Signed in as ${user.name}` : "Research Hub"}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => logout().then(() => setLocation("/"))}
            className="min-h-[44px] px-3 rounded-xl border border-zinc-200 bg-white text-xs font-medium text-zinc-700 hover:bg-zinc-50 flex items-center gap-1.5 shadow-2xs"
          >
            <SignOut size={15} />
            Sign Out
          </button>
        </div>
      </header>

      <main className="flex-1 px-4 pt-5 space-y-5">
        {/* Primary Hub Action Card */}
        <section className="tx-card p-5">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-zinc-50 border border-zinc-200/80 mb-3.5">
            <span className="w-1.5 h-1.5 rounded-full bg-[#0F766E] status-pulse-teal" />
            <span className="text-[11px] font-sans font-medium text-zinc-700">
              TargetX v1.0 — Research Platform
            </span>
          </div>

          <h1 className="font-sans text-2xl font-semibold tracking-tight leading-[1.12] text-zinc-950 mb-2.5">
            Guide RNA design, verified against the genome.
          </h1>

          <p className="font-sans text-xs text-zinc-600 leading-relaxed mb-5">
            Configure a biological objective, gene symbol, or raw DNA sequence to execute the
            8-stage CRISPR workflow and rank guides with empirical feature attribution.
          </p>

          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => setLocation("/pipeline")}
              className="tx-btn-primary w-full min-h-[48px] px-5 text-sm font-medium flex items-center justify-center gap-2 shadow-sm"
            >
              Launch Pipeline
              <ArrowRight size={16} weight="regular" />
            </button>

            <button
              type="button"
              onClick={() => setLocation("/dashboard")}
              className="tx-btn-secondary w-full min-h-[48px] px-5 text-sm font-medium flex items-center justify-center gap-2 shadow-2xs"
            >
              <ChartBar size={16} weight="regular" className="text-[#0F766E]" />
              View Dashboard
            </button>
          </div>
        </section>

        {/* Quick Access to Latest Record */}
        <section className="tx-card p-5">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <FileText size={16} className="text-[#0F766E]" />
              <h2 className="font-sans text-xs font-semibold uppercase tracking-wider text-zinc-500">
                Latest Analysis Record
              </h2>
            </div>
            {featuredRecord && (
              <Badge
                variant="outline"
                className="font-mono text-[10px] uppercase bg-teal-50/70 border-teal-200 text-[#0F766E]"
              >
                {featuredRecord.status}
              </Badge>
            )}
          </div>

          {projectsListQuery.isLoading ? (
            <div className="p-4 rounded-2xl bg-zinc-50 border border-zinc-200/70 text-xs font-sans text-zinc-500">
              Loading latest persisted project...
            </div>
          ) : featuredRecord ? (
            <div className="space-y-3.5">
              <div className="p-3.5 rounded-2xl bg-zinc-50 border border-zinc-200/70">
                <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
                  <Badge
                    variant="outline"
                    className="font-mono text-[10px] bg-white border-zinc-200 text-zinc-700"
                  >
                    Project #{featuredRecord.id}
                  </Badge>
                  {featuredRunId && (
                    <Badge
                      variant="outline"
                      className="font-mono text-[10px] bg-white border-zinc-200 text-zinc-600"
                    >
                      {featuredRunId}
                    </Badge>
                  )}
                </div>
                <div className="font-sans text-sm font-semibold text-zinc-950 leading-snug">
                  {featuredRecord.name}
                </div>
                <div className="font-sans text-xs text-zinc-600 mt-1">
                  {featuredRecord.targetGene ? `Gene: ${featuredRecord.targetGene} · ` : ""}
                  {featuredRecord.organism} ({featuredRecord.genome})
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => openRecord(featuredRecord.id, "results")}
                  className="tx-btn-primary min-h-[44px] px-3 text-xs font-medium flex items-center justify-center gap-1.5"
                >
                  <ArrowSquareOut size={15} />
                  Open Results
                </button>
                <button
                  type="button"
                  onClick={() => openRecord(featuredRecord.id, "execution")}
                  className="tx-btn-secondary min-h-[44px] px-3 text-xs font-medium flex items-center justify-center gap-1.5"
                >
                  <Eye size={15} />
                  8-Stage Trace
                </button>
              </div>

              {recentProjects.length > 1 && (
                <div className="pt-2 border-t border-zinc-200/70">
                  <span className="font-sans text-[11px] font-medium text-zinc-500 block mb-2">
                    Recent Runs
                  </span>
                  <div className="space-y-1.5">
                    {recentProjects.slice(1, 4).map((proj) => (
                      <button
                        key={proj.id}
                        type="button"
                        onClick={() =>
                          openRecord(
                            proj.id,
                            proj.status === "complete" ? "results" : "execution"
                          )
                        }
                        className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-zinc-200/80 bg-white hover:border-[#0F766E]/60 flex items-center justify-between gap-2 text-left transition-colors"
                      >
                        <div className="min-w-0">
                          <span className="font-sans text-xs font-medium text-zinc-900 block truncate">
                            #{proj.id} · {proj.name}
                          </span>
                          <span className="font-mono text-[10px] text-zinc-500 block">
                            {proj.organism} ({proj.genome})
                          </span>
                        </div>
                        <span className="font-mono text-[10px] uppercase text-[#0F766E] shrink-0">
                          {proj.status}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="p-4 rounded-2xl bg-zinc-50 border border-zinc-200/70 text-xs font-sans text-zinc-600">
              No runs recorded yet. Tap <strong>Launch Pipeline</strong> above to start your first
              CRISPR guide RNA analysis.
            </div>
          )}
        </section>

        {/* Scientific Benchmarks Strip */}
        <section className="tx-card p-5">
          <span className="font-sans text-[11px] font-semibold uppercase tracking-wider text-zinc-500 block mb-3">
            Validated Model Specifications
          </span>
          <div className="grid grid-cols-2 gap-3">
            <div className="p-3 rounded-2xl bg-zinc-50 border border-zinc-200/70">
              <span className="font-mono text-xl font-semibold text-zinc-950 block">3</span>
              <span className="font-sans text-[11px] text-zinc-600 leading-tight block mt-0.5">
                Tree Models (50% LGB · 35% GBR · 15% RF)
              </span>
            </div>
            <div className="p-3 rounded-2xl bg-zinc-50 border border-zinc-200/70">
              <span className="font-mono text-xl font-semibold text-[#0F766E] block">0.76</span>
              <span className="font-sans text-[11px] text-zinc-600 leading-tight block mt-0.5">
                Unseen-Gene Pearson r (LOGO)
              </span>
            </div>
            <div className="p-3 rounded-2xl bg-zinc-50 border border-zinc-200/70">
              <span className="font-mono text-xl font-semibold text-zinc-950 block">12,784</span>
              <span className="font-sans text-[11px] text-zinc-600 leading-tight block mt-0.5">
                Kim 2019 Guides (DeepSpCas9 v2)
              </span>
            </div>
            <div className="p-3 rounded-2xl bg-zinc-50 border border-zinc-200/70">
              <span className="font-mono text-xl font-semibold text-zinc-950 block">30</span>
              <span className="font-sans text-[11px] text-zinc-600 leading-tight block mt-0.5">
                Biophysical Determinants
              </span>
            </div>
          </div>
        </section>
      </main>

      <MobileBottomNav />
    </div>
  );
}
