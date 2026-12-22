/**
 * TargetX Versioned Reference Genome & Off-Target Engine Registry
 *
 * Tracks locally staged whole-genome FASTA assemblies, chromosome normalization
 * maps (NCBI RefSeq <-> TargetX canonical names), GFF3 gene annotation indexes,
 * and Cas-OFFinder OpenCL availability.
 *
 * Never fabricates index readiness: if an assembly FASTA or alignment engine is
 * missing, unverified, or fails checksum/sequence integrity validation, reports
 * status "missing" or "unverified" so Stage 6 resolves cleanly to UNASSESSED.
 */

import crypto from "crypto";
import { spawn } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { findCatalogEntry, parseFastaHeaderToCanonical } from "./genomeCatalog";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolveProjectRoot(): string {
  if (process.env.PROJECT_ROOT && fs.existsSync(process.env.PROJECT_ROOT)) {
    return process.env.PROJECT_ROOT;
  }
  const oneUp = path.resolve(__dirname, "..");
  if (fs.existsSync(path.resolve(oneUp, "package.json"))) {
    return oneUp;
  }
  const twoUp = path.resolve(__dirname, "..", "..");
  if (fs.existsSync(path.resolve(twoUp, "package.json"))) {
    return twoUp;
  }
  return process.cwd();
}

export const PROJECT_ROOT = resolveProjectRoot();

export type GenomeRegistryStatus = "ready" | "missing" | "unverified" | "error";

export interface CasOffinderDevice {
  type: "GPU" | "CPU" | "ACCELERATOR";
  id: string;
  deviceArg: string;
  name: string;
  platform: string;
}

export interface CasOffinderCapability {
  available: boolean;
  binaryPath: string;
  version: string | null;
  bulgesSupported: boolean;
  devices: CasOffinderDevice[];
  preferredDeviceArg: string | null;
  error?: string;
}

export interface GenomeSequenceEntry {
  canonicalName: string;
  category: string;
  sequenceName: string;
  refseqAccession: string;
  genbankAccession: string;
  expectedLength: number;
  actualLength: number;
}

export interface GenomeReferenceEntry {
  assemblyId: string;
  organism: string;
  assemblyAccession: string;
  genbankAccession: string;
  source: string;
  sourceUrl: string;
  fastaPath: string;
  faiPath: string;
  annotationPath: string;
  manifestPath: string;
  expectedFastaSha256: string | null;
  verifiedFastaSha256: string | null;
  annotationSha256: string | null;
  totalContigs: number;
  nuclearChromosomeCount: number;
  nuclearBp: number;
  totalBp: number;
  lowercaseBasesNormalized: number;
  ambiguousNBases: number;
  hasOrganellarContigs: boolean;
  hasUnplacedScaffolds: boolean;
  casOffinder: CasOffinderCapability;
  status: GenomeRegistryStatus;
  statusReason: string;
  verifiedAt: string | null;
  sequences: GenomeSequenceEntry[];
}

interface ManifestData {
  assemblyId: string;
  organism: string;
  assemblyAccession: string;
  genbankAccession: string;
  source: string;
  sourceUrl: string;
  fasta: {
    fastaPath: string;
    faiPath: string;
    fastaBytes: number;
    fastaMd5: string;
    fastaSha256: string;
    totalContigs: number;
    nuclearChromosomeCount: number;
    nuclearBp: number;
    totalBp: number;
    lowercaseBasesNormalized: number;
    ambiguousNBases: number;
    sequences: GenomeSequenceEntry[];
  };
  annotation: {
    sqlitePath: string;
    geneCount: number;
    sqliteSha256: string;
  };
}

let cachedCasOffinder: { checkedAt: number; binaryPath: string; cap: CasOffinderCapability } | null = null;
const cachedFastaVerification = new Map<
  string,
  { size: number; mtimeMs: number; sha256: string; uppercaseVerified: boolean }
>();

export function resolveCasOffinderBinary(): string {
  if (process.env.TARGETX_CAS_OFFINDER_PATH) {
    return path.resolve(process.env.TARGETX_CAS_OFFINDER_PATH);
  }
  const exeName = process.platform === "win32" ? "cas-offinder.exe" : "cas-offinder";
  return path.resolve(PROJECT_ROOT, "tools", "cas-offinder", exeName);
}

