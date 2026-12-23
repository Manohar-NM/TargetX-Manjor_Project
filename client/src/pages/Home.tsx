/*
 * Home Page — TargetX CRISPR Design Platform
 * Layout & Alignment Spec:
 * - Sidebar fixed 240px sticky, main flex-1 min-w-0
 * - Shared page container: mx-auto w-full max-w-[1440px] px-6 md:px-10 xl:px-12
 * - Hero: pt-16 lg:pt-24 pb-20, grid-cols-1 lg:grid-cols-12 gap-x-16 gap-y-12 items-start
 * - H1 text-4xl md:text-5xl, max-w-[18ch], text-balance: "Guide RNA design, verified against the genome."
 * - 8px scale vertical rhythm: badge (mb-6), H1 (mb-6), paragraph (mb-10, max-w-[56ch]), buttons (h-12, gap-3)
 * - Stats row directly under hero (border-t pt-10 mt-0), item 1 flush left with H1
 * - Sections py-24, mb-10 under section headings
 */
import { Link, useLocation } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { isNativeApk } from "@/lib/platform";
import MobileHome from "@/components/mobile/MobileHome";
import Sidebar from "@/components/Sidebar";
import { HeroSequenceCard } from "@/components/HeroSequenceCard";
import DnaStageExplorer from "@/components/DnaStageExplorer";
import {
  ArrowRight,
  Brain,
  ChartLineUp,
  FilePdf,
  Flask,
  ShieldCheck,
  SortAscending,
} from "@phosphor-icons/react";

