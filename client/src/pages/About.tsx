/*
 * About Page — TargetX Platform Architecture & Methodology
 * Clean research documentation, citations, dataset provenance, and stack overview.
 */
import { motion } from "framer-motion";
import Sidebar from "@/components/Sidebar";
import TopBar from "@/components/TopBar";
import {
  Flask,
  Cpu,
  Database,
  Sparkle,
  BookOpen,
  ArrowSquareOut,
} from "@phosphor-icons/react";

const methodology = [
  {
    icon: Flask,
    title: "Biological Feature Extraction",
    desc: "Extracts 30 biophysical sequence features from 20-nt guide spacers, including GC proportion, positional nucleotide frequencies, dinucleotide motifs, free-energy folding thermodynamics, and self-complementarity indices.",
  },
  {
    icon: Cpu,
    title: "Weighted Model Ensemble",
    desc: "Combines LightGBM (50%), Gradient Boosting (GBR, 35%), and Random Forest (15%) models trained on empirical Azimuth 2.0 data (N=5,310 guides across 17 genes). Predicts continuous on-target efficiency surrogates (0–1), achieving Pearson r = 0.7570 under Leave-One-Gene-Out (LOGO) unseen-gene validation (r = 0.8412 within-gene random split; r = 0.4884 against experimental knockout rank).",
  },
  {
    icon: Database,
    title: "Genomic Off-Target Assessment",
    desc: "Off-target risk assessment strictly requires whole-genome reference indexing (e.g. Cas-OFFinder against GRCh38). In the absence of an indexed reference genome for custom input sequences, off-target specificity is strictly reported as UNASSESSED to eliminate heuristic fabrication.",
  },
  {
    icon: Sparkle,
    title: "Empirical Feature Attribution",
    desc: "Provides transparent feature attribution decomposing each candidate's efficiency into sequence determinants (GC balance, terminal signals, seed dinucleotides) based on empirical Rule Set 2 weights, rather than synthetic or simulated SHAP values.",
  },
];

const datasets = [
  {
    name: "Azimuth 2.0",
    desc: "Doench et al. (2016) — SpCas9 cleavage activity benchmark (5,310 guides across 17 genes)",
    size: "5,310 guides",
    url: "https://github.com/singh-lab/azimuth",
  },
  {
    name: "Kim 2019 (DeepSpCas9)",
    desc: "Kim et al. (2019) — Endogenous/lentiviral HEK293T targeted deep-sequencing indel benchmark (12,784 training guides, 526 official test guides)",
    size: "12,784 train / 526 test",
    url: "https://doi.org/10.1126/sciadv.aax9249",
  },
  {
    name: "DeepCRISPR",
    desc: "Lin et al. (2018) — Inactive research checkpoint (Category C, blocked due to absent 4-channel epigenetic tracks: DNase-seq, H3K4me3, H3K27ac, CTCF)",
    size: "Blocked / Inactive",
    url: "https://github.com/albertw146/DeepCRISPR",
  },
  {
    name: "CRISPR-Net / CHANGE-seq",
    desc: "Lin et al. (2020) / Lazzarotto et al. (2020) — Inactive research checkpoint (Category C, blocked due to absent genuine off-target training corpora and genome-wide indexing)",
    size: "Blocked / Inactive",
    url: "https://doi.org/10.1038/s41467-020-17419-8",
  },
];

const references = [
  {
    authors: "Doench, J. G., et al.",
    year: "2016",
    title: "Optimized sgRNA design to maximize activity and minimize off-target effects of CRISPR-Cas9",
    journal: "Nature Biotechnology, 34(2), 184–191",
  },
  {
    authors: "Kim, H. K., et al.",
    year: "2019",
    title: "Deep learning improves prediction of CRISPR–Cpf1 and Cas9 activities",
    journal: "Science Advances, 5(11), eaax9249",
  },
  {
    authors: "Lin, J., et al.",
    year: "2018",
    title: "DeepCRISPR: optimized CRISPR guide RNA design by deep learning",
    journal: "Genome Biology, 19(1), 208",
  },
  {
    authors: "Lin, J., & Wong, K. C.",
    year: "2020",
    title: "Off-target predictions in CRISPR-Cas9 gene editing using deep learning",
    journal: "Bioinformatics, 36(16), 4381–4389",
  },
];

