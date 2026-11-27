import { useState, type KeyboardEvent } from "react";
import { Link } from "wouter";
import {
  ArrowLeft,
  ArrowRight,
  Brain,
  ChartBar,
  Dna,
  FileText,
  Flask,
  ShieldCheck,
  Sparkle,
  Target,
} from "@phosphor-icons/react";

interface StageSpec {
  id: string;
  number: string;
  title: string;
  shortTitle: string;
  phase: string;
  icon: typeof Brain;
  summary: string;
  inputLabel: string;
  outputLabel: string;
  dnaFocus: "intent" | "locus" | "pam" | "spacer" | "ensemble" | "offtarget" | "attribution" | "report";
  trackBadge: string;
  metrics: Array<{ label: string; value: string; accent?: "teal" | "amber" | "neutral" }>;
}

const SPACER_20 = "ATGGAGGAGCCGCAGTCAGA".split("");
const PAM_3 = "AGG".split("");
const FLANK_5 = "CCAT".split("");
const FLANK_3 = "TCT".split("");

const STAGES: StageSpec[] = [
  {
    id: "ai-goal-parsing",
    number: "01",
    title: "AI Goal Parsing",
    shortTitle: "AI Goal Parsing",
    phase: "Input Resolution",
    icon: Brain,
    summary:
      "Parses natural-language research objectives, gene symbols, or raw DNA/FASTA strings to resolve target organism, genome assembly, and editing intent.",
    inputLabel: "NLP goal / Gene symbol / Raw FASTA",
    outputLabel: "Sanitized target intent & organism assembly",
    dnaFocus: "intent",
    trackBadge: "Mode: NLP / Gene / Sequence · Canonical A, C, G, T validation",
    metrics: [
      { label: "Supported Modes", value: "NLP · Gene · FASTA" },
      { label: "Default PAM", value: "SpCas9 (5'-NGG-3')", accent: "teal" },
      { label: "Ambiguous IUPAC", value: "Rejected strictly" },
    ],
  },
  {
    id: "gene-identification",
    number: "02",
    title: "Gene Identification",
    shortTitle: "Gene Identification",
    phase: "Locus Mapping",
    icon: Dna,
    summary:
      "Resolves supported reference genes (such as TP53, EGFR, BRCA1, OsDREB1A) or maps user-supplied sequences to deterministic 1-based sequence coordinates.",
    inputLabel: "Validated target symbol or DNA string",
    outputLabel: "1-based locus coordinates & reference exon",
    dnaFocus: "locus",
    trackBadge: "TP53 · chr17:7,668,402–7,687,550 · 1-based coordinates",
    metrics: [
      { label: "Coordinate System", value: "1-based inclusive" },
      { label: "Reference Locus", value: "chr17 (TP53)" },
      { label: "Sequence Length", value: "252 bp exon window" },
    ],
  },
  {
    id: "pam-scanning",
    number: "03",
    title: "PAM Scanning",
    shortTitle: "PAM Scanning",
    phase: "Motif Detection",
    icon: Target,
    summary:
      "Scans both forward (+) and reverse-complement (−) DNA strands for canonical SpCas9 5'-NGG-3' PAM sites without fabricating or inflating candidate counts.",
    inputLabel: "Sanitized double-stranded DNA",
    outputLabel: "Indexed + and − strand NGG PAM coordinates",
    dnaFocus: "pam",
    trackBadge: "Detected Motif: 5'-AGG-3' (NGG) · Forward (+) & Reverse (−) strands",
    metrics: [
      { label: "Canonical PAM", value: "5'-NGG-3' (SpCas9)", accent: "teal" },
      { label: "Strand Coverage", value: "Dual (+ / −)" },
      { label: "Zero-PAM Behavior", value: "Reports 0 honestly" },
    ],
  },
  {
    id: "grna-generation",
    number: "04",
    title: "gRNA Generation",
    shortTitle: "gRNA Generation",
    phase: "Spacer Extraction",
    icon: Flask,
    summary:
      "Extracts 20-nt protospacer guides immediately 5' of each NGG PAM along with 30-mer flanking context, evaluating GC balance, homopolymer runs, and self-complementarity.",
    inputLabel: "PAM site coordinates",
    outputLabel: "20-nt spacers + 30-mer context windows",
    dnaFocus: "spacer",
    trackBadge: "20-nt Protospacer Extracted · GC: 60% · Homopolymer Max: 2 nt",
    metrics: [
      { label: "Spacer Length", value: "20 nt (5' → 3')" },
      { label: "Context Window", value: "30-mer (4 + 20 + 3 + 3)", accent: "teal" },
      { label: "Quality Filters", value: "GC · Poly-T · Loops" },
    ],
  },
  {
    id: "efficiency-scoring",
    number: "05",
    title: "Efficiency Scoring",
    shortTitle: "Efficiency Scoring",
    phase: "Tree Ensemble",
    icon: ChartBar,
    summary:
      "Computes on-target cleavage efficiency surrogates (0–1) using a weighted multi-model tree ensemble trained on Doench et al. (2016) Azimuth Rule Set 2.",
    inputLabel: "30-mer sequence + 30 biophysical features",
    outputLabel: "Weighted ensemble score (0.00–1.00)",
    dnaFocus: "ensemble",
    trackBadge: "Ensemble Weights: 50% LightGBM · 35% GBR · 15% Random Forest",
    metrics: [
      { label: "Ensemble Composition", value: "50% LGBM · 35% GBR · 15% RF", accent: "teal" },
      { label: "Training Benchmark", value: "Azimuth Rule Set 2" },
      { label: "Missing 30-mer", value: "Returns NULL (no fallback)" },
    ],
  },
  {
    id: "off-target-profiling",
    number: "06",
    title: "Off-Target Profiling",
    shortTitle: "Off-Target Profiling",
    phase: "Genomic Safety",
    icon: ShieldCheck,
    summary:
      "Implements deterministic CFD and MIT specificity scoring for aligned guide-target pairs. When whole-genome alignment indexing is absent, custom sequences remain UNASSESSED.",
    inputLabel: "20-nt guide + optional target alignments",
    outputLabel: "CFD / MIT score or explicit UNASSESSED flag",
    dnaFocus: "offtarget",
    trackBadge: "Alignment: Reference Dependent · Custom Inputs: UNASSESSED",
    metrics: [
      { label: "Scoring Rules", value: "CFD & MIT Specificity" },
      { label: "No Genome Index", value: "UNASSESSED", accent: "amber" },
      { label: "Synthetic Claims", value: "Zero fabricated sites" },
    ],
  },
  {
    id: "feature-attribution",
    number: "07",
    title: "Feature Attribution",
    shortTitle: "Feature Attribution",
    phase: "Interpretability",
    icon: Sparkle,
    summary:
      "Breaks down sequence determinants behind each candidate's rank—including GC content balance, position-specific nucleotides, dinucleotide stability, and homopolymer penalties.",
    inputLabel: "Candidate feature vector (30 determinants)",
    outputLabel: "Per-feature directional attribution profile",
    dnaFocus: "attribution",
    trackBadge: "Rule Set 2 Drivers: GC Balance (40–60%) · Pos-20 Nucleotide · Poly-T",
    metrics: [
      { label: "GC Balance Driver", value: "gc_content (40–60%)", accent: "teal" },
      { label: "Position Signal", value: "PAM-proximal nucleotide" },
      { label: "Penalty Checks", value: "Homopolymer & Poly-T" },
    ],
  },
  {
    id: "report-synthesis",
    number: "08",
    title: "Report Synthesis",
    shortTitle: "Report Synthesis",
    phase: "Publication Export",
    icon: FileText,
    summary:
      "Persists ranked candidates, model sub-scores, and explicit off-target disclosures into a structured research summary exportable as a PDF protocol report.",
    inputLabel: "Ranked candidates + stage audit trail",
    outputLabel: "Downloadable jsPDF research report",
    dnaFocus: "report",
    trackBadge: "Output: Ranked Candidate Table · Ensemble Sub-Scores · PDF Report",
    metrics: [
      { label: "Export Format", value: "PDF (jsPDF) + JSON", accent: "teal" },
      { label: "Included Data", value: "Ranks · Scores · Disclosures" },
      { label: "Project Persistence", value: "Saved to Dashboard" },
    ],
  },
];

