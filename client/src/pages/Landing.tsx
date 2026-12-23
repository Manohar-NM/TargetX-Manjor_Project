import { Link } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { isNativeApk } from "@/lib/platform";
import MobileEntry from "@/components/mobile/MobileEntry";
import { Component as GradientBackground } from "@/components/ui/gradient-background-4";
import { Button } from "@/components/ui/button";
import {
  ArrowRight,
  Brain,
  ChartBar,
  CheckCircle,
  Dna,
  FilePdf,
  GitFork,
  Info,
  ShieldCheck,
  Sparkle,
  Target,
} from "@phosphor-icons/react";

const previewStages = [
  "Intent",
  "Locus",
  "PAM",
  "Pool",
  "Ensemble",
  "Off-Target",
  "Attribution",
  "Report",
];

const previewCandidates = [
  {
    id: "gRNA-01",
    seq: "ATGGAGGAGCCGCAGTCAGA",
    pam: "AGG",
    gc: "60%",
    score: 0.78,
    offTarget: "Unassessed",
  },
  {
    id: "gRNA-02",
    seq: "GTCGAGCCCCCTCTGAGTCA",
    pam: "GGG",
    gc: "65%",
    score: 0.71,
    offTarget: "Unassessed",
  },
  {
    id: "gRNA-03",
    seq: "ACCTATGGAAACTACTTCCT",
    pam: "AGG",
    gc: "40%",
    score: 0.64,
    offTarget: "Unassessed",
  },
];

const credibilityMetrics = [
  {
    value: "8 Stages",
    label: "End-to-End Pipeline",
    detail: "Intent parsing through ranked PDF report",
  },
  {
    value: "r = 0.841 / 0.757",
    label: "Tree Ensemble Benchmark",
    detail: "Azimuth within-gene / unseen-gene LOGO surrogate",
  },
  {
    value: "SpCas9 (NGG)",
    label: "Dual-Strand Scan",
    detail: "Canonical 20-nt protospacers on + and − strands",
  },
  {
    value: "CFD & MIT",
    label: "Deterministic Scoring",
    detail: "Empirical mismatch rules for aligned targets",
  },
];

const workflowSteps = [
  {
    number: "01",
    title: "Define target objective or sequence",
    description:
      "Enter a biological research goal in plain language, select a supported reference gene symbol, or paste raw DNA / FASTA sequence.",
    artifact: "Input modes: NLP Goal · Gene Symbol · FASTA / Raw DNA",
  },
  {
    number: "02",
    title: "Detect canonical PAM sites on both strands",
    description:
      "TargetX scans forward and reverse-complement strands for SpCas9 NGG PAM motifs and extracts 20-nt protospacer candidates with 30-mer flanking context.",
    artifact: "5'-ATGGAGGAGCCGCAGTCAGA [AGG]-3'  ·  + / − strand",
  },
  {
    number: "03",
    title: "Score efficiency with the validated tree ensemble",
    description:
      "Extracts 30+ biological sequence features (GC skew, Tm, position nucleotides, dinucleotides) and scores candidates using LightGBM, GBR, and Random Forest.",
    artifact: "Weights: 50% LightGBM · 35% GBR · 15% Random Forest",
  },
  {
    number: "04",
    title: "Inspect feature attribution & export PDF report",
    description:
      "Review why each candidate was ranked, examine empirical sequence properties, and download a structured PDF report for lab review.",
    artifact: "Output: Ranked table · Attribution breakdown · jsPDF report",
  },
];

const featuredCapabilities = [
  {
    icon: Brain,
    tag: "Stage 1–2 · Input & Locus",
    title: "Flexible Sequence Input",
    description:
      "Start from a natural-language research goal, a supported reference gene symbol (such as TP53, EGFR, BRCA1, or OsDREB1A), or raw DNA and FASTA sequences.",
    highlights: ["Automatic DNA sanitization", "FASTA header parsing", "1-based coordinate mapping"],
  },
  {
    icon: ChartBar,
    tag: "Stage 5 · Efficiency Ensemble",
    title: "Multi-Model Candidate Scoring",
    description:
      "Ranks candidate guides using a weighted tree ensemble combining LightGBM, Gradient Boosting Regressor, and Random Forest trained on Azimuth Rule Set 2.",
    highlights: ["Per-model sub-scores", "30-mer context validation", "Null-safe fallback handling"],
  },
];