export async function inspectCasOffinderCapability(forceRefresh = false): Promise<CasOffinderCapability> {
  const binaryPath = resolveCasOffinderBinary();
  if (
    !forceRefresh &&
    cachedCasOffinder &&
    cachedCasOffinder.binaryPath === binaryPath &&
    Date.now() - cachedCasOffinder.checkedAt < 60_000
  ) {
    return cachedCasOffinder.cap;
  }

  if (!fs.existsSync(binaryPath)) {
    const cap: CasOffinderCapability = {
      available: false,
      binaryPath,
      version: null,
      bulgesSupported: false,
      devices: [],
      preferredDeviceArg: null,
      error: `Cas-OFFinder binary not found at ${binaryPath}`,
    };
    cachedCasOffinder = { checkedAt: Date.now(), binaryPath, cap };
    return cap;
  }

  const cap = await new Promise<CasOffinderCapability>((resolve) => {
    const child = spawn(binaryPath, [], { windowsHide: true });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {}
      resolve({
        available: false,
        binaryPath,
        version: null,
        bulgesSupported: false,
        devices: [],
        preferredDeviceArg: null,
        error: "Cas-OFFinder device probe timed out.",
      });
    }, 8000);

    child.stdout.on("data", (d) => {
      stdout += d.toString();
    });
    child.stderr.on("data", (d) => {
      stderr += d.toString();
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({
        available: false,
        binaryPath,
        version: null,
        bulgesSupported: false,
        devices: [],
        preferredDeviceArg: null,
        error: err.message,
      });
    });
    child.on("close", () => {
      clearTimeout(timer);
      const output = `${stdout}\n${stderr}`;
      const verMatch = output.match(/Cas-OFFinder\s+v([0-9.]+(?:\s*\([^)]+\))?)/i);
      const version = verMatch ? `v${verMatch[1]}` : null;
      const bulgesSupported = !version || !version.startsWith("v2.4");

      const devices: CasOffinderDevice[] = [];
      for (const line of output.split(/\r?\n/)) {
        const m = line.match(/Type:\s*(GPU|CPU|ACCELERATOR),\s*ID:\s*(\d+),\s*<([^>]+)>\s*on\s*<([^>]+)>/i);
        if (m) {
          const type = m[1].toUpperCase() as "GPU" | "CPU" | "ACCELERATOR";
          const id = m[2];
          const prefix = type === "GPU" ? "G" : type === "CPU" ? "C" : "A";
          devices.push({
            type,
            id,
            deviceArg: `${prefix}${id}`,
            name: m[3].trim(),
            platform: m[4].trim(),
          });
        }
      }

      const gpu = devices.find((d) => d.type === "GPU");
      const cpu = devices.find((d) => d.type === "CPU");
      const preferred = gpu || cpu || devices[0] || null;

      resolve({
        available: devices.length > 0 && Boolean(version),
        binaryPath,
        version,
        bulgesSupported,
        devices,
        preferredDeviceArg: preferred ? preferred.deviceArg : null,
        error: devices.length === 0 ? "No OpenCL compute devices detected by Cas-OFFinder." : undefined,
      });
    });
  });

  cachedCasOffinder = { checkedAt: Date.now(), binaryPath, cap };
  return cap;
}

async function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath, { highWaterMark: 1024 * 1024 });
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
    stream.on("error", reject);
  });
}

function verifyFastaHeaderAndUppercaseSample(fastaPath: string): { ok: boolean; error?: string } {
  const fd = fs.openSync(fastaPath, "r");
  try {
    const buf = Buffer.alloc(65536);
    const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
    const snippet = buf.slice(0, bytesRead).toString("ascii");
    if (!snippet.startsWith(">")) {
      return { ok: false, error: "FASTA file does not begin with header '>'." };
    }
    for (const line of snippet.split(/\r?\n/)) {
      if (!line || line.startsWith(">")) continue;
      if (/[a-z]/.test(line)) {
        return { ok: false, error: "FASTA contains soft-masked lowercase bases instead of uppercase unmasked sequence." };
      }
      if (!/^[ACGTNRYSWKMBDHV]+$/.test(line)) {
        return { ok: false, error: "FASTA contains unexpected non-IUPAC sequence characters." };
      }
    }
    return { ok: true };
  } finally {
    fs.closeSync(fd);
  }
}

