/*
 * Screen One — Pipeline Overview & Target Configuration (/pipeline)
 * Presents the 8-stage connected architecture overview, target/organism specification,
 * active session continuity links (without auto-re-running), and single-flight Launch Pipeline
 * that initiates the backend workflow and transitions into Screen Two (/pipeline/execution).
 */
import { useState, useMemo, useRef } from "react";
import { motion } from "framer-motion";
import { useLocation } from "wouter";
import Sidebar from "@/components/Sidebar";
import TopBar from "@/components/TopBar";
import { Badge } from "@/components/ui/badge";
import { useProject } from "@/contexts/ProjectContext";
import { STAGE_STUDIO_SPECS, formatProjectRunId } from "@/lib/executionStudioHelpers";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";
import {
  Brain,
  Dna,
  Target,
  Flask,
  ChartBar,
  ShieldCheck,
  Sparkle,
  FileText,
  Play,
  CircleNotch,
  ArrowRight,
  ArrowSquareOut,
  Eye,
  WarningCircle,
} from "@phosphor-icons/react";
import { toast } from "sonner";

const stageIcons = [Brain, Dna, Target, Flask, ChartBar, ShieldCheck, Sparkle, FileText];

const supportedOrganisms = [
  { id: "human", name: "Human", genome: "hg38", latin: "Homo sapiens", category: "Biomedical", keywords: ["human", "human being", "human beings", "hg38", "homo sapiens", "tp53", "casp3", "brca1", "egfr", "hek293", "cancer", "tumor", "patient", "medical", "cardiovascular"] },
  { id: "mouse", name: "Mouse", genome: "mm39", latin: "Mus musculus", category: "Preclinical Model", keywords: ["mouse", "mm39", "mus musculus", "murine", "rodent", "preclinical"] },
  { id: "rice", name: "Rice", genome: "IRGSP-1.0", latin: "Oryza sativa", category: "Crop / AgBiotech", keywords: ["rice", "irgsp", "oryza", "oryza sativa", "aba", "drought", "osdreb1a", "crop", "paddy"] },
  { id: "maize", name: "Maize / Corn", genome: "Zm-B73", latin: "Zea mays", category: "Crop / AgBiotech", keywords: ["maize", "corn", "zea mays", "b73", "grain", "agriculture"] },
  { id: "wheat", name: "Wheat", genome: "IWGSC", latin: "Triticum aestivum", category: "Crop / AgBiotech", keywords: ["wheat", "triticum", "triticum aestivum", "iwgsc", "rust", "bread wheat"] },
  { id: "soybean", name: "Soybean", genome: "Wm82", latin: "Glycine max", category: "Crop / AgBiotech", keywords: ["soybean", "soy", "glycine max", "wm82", "nodulation", "oilseed"] },
  { id: "tomato", name: "Tomato", genome: "SL4.0", latin: "Solanum lycopersicum", category: "Crop / AgBiotech", keywords: ["tomato", "lycopersicum", "sl4.0", "fruit", "horticulture"] },
  { id: "zebrafish", name: "Zebrafish", genome: "GRCz11", latin: "Danio rerio", category: "Preclinical Model", keywords: ["zebrafish", "danio rerio", "grcz11", "embryo", "fish", "developmental"] },
  { id: "drosophila", name: "Fruit Fly", genome: "dm6", latin: "Drosophila melanogaster", category: "Preclinical Model", keywords: ["drosophila", "fruit fly", "melanogaster", "dm6", "fly", "invertebrate"] },
  { id: "celegans", name: "C. elegans", genome: "ce11", latin: "Caenorhabditis elegans", category: "Preclinical Model", keywords: ["c. elegans", "elegans", "caenorhabditis", "ce11", "worm", "nematode", "aging"] },
  { id: "cho", name: "CHO Cells", genome: "CriGri", latin: "Cricetulus griseus", category: "Biomanufacturing", keywords: ["cho", "cho cell", "cho cells", "chinese hamster", "crigri", "antibody", "biomanufacturing", "monoclonal"] },
  { id: "ecoli", name: "E. coli", genome: "K12", latin: "Escherichia coli", category: "Microbial", keywords: ["e. coli", "ecoli", "escherichia", "k12", "bacteria", "microbial"] },
  { id: "yeast", name: "Yeast", genome: "S288C", latin: "Saccharomyces cerevisiae", category: "Microbial", keywords: ["yeast", "s. cerevisiae", "saccharomyces", "s288c", "fermentation"] },
  { id: "arabidopsis", name: "Arabidopsis", genome: "TAIR10", latin: "Arabidopsis thaliana", category: "Crop / AgBiotech", keywords: ["arabidopsis", "a. thaliana", "thaliana", "tair10", "model plant"] },
  { id: "algae", name: "Green Algae", genome: "v5.5", latin: "Chlamydomonas reinhardtii", category: "Biomanufacturing", keywords: ["algae", "chlamydomonas", "reinhardtii", "photosynthesis", "biofuel", "carbon capture"] },
  { id: "aav", name: "AAV / Vector", genome: "AAV9/LV", latin: "Viral Delivery Vector", category: "Gene Therapy Vector", keywords: ["aav", "aav9", "aav5", "lentivirus", "vector", "car-t", "viral", "gene therapy", "delivery"] },
];