const coreCapabilities = [
  {
    icon: Target,
    title: "Dual-Strand PAM Detection",
    description:
      "Scans both forward and reverse strands for canonical SpCas9 (NGG) PAM sites and extracts 20-nt guide sequences without artificial inflation.",
  },
  {
    icon: GitFork,
    title: "8-Stage Pipeline Analysis",
    description:
      "Executes and persists every stage—from sequence validation through ranking—so projects remain reproducible and inspectable in your dashboard.",
  },
  {
    icon: Sparkle,
    title: "Transparent Feature Attribution",
    description:
      "Inspect GC content, melting temperature (Tm), self-complementarity, homopolymer runs, and position-specific nucleotide contributions.",
  },
  {
    icon: FilePdf,
    title: "Research PDF Reporting",
    description:
      "Generate clean, structured PDF summaries containing ranked gRNA candidates, ensemble sub-scores, and explicit off-target assessment status.",
  },
];

export default function Landing() {
  const { isAuthenticated } = useAuth();

  if (isNativeApk()) {
    return <MobileEntry />;
  }

  return (
    <div className="relative min-h-screen overflow-hidden bg-background font-sans text-zinc-950">
      <GradientBackground />

      <div className="relative z-10 flex min-h-screen flex-col">
        {/* Top Navigation Bar */}
        <header className="sticky top-0 z-20 border-b border-zinc-200/70 bg-white/80 backdrop-blur-md">
          <div className="mx-auto flex h-16 md:h-[72px] w-full px-5 sm:px-8 lg:w-[92%] lg:px-0 items-center justify-between">
            <Link
              href="/"
              className="flex items-center gap-3 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F766E]"
            >
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-zinc-950 text-white shadow-2xs">
                <Dna size={20} weight="regular" className="text-[#0F766E]" />
              </div>
              <div>
                <span className="block text-base font-semibold tracking-tight text-zinc-950">
                  TargetX
                </span>
                <span className="block text-[11px] leading-tight text-zinc-500">
                  CRISPR Design Platform
                </span>
              </div>
            </Link>

            <nav
              aria-label="Landing navigation"
              className="hidden items-center gap-7 text-sm font-medium text-zinc-600 md:flex"
            >
              <a
                href="#workflow"
                className="rounded-md px-1 py-0.5 transition-colors hover:text-zinc-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F766E]"
              >
                Workflow
              </a>
              <a
                href="#capabilities"
                className="rounded-md px-1 py-0.5 transition-colors hover:text-zinc-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F766E]"
              >
                Capabilities
              </a>
              <a
                href="#transparency"
                className="rounded-md px-1 py-0.5 transition-colors hover:text-zinc-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F766E]"
              >
                Methodology
              </a>
              <Link
                href="/about"
                className="rounded-md px-1 py-0.5 transition-colors hover:text-zinc-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F766E]"
              >
                About
              </Link>
            </nav>

            <div className="flex items-center gap-2.5">
              {isAuthenticated && (
                <Link href="/dashboard">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="hidden text-[#0F766E] hover:bg-[#f0fdfa] hover:text-[#0F766E] sm:inline-flex"
                  >
                    Dashboard
                  </Button>
                </Link>
              )}
              <Link href="/login">
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-zinc-700 hover:bg-zinc-100/80 hover:text-zinc-950"
                >
                  Login
                </Button>
              </Link>
              <Link href="/register">
                <Button size="sm" className="bg-zinc-950 text-white hover:bg-zinc-800">
                  Register
                </Button>
              </Link>
            </div>
          </div>
        </header>

        <main className="flex-1">
          {/* Hero Section */}
          <section className="mx-auto w-full px-5 sm:px-8 lg:w-[92%] lg:px-0 pt-14 pb-16 md:pt-20 md:pb-24 xl:pt-24 xl:pb-28">
            <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-12 lg:gap-14 xl:gap-20">
              {/* Hero Copy */}
              <div className="lg:col-span-6">
                <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-zinc-200/80 bg-white/90 px-3.5 py-1.5 shadow-2xs">
                  <span className="h-2 w-2 rounded-full bg-[#0F766E]" />
                  <span className="text-xs xl:text-sm font-medium tracking-tight text-zinc-700">
                    TargetX v1.0 · SpCas9 Research Platform
                  </span>
                </div>

                <h1 className="mb-6 text-4xl font-semibold leading-[1.06] tracking-tight text-zinc-950 sm:text-5xl xl:text-[3.75rem] 2xl:text-[4.25rem]">
                  Guide RNA design,
                  <br />
                  engineered for
                  <br />
                  <span className="text-[#0F766E]">reproducible</span> research.
                </h1>

                <p className="mb-9 max-w-[58ch] text-base leading-relaxed text-zinc-600 md:text-lg xl:text-xl">
                  Move from biological objective or raw DNA sequence to ranked SpCas9 guide
                  candidates in one deterministic 8-stage workflow—combining dual-strand PAM
                  scanning, tree-ensemble efficiency scoring, and transparent feature attribution.
                </p>

                <div className="flex flex-wrap items-center gap-3.5">
                  <Link href="/register">
                    <Button
                      size="lg"
                      className="h-12 rounded-xl bg-zinc-950 px-7 text-base text-white shadow-xs hover:bg-zinc-800"
                    >
                      Get Started
                      <ArrowRight size={17} className="ml-2" />
                    </Button>
                  </Link>
                  <Link href="/login">
                    <Button
                      variant="outline"
                      size="lg"
                      className="h-12 rounded-xl border-zinc-300 bg-white/90 px-7 text-base text-zinc-900 hover:bg-white"
                    >
                      Sign In
                    </Button>
                  </Link>
                </div>

                <p className="mt-7 text-xs xl:text-sm leading-relaxed text-zinc-500">
                  Trained on Doench et al. (2016) Azimuth Rule Set 2 · Deterministic sequence
                  processing · Explicit off-target boundary reporting
                </p>
              </div>

              {/* Hero Application Preview */}
              <div className="lg:col-span-6">
                <div className="overflow-hidden rounded-xl border border-zinc-200/90 bg-white shadow-sm">
                  {/* Window Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/80 bg-zinc-50/80 px-5 py-3.5 xl:px-6 xl:py-4">
                    <div className="flex items-center gap-3">
                      <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-950 text-[#0F766E]">
                        <Dna size={17} />
                      </div>
                      <div>
                        <p className="text-xs xl:text-sm font-semibold text-zinc-950">
                          TargetX Workbench · TP53 Exon Locus
                        </p>
                        <p className="font-mono text-[11px] xl:text-xs text-zinc-500">
                          chr17:7,668,402-7,687,550 · SpCas9 NGG
                        </p>
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-[#0F766E]/25 bg-[#f0fdfa] px-3 py-1 font-mono text-[11px] xl:text-xs font-medium text-[#0F766E]">
                      <CheckCircle size={13} weight="fill" />
                      8/8 Stages Complete
                    </span>
                  </div>

                  {/* Stage Strip */}
                  <div className="border-b border-zinc-100 px-5 py-3 xl:px-6">
                    <div className="flex items-center gap-2 overflow-x-auto">
                      {previewStages.map((stage, idx) => (
                        <span
                          key={stage}
                          className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-zinc-200/70 bg-zinc-50 px-2.5 py-1 text-[11px] xl:text-xs font-medium text-zinc-700"
                        >
                          <span className="font-mono text-[10px] xl:text-[11px] text-[#0F766E]">{idx + 1}</span>
                          {stage}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Sequence Visualization */}
                  <div className="border-b border-zinc-100 px-5 py-4 xl:px-6">
                    <div className="mb-2 flex items-center justify-between text-[11px] xl:text-xs font-medium text-zinc-500">
                      <span>TARGET PROTOSPACER (20-NT + NGG PAM)</span>
                      <span className="font-mono text-zinc-700">+ strand · 23 bp</span>
                    </div>
                    <div className="overflow-x-auto rounded-lg border border-zinc-200/70 bg-zinc-50 px-3.5 py-2.5 font-mono text-xs xl:text-sm tracking-wide text-zinc-800">
                      <span>5&apos;-</span>
                      <span>ATGGAGGAGCCGCAGTCAGA</span>
                      <span className="mx-0.5 rounded bg-[#f0fdfa] px-1.5 py-0.5 font-semibold text-[#0F766E] ring-1 ring-[#0F766E]/30">
                        AGG
                      </span>
                      <span>-3&apos;</span>
                    </div>
                  </div>

                  {/* Ranked Candidates Preview Table */}
                  <div className="px-5 py-3.5 xl:px-6 xl:py-4">
                    <div className="mb-2.5 flex items-center justify-between text-[11px] xl:text-xs font-medium uppercase tracking-wider text-zinc-400">
                      <span>Ranked Candidates (Tree Ensemble)</span>
                      <span>Score · Status</span>
                    </div>
                    <div className="divide-y divide-zinc-100">
                      {previewCandidates.map((cand) => (
                        <div
                          key={cand.id}
                          className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs xl:text-[13px]"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2.5">
                              <span className="font-mono font-semibold text-zinc-900">
                                {cand.id}
                              </span>
                              <span className="font-mono text-zinc-600">
                                {cand.seq}
                                <span className="font-semibold text-[#0F766E]">{cand.pam}</span>
                              </span>
                            </div>
                            <span className="font-mono text-[11px] xl:text-xs text-zinc-400">
                              GC {cand.gc} · 30-mer context verified
                            </span>
                          </div>

                          <div className="flex items-center gap-3.5">
                            <div className="flex items-center gap-2.5">
                              <div className="h-1.5 w-16 xl:w-24 overflow-hidden rounded-full bg-zinc-100">
                                <div
                                  className="h-full rounded-full bg-[#0F766E]"
                                  style={{ width: `${Math.round(cand.score * 100)}%` }}
                                />
                              </div>
                              <span className="font-mono font-semibold text-zinc-900">
                                {cand.score.toFixed(2)}
                              </span>
                            </div>
                            <span className="rounded-md border border-zinc-200 bg-zinc-50 px-2.5 py-0.5 font-mono text-[10px] xl:text-[11px] text-zinc-500">
                              {cand.offTarget}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Technology & Credibility Strip */}
          <section className="w-full border-y border-zinc-200/80 bg-white/75 backdrop-blur-xs">
            <div className="mx-auto grid w-full px-5 sm:px-8 lg:w-[92%] lg:px-0 grid-cols-1 divide-y divide-zinc-200/80 sm:grid-cols-2 sm:divide-y-0 sm:divide-x lg:grid-cols-4">
              {credibilityMetrics.map((metric) => (
                <div key={metric.label} className="py-7 sm:px-6 lg:px-8 first:sm:pl-0 last:sm:pr-0">
                  <p className="font-mono text-xl xl:text-2xl font-semibold tracking-tight text-zinc-950">
                    {metric.value}
                  </p>
                  <p className="mt-1 text-sm xl:text-base font-medium text-zinc-800">{metric.label}</p>
                  <p className="mt-1 text-xs xl:text-sm text-zinc-500">{metric.detail}</p>
                </div>
              ))}
            </div>
          </section>

          {/* How TargetX Works — 4-Step Editorial Timeline */}
          <section
            id="workflow"
            className="mx-auto w-full px-5 sm:px-8 lg:w-[92%] lg:px-0 py-20 xl:py-24"
          >
            <div className="grid grid-cols-1 gap-12 lg:grid-cols-12">
              <div className="lg:col-span-4">
                <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-[#0F766E]">
                  How TargetX Works
                </p>
                <h2 className="text-2xl font-semibold tracking-tight text-zinc-950 md:text-3xl">
                  A structured workflow from target to report
                </h2>
                <p className="mt-3 text-sm leading-relaxed text-zinc-600">
                  Each analysis runs sequentially across 8 persisted backend stages—eliminating
                  ad-hoc scripts and keeping every score traceable to its sequence context.
                </p>
              </div>

              <div className="lg:col-span-8">
                <ol className="divide-y divide-zinc-200/80 border-y border-zinc-200/80 bg-white/80 px-6 rounded-xl border">
                  {workflowSteps.map((step) => (
                    <li key={step.number} className="flex flex-col gap-3 py-6 sm:flex-row sm:gap-6">
                      <span className="font-mono text-sm font-semibold text-[#0F766E]">
                        {step.number}
                      </span>
                      <div className="flex-1">
                        <h3 className="text-base font-semibold text-zinc-950">{step.title}</h3>
                        <p className="mt-1.5 text-sm leading-relaxed text-zinc-600">
                          {step.description}
                        </p>
                        <div className="mt-3 inline-block rounded-md border border-zinc-200/80 bg-zinc-50 px-2.5 py-1 font-mono text-[11px] text-zinc-700">
                          {step.artifact}
                        </div>
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          </section>

          {/* Core Capabilities — Varied Two-Tier Layout */}
          <section
            id="capabilities"
            className="mx-auto w-full px-5 sm:px-8 lg:w-[92%] lg:px-0 border-t border-zinc-200/70 py-20 xl:py-24"
          >
            <div className="mb-10 max-w-2xl">
              <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-[#0F766E]">
                Core Capabilities
              </p>
              <h2 className="text-2xl font-semibold tracking-tight text-zinc-950 md:text-3xl">
                Built for deterministic bioinformatics
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-zinc-600 md:text-base">
                Six focused capabilities spanning sequence ingestion, motif detection, ensemble
                scoring, interpretability, and reporting.
              </p>
            </div>

            {/* Tier 1: Two Featured Split Panels */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              {featuredCapabilities.map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.title}
                    className="rounded-xl border border-zinc-200/80 bg-white/90 p-6 shadow-2xs"
                  >
                    <div className="mb-4 flex items-center justify-between">
                      <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#f0fdfa] text-[#0F766E]">
                        <Icon size={20} />
                      </div>
                      <span className="font-mono text-[11px] font-medium text-zinc-500">
                        {item.tag}
                      </span>
                    </div>
                    <h3 className="text-lg font-semibold text-zinc-950">{item.title}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-zinc-600">{item.description}</p>
                    <ul className="mt-4 flex flex-wrap gap-2">
                      {item.highlights.map((hl) => (
                        <li
                          key={hl}
                          className="rounded-md border border-zinc-200/70 bg-zinc-50 px-2.5 py-1 text-xs font-medium text-zinc-700"
                        >
                          {hl}
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>

            {/* Tier 2: Four Architectural Columns */}
            <div className="mt-10 grid grid-cols-1 gap-8 sm:grid-cols-2 lg:grid-cols-4">
              {coreCapabilities.map((cap) => {
                const Icon = cap.icon;
                return (
                  <div key={cap.title} className="border-t border-zinc-300/80 pt-5">
                    <div className="mb-3 flex h-8 w-8 items-center justify-center rounded-lg bg-[#f0fdfa] text-[#0F766E]">
                      <Icon size={18} />
                    </div>
                    <h3 className="text-base font-semibold text-zinc-950">{cap.title}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-zinc-600">{cap.description}</p>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Scientific Credibility & Transparency */}
          <section
            id="transparency"
            className="mx-auto w-full px-5 sm:px-8 lg:w-[92%] lg:px-0 border-t border-zinc-200/70 py-16 xl:py-20"
          >
            <div className="rounded-xl border border-zinc-200/90 bg-white/90 p-6 md:p-8">
              <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
                <div className="lg:col-span-5">
                  <div className="mb-3 inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-[#0F766E]">
                    <ShieldCheck size={16} />
                    <span>Scientific Transparency</span>
                  </div>
                  <h2 className="text-xl font-semibold tracking-tight text-zinc-950 md:text-2xl">
                    Clear model scope and computational boundaries
                  </h2>
                  <p className="mt-2.5 text-sm leading-relaxed text-zinc-600">
                    TargetX surfaces exact model lineage and avoids fabricating safety claims when
                    reference-genome alignment is not performed.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:col-span-7">
                  <div className="rounded-lg border border-zinc-200/70 bg-zinc-50/70 p-4">
                    <div className="mb-1.5 flex items-center gap-2 text-sm font-semibold text-zinc-950">
                      <Info size={16} className="text-[#0F766E]" />
                      <span>Off-Target Assessment Scope</span>
                    </div>
                    <p className="text-xs leading-relaxed text-zinc-600">
                      Off-target alignment scoring uses deterministic CFD and MIT specificity
                      rules. Custom DNA sequences remain marked as{" "}
                      <span className="font-mono font-medium text-zinc-800">unassessed</span> when
                      whole-genome alignment is absent.
                    </p>
                  </div>

                  <div className="rounded-lg border border-zinc-200/70 bg-zinc-50/70 p-4">
                    <div className="mb-1.5 flex items-center gap-2 text-sm font-semibold text-zinc-950">
                      <Info size={16} className="text-[#0F766E]" />
                      <span>Production vs. Research Models</span>
                    </div>
                    <p className="text-xs leading-relaxed text-zinc-600">
                      Active ranking relies on the validated Azimuth tree ensemble (LightGBM, GBR,
                      Random Forest). Experimental checkpoints are not treated as production-validated,
                      and scores are computational predictions—not bench validation.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Final Call-to-Action */}
          <section className="mx-auto w-full px-5 sm:px-8 lg:w-[92%] lg:px-0 pb-20 xl:pb-24">
            <div className="flex flex-col items-start justify-between gap-6 rounded-xl border border-zinc-200/90 bg-white/95 p-8 shadow-2xs md:flex-row md:items-center">
              <div>
                <h2 className="text-xl font-semibold tracking-tight text-zinc-950 md:text-2xl">
                  Ready to design and rank your next guide RNA set?
                </h2>
                <p className="mt-1.5 text-sm text-zinc-600">
                  Create a workspace account to persist projects, inspect ensemble scores, and
                  export research PDFs.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Link href="/register">
                  <Button className="bg-zinc-950 text-white hover:bg-zinc-800">
                    Get Started
                    <ArrowRight size={16} className="ml-1.5" />
                  </Button>
                </Link>
                <Link href="/login">
                  <Button variant="outline" className="bg-white">
                    Sign In
                  </Button>
                </Link>
              </div>
            </div>
          </section>
        </main>

        {/* Footer */}
        <footer className="border-t border-zinc-200/80 bg-white/75 backdrop-blur-xs">
          <div className="mx-auto flex w-full px-5 sm:px-8 lg:w-[92%] lg:px-0 flex-col items-start justify-between gap-4 py-8 text-xs text-zinc-500 sm:flex-row sm:items-center">
            <div className="flex items-center gap-2">
              <Dna size={16} className="text-[#0F766E]" />
              <span className="font-semibold text-zinc-800">TargetX</span>
              <span>— AI-Powered CRISPR Guide RNA Design Platform</span>
            </div>
            <div className="flex flex-wrap items-center gap-5 font-medium text-zinc-600">
              <Link href="/home" className="transition-colors hover:text-zinc-950">
                Workspace Home
              </Link>
              <Link href="/pipeline" className="transition-colors hover:text-zinc-950">
                Pipeline
              </Link>
              <Link href="/dashboard" className="transition-colors hover:text-zinc-950">
                Dashboard
              </Link>
              <Link href="/about" className="transition-colors hover:text-zinc-950">
                About
              </Link>
              <Link href="/login" className="transition-colors hover:text-zinc-950">
                Sign In
              </Link>
              <Link href="/register" className="transition-colors hover:text-zinc-950">
                Register
              </Link>
            </div>
          </div>
        </footer>
      </div>
    </div>
  );
}
