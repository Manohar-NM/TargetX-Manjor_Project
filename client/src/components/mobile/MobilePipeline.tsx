import {
  SUPPORTED_ORGANISMS,
  type PipelineOverviewState,
} from "@/hooks/usePipelineOverviewState";
import { STAGE_STUDIO_SPECS } from "@/lib/executionStudioHelpers";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import {
  ArrowLeft,
  ArrowSquareOut,
  Brain,
  ChartBar,
  CircleNotch,
  Dna,
  Eye,
  FileText,
  Flask,
  Play,
  ShieldCheck,
  Sparkle,
  Target,
  WarningCircle,
} from "@phosphor-icons/react";

const stageIcons = [Brain, Dna, Target, Flask, ChartBar, ShieldCheck, Sparkle, FileText];

/**
 * APK-only Pipeline Configuration view rendered on "/pipeline" when isNativeApk() is true.
 * Directly reuses all state, organism detection, validation, and launch mutations from Pipeline.tsx.
 */
export default function MobilePipeline({
  goal,
  setGoal,
  customSequence,
  setCustomSequence,
  inputMode,
  setInputMode,
  overrideOrganismId,
  setOverrideOrganismId,
  organismCategory,
  setOrganismCategory,
  launchError,
  isLaunching,
  isLaunchPending,
  activeOrganism,
  activeProject,
  activeRunId,
  handleLaunchPipeline,
  navigate,
}: PipelineOverviewState) {
  const handleBack = () => {
    if (typeof window !== "undefined" && window.history.length > 1) {
      window.history.back();
    } else {
      navigate("/home");
    }
  };

  const cleanSequenceLength = customSequence.replace(/^>.*$/gm, "").replace(/\s+/g, "").length;

  return (
    <div className="apk-shell min-h-[100dvh] circuit-bg flex flex-col pb-24">
      {/* Sticky Top Bar with Back Button */}
      <header className="sticky top-0 z-30 border-b border-zinc-200/80 bg-white/95 backdrop-blur-md apk-safe-top">
        <div className="flex h-14 items-center justify-between gap-2 px-3">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={handleBack}
              aria-label="Go back"
              className="min-h-[44px] min-w-[44px] rounded-xl border border-zinc-200/80 bg-white text-zinc-800 flex items-center justify-center shrink-0 hover:bg-zinc-50"
            >
              <ArrowLeft size={18} />
            </button>
            <div className="min-w-0">
              <h1 className="font-sans text-sm font-semibold text-zinc-950 truncate leading-tight">
                Pipeline Setup
              </h1>
              <span className="font-sans text-[11px] text-zinc-500 block truncate leading-tight">
                Target &amp; Specimen Configuration
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white border border-zinc-200/80 shadow-2xs shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-[#0F766E] status-pulse-teal" />
            <span className="font-mono text-[11px] font-medium text-zinc-700">
              {isLaunching ? "Launching" : "Overview"}
            </span>
          </div>
        </div>
      </header>

      <main className="flex-1 px-4 pt-4 space-y-4">
        {/* Active Session Continuity Card */}
        {activeProject && (
          <section className="tx-card p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-sans text-[11px] font-semibold uppercase tracking-wider text-zinc-500 mr-1">
                Active Run
              </span>
              <Badge
                variant="outline"
                className="font-mono text-[10px] bg-zinc-50 border-zinc-200 text-zinc-700"
              >
                Project #{activeProject.id}
              </Badge>
              {activeRunId && (
                <Badge
                  variant="outline"
                  className="font-mono text-[10px] bg-teal-50/70 border-teal-200 text-[#0F766E]"
                >
                  {activeRunId}
                </Badge>
              )}
              <Badge
                variant="outline"
                className="font-mono text-[10px] uppercase bg-zinc-50 border-zinc-200 text-zinc-700"
              >
                {activeProject.status}
              </Badge>
            </div>

            <p className="font-sans text-xs text-zinc-700 leading-snug">
              <strong className="text-zinc-950">{activeProject.name}</strong> ·{" "}
              {activeProject.organism} ({activeProject.genome})
            </p>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => navigate(`/pipeline/execution?projectId=${activeProject.id}`)}
                className="tx-btn-secondary min-h-[44px] px-3 text-xs font-medium flex items-center justify-center gap-1.5"
              >
                <Eye size={14} />
                Execution
              </button>
              {activeProject.status === "complete" && (
                <button
                  type="button"
                  onClick={() => navigate(`/results?projectId=${activeProject.id}`)}
                  className="tx-btn-secondary min-h-[44px] px-3 text-xs font-medium flex items-center justify-center gap-1.5"
                >
                  <ArrowSquareOut size={14} />
                  Results
                </button>
              )}
            </div>
          </section>
        )}

        {/* Inline Launch Error */}
        {launchError && (
          <div className="tx-card p-4 border-rose-200 bg-rose-50/70 flex items-start gap-2.5">
            <WarningCircle size={18} weight="fill" className="text-rose-600 shrink-0 mt-0.5" />
            <div>
              <span className="font-sans text-xs font-semibold text-rose-950 block">
                Unable to Launch Pipeline
              </span>
              <span className="font-sans text-xs text-rose-800 mt-0.5 block">{launchError}</span>
            </div>
          </div>
        )}

        {/* Biological Target Specification & DNA Editor */}
        <section className="tx-card p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Brain size={18} className="text-[#0F766E] shrink-0" />
            <div>
              <h2 className="font-sans text-sm font-semibold text-zinc-950">
                Biological Target Specification
              </h2>
              <p className="font-sans text-[11px] text-zinc-500">
                Choose Natural Language, Gene Symbol, or DNA Sequence
              </p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-zinc-100 border border-zinc-200/70">
            {(
              [
                { id: "nlp", label: "NLP Goal" },
                { id: "gene", label: "Gene ID" },
                { id: "sequence", label: "DNA Seq" },
              ] as const
            ).map((mode) => (
              <button
                key={mode.id}
                type="button"
                disabled={isLaunching}
                onClick={() => setInputMode(mode.id)}
                className={`min-h-[44px] px-2 text-xs font-sans font-medium rounded-lg transition-all ${
                  inputMode === mode.id
                    ? "bg-white text-zinc-950 font-semibold shadow-2xs border border-zinc-200/80"
                    : "text-zinc-600 hover:text-zinc-950"
                }`}
              >
                {mode.label}
              </button>
            ))}
          </div>

          {inputMode === "nlp" && (
            <div className="space-y-2">
              <label
                htmlFor="mobile-goal-textarea"
                className="font-sans text-xs font-semibold text-zinc-900 block"
              >
                Natural Language Research Objective
              </label>
              <Textarea
                id="mobile-goal-textarea"
                disabled={isLaunching}
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
                placeholder="Describe your editing intent (e.g., target OsDREB1A in Oryza sativa)..."
                className="bg-white border-zinc-200/80 rounded-xl text-zinc-900 font-sans text-sm focus-visible:ring-2 focus-visible:ring-[#0F766E] min-h-[112px] shadow-2xs"
              />
              <span className="font-sans text-[11px] text-zinc-500 block">
                NLP parser extracts organism, gene symbol, and editing intent automatically.
              </span>
            </div>
          )}

          {inputMode === "gene" && (
            <div className="space-y-2">
              <label
                htmlFor="mobile-gene-input"
                className="font-sans text-xs font-semibold text-zinc-900 block"
              >
                Gene Symbol or Transcript ID
              </label>
              <Input
                id="mobile-gene-input"
                disabled={isLaunching}
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
                placeholder="e.g., OsbZIP23, OsDREB1A, TP53, BRCA1"
                className="min-h-[44px] bg-white border-zinc-200/80 rounded-xl text-zinc-900 font-sans text-sm focus-visible:ring-2 focus-visible:ring-[#0F766E] shadow-2xs"
              />
              <span className="font-sans text-[11px] text-zinc-500 block">
                Matches curated rice IRGSP-1.0 exon references and mammalian reference loci.
              </span>
            </div>
          )}

          {inputMode === "sequence" && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="mobile-sequence-textarea"
                  className="font-sans text-xs font-semibold text-zinc-900"
                >
                  DNA Sequence Editor (FASTA or Raw)
                </label>
                <span className="font-mono text-[10px] text-[#0F766E] bg-teal-50 px-2 py-0.5 rounded border border-teal-200/60">
                  {cleanSequenceLength} bp
                </span>
              </div>
              <Textarea
                id="mobile-sequence-textarea"
                disabled={isLaunching}
                value={customSequence}
                onChange={(e) => setCustomSequence(e.target.value)}
                placeholder="Paste 5' to 3' nucleotide sequence (canonical A, C, G, T only)..."
                className="bg-white border-zinc-200/80 rounded-xl text-zinc-900 font-mono text-xs focus-visible:ring-2 focus-visible:ring-[#0F766E] min-h-[140px] uppercase shadow-2xs"
              />
              <span className="font-sans text-[11px] text-zinc-500 block">
                Supports canonical nucleotides. SpCas9 PAM sites (5'-NGG-3') scanned on both strands.
              </span>
            </div>
          )}

          {/* Selected Configuration Strip */}
          <div className="pt-3 border-t border-zinc-200/60 flex flex-wrap items-center gap-2 text-xs font-sans text-zinc-600">
            <span className="px-2.5 py-1 rounded-lg bg-zinc-50 border border-zinc-200/70">
              PAM: <strong className="text-zinc-950 font-mono">NGG</strong>
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-teal-50/60 border border-teal-200/70 text-[#0F766E] font-medium">
              {activeOrganism.name} ({activeOrganism.genome}) ·{" "}
              {overrideOrganismId ? "Manual" : "Auto"}
            </span>
          </div>
        </section>

        {/* Specimen / Organism Picker */}
        <section className="tx-card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <span className="font-sans text-xs font-semibold uppercase tracking-wider text-zinc-500">
              Specimen &amp; Reference Assembly
            </span>
            {overrideOrganismId && (
              <button
                type="button"
                onClick={() => setOverrideOrganismId(null)}
                className="min-h-[44px] px-2 text-xs font-sans font-medium text-[#0F766E] hover:underline"
              >
                Reset Auto
              </button>
            )}
          </div>

          <div className="flex gap-1.5 overflow-x-auto pb-1">
            {["All", "Biomedical", "Crop / AgBiotech", "Preclinical Model", "Biomanufacturing"].map(
              (cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setOrganismCategory(cat)}
                  className={`min-h-[44px] px-3 text-xs font-sans rounded-xl whitespace-nowrap transition-colors ${
                    organismCategory === cat
                      ? "bg-zinc-900 text-white font-medium"
                      : "text-zinc-700 bg-zinc-100 hover:text-zinc-950"
                  }`}
                >
                  {cat}
                </button>
              )
            )}
          </div>

          <div className="grid grid-cols-2 gap-2 max-h-[240px] overflow-y-auto pr-0.5">
            {SUPPORTED_ORGANISMS.filter(
              (org) => organismCategory === "All" || org.category === organismCategory
            ).map((org) => {
              const isSelected = activeOrganism.id === org.id;
              return (
                <button
                  key={org.id}
                  type="button"
                  onClick={() => setOverrideOrganismId(org.id)}
                  className={`min-h-[52px] p-2.5 rounded-xl border text-left transition-all ${
                    isSelected
                      ? "bg-teal-50/80 border-[#0F766E] text-[#0F766E] font-medium"
                      : "bg-zinc-50 border-zinc-200/70 text-zinc-700 hover:border-zinc-300"
                  }`}
                >
                  <div className="truncate font-semibold text-xs">{org.name}</div>
                  <div className="text-[10px] text-zinc-500 font-mono mt-0.5">{org.genome}</div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Compact 8-Stage Reference */}
        <section className="tx-card p-5 space-y-2.5">
          <span className="font-sans text-xs font-semibold uppercase tracking-wider text-zinc-500 block">
            8-Stage Execution Flow
          </span>
          <div className="grid grid-cols-2 gap-2 text-xs font-sans">
            {STAGE_STUDIO_SPECS.map((spec, idx) => {
              const Icon = stageIcons[idx] || Brain;
              return (
                <div
                  key={spec.key}
                  className="flex items-center gap-2 p-2 rounded-xl bg-zinc-50 border border-zinc-200/70 text-zinc-700"
                >
                  <Icon size={15} className="text-[#0F766E] shrink-0" />
                  <span className="truncate font-medium">
                    0{idx + 1}. {spec.shortLabel}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      </main>

      {/* Pinned Launch Bottom Action Bar */}
      <div className="fixed bottom-0 inset-x-0 z-40 border-t border-zinc-200/80 bg-white/95 backdrop-blur-md px-4 pt-2.5 apk-safe-bottom">
        <button
          type="button"
          onClick={handleLaunchPipeline}
          disabled={isLaunchPending}
          className="tx-btn-primary w-full min-h-[48px] px-5 text-sm font-medium flex items-center justify-center gap-2 shadow-sm disabled:opacity-70 disabled:cursor-not-allowed"
        >
          {isLaunching ? (
            <>
              <CircleNotch size={17} className="animate-spin text-white" />
              Initiating 8-Stage Run...
            </>
          ) : (
            <>
              <Play size={16} weight="fill" className="text-white" />
              Launch Pipeline ({activeOrganism.genome})
            </>
          )}
        </button>
      </div>
    </div>
  );
}