export default function Home() {
  const { user, logout } = useAuth();
  const [, setLocation] = useLocation();

  if (isNativeApk()) {
    return <MobileHome />;
  }

  return (
    <div className="flex flex-col md:flex-row min-h-[100dvh] circuit-bg">
      {/* Sidebar: fixed width 240px, sticky top-0 h-[100dvh], shrink-0 */}
      <Sidebar />

      {/* Main Content: flex-1 min-w-0 w-full max-w-full overflow-x-hidden */}
      <main className="flex-1 min-w-0 w-full max-w-full overflow-x-hidden">
        {/* Universal Page Container */}
        <div className="tx-page-container">
          {/* Home Page Header Action */}
          {user && (
            <div className="flex items-center justify-between gap-3 pt-6 pb-2 border-b border-zinc-200/50">
              <span className="text-xs font-sans text-zinc-500">
                Welcome, <strong className="font-medium text-zinc-800">{user.name}</strong>
              </span>
              <button
                type="button"
                onClick={() => logout().then(() => setLocation("/"))}
                className="px-3.5 py-1.5 rounded-lg border border-zinc-200 bg-white text-xs font-medium text-zinc-700 hover:bg-zinc-50 hover:text-zinc-950 transition-colors shadow-2xs"
              >
                Sign Out
              </button>
            </div>
          )}

          {/* HERO SECTION */}
          <section className="pt-10 lg:pt-14 pb-16">
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] gap-x-8 xl:gap-x-12 gap-y-10 items-center">
              {/* Text Column */}
              <div className="min-w-0">
                {/* 1. Badge (24px bottom margin -> mb-6) */}
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white border border-zinc-200/80 shadow-2xs mb-6">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#0F766E] status-pulse-teal" />
                  <span className="text-xs font-sans font-medium text-zinc-700">
                    TargetX v1.0 — Research Platform
                  </span>
                </div>

                {/* 2. Main Headline (24px bottom margin -> mb-6) */}
                <h1 className="font-sans text-4xl md:text-5xl font-semibold tracking-tight leading-[1.08] max-w-[18ch] text-balance text-zinc-950 mb-6">
                  Guide RNA design, verified against the genome.
                </h1>

                {/* 3. Paragraph (40px bottom margin -> mb-10) */}
                <p className="font-sans text-base md:text-lg text-zinc-600 leading-relaxed max-w-[56ch] mb-10">
                  Rank guides by predicted on-target efficiency using a multi-model tree ensemble,
                  paired with transparent empirical sequence feature attribution and verifiable
                  genomic specificity in an automated research workflow.
                </p>

                {/* 4. Action Buttons (h-12 height, gap-3) */}
                <div className="flex flex-wrap items-center gap-3">
                  <Link href="/pipeline">
                    <button className="tx-btn-primary px-6 h-12 text-sm font-medium flex items-center gap-2 shadow-sm">
                      Launch Pipeline
                      <ArrowRight size={16} weight="regular" />
                    </button>
                  </Link>

                  <Link href="/dashboard">
                    <button className="tx-btn-secondary px-6 h-12 text-sm font-medium shadow-2xs">
                      View Dashboard
                    </button>
                  </Link>
                </div>
              </div>

              {/* Card Column */}
              <div className="min-w-0 w-full flex justify-center lg:justify-end">
                <HeroSequenceCard />
              </div>
            </div>
          </section>

          {/* STATS ROW (directly under hero with border-t, pt-10, mt-0) */}
          <section className="w-full min-w-0 border-t border-zinc-200/80 pt-10 mt-0">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[repeat(4,minmax(0,1fr))] divide-y sm:divide-y-0 sm:divide-x divide-zinc-200/80">
              {/* Item 1: First item's left edge is flush with H1 */}
              <div className="min-w-0 pb-4 sm:pb-0 sm:pr-5 lg:pr-6 pl-0">
                <span className="font-mono text-3xl md:text-4xl font-semibold text-zinc-950 tracking-tight block">
                  3
                </span>
                <span className="font-sans text-sm text-zinc-600 mt-1.5 block">
                  Weighted Ensemble (50% LGB · 35% GBR · 15% RF)
                </span>
              </div>

              <div className="min-w-0 py-4 sm:py-0 sm:px-5 lg:px-6">
                <span className="font-mono text-3xl md:text-4xl font-semibold text-zinc-950 tracking-tight block">
                  0.76
                </span>
                <span className="font-sans text-sm text-zinc-600 mt-1.5 block">
                  Unseen-Gene Pearson r (LOGO)
                </span>
                <span className="font-sans text-[11px] text-zinc-400 mt-0.5 block">
                  0.84 Within-Gene · 0.49 Measured Knockout
                </span>
              </div>

              <div className="min-w-0 py-4 sm:py-0 sm:px-5 lg:px-6">
                <span className="font-mono text-3xl md:text-4xl font-semibold text-zinc-950 tracking-tight block">
                  12,784
                </span>
                <span className="font-sans text-sm text-zinc-600 mt-1.5 block">
                  Kim 2019 Guides (526 Test)
                </span>
                <span className="font-sans text-[11px] text-zinc-400 mt-0.5 block">
                  DeepSpCas9 v2 Benchmark
                </span>
              </div>

              <div className="min-w-0 pt-4 sm:pt-0 sm:pl-5 lg:pl-6 pr-0">
                <span className="font-mono text-3xl md:text-4xl font-semibold text-zinc-950 tracking-tight block">
                  30
                </span>
                <span className="font-sans text-sm text-zinc-600 mt-1.5 block">
                  Biophysical Sequence Determinants
                </span>
              </div>
            </div>
          </section>

          {/* SECTION: INTERACTIVE DNA-TRACK STAGE EXPLORER */}
          <DnaStageExplorer />

          {/* SECTION: CORE CAPABILITIES (py-24, left aligned) */}
          <section className="py-24 border-t border-zinc-200/60">
            <div className="mb-10 text-left">
              <div className="flex items-center gap-2 mb-2">
                <span className="w-1.5 h-1.5 rounded-full bg-[#0F766E]" />
                <span className="font-sans text-xs font-semibold uppercase tracking-wider text-zinc-500">
                  Platform Architecture
                </span>
              </div>
              <h2 className="font-sans text-2xl md:text-3xl font-semibold tracking-tight text-zinc-950">
                Core Capabilities
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {[
                {
                  icon: Brain,
                  title: "Natural Language Goal Parsing",
                  desc: "Translates complex research statements into structured genomic targets, organism annotations, and phenotypic objectives.",
                },
                {
                  icon: Flask,
                  title: "Ensemble Cutting Efficiency",
                  desc: "Three independently trained tree models (50% LightGBM, 35% GBR, 15% Random Forest) predict continuous Azimuth surrogate on-target efficacy.",
                },
                {
                  icon: ShieldCheck,
                  title: "Genomic Specificity Verification",
                  desc: "Off-target evaluation requires indexed reference genome assemblies. Without indexed references, candidate specificity is verified as UNASSESSED without heuristic fabrication.",
                },
                {
                  icon: ChartLineUp,
                  title: "Empirical Feature Attribution",
                  desc: "Transparent attribution decomposing candidate efficiency into positive and negative sequence determinants using empirical Rule Set 2 weights.",
                },
                {
                  icon: SortAscending,
                  title: "Multi-Objective Ranking",
                  desc: "Synthesizes on-target score, off-target distance, GC proportion, and self-cleavage penalties into a composite index.",
                },
                {
                  icon: FilePdf,
                  title: "Automated Research Reports",
                  desc: "Generates formatted PDF summaries containing sequence alignments, model confidence scores, and literature benchmarks.",
                },
              ].map((card, idx) => (
                <div key={idx} className="tx-card p-6 md:p-7 flex flex-col justify-between">
                  <div>
                    <div className="w-10 h-10 rounded-xl bg-zinc-100 flex items-center justify-center text-zinc-900 mb-5">
                      <card.icon size={20} weight="regular" className="text-[#0F766E]" />
                    </div>
                    <h3 className="font-sans text-base font-semibold text-zinc-950 mb-2">
                      {card.title}
                    </h3>
                    <p className="font-sans text-sm text-zinc-600 leading-relaxed">
                      {card.desc}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