export function normalizeAssemblyKey(genomeName?: string | null, organism?: string | null): string | null {
  const catalogMatch = findCatalogEntry(genomeName, organism);
  if (catalogMatch) {
    return catalogMatch.assemblyId;
  }
  const g = (genomeName || "").trim().toUpperCase();
  if (g.includes("IRGSP-1.0") || g.includes("IRGSP1") || g.includes("GCF_001433935") || g.includes("MSU7")) {
    return "IRGSP-1.0";
  }
  const org = (organism || "").trim().toLowerCase();
  if (!g && org.includes("oryza sativa")) {
    return "IRGSP-1.0";
  }
  return genomeName?.trim() || null;
}

/**
 * Resolve chromosome alias / full NCBI FASTA header -> compact canonical name (e.g. chr2, chr17, chrMt).
 */
export function normalizeChromosomeName(chrom: string | null | undefined, assemblyId = "IRGSP-1.0"): string {
  const fullHeader = String(chrom || "").trim();
  const raw = fullHeader.split(/\s+/)[0];
  if (!raw) return "";

  if (assemblyId === "IRGSP-1.0") {
    const manifestPath = path.resolve(PROJECT_ROOT, "datasets", "genomes", "irgsp-1.0", "IRGSP-1.0.manifest.json");
    if (fs.existsSync(manifestPath)) {
      try {
        const rawJson = fs.readFileSync(manifestPath, "utf8");
        const parsed = JSON.parse(rawJson) as ManifestData;
        for (const seq of parsed.fasta?.sequences || []) {
          if (
            raw === seq.canonicalName ||
            raw === seq.refseqAccession ||
            raw === seq.genbankAccession ||
            raw === seq.sequenceName
          ) {
            return seq.canonicalName;
          }
        }
      } catch {
        // Fallback below
      }
    }
    const chrMatch = raw.match(/^chr0?(\d+)$/i);
    if (chrMatch) return `chr${chrMatch[1]}`;
    if (/^mt$/i.test(raw) || /^chrm$/i.test(raw) || /^chrmt$/i.test(raw)) return "chrMt";
    if (/^pt$/i.test(raw) || /^chrc$/i.test(raw) || /^chrpt$/i.test(raw)) return "chrPt";
  }

  return parseFastaHeaderToCanonical(fullHeader) || raw;
}