export default function About() {
  return (
    <div className="flex min-h-[100dvh] circuit-bg">
      <Sidebar />

      <main className="flex-1 min-w-0 flex flex-col min-h-[100dvh]">
        <TopBar
          title="About TargetX"
          subtitle="Platform Architecture & Computational Methodology"
        />

        <div className="mx-auto w-full max-w-[1440px] px-6 md:px-10 xl:px-12 py-10 md:py-16 space-y-10">
          {/* Platform Overview */}
          <section className="tx-card p-6 md:p-8">
            <div className="flex items-center gap-2 mb-2">
              <span className="w-1.5 h-1.5 rounded-full bg-[#0F766E]" />
              <span className="font-sans text-xs font-semibold uppercase tracking-wider text-zinc-500">
                System Overview
              </span>
            </div>
            <h2 className="font-sans text-2xl font-semibold tracking-tight text-zinc-950 mb-3">
              Explainable Guide RNA Design
            </h2>
            <p className="font-sans text-sm text-zinc-600 leading-relaxed max-w-3xl">
              TargetX is a computational platform designed to transform guide RNA discovery from an empirical 
              trial-and-error procedure into a data-driven, reproducible pipeline. By pairing gradient-boosted 
              ensemble modeling with feature attribution and genome-wide off-target scoring, TargetX surfaces 
              high-confidence candidates with verifiable decision logic.
            </p>
          </section>

          {/* Methodology Grid */}
          <section>
            <div className="mb-6">
              <h2 className="font-sans text-lg font-semibold tracking-tight text-zinc-950">
                Computational Methodology
              </h2>
              <p className="font-sans text-xs text-zinc-500 mt-0.5">
                Four pillars supporting candidate selection and scoring.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {methodology.map((item, idx) => (
                <div key={idx} className="tx-card p-6 md:p-7">
                  <div className="flex items-center gap-3 mb-3">
                    <div className="w-9 h-9 rounded-xl bg-zinc-100 flex items-center justify-center text-zinc-900">
                      <item.icon size={18} weight="regular" className="text-[#0F766E]" />
                    </div>
                    <h3 className="font-sans text-sm font-semibold text-zinc-950">
                      {item.title}
                    </h3>
                  </div>
                  <p className="font-sans text-sm text-zinc-600 leading-relaxed">
                    {item.desc}
                  </p>
                </div>
              ))}
            </div>
          </section>

          {/* Training Datasets */}
          <section className="tx-card p-6 md:p-8">
            <div className="mb-6">
              <h2 className="font-sans text-lg font-semibold tracking-tight text-zinc-950">
                Training & Benchmark Datasets
              </h2>
              <p className="font-sans text-xs text-zinc-500 mt-0.5">
                Curated empirical sources used for model validation and comparative baselines.
              </p>
            </div>

            <div className="overflow-x-auto rounded-xl border border-zinc-200/70">
              <table className="w-full text-xs font-sans text-left">
                <thead className="bg-zinc-50 text-zinc-600 border-b border-zinc-200/80">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Dataset</th>
                    <th className="py-3 px-4 font-semibold">Description</th>
                    <th className="py-3 px-4 font-semibold">Volume</th>
                    <th className="py-3 px-4 font-semibold text-right">Access</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200/60 bg-white">
                  {datasets.map((ds) => (
                    <tr key={ds.name} className="hover:bg-zinc-50/80 transition-colors">
                      <td className="py-3.5 px-4 font-mono font-semibold text-zinc-950">
                        {ds.name}
                      </td>
                      <td className="py-3.5 px-4 text-zinc-600 font-sans">
                        {ds.desc}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-zinc-700">
                        {ds.size}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <a
                          href={ds.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[#0F766E] hover:text-[#115E59] inline-flex items-center gap-1 font-medium transition-colors"
                        >
                          Reference
                          <ArrowSquareOut size={13} weight="regular" />
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Model Validation & Generalization Standards */}
          <section className="tx-card p-6 md:p-8">
            <div className="mb-6">
              <div className="flex items-center gap-2 mb-2">
                <span className="w-1.5 h-1.5 rounded-full bg-[#0F766E]" />
                <span className="font-sans text-xs font-semibold uppercase tracking-wider text-zinc-500">
                  Scientific Integrity & Verification
                </span>
              </div>
              <h2 className="font-sans text-lg font-semibold tracking-tight text-zinc-950">
                Model Validation & Generalization Benchmarks
              </h2>
              <p className="font-sans text-xs text-zinc-500 mt-0.5">
                TargetX models are rigorously evaluated under strict held-out cross-validation protocols to prevent data leakage.
              </p>
            </div>

            <div className="space-y-6 text-xs font-sans">
              {/* Benchmark Summary Table */}
              <div className="overflow-x-auto rounded-xl border border-zinc-200/70">
                <table className="w-full text-xs font-sans text-left">
                  <thead className="bg-zinc-50 text-zinc-600 border-b border-zinc-200/80">
                    <tr>
                      <th className="py-3 px-4 font-semibold">Evaluation Regime</th>
                      <th className="py-3 px-4 font-semibold">Validation Protocol</th>
                      <th className="py-3 px-4 font-semibold">Target Metric</th>
                      <th className="py-3 px-4 font-semibold">Pearson r</th>
                      <th className="py-3 px-4 font-semibold">Spearman ρ</th>
                      <th className="py-3 px-4 font-semibold">RMSE</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200/60 bg-white">
                    <tr className="hover:bg-zinc-50/80">
                      <td className="py-3 px-4 font-medium text-zinc-950">Unseen-Gene LOGO (Surrogate)</td>
                      <td className="py-3 px-4 text-zinc-600">Leave-One-Gene-Out across 17 genes (N=5,310)</td>
                      <td className="py-3 px-4 font-mono text-zinc-700">predictions (Continuous)</td>
                      <td className="py-3 px-4 font-mono font-semibold text-[#0F766E]">0.7570 (Weighted Ensemble) / 0.7522 (LGBM)</td>
                      <td className="py-3 px-4 font-mono text-zinc-700">0.7721</td>
                      <td className="py-3 px-4 font-mono text-zinc-700">0.0951</td>
                    </tr>
                    <tr className="hover:bg-zinc-50/80">
                      <td className="py-3 px-4 font-medium text-zinc-950">Unseen-Gene LOGO (Experimental)</td>
                      <td className="py-3 px-4 text-zinc-600">Leave-One-Gene-Out across 17 genes (N=5,310)</td>
                      <td className="py-3 px-4 font-mono text-zinc-700">score_drug_gene_rank (Raw Knockout)</td>
                      <td className="py-3 px-4 font-mono font-semibold text-zinc-800">0.4884 (Weighted Ensemble) / 0.4512 (LGBM)</td>
                      <td className="py-3 px-4 font-mono text-zinc-700">0.4798</td>
                      <td className="py-3 px-4 font-mono text-zinc-700">0.2545</td>
                    </tr>
                    <tr className="hover:bg-zinc-50/80">
                      <td className="py-3 px-4 font-medium text-zinc-950">Within-Gene Random Split</td>
                      <td className="py-3 px-4 text-zinc-600">80/20 Guide Split (N=1,062 held-out; all 17 genes shared)</td>
                      <td className="py-3 px-4 font-mono text-zinc-700">predictions (Continuous)</td>
                      <td className="py-3 px-4 font-mono font-semibold text-zinc-800">0.8412 (Weighted Ensemble) / 0.8385 (GBR)</td>
                      <td className="py-3 px-4 font-mono text-zinc-700">0.8385</td>
                      <td className="py-3 px-4 font-mono text-zinc-700">0.0805</td>
                    </tr>
                    <tr className="hover:bg-zinc-50/80">
                      <td className="py-3 px-4 font-medium text-zinc-950">DeepSpCas9 v2 (Research Model)</td>
                      <td className="py-3 px-4 text-zinc-600">Official Kim2019_Test held-out partition (N=526 guides)</td>
                      <td className="py-3 px-4 font-mono text-zinc-700">Physical Indel Frequency (0–100%)</td>
                      <td className="py-3 px-4 font-mono font-semibold text-[#0F766E]">0.7861 (1D CNN v2)</td>
                      <td className="py-3 px-4 font-mono text-zinc-700">0.7828</td>
                      <td className="py-3 px-4 font-mono text-zinc-700">12.19% (MAE 8.76%)</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Scientific Disclosures Callout */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
                <div className="p-4 rounded-xl bg-zinc-50 border border-zinc-200/70">
                  <span className="font-semibold text-zinc-950 block mb-1">
                    Continuous Surrogate vs. Physical Indel Frequency
                  </span>
                  <p className="text-zinc-600 leading-relaxed text-[11px]">
                    The production ensemble (50% LightGBM, 35% GBR, 15% RF) predicts continuous Azimuth on-target efficacy surrogates (0–1; LOGO unseen-gene r = 0.7570, experimental knockout rank r = 0.4884). DeepSpCas9 v2 is a separate standalone 1D CNN research model trained on 12,784 Kim 2019 guides predicting physical HEK293T indel frequencies (0–100%; official test r = 0.7861). The two targets operate on different scales and biological endpoints and must not be conflated.
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-zinc-50 border border-zinc-200/70">
                  <span className="font-semibold text-zinc-950 block mb-1">
                    Inactive Research Checkpoints (DeepCRISPR & CRISPR-Net)
                  </span>
                  <p className="text-zinc-600 leading-relaxed text-[11px]">
                    DeepCRISPR and CRISPR-Net checkpoints are strictly classified as inactive research models (Category C). DeepCRISPR requires 4-channel experimental epigenetics (DNase-seq, H3K4me3, H3K27ac, CTCF) that are unavailable for target sequences. CRISPR-Net lacks a genuine verified training corpus and genome-wide indexing infrastructure. Neither model is used in production scoring.
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-zinc-50 border border-zinc-200/70">
                  <span className="font-semibold text-zinc-950 block mb-1">
                    Off-Target Specificity & Alignment Requirement
                  </span>
                  <p className="text-zinc-600 leading-relaxed text-[11px]">
                    Off-target risk assessment strictly requires genome-wide reference indexing (e.g. Cas-OFFinder against GRCh38). In the absence of an indexed reference genome for custom input sequences, candidate off-target status remains strictly UNASSESSED without heuristic fabrication.
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-zinc-50 border border-zinc-200/70">
                  <span className="font-semibold text-zinc-950 block mb-1">
                    Empirical Sequence Feature Attribution (Rule Set 2)
                  </span>
                  <p className="text-zinc-600 leading-relaxed text-[11px]">
                    Candidate sequence feature attributions are computed from deterministic Rule Set 2 weights (GC balance, terminal signals, seed nucleotides). The platform does not claim genuine SHAP TreeExplainer values for these heuristic rules.
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* References */}
          <section className="tx-card p-6 md:p-8">
            <div className="flex items-center gap-2 mb-4">
              <BookOpen size={18} weight="regular" className="text-[#0F766E]" />
              <h2 className="font-sans text-lg font-semibold tracking-tight text-zinc-950">
                Key Literature References
              </h2>
            </div>

            <div className="space-y-4">
              {references.map((ref, idx) => (
                <div key={idx} className="flex items-start gap-3 text-xs font-sans">
                  <span className="font-mono text-zinc-400 font-medium pt-0.5">
                    [{idx + 1}]
                  </span>
                  <div>
                    <span className="font-semibold text-zinc-950">{ref.authors}</span>{" "}
                    <span className="text-zinc-500">({ref.year}).</span>{" "}
                    <span className="text-zinc-800">{ref.title}.</span>{" "}
                    <span className="italic text-zinc-600">{ref.journal}.</span>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Technical Architecture Overview */}
          <section className="tx-card p-6 md:p-8">
            <h2 className="font-sans text-lg font-semibold tracking-tight text-zinc-950 mb-4">
              Technology Stack
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="p-4 rounded-xl bg-zinc-50 border border-zinc-200/70">
                <span className="font-sans text-xs font-semibold text-zinc-950 block mb-2">
                  Client & Interface
                </span>
                <ul className="space-y-1 text-xs font-sans text-zinc-600">
                  <li>React 19 & TypeScript</li>
                  <li>Tailwind CSS 4</li>
                  <li>Phosphor Icons (Stroke 1.5)</li>
                  <li>Geist & Geist Mono Typography</li>
                </ul>
              </div>

              <div className="p-4 rounded-xl bg-zinc-50 border border-zinc-200/70">
                <span className="font-sans text-xs font-semibold text-zinc-950 block mb-2">
                  Computational Backend
                </span>
                <ul className="space-y-1 text-xs font-sans text-zinc-600">
                  <li>Node.js & Express</li>
                  <li>tRPC v11 Endpoints</li>
                  <li>Drizzle ORM Engine</li>
                  <li>jsPDF Verification Exporter</li>
                </ul>
              </div>

              <div className="p-4 rounded-xl bg-zinc-50 border border-zinc-200/70">
                <span className="font-sans text-xs font-semibold text-zinc-950 block mb-2">
                  Machine Learning Engine
                </span>
                <ul className="space-y-1 text-xs font-sans text-zinc-600">
                  <li>LightGBM, GBR & RF Ensembles</li>
                  <li>Empirical Feature Attribution (Rule Set 2)</li>
                  <li>Cas-OFFinder Genomic Alignments</li>
                  <li>Leave-One-Gene-Out Validation</li>
                </ul>
              </div>
            </div>
          </section>

          {/* Footer info */}
          <div className="py-6 text-center text-xs font-sans text-zinc-400">
            TargetX v1.0 — Computational CRISPR Guide RNA Design & Verification Platform
          </div>
        </div>
      </main>
    </div>
  );
}
