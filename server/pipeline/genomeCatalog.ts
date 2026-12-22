export interface GenomeCatalogEntry {
  assemblyId: string;
  aliases: string[];
  organism: string;
  organismAliases: string[];
  refseqAccession: string;
  genbankAccession: string;
  fallbackAssemblyAccession?: string;
  approxCompressedMb: number;
  source: string;
}

/**
 * Verified official NCBI genome catalog covering all cellular TargetX organisms.
 * Viral vectors (AAV/LV) lack a fixed cellular host genome unless specified separately.
 */
export const GENOME_ASSEMBLY_CATALOG: GenomeCatalogEntry[] = [
  {
    assemblyId: "GRCh38",
    aliases: ["hg38", "grch38", "grch38.p14", "gcf_000001405"],
    organism: "Homo sapiens",
    organismAliases: ["human", "homo sapiens"],
    refseqAccession: "GCF_000001405.40",
    genbankAccession: "GCA_000001405.29",
    approxCompressedMb: 950,
    source: "NCBI RefSeq GRCh38.p14",
  },
  {
    assemblyId: "mm39",
    aliases: ["mm39", "grcm39", "gcf_000001635"],
    organism: "Mus musculus",
    organismAliases: ["mouse", "mus musculus"],
    refseqAccession: "GCF_000001635.27",
    genbankAccession: "GCA_000001635.9",
    approxCompressedMb: 800,
    source: "NCBI RefSeq GRCm39",
  },
  {
    assemblyId: "IRGSP-1.0",
    aliases: ["irgsp-1.0", "irgsp1", "msu7", "gcf_001433935"],
    organism: "Oryza sativa",
    organismAliases: ["rice", "oryza sativa"],
    refseqAccession: "GCF_001433935.1",
    genbankAccession: "GCA_001433935.1",
    approxCompressedMb: 110,
    source: "NCBI RefSeq IRGSP-1.0",
  },
  {
    assemblyId: "Zm-B73",
    aliases: ["zm-b73", "b73", "nam-5.0", "gcf_902167145"],
    organism: "Zea mays",
    organismAliases: ["maize", "corn", "zea mays"],
    refseqAccession: "GCF_902167145.1",
    genbankAccession: "GCA_902167145.1",
    approxCompressedMb: 650,
    source: "NCBI RefSeq Zm-B73-REFERENCE-NAM-5.0",
  },
  {
    assemblyId: "IWGSC",
    aliases: ["iwgsc", "iwgsc_cs_refseq_v2.1", "gcf_018294505"],
    organism: "Triticum aestivum",
    organismAliases: ["wheat", "triticum aestivum"],
    refseqAccession: "GCF_018294505.1",
    genbankAccession: "GCA_018294505.1",
    approxCompressedMb: 4200,
    source: "NCBI RefSeq IWGSC CS RefSeq v2.1",
  },
  {
    assemblyId: "Wm82",
    aliases: ["wm82", "glycine_max_v4.0", "gcf_000004515"],
    organism: "Glycine max",
    organismAliases: ["soybean", "soy", "glycine max"],
    refseqAccession: "GCF_000004515.6",
    genbankAccession: "GCA_000004515.5",
    approxCompressedMb: 300,
    source: "NCBI RefSeq Glycine_max_v4.0",
  },
  {
    assemblyId: "SL4.0",
    aliases: ["sl4.0", "sl3.1", "sl2.50", "gcf_000188115", "gca_000188115"],
    organism: "Solanum lycopersicum",
    organismAliases: ["tomato", "solanum lycopersicum"],
    refseqAccession: "GCF_000188115.5",
    genbankAccession: "GCA_000188115.4",
    fallbackAssemblyAccession: "GCF_036512215.1",
    approxCompressedMb: 240,
    source: "NCBI Tomato Reference Assembly",
  },
  {
    assemblyId: "GRCz11",
    aliases: ["grcz11", "danrer11", "gcf_000002035"],
    organism: "Danio rerio",
    organismAliases: ["zebrafish", "danio rerio"],
    refseqAccession: "GCF_000002035.6",
    genbankAccession: "GCA_000002035.4",
    approxCompressedMb: 450,
    source: "NCBI RefSeq GRCz11",
  },
  {
    assemblyId: "dm6",
    aliases: ["dm6", "bdgp6", "release_6", "gcf_000001215"],
    organism: "Drosophila melanogaster",
    organismAliases: ["fruit fly", "drosophila", "drosophila melanogaster"],
    refseqAccession: "GCF_000001215.4",
    genbankAccession: "GCA_000001215.4",
    approxCompressedMb: 45,
    source: "NCBI RefSeq Release 6 (dm6)",
  },
  {
    assemblyId: "ce11",
    aliases: ["ce11", "wbcel235", "gcf_000002985"],
    organism: "Caenorhabditis elegans",
    organismAliases: ["c. elegans", "caenorhabditis elegans"],
    refseqAccession: "GCF_000002985.6",
    genbankAccession: "GCA_000002985.3",
    approxCompressedMb: 30,
    source: "NCBI RefSeq WBcel235 (ce11)",
  },
  {
    assemblyId: "CriGri",
    aliases: ["crigri", "crigri-picrh-1.0", "gcf_003668045"],
    organism: "Cricetulus griseus",
    organismAliases: ["cho", "cho cells", "cricetulus griseus", "chinese hamster"],
    refseqAccession: "GCF_003668045.3",
    genbankAccession: "GCA_003668045.3",
    approxCompressedMb: 680,
    source: "NCBI RefSeq CriGri-PICRH-1.0",
  },
  {
    assemblyId: "K12",
    aliases: ["k12", "k-12", "mg1655", "asm584v2", "gcf_000005845"],
    organism: "Escherichia coli",
    organismAliases: ["e. coli", "ecoli", "escherichia coli"],
    refseqAccession: "GCF_000005845.2",
    genbankAccession: "GCA_000005845.2",
    approxCompressedMb: 2,
    source: "NCBI RefSeq E. coli K-12 MG1655",
  },
  {
    assemblyId: "S288C",
    aliases: ["s288c", "r64", "saccer3", "gcf_000146045"],
    organism: "Saccharomyces cerevisiae",
    organismAliases: ["yeast", "saccharomyces cerevisiae", "s. cerevisiae"],
    refseqAccession: "GCF_000146045.2",
    genbankAccession: "GCA_000146045.2",
    approxCompressedMb: 4,
    source: "NCBI RefSeq R64 (S288C)",
  },
  {
    assemblyId: "TAIR10",
    aliases: ["tair10", "tair10.1", "gcf_000001735"],
    organism: "Arabidopsis thaliana",
    organismAliases: ["arabidopsis", "arabidopsis thaliana", "a. thaliana"],
    refseqAccession: "GCF_000001735.4",
    genbankAccession: "GCA_000001735.2",
    approxCompressedMb: 36,
    source: "NCBI RefSeq TAIR10.1",
  },
  {
    assemblyId: "v5.5",
    aliases: ["v5.5", "chlamydomonas_reinhardtii_v5.5", "gcf_000002595"],
    organism: "Chlamydomonas reinhardtii",
    organismAliases: ["green algae", "algae", "chlamydomonas reinhardtii"],
    refseqAccession: "GCF_000002595.2",
    genbankAccession: "GCA_000002595.3",
    approxCompressedMb: 35,
    source: "NCBI RefSeq Chlamydomonas v5.5",
  },
];

