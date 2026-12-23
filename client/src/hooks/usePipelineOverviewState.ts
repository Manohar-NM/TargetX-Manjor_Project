import { useState, useMemo, useRef } from "react";
import { useLocation } from "wouter";
import { useProject } from "@/contexts/ProjectContext";
import { STAGE_STUDIO_SPECS, formatProjectRunId } from "@/lib/executionStudioHelpers";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";

export const SUPPORTED_ORGANISMS = [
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

export function detectOrganismFromGoal(text: string) {
  const lower = text.toLowerCase();
  for (const org of SUPPORTED_ORGANISMS) {
    if (org.keywords.some((kw) => lower.includes(kw))) {
      return org;
    }
  }
  return SUPPORTED_ORGANISMS[0];
}

export function usePipelineOverviewState() {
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
    ? SUPPORTED_ORGANISMS.find((o) => o.id === overrideOrganismId) || detectOrganismFromGoal(goal)
    : detectOrganismFromGoal(goal);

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

  return {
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
    selectedArchStage,
    setSelectedArchStage,
    launchError,
    isLaunching,
    isLaunchPending:
      isLaunching || createProjectMutation.isPending || runPipelineMutation.isPending,
    activeOrganism,
    activeProject,
    activeRunId,
    selectedSpec,
    handleLaunchPipeline,
    navigate: setLocation,
  };
}

export type PipelineOverviewState = ReturnType<typeof usePipelineOverviewState>;