function detectOrganismFromGoal(text: string) {
  const lower = text.toLowerCase();
  for (const org of supportedOrganisms) {
    if (org.keywords.some((kw) => lower.includes(kw))) {
      return org;
    }
  }
  return supportedOrganisms[0];
}

export default function Pipeline() {
  const { activeProjectId, setActiveProjectId } = useProject();
  const [, setLocation] = useLocation();

  const [goal, setGoal] = useState(
    "Improve drought resistance in rice (Oryza sativa) by targeting ABA signaling pathways"
  );
  const [customSequence, setCustomSequence] = useState("");
  const [inputMode, setInputMode] = useState<"nlp" | "gene" | "sequence">("nlp");
  const [overrideOrganismId, setOverrideOrganismId] = useState<string | null>(null);
  const [organismCategory, setOrganismCategory] = useState<string>("All");
  const [selectedArchStage, setSelectedArchStage] = useState<number>(0);
  const [launchError, setLaunchError] = useState<string | null>(null);
  const [isLaunching, setIsLaunching] = useState<boolean>(false);
  const launchingRef = useRef<boolean>(false);

  const activeOrganism = overrideOrganismId
    ? supportedOrganisms.find((o) => o.id === overrideOrganismId) || detectOrganismFromGoal(goal)
    : detectOrganismFromGoal(goal);

  // Read-only lookup of current active session project for continuity links (never triggers execution)
  const activeProjectQuery = trpc.projects.get.useQuery(
    { projectId: activeProjectId },
    { enabled: activeProjectId > 0, retry: 1 }
  );

  const createProjectMutation = trpc.projects.create.useMutation();
  const runPipelineMutation = trpc.pipeline.runPipeline.useMutation();

  const activeProject = activeProjectQuery.data;
  const activeRunId = useMemo(
    () => formatProjectRunId(activeProject as any, activeProject?.id),
    [activeProject]
  );

  const selectedSpec = STAGE_STUDIO_SPECS[selectedArchStage] || STAGE_STUDIO_SPECS[0];

  const handleLaunchPipeline = async () => {
    // Prevent duplicate execution from rapid double-clicks
    if (launchingRef.current || isLaunching) return;

    let inputStr = "";
    if (inputMode === "sequence") {
      inputStr = customSequence.trim();
      if (!inputStr) {
        toast.error("Please enter a DNA sequence to analyze.");
        return;
      }
    } else if (inputMode === "gene") {
      inputStr = goal.trim();
      if (!inputStr) {
        toast.error("Please enter a gene symbol.");
        return;
      }
    } else {
      inputStr = goal.trim();
      if (!inputStr) {
        toast.error("Please describe your biological target.");
        return;
      }
    }

    launchingRef.current = true;
    setIsLaunching(true);
    setLaunchError(null);

    try {
      const targetGene = inputMode === "gene" ? inputStr : undefined;
      const targetSeq = inputMode === "sequence" ? inputStr : undefined;
      const projectName =
        inputMode === "sequence"
          ? `DNA Sequence (${inputStr.slice(0, 16)}...)`
          : `CRISPR Target: ${inputStr.slice(0, 32)}`;

      const newProject = await createProjectMutation.mutateAsync({
        name: projectName,
        description: `TargetX analysis for ${activeOrganism.name} (${activeOrganism.genome})`,
        organism: activeOrganism.name,
        genome: activeOrganism.genome,
        pamType: "NGG",
        inputMode,
        inputText: inputStr,
        targetGene,
        targetSequence: targetSeq,
      });

      setActiveProjectId(newProject.id);

      await runPipelineMutation.mutateAsync({
        projectId: newProject.id,
        inputMode,
        inputText: inputStr,
      });

      toast.success(`Launched Project #${newProject.id} — transitioning to Execution Studio.`);
      setLocation(`/pipeline/execution?projectId=${newProject.id}`);
    } catch (err) {
      console.error("[Pipeline Overview] Launch failed:", err);
      const msg = err instanceof Error ? err.message : "Failed to launch pipeline.";
      setLaunchError(msg);
      toast.error(msg);
      launchingRef.current = false;
      setIsLaunching(false);
    }
  };

  return (
    <div className="flex min-h-[100dvh] circuit-bg">
      <Sidebar />

      <main className="flex-1 min-w-0 flex flex-col min-h-[100dvh]">
        <TopBar
          title="Pipeline Overview"
          subtitle="Configure target DNA or gene locus and launch the 8-stage CRISPR workflow"
          pipelineStage={isLaunching ? "Launching..." : "Overview"}
        />

        <div className="mx-auto w-full max-w-[1440px] px-6 md:px-10 xl:px-12 py-8 md:py-12">
          {/* Active Session Continuity Bar (read-only links to existing Execution / Results) */}
          {activeProject && (
            <div className="tx-card p-5 mb-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2 mb-1">
                  <span className="font-sans text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                    Active Session Continuity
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
                      Run {activeRunId}
                    </Badge>
                  )}
                  <Badge
                    variant="outline"
                    className="font-mono text-[10px] uppercase bg-zinc-50 border-zinc-200 text-zinc-700"
                  >
                    {activeProject.status}
                  </Badge>
                </div>
                <p className="font-sans text-xs text-zinc-700">
                  <strong className="text-zinc-950">{activeProject.name}</strong>
                  {activeProject.targetGene ? ` · Gene: ${activeProject.targetGene}` : ""} ·{" "}
                  {activeProject.organism} ({activeProject.genome})
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setLocation(`/pipeline/execution?projectId=${activeProject.id}`)}
                  className="tx-btn-secondary px-3.5 h-9 text-xs font-medium flex items-center gap-1.5"
                >
                  <Eye size={14} />
                  Open Execution Studio
                </button>
                {activeProject.status === "complete" && (
                  <button
                    type="button"
                    onClick={() => setLocation(`/results?projectId=${activeProject.id}`)}
                    className="tx-btn-secondary px-3.5 h-9 text-xs font-medium flex items-center gap-1.5"
                  >
                    <ArrowSquareOut size={14} />
                    View Results
                  </button>
                )}
              </div>
            </div>
          )}

          {launchError && (
            <div className="tx-card p-5 mb-6 border-rose-200 bg-rose-50/60 flex items-start gap-3">
              <WarningCircle size={20} weight="fill" className="text-rose-600 shrink-0 mt-0.5" />
              <div>
                <span className="font-sans text-sm font-semibold text-rose-950 block">
                  Unable to Launch Pipeline
                </span>
                <span className="font-sans text-xs text-rose-800 mt-0.5 block">
                  {launchError}
                </span>
              </div>
            </div>
          )}

          {/* Connected Eight-Stage Architecture Visualization (Screen One Signature) */}
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2 }}
            className="tx-card p-6 md:p-7 mb-8"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
              <div>
                <div className="flex items-center gap-2 text-[11px] font-mono text-zinc-500 mb-1">
                  <span className="text-[#0F766E] font-semibold">1. Pipeline Overview</span>
                  <ArrowRight size={11} />
                  <span>2. Scientific Execution Studio</span>
                  <ArrowRight size={11} />
                  <span>3. Analysis Results</span>
                </div>
                <h2 className="font-sans text-base font-semibold text-zinc-950">
                  Eight-Stage CRISPR Design Architecture
                </h2>
              </div>
              <span className="font-sans text-xs text-zinc-500">
                Select any stage node below to preview its scientific execution basis
              </span>
            </div>

            <div className="overflow-x-auto pb-2">
              <div className="min-w-[880px] flex items-stretch gap-1">
                {STAGE_STUDIO_SPECS.map((spec, idx) => {
                  const Icon = stageIcons[idx] || Brain;
                  const isSelected = selectedArchStage === idx;
                  return (
                    <div key={spec.key} className="flex items-center flex-1 min-w-0">
                      <button
                        type="button"
                        onClick={() => setSelectedArchStage(idx)}
                        className={`w-full text-left p-3 rounded-2xl border transition-all duration-150 ${
                          isSelected
                            ? "bg-teal-50/60 border-[#0F766E] ring-2 ring-[#0F766E]/20 shadow-xs"
                            : "bg-white border-zinc-200/80 hover:border-[#0F766E]/60 shadow-2xs"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 mb-1.5">
                          <span className="font-mono text-[10px] font-semibold text-zinc-500">
                            0{idx + 1}
                          </span>
                          <Icon
                            size={14}
                            weight="regular"
                            className={isSelected ? "text-[#0F766E]" : "text-zinc-500"}
                          />
                        </div>
                        <div className="font-sans text-xs font-semibold text-zinc-950 truncate">
                          {spec.shortLabel}
                        </div>
                        <div className="font-mono text-[9px] text-zinc-500 truncate mt-1">
                          {spec.methodologyTag}
                        </div>
                      </button>

                      {idx < STAGE_STUDIO_SPECS.length - 1 && (
                        <ArrowRight
                          size={13}
                          weight="bold"
                          className="mx-0.5 text-[#0F766E]/55 shrink-0"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Selected Architecture Stage Preview */}
            <div className="mt-4 pt-4 border-t border-zinc-200/70 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
              <div>
                <div className="flex items-center gap-2 mb-0.5">
                  <span className="font-mono text-[11px] font-semibold text-[#0F766E]">
                    STAGE {selectedSpec.order + 1}: {selectedSpec.title}
                  </span>
                  <Badge
                    variant="outline"
                    className="font-mono text-[10px] bg-zinc-50 border-zinc-200 text-zinc-700"
                  >
                    {selectedSpec.methodologyTag}
                  </Badge>
                </div>
                <p className="font-sans text-zinc-600 leading-relaxed">
                  {selectedSpec.methodBasis}
                </p>
              </div>
              <span className="font-mono text-[10px] text-zinc-500 shrink-0 bg-zinc-50 px-2.5 py-1 rounded-lg border border-zinc-200/70">
                {selectedSpec.observabilityScope}
              </span>
            </div>
          </motion.div>

          {/* Biological Target Specification & Launch Card */}
          <div className="tx-card p-6 md:p-8 mb-8">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 pb-5 border-b border-zinc-200/60">
              <div>
                <h3 className="font-sans text-base font-semibold text-zinc-950 flex items-center gap-2">
                  <Brain size={18} weight="regular" className="text-[#0F766E]" />
                  Biological Target Specification
                </h3>
                <p className="font-sans text-xs text-zinc-500 mt-0.5">
                  Specify your research objective, target gene identifier, or raw genomic sequence.
                </p>
              </div>

              <div className="flex items-center gap-1.5 p-1 rounded-xl bg-zinc-100 border border-zinc-200/60">
                {(
                  [
                    { id: "nlp", label: "Natural Language" },
                    { id: "gene", label: "Gene Symbol" },
                    { id: "sequence", label: "DNA Sequence" },
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    disabled={isLaunching}
                    onClick={() => setInputMode(mode.id)}
                    className={`px-3 py-1.5 text-xs font-sans font-medium rounded-lg transition-all ${
                      inputMode === mode.id
                        ? "bg-white text-zinc-950 font-semibold shadow-2xs border border-zinc-200/80"
                        : "text-zinc-600 hover:text-zinc-950"
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-4">
              {inputMode === "nlp" && (
                <div className="flex flex-col gap-2">
                  <label
                    htmlFor="goal-textarea"
                    className="font-sans text-xs font-semibold text-zinc-900"
                  >
                    Natural Language Research Objective
                  </label>
                  <Textarea
                    id="goal-textarea"
                    disabled={isLaunching}
                    value={goal}
                    onChange={(e) => setGoal(e.target.value)}
                    placeholder="Describe your editing intent (e.g., target OsDREB1A to enhance osmotic tolerance in Oryza sativa)..."
                    className="bg-white border-zinc-200/80 rounded-xl text-zinc-900 font-sans text-sm focus-visible:ring-2 focus-visible:ring-[#0F766E] min-h-[96px] shadow-2xs"
                  />
                  <span className="font-sans text-xs text-zinc-500">
                    The NLP parser extracts organism, gene symbol, and knock-out/knock-in intent automatically.
                  </span>
                </div>
              )}

              {inputMode === "sequence" && (
                <div className="flex flex-col gap-2">
                  <label
                    htmlFor="sequence-textarea"
                    className="font-sans text-xs font-semibold text-zinc-900"
                  >
                    Target Genomic DNA Sequence (FASTA or Raw)
                  </label>
                  <Textarea
                    id="sequence-textarea"
                    disabled={isLaunching}
                    value={customSequence}
                    onChange={(e) => setCustomSequence(e.target.value)}
                    placeholder="Paste 5' to 3' nucleotide sequence (canonical A, C, G, T only)..."
                    className="bg-white border-zinc-200/80 rounded-xl text-zinc-900 font-mono text-xs focus-visible:ring-2 focus-visible:ring-[#0F766E] min-h-[96px] uppercase shadow-2xs"
                  />
                  <span className="font-sans text-xs text-zinc-500">
                    Supports canonical nucleotides. SpCas9 PAM sites (5'-NGG-3') will be detected on both strands.
                  </span>
                </div>
              )}

              {inputMode === "gene" && (
                <div className="flex flex-col gap-2">
                  <label
                    htmlFor="gene-input"
                    className="font-sans text-xs font-semibold text-zinc-900"
                  >
                    Gene Symbol or Transcript ID
                  </label>
                  <Input
                    id="gene-input"
                    disabled={isLaunching}
                    value={goal}
                    onChange={(e) => setGoal(e.target.value)}
                    placeholder="e.g., OsbZIP23, OsDREB1A, TP53, BRCA1"
                    className="bg-white border-zinc-200/80 rounded-xl text-zinc-900 font-sans text-sm focus-visible:ring-2 focus-visible:ring-[#0F766E] shadow-2xs"
                  />
                  <span className="font-sans text-xs text-zinc-500">
                    Matches curated rice IRGSP-1.0 exon references and mammalian reference loci.
                  </span>
                </div>
              )}

              {/* Parameters & Primary Launch Action */}
              <div className="pt-4 flex flex-col md:flex-row md:items-center justify-between gap-4 border-t border-zinc-200/60">
                <div className="flex flex-wrap items-center gap-4 text-xs font-sans text-zinc-600">
                  <span>
                    PAM: <strong className="text-zinc-950 font-medium">SpCas9 (NGG)</strong>
                  </span>
                  <span className="text-zinc-300">·</span>
                  <span>
                    Organism:{" "}
                    <strong className="text-zinc-950 font-medium">
                      {activeOrganism.name} ({activeOrganism.genome})
                    </strong>
                    <span className="ml-1.5 text-[10px] text-[#0F766E] bg-teal-50 px-1.5 py-0.5 rounded border border-teal-200/60 font-medium">
                      {overrideOrganismId ? "Manual" : "Auto-Detected"}
                    </span>
                  </span>
                  <span className="text-zinc-300">·</span>
                  <span>
                    ML Models:{" "}
                    <strong className="text-[#0F766E] font-medium">
                      Azimuth Surrogate Ensemble + DeepSpCas9 v2
                    </strong>
                  </span>
                </div>

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={handleLaunchPipeline}
                    disabled={isLaunching || createProjectMutation.isPending || runPipelineMutation.isPending}
                    className="tx-btn-primary px-6 h-11 text-xs font-medium flex items-center gap-2 shadow-sm disabled:opacity-70 disabled:cursor-not-allowed"
                  >
                    {isLaunching ? (
                      <>
                        <CircleNotch size={15} className="animate-spin text-white" />
                        Initiating Run...
                      </>
                    ) : (
                      <>
                        <Play size={15} weight="fill" className="text-white" />
                        Launch Pipeline
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Reference Overview Cards (Preserved TargetX Overview Details) */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="tx-card p-6 md:p-7">
              <div className="flex items-center justify-between mb-3">
                <span className="font-sans text-xs font-semibold uppercase tracking-wider text-zinc-500 block">
                  Reference Organisms
                </span>
                {overrideOrganismId && (
                  <button
                    type="button"
                    onClick={() => setOverrideOrganismId(null)}
                    className="text-[11px] font-sans text-[#0F766E] hover:underline"
                  >
                    Reset Auto-Detect
                  </button>
                )}
              </div>

              <div className="flex gap-1 mb-3 overflow-x-auto pb-1 scrollbar-none">
                {["All", "Biomedical", "Crop / AgBiotech", "Preclinical Model", "Biomanufacturing"].map(
                  (cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setOrganismCategory(cat)}
                      className={`px-2 py-0.5 text-[10px] font-sans rounded-md transition-colors ${
                        organismCategory === cat
                          ? "bg-zinc-900 text-white font-medium"
                          : "text-zinc-600 hover:text-zinc-900 bg-zinc-100"
                      }`}
                    >
                      {cat}
                    </button>
                  )
                )}
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs font-sans max-h-[220px] overflow-y-auto pr-1">
                {supportedOrganisms
                  .filter((org) => organismCategory === "All" || org.category === organismCategory)
                  .map((org) => {
                    const isSelected = activeOrganism.id === org.id;
                    return (
                      <button
                        key={org.id}
                        type="button"
                        onClick={() => setOverrideOrganismId(org.id)}
                        className={`p-2.5 rounded-xl border text-left transition-all ${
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
            </div>

            <div className="tx-card p-6 md:p-7">
              <span className="font-sans text-xs font-semibold uppercase tracking-wider text-zinc-500 block mb-3">
                Execution Stages (1–8)
              </span>
              <div className="space-y-2 text-xs font-sans">
                {STAGE_STUDIO_SPECS.map((spec, idx) => {
                  const Icon = stageIcons[idx] || Brain;
                  return (
                    <div key={spec.key} className="flex items-center gap-2.5 text-zinc-700">
                      <Icon size={16} weight="regular" className="text-zinc-500 flex-shrink-0" />
                      <span>
                        {idx + 1}. {spec.title}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="tx-card p-6 md:p-7">
              <span className="font-sans text-xs font-semibold uppercase tracking-wider text-zinc-500 block mb-3">
                Scientific Safeguards &amp; Defaults
              </span>
              <div className="space-y-2 text-xs font-sans">
                <div className="flex justify-between py-1 border-b border-zinc-200/50">
                  <span className="text-zinc-500">PAM Specificity</span>
                  <span className="font-mono font-medium text-zinc-950">5'-NGG-3' (SpCas9)</span>
                </div>
                <div className="flex justify-between py-1 border-b border-zinc-200/50">
                  <span className="text-zinc-500">Guide Length</span>
                  <span className="font-mono font-medium text-zinc-950">20 nucleotides</span>
                </div>
                <div className="flex justify-between py-1 border-b border-zinc-200/50">
                  <span className="text-zinc-500">ML Surrogates</span>
                  <span className="font-mono font-medium text-[#0F766E]">
                    LGB · GBR · RF · DeepSpCas9
                  </span>
                </div>
                <div className="flex justify-between py-1">
                  <span className="text-zinc-500">Off-target Alignment</span>
                  <span className="font-mono font-medium text-amber-600">
                    UNASSESSED without index
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