export function findCatalogEntry(
  genomeName?: string | null,
  organism?: string | null
): GenomeCatalogEntry | null {
  const gLower = (genomeName || "").trim().toLowerCase();
  const orgLower = (organism || "").trim().toLowerCase();

  if (gLower) {
    for (const entry of GENOME_ASSEMBLY_CATALOG) {
      if (
        entry.assemblyId.toLowerCase() === gLower ||
        entry.refseqAccession.toLowerCase() === gLower ||
        entry.genbankAccession.toLowerCase() === gLower ||
        entry.aliases.some((a) => gLower.includes(a))
      ) {
        return entry;
      }
    }
  }

  if (orgLower) {
    for (const entry of GENOME_ASSEMBLY_CATALOG) {
      if (entry.organismAliases.some((a) => orgLower.includes(a))) {
        return entry;
      }
    }
  }

  return null;
}

/**
 * Parses full NCBI FASTA header lines (e.g.
 * ">NC_000017.11 Homo sapiens chromosome 17, GRCh38.p14 Primary Assembly"
 * or ">NC_029257.1 Oryza sativa Japonica Group DNA, chromosome 2")
 * into compact canonical chromosome names compatible with varchar(8) DB storage.
 */
export function parseFastaHeaderToCanonical(rawHeader: string): string {
  const trimmed = String(rawHeader || "").replace(/^>/, "").trim();
  if (!trimmed) return "";

  const acc = trimmed.split(/\s+/)[0];
  const lower = trimmed.toLowerCase();

  if (lower.includes("mitochondri") || /\b(mt|chrm|chrmt)\b/i.test(acc)) {
    return "chrMt";
  }
  if (lower.includes("chloroplast") || lower.includes("plastid") || /\b(pt|chrc|chrpt)\b/i.test(acc)) {
    return "chrPt";
  }

  const chrNumMatch = trimmed.match(/\bchromosome\s+([0-9]+|[XYZWIV]+)\b/i);
  if (chrNumMatch) {
    return `chr${chrNumMatch[1].toUpperCase()}`.slice(0, 8);
  }

  const shortChrMatch = acc.match(/^chr0?([0-9]+|[XYZWIV]+)$/i);
  if (shortChrMatch) {
    return `chr${shortChrMatch[1].toUpperCase()}`.slice(0, 8);
  }

  return acc.slice(0, 8);
}