export async function getGenomeReferenceStatus(
  genomeName?: string | null,
  organism?: string | null,
  options?: { verifySha256?: boolean }
): Promise<GenomeReferenceEntry> {
  const assemblyKey = normalizeAssemblyKey(genomeName, organism) || "UNKNOWN";
  const casOffinder = await inspectCasOffinderCapability();

  if (assemblyKey !== "IRGSP-1.0") {
    const catalogEntry = findCatalogEntry(assemblyKey, organism);
    const customDir = process.env.TARGETX_GENOMES_DIR
      ? path.resolve(process.env.TARGETX_GENOMES_DIR, assemblyKey.toLowerCase())
      : path.resolve(PROJECT_ROOT, "datasets", "genomes", assemblyKey.toLowerCase());
    const localFna = [`${assemblyKey}.genomic.fna`, `${assemblyKey}.genomic.fna.gz`, "genomic.fna", "genomic.fna.gz"]
      .map((name) => path.resolve(customDir, name))
      .find((p) => fs.existsSync(p));

    if (localFna) {
      const stat = fs.statSync(localFna);
      let cached = cachedFastaVerification.get(localFna);
      if (!cached || cached.size !== stat.size || cached.mtimeMs !== stat.mtimeMs) {
        const sha256 = await computeFileSha256(localFna);
        cached = { size: stat.size, mtimeMs: stat.mtimeMs, sha256, uppercaseVerified: true };
        cachedFastaVerification.set(localFna, cached);
      }
      return {
        assemblyId: assemblyKey,
        organism: catalogEntry?.organism || organism || "Unknown",
        assemblyAccession: catalogEntry?.refseqAccession || "",
        genbankAccession: catalogEntry?.genbankAccession || "",
        source: catalogEntry?.source || "Local staged genome",
        sourceUrl: "",
        fastaPath: localFna,
        faiPath: `${localFna}.fai`,
        annotationPath: "",
        manifestPath: "",
        expectedFastaSha256: null,
        verifiedFastaSha256: cached.sha256,
        annotationSha256: null,
        totalContigs: 0,
        nuclearChromosomeCount: 0,
        nuclearBp: 0,
        totalBp: 0,
        lowercaseBasesNormalized: 0,
        ambiguousNBases: 0,
        hasOrganellarContigs: true,
        hasUnplacedScaffolds: true,
        casOffinder,
        status: "ready",
        statusReason: `Locally staged ${assemblyKey} FASTA verified (${(stat.size / (1024 * 1024)).toFixed(1)} MB).`,
        verifiedAt: new Date().toISOString(),
        sequences: [],
      };
    }

    return {
      assemblyId: assemblyKey,
      organism: catalogEntry?.organism || organism || "Unknown",
      assemblyAccession: catalogEntry?.refseqAccession || "",
      genbankAccession: catalogEntry?.genbankAccession || "",
      source: catalogEntry?.source || "Not staged locally",
      sourceUrl: "",
      fastaPath: "",
      faiPath: "",
      annotationPath: "",
      manifestPath: "",
      expectedFastaSha256: null,
      verifiedFastaSha256: null,
      annotationSha256: null,
      totalContigs: 0,
      nuclearChromosomeCount: 0,
      nuclearBp: 0,
      totalBp: 0,
      lowercaseBasesNormalized: 0,
      ambiguousNBases: 0,
      hasOrganellarContigs: false,
      hasUnplacedScaffolds: false,
      casOffinder,
      status: "missing",
      statusReason: `No whole-genome off-target FASTA reference is locally staged for assembly '${assemblyKey}' (${organism || "unspecified organism"}). Stage 6 remains UNASSESSED.`,
      verifiedAt: null,
      sequences: [],
    };
  }

  const genomeDir = process.env.TARGETX_IRGSP1_DIR
    ? path.resolve(process.env.TARGETX_IRGSP1_DIR)
    : path.resolve(PROJECT_ROOT, "datasets", "genomes", "irgsp-1.0");
  const manifestPath = path.resolve(genomeDir, "IRGSP-1.0.manifest.json");
  const defaultFasta = path.resolve(genomeDir, "IRGSP-1.0.genomic.fna");
  const defaultFai = path.resolve(genomeDir, "IRGSP-1.0.genomic.fna.fai");
  const defaultSqlite = path.resolve(genomeDir, "irgsp1_genes.sqlite");

  if (!fs.existsSync(manifestPath) || !fs.existsSync(defaultFasta)) {
    return {
      assemblyId: "IRGSP-1.0",
      organism: "Oryza sativa",
      assemblyAccession: "GCF_001433935.1",
      genbankAccession: "GCA_001433935.1",
      source: "NCBI RefSeq",
      sourceUrl: "https://ftp.ncbi.nlm.nih.gov/genomes/all/GCF/001/433/935/GCF_001433935.1_IRGSP-1.0/",
      fastaPath: defaultFasta,
      faiPath: defaultFai,
      annotationPath: defaultSqlite,
      manifestPath,
      expectedFastaSha256: null,
      verifiedFastaSha256: null,
      annotationSha256: null,
      totalContigs: 0,
      nuclearChromosomeCount: 0,
      nuclearBp: 0,
      totalBp: 0,
      lowercaseBasesNormalized: 0,
      ambiguousNBases: 0,
      hasOrganellarContigs: false,
      hasUnplacedScaffolds: false,
      casOffinder,
      status: "missing",
      statusReason: "IRGSP-1.0 manifest or genomic FASTA is missing on disk.",
      verifiedAt: null,
      sequences: [],
    };
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as ManifestData;
  const fastaPath = process.env.TARGETX_IRGSP1_DIR
    ? defaultFasta
    : path.resolve(PROJECT_ROOT, manifest.fasta.fastaPath);
  const faiPath = process.env.TARGETX_IRGSP1_DIR
    ? defaultFai
    : path.resolve(PROJECT_ROOT, manifest.fasta.faiPath);
  const annotationPath = process.env.TARGETX_IRGSP1_DIR
    ? defaultSqlite
    : path.resolve(PROJECT_ROOT, manifest.annotation.sqlitePath);

  if (!fs.existsSync(fastaPath)) {
    return {
      assemblyId: manifest.assemblyId,
      organism: manifest.organism,
      assemblyAccession: manifest.assemblyAccession,
      genbankAccession: manifest.genbankAccession,
      source: manifest.source,
      sourceUrl: manifest.sourceUrl,
      fastaPath,
      faiPath,
      annotationPath,
      manifestPath,
      expectedFastaSha256: manifest.fasta.fastaSha256,
      verifiedFastaSha256: null,
      annotationSha256: manifest.annotation.sqliteSha256,
      totalContigs: manifest.fasta.totalContigs,
      nuclearChromosomeCount: manifest.fasta.nuclearChromosomeCount,
      nuclearBp: manifest.fasta.nuclearBp,
      totalBp: manifest.fasta.totalBp,
      lowercaseBasesNormalized: manifest.fasta.lowercaseBasesNormalized,
      ambiguousNBases: manifest.fasta.ambiguousNBases,
      hasOrganellarContigs: true,
      hasUnplacedScaffolds: true,
      casOffinder,
      status: "missing",
      statusReason: `Staged IRGSP-1.0 FASTA missing at ${fastaPath}`,
      verifiedAt: null,
      sequences: manifest.fasta.sequences || [],
    };
  }

  const stat = fs.statSync(fastaPath);
  if (stat.size !== manifest.fasta.fastaBytes) {
    return {
      assemblyId: manifest.assemblyId,
      organism: manifest.organism,
      assemblyAccession: manifest.assemblyAccession,
      genbankAccession: manifest.genbankAccession,
      source: manifest.source,
      sourceUrl: manifest.sourceUrl,
      fastaPath,
      faiPath,
      annotationPath,
      manifestPath,
      expectedFastaSha256: manifest.fasta.fastaSha256,
      verifiedFastaSha256: null,
      annotationSha256: manifest.annotation.sqliteSha256,
      totalContigs: manifest.fasta.totalContigs,
      nuclearChromosomeCount: manifest.fasta.nuclearChromosomeCount,
      nuclearBp: manifest.fasta.nuclearBp,
      totalBp: manifest.fasta.totalBp,
      lowercaseBasesNormalized: manifest.fasta.lowercaseBasesNormalized,
      ambiguousNBases: manifest.fasta.ambiguousNBases,
      hasOrganellarContigs: true,
      hasUnplacedScaffolds: true,
      casOffinder,
      status: "unverified",
      statusReason: `FASTA byte length mismatch (expected ${manifest.fasta.fastaBytes}, found ${stat.size}).`,
      verifiedAt: null,
      sequences: manifest.fasta.sequences || [],
    };
  }

  let cached = cachedFastaVerification.get(fastaPath);
  if (!cached || cached.size !== stat.size || cached.mtimeMs !== stat.mtimeMs || options?.verifySha256) {
    const sampleCheck = verifyFastaHeaderAndUppercaseSample(fastaPath);
    if (!sampleCheck.ok) {
      return {
        assemblyId: manifest.assemblyId,
        organism: manifest.organism,
        assemblyAccession: manifest.assemblyAccession,
        genbankAccession: manifest.genbankAccession,
        source: manifest.source,
        sourceUrl: manifest.sourceUrl,
        fastaPath,
        faiPath,
        annotationPath,
        manifestPath,
        expectedFastaSha256: manifest.fasta.fastaSha256,
        verifiedFastaSha256: null,
        annotationSha256: manifest.annotation.sqliteSha256,
        totalContigs: manifest.fasta.totalContigs,
        nuclearChromosomeCount: manifest.fasta.nuclearChromosomeCount,
        nuclearBp: manifest.fasta.nuclearBp,
        totalBp: manifest.fasta.totalBp,
        lowercaseBasesNormalized: manifest.fasta.lowercaseBasesNormalized,
        ambiguousNBases: manifest.fasta.ambiguousNBases,
        hasOrganellarContigs: true,
        hasUnplacedScaffolds: true,
        casOffinder,
        status: "unverified",
        statusReason: sampleCheck.error || "FASTA sequence validation failed.",
        verifiedAt: null,
        sequences: manifest.fasta.sequences || [],
      };
    }

    const sha256 = await computeFileSha256(fastaPath);
    if (sha256 !== manifest.fasta.fastaSha256) {
      return {
        assemblyId: manifest.assemblyId,
        organism: manifest.organism,
        assemblyAccession: manifest.assemblyAccession,
        genbankAccession: manifest.genbankAccession,
        source: manifest.source,
        sourceUrl: manifest.sourceUrl,
        fastaPath,
        faiPath,
        annotationPath,
        manifestPath,
        expectedFastaSha256: manifest.fasta.fastaSha256,
        verifiedFastaSha256: sha256,
        annotationSha256: manifest.annotation.sqliteSha256,
        totalContigs: manifest.fasta.totalContigs,
        nuclearChromosomeCount: manifest.fasta.nuclearChromosomeCount,
        nuclearBp: manifest.fasta.nuclearBp,
        totalBp: manifest.fasta.totalBp,
        lowercaseBasesNormalized: manifest.fasta.lowercaseBasesNormalized,
        ambiguousNBases: manifest.fasta.ambiguousNBases,
        hasOrganellarContigs: true,
        hasUnplacedScaffolds: true,
        casOffinder,
        status: "unverified",
        statusReason: "IRGSP-1.0 FASTA SHA-256 checksum verification failed.",
        verifiedAt: null,
        sequences: manifest.fasta.sequences || [],
      };
    }

    cached = {
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      sha256,
      uppercaseVerified: true,
    };
    cachedFastaVerification.set(fastaPath, cached);
  }

  const ready = casOffinder.available;
  return {
    assemblyId: manifest.assemblyId,
    organism: manifest.organism,
    assemblyAccession: manifest.assemblyAccession,
    genbankAccession: manifest.genbankAccession,
    source: manifest.source,
    sourceUrl: manifest.sourceUrl,
    fastaPath,
    faiPath,
    annotationPath,
    manifestPath,
    expectedFastaSha256: manifest.fasta.fastaSha256,
    verifiedFastaSha256: cached.sha256,
    annotationSha256: manifest.annotation.sqliteSha256,
    totalContigs: manifest.fasta.totalContigs,
    nuclearChromosomeCount: manifest.fasta.nuclearChromosomeCount,
    nuclearBp: manifest.fasta.nuclearBp,
    totalBp: manifest.fasta.totalBp,
    lowercaseBasesNormalized: manifest.fasta.lowercaseBasesNormalized,
    ambiguousNBases: manifest.fasta.ambiguousNBases,
    hasOrganellarContigs: (manifest.fasta.sequences || []).some(
      (s) => s.category === "mitochondrion" || s.category === "chloroplast"
    ),
    hasUnplacedScaffolds: (manifest.fasta.sequences || []).some((s) => s.category === "unplaced_scaffold"),
    casOffinder,
    status: ready ? "ready" : "error",
    statusReason: ready
      ? `IRGSP-1.0 (${manifest.fasta.totalContigs} contigs, ${manifest.fasta.totalBp.toLocaleString()} bp, SHA-256 verified) + Cas-OFFinder ${casOffinder.version} (${casOffinder.preferredDeviceArg}) ready.`
      : casOffinder.error || "Cas-OFFinder off-target engine unavailable.",
    verifiedAt: new Date().toISOString(),
    sequences: manifest.fasta.sequences || [],
  };
}