export default function DnaStageExplorer() {
  const [activeIndex, setActiveIndex] = useState(2); // Start on Stage 03 (PAM Scanning) or 00
  const activeStage = STAGES[activeIndex];
  const ActiveIcon = activeStage.icon;
  const progressPercent = ((activeIndex + 1) / STAGES.length) * 100;

  const handleTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (e.key === "ArrowRight") {
      e.preventDefault();
      setActiveIndex((idx + 1) % STAGES.length);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      setActiveIndex((idx - 1 + STAGES.length) % STAGES.length);
    } else if (e.key === "Home") {
      e.preventDefault();
      setActiveIndex(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setActiveIndex(STAGES.length - 1);
    }
  };

  return (
    <section className="w-full min-w-0 py-16 md:py-20" aria-labelledby="dna-explorer-heading">
      {/* Section Heading */}
      <div className="mb-8 flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div>
          <div className="mb-2 flex items-center gap-2">
            <span className="h-1.5 w-1.5 rounded-full bg-[#0F766E]" />
            <span className="font-sans text-xs font-semibold uppercase tracking-wider text-zinc-500">
              Interactive Pipeline Instrument · Stages 01–08
            </span>
          </div>
          <h2
            id="dna-explorer-heading"
            className="font-sans text-2xl font-semibold tracking-tight text-zinc-950 md:text-3xl"
          >
            From DNA sequence to ranked guide candidates.
          </h2>
          <p className="mt-1.5 max-w-2xl font-sans text-sm text-zinc-600 md:text-base">
            Explore the eight computational stages behind reproducible SpCas9 guide RNA design.
          </p>
        </div>

        <div className="flex items-center gap-2 font-mono text-xs text-zinc-500">
          <span>Active Stage:</span>
          <span className="rounded border border-zinc-200 bg-white px-2 py-0.5 font-semibold text-zinc-950">
            {activeStage.number} / 08
          </span>
        </div>
      </div>

      {/* Main Instrument Frame */}
      <div className="w-full min-w-0 overflow-hidden rounded-xl border border-zinc-200/90 bg-white shadow-xs">
        {/* Horizontal Stage Navigation + Connecting Progress Track */}
        <div className="relative border-b border-zinc-200/80 bg-zinc-50/70">
          {/* Subtle connecting baseline */}
          <div className="h-0.5 w-full bg-zinc-200/70">
            <div
              className="h-full bg-[#0F766E] transition-all duration-300 ease-out"
              style={{ width: `${progressPercent}%` }}
            />
          </div>

          <div
            role="tablist"
            aria-label="Eight-stage CRISPR pipeline"
            className="flex w-full min-w-0 items-stretch overflow-x-auto divide-x divide-zinc-200/60"
          >
            {STAGES.map((stage, idx) => {
              const isActive = idx === activeIndex;
              const isCompleted = idx < activeIndex;
              return (
                <button
                  key={stage.id}
                  id={`stage-tab-${stage.id}`}
                  role="tab"
                  type="button"
                  aria-selected={isActive}
                  aria-controls={`stage-panel-${stage.id}`}
                  tabIndex={isActive ? 0 : -1}
                  onClick={() => setActiveIndex(idx)}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                  className={`group relative flex min-w-[132px] lg:min-w-0 lg:flex-1 shrink-0 lg:shrink flex-col items-start px-3 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#0F766E] ${
                    isActive
                      ? "bg-white text-zinc-950"
                      : "text-zinc-600 hover:bg-white/70 hover:text-zinc-900"
                  }`}
                >
                  <div className="mb-1 flex w-full items-center justify-between">
                    <span
                      className={`font-mono text-[11px] font-semibold ${
                        isActive
                          ? "text-[#0F766E]"
                          : isCompleted
                            ? "text-zinc-700"
                            : "text-zinc-400"
                      }`}
                    >
                      {stage.number}
                    </span>
                    <span
                      className={`h-1.5 w-1.5 rounded-full transition-colors ${
                        isActive
                          ? "bg-[#0F766E]"
                          : isCompleted
                            ? "bg-[#0F766E]/40"
                            : "bg-zinc-300"
                      }`}
                    />
                  </div>
                  <span className="truncate font-sans text-xs font-semibold tracking-tight">
                    {stage.shortTitle}
                  </span>
                  {isActive && (
                    <span className="absolute inset-x-0 bottom-0 h-0.5 bg-[#0F766E]" />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Central Interactive DNA Sequence Visualization */}
        <div className="border-b border-zinc-200/80 bg-zinc-50/40 px-5 py-6 md:px-8">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-mono text-[11px] font-medium text-zinc-500">
              <span className="uppercase tracking-wider text-zinc-700">
                30-mer Sequence Window (5&apos; → 3&apos;)
              </span>
              <span>·</span>
              <span>TP53 Reference Exon</span>
            </div>
            <span className="max-w-full break-words rounded border border-zinc-200/80 bg-white px-2.5 py-0.5 font-mono text-[11px] text-zinc-700">
              {activeStage.trackBadge}
            </span>
          </div>

          {/* Nucleotide Track */}
          <div className="w-full max-w-full min-w-0 overflow-x-auto pb-1">
            <div className="inline-flex min-w-max items-center gap-1 rounded-lg border border-zinc-200/80 bg-white p-2.5">
              <span className="pr-1 font-mono text-[11px] font-semibold text-zinc-400">5&apos;</span>

              {/* 5' Flanking (4 nt) */}
              <div
                className={`flex items-center gap-0.5 rounded px-1 py-1 transition-all duration-200 ${
                  activeStage.dnaFocus === "ensemble"
                    ? "bg-zinc-100 ring-1 ring-zinc-300"
                    : "opacity-65"
                }`}
                title="5' flanking context (4 nt)"
              >
                {FLANK_5.map((base, i) => (
                  <span
                    key={`f5-${i}`}
                    className="flex h-6 w-5 xl:h-7 xl:w-6 items-center justify-center rounded bg-zinc-100 font-mono text-[11px] xl:text-xs text-zinc-600"
                  >
                    {base}
                  </span>
                ))}
              </div>

              {/* 20-nt Spacer */}
              <div
                className={`flex items-center gap-0.5 rounded px-1 py-1 transition-all duration-200 ${
                  activeStage.dnaFocus === "spacer" ||
                  activeStage.dnaFocus === "ensemble" ||
                  activeStage.dnaFocus === "attribution"
                    ? "bg-zinc-100/90 ring-1 ring-zinc-300"
                    : "bg-zinc-50"
                }`}
                title="20-nt Protospacer"
              >
                {SPACER_20.map((base, i) => {
                  const isPos20 = i === 19;
                  const isSeed = i >= 12;
                  const highlightAttribution =
                    activeStage.dnaFocus === "attribution" && isPos20;
                  const highlightSeed =
                    activeStage.dnaFocus === "offtarget" && isSeed;

                  return (
                    <span
                      key={`sp-${i}`}
                      className={`flex h-6 w-5 xl:h-7 xl:w-6 items-center justify-center rounded border font-mono text-[11px] xl:text-xs font-medium transition-all duration-200 ${
                        highlightAttribution
                          ? "border-[#0F766E] bg-[#f0fdfa] font-bold text-[#0F766E] ring-1 ring-[#0F766E]/30"
                          : highlightSeed
                            ? "border-amber-300 bg-amber-50 text-amber-900"
                            : "border-zinc-200/80 bg-white text-zinc-900"
                      }`}
                    >
                      {base}
                    </span>
                  );
                })}
              </div>

              {/* 3-nt PAM (highlighted in teal) */}
              <div
                className={`flex items-center gap-0.5 rounded px-1 py-1 transition-all duration-200 ${
                  activeStage.dnaFocus === "pam"
                    ? "bg-[#f0fdfa] ring-2 ring-[#0F766E]"
                    : "bg-[#f0fdfa] ring-1 ring-[#0F766E]/35"
                }`}
                title="Canonical SpCas9 PAM (NGG)"
              >
                {PAM_3.map((base, i) => (
                  <span
                    key={`pam-${i}`}
                    className="flex h-6 w-5 xl:h-7 xl:w-6 items-center justify-center rounded border border-[#0F766E]/30 bg-white font-mono text-[11px] xl:text-xs font-bold text-[#0F766E]"
                  >
                    {base}
                  </span>
                ))}
              </div>

              {/* 3' Flanking (3 nt) */}
              <div
                className={`flex items-center gap-0.5 rounded px-1 py-1 transition-all duration-200 ${
                  activeStage.dnaFocus === "ensemble"
                    ? "bg-zinc-100 ring-1 ring-zinc-300"
                    : "opacity-65"
                }`}
                title="3' flanking context (3 nt)"
              >
                {FLANK_3.map((base, i) => (
                  <span
                    key={`f3-${i}`}
                    className="flex h-6 w-5 xl:h-7 xl:w-6 items-center justify-center rounded bg-zinc-100 font-mono text-[11px] xl:text-xs text-zinc-600"
                  >
                    {base}
                  </span>
                ))}
              </div>

              <span className="pl-1 font-mono text-[11px] font-semibold text-zinc-400">3&apos;</span>
            </div>
          </div>

          {/* Track Legend */}
          <div className="mt-2.5 flex flex-wrap items-center gap-4 font-mono text-[11px] text-zinc-500">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs border border-zinc-300 bg-white" />
              20-nt Protospacer
            </span>
            <span className="inline-flex items-center gap-1.5 text-[#0F766E]">
              <span className="h-2.5 w-2.5 rounded-xs border border-[#0F766E]/40 bg-[#f0fdfa]" />
              NGG PAM Motif
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-zinc-200" />
              30-mer Flanking Context
            </span>
          </div>
        </div>

        {/* Dynamic Stage Information Panel */}
        <div
          id={`stage-panel-${activeStage.id}`}
          role="tabpanel"
          aria-labelledby={`stage-tab-${activeStage.id}`}
          className="grid grid-cols-1 gap-8 p-5 md:p-8 lg:grid-cols-12"
        >
          {/* Left: Scientific Explanation & Data Flow (DAG) */}
          <div className="flex flex-col justify-between lg:col-span-7">
            <div>
              <div className="mb-3 flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#0F766E]/25 bg-[#f0fdfa] text-[#0F766E]">
                  <ActiveIcon size={18} weight="regular" />
                </div>
                <div>
                  <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#0F766E]">
                    Stage {activeStage.number} · {activeStage.phase}
                  </span>
                  <h3 className="font-sans text-xl font-semibold tracking-tight text-zinc-950">
                    {activeStage.title}
                  </h3>
                </div>
              </div>

              <p className="max-w-2xl font-sans text-sm leading-relaxed text-zinc-600 md:text-base">
                {activeStage.summary}
              </p>
            </div>

            {/* Input -> Output DAG Connector */}
            <div className="mt-6 flex flex-col gap-2 rounded-lg border border-zinc-200/80 bg-zinc-50/70 p-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <span className="block font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                  Stage Input
                </span>
                <span className="font-mono text-xs font-medium text-zinc-800">
                  {activeStage.inputLabel}
                </span>
              </div>
              <ArrowRight size={15} className="hidden shrink-0 text-[#0F766E] sm:block" />
              <div className="min-w-0 sm:text-right">
                <span className="block font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                  Stage Output
                </span>
                <span className="font-mono text-xs font-semibold text-[#0F766E]">
                  {activeStage.outputLabel}
                </span>
              </div>
            </div>
          </div>

          {/* Right: Stage Parameters, Metrics & Controls */}
          <div className="flex flex-col justify-between lg:col-span-5">
            <div className="divide-y divide-zinc-200/80 rounded-lg border border-zinc-200/80 bg-zinc-50/50">
              {activeStage.metrics.map((metric) => (
                <div
                  key={metric.label}
                  className="flex items-center justify-between gap-4 px-4 py-3 text-xs"
                >
                  <span className="font-sans font-medium text-zinc-500">{metric.label}</span>
                  <span
                    className={`font-mono font-semibold ${
                      metric.accent === "teal"
                        ? "text-[#0F766E]"
                        : metric.accent === "amber"
                          ? "rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-amber-800"
                          : "text-zinc-900"
                    }`}
                  >
                    {metric.value}
                  </span>
                </div>
              ))}
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setActiveIndex((prev) => (prev - 1 + STAGES.length) % STAGES.length)
                  }
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50 hover:text-zinc-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F766E]"
                >
                  <ArrowLeft size={14} />
                  Previous
                </button>
                <button
                  type="button"
                  onClick={() => setActiveIndex((prev) => (prev + 1) % STAGES.length)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-50 hover:text-zinc-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F766E]"
                >
                  Next
                  <ArrowRight size={14} />
                </button>
              </div>

              <Link href="/pipeline">
                <span className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-zinc-950 px-4 text-xs font-medium text-white transition-colors hover:bg-zinc-800">
                  Run in Pipeline
                  <ArrowRight size={14} />
                </span>
              </Link>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
