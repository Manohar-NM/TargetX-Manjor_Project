#!/usr/bin/env python3
"""
Stage and verify the official NCBI RefSeq Oryza sativa IRGSP-1.0 genome
(GCF_001433935.1) for TargetX Stage 6 genome-wide Cas-OFFinder alignment
and nearby-gene annotation.
"""

import gzip
import hashlib
import json
import pathlib
import sqlite3
import sys
import time
from urllib.parse import unquote

ROOT = pathlib.Path(__file__).resolve().parent.parent
GENOME_DIR = ROOT / "datasets" / "genomes" / "irgsp-1.0"

REPORT_PATH = GENOME_DIR / "GCF_001433935.1_IRGSP-1.0_assembly_report.txt"
FNA_GZ_PATH = GENOME_DIR / "GCF_001433935.1_IRGSP-1.0_genomic.fna.gz"
GFF_GZ_PATH = GENOME_DIR / "GCF_001433935.1_IRGSP-1.0_genomic.gff.gz"
MD5_PATH = GENOME_DIR / "md5checksums.txt"

OUT_FNA_PATH = GENOME_DIR / "IRGSP-1.0.genomic.fna"
OUT_FAI_PATH = GENOME_DIR / "IRGSP-1.0.genomic.fna.fai"
OUT_SQLITE_PATH = GENOME_DIR / "irgsp1_genes.sqlite"
OUT_MANIFEST_PATH = GENOME_DIR / "IRGSP-1.0.manifest.json"


def file_hashes(path: pathlib.Path) -> tuple[str, str, int]:
    md5 = hashlib.md5()
    sha256 = hashlib.sha256()
    size = 0
    with path.open("rb") as f:
        while chunk := f.read(1024 * 1024):
            size += len(chunk)
            md5.update(chunk)
            sha256.update(chunk)
    return md5.hexdigest(), sha256.hexdigest(), size


def parse_md5checksums() -> dict[str, str]:
    out: dict[str, str] = {}
    for line in MD5_PATH.read_text(encoding="utf-8").splitlines():
        parts = line.strip().split()
        if len(parts) == 2:
            out[parts[1].lstrip("./")] = parts[0]
    return out


def parse_assembly_report() -> list[dict]:
    entries: list[dict] = []
    for line in REPORT_PATH.read_text(encoding="utf-8").splitlines():
        if not line or line.startswith("#"):
            continue
        cols = line.split("\t")
        if len(cols) < 9:
            continue
        seq_name, seq_role, assigned_mol, loc_type, genbank_acc, _rel, refseq_acc, unit, length_str = cols[:9]
        if seq_role == "assembled-molecule" and loc_type == "Chromosome":
            canonical = f"chr{assigned_mol}"
            category = "nuclear_chromosome"
        elif seq_role == "assembled-molecule" and loc_type == "Mitochondrion":
            canonical = "chrMt"
            category = "mitochondrion"
        elif seq_role == "assembled-molecule" and loc_type == "Chloroplast":
            canonical = "chrPt"
            category = "chloroplast"
        elif seq_role == "assembled-molecule":
            canonical = seq_name
            category = "organellar_plasmid"
        else:
            canonical = seq_name
            category = "unplaced_scaffold"

        entries.append({
            "canonicalName": canonical,
            "category": category,
            "sequenceName": seq_name,
            "sequenceRole": seq_role,
            "assignedMolecule": assigned_mol,
            "locationType": loc_type,
            "genbankAccession": genbank_acc,
            "refseqAccession": refseq_acc,
            "assemblyUnit": unit,
            "expectedLength": int(length_str),
        })
    return entries


def stage_fasta(entries: list[dict]) -> dict:
    by_refseq = {e["refseqAccession"]: e for e in entries}
    seen: dict[str, dict] = {}
    fai_lines: list[str] = []

    current_acc: str | None = None
    current_meta: dict | None = None
    current_len = 0
    current_lowercase = 0
    current_ambiguous_n = 0
    line_bases = 0
    line_width = 0
    seq_start_offset = 0

    sha_out = hashlib.sha256()
    md5_out = hashlib.md5()

    def write_bytes(out_f, text: str) -> int:
        b = text.encode("ascii")
        out_f.write(b)
        sha_out.update(b)
        md5_out.update(b)
        return len(b)

    def flush_record():
        nonlocal current_acc, current_meta, current_len, current_lowercase, current_ambiguous_n
        if current_meta is None:
            return
        if current_len != current_meta["expectedLength"]:
            raise RuntimeError(
                f"Length mismatch for {current_acc} ({current_meta['canonicalName']}): "
                f"got {current_len}, expected {current_meta['expectedLength']}"
            )
        seen[current_meta["canonicalName"]] = {
            **current_meta,
            "actualLength": current_len,
            "lowercaseBasesNormalized": current_lowercase,
            "ambiguousNBases": current_ambiguous_n,
        }
        fai_lines.append(
            f"{current_meta['canonicalName']}\t{current_len}\t{seq_start_offset}\t{line_bases}\t{line_width}\n"
        )

    tmp_fna = OUT_FNA_PATH.with_suffix(".fna.tmp")
    byte_pos = 0
    with gzip.open(FNA_GZ_PATH, "rt", encoding="ascii") as gz, tmp_fna.open("wb") as out_f:
        for raw_line in gz:
            if raw_line.startswith(">"):
                flush_record()
                header_acc = raw_line[1:].strip().split()[0]
                if header_acc not in by_refseq:
                    raise RuntimeError(f"Unexpected FASTA accession not in assembly_report.txt: {header_acc}")
                current_acc = header_acc
                current_meta = by_refseq[header_acc]
                current_len = 0
                current_lowercase = 0
                current_ambiguous_n = 0
                line_bases = 0
                line_width = 0
                header_line = f">{current_meta['canonicalName']} refseq={header_acc} role={current_meta['category']}\n"
                byte_pos += write_bytes(out_f, header_line)
                seq_start_offset = byte_pos
            else:
                seq = raw_line.rstrip("\r\n")
                if not seq:
                    continue
                lower_count = sum(1 for c in seq if "a" <= c <= "z")
                upper = seq.upper()
                current_lowercase += lower_count
                current_ambiguous_n += upper.count("N")
                current_len += len(upper)
                if line_bases == 0:
                    line_bases = len(upper)
                    line_width = len(upper) + 1
                byte_pos += write_bytes(out_f, upper + "\n")
        flush_record()

    if len(seen) != len(entries):
        missing = sorted({e["canonicalName"] for e in entries} - set(seen.keys()))
        raise RuntimeError(f"Missing sequences from FASTA: {missing}")

    tmp_fna.replace(OUT_FNA_PATH)
    OUT_FAI_PATH.write_text("".join(fai_lines), encoding="ascii")

    total_bp = sum(v["actualLength"] for v in seen.values())
    nuclear_bp = sum(v["actualLength"] for v in seen.values() if v["category"] == "nuclear_chromosome")
    total_lower = sum(v["lowercaseBasesNormalized"] for v in seen.values())
    total_n = sum(v["ambiguousNBases"] for v in seen.values())

    return {
        "fastaPath": str(OUT_FNA_PATH.relative_to(ROOT)).replace("\\", "/"),
        "faiPath": str(OUT_FAI_PATH.relative_to(ROOT)).replace("\\", "/"),
        "fastaBytes": byte_pos,
        "fastaMd5": md5_out.hexdigest(),
        "fastaSha256": sha_out.hexdigest(),
        "totalContigs": len(seen),
        "nuclearChromosomeCount": sum(1 for v in seen.values() if v["category"] == "nuclear_chromosome"),
        "nuclearBp": nuclear_bp,
        "totalBp": total_bp,
        "lowercaseBasesNormalized": total_lower,
        "ambiguousNBases": total_n,
        "sequences": [seen[e["canonicalName"]] for e in entries],
    }


def parse_gff_attrs(attr_col: str) -> dict[str, str]:
    attrs: dict[str, str] = {}
    for part in attr_col.split(";"):
        if "=" in part:
            k, v = part.split("=", 1)
            attrs[k] = unquote(v)
    return attrs


def stage_gff_sqlite(entries: list[dict]) -> dict:
    by_refseq = {e["refseqAccession"]: e["canonicalName"] for e in entries}
    tmp_db = OUT_SQLITE_PATH.with_suffix(".sqlite.tmp")
    if tmp_db.exists():
        tmp_db.unlink()

    conn = sqlite3.connect(tmp_db)
    cur = conn.cursor()
    cur.execute(
        """
        CREATE TABLE genes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            chrom TEXT NOT NULL,
            refseq_acc TEXT NOT NULL,
            start_pos INTEGER NOT NULL,
            end_pos INTEGER NOT NULL,
            strand TEXT NOT NULL,
            gene_id TEXT NOT NULL,
            symbol TEXT,
            biotype TEXT,
            description TEXT
        )
        """
    )

    rows: list[tuple] = []
    with gzip.open(GFF_GZ_PATH, "rt", encoding="utf-8") as gz:
        for line in gz:
            if not line or line.startswith("#"):
                continue
            cols = line.rstrip("\r\n").split("\t")
            if len(cols) != 9:
                continue
            acc, _source, ftype, start_s, end_s, _score, strand, _phase, attr_s = cols
            if ftype not in ("gene", "pseudogene"):
                continue
            chrom = by_refseq.get(acc, acc)
            attrs = parse_gff_attrs(attr_s)
            gene_id = attrs.get("gene") or attrs.get("Name") or attrs.get("ID", "")
            dbxref = attrs.get("Dbxref", "")
            if dbxref:
                for token in dbxref.split(","):
                    if token.startswith("GeneID:"):
                        gene_id = token if not gene_id else gene_id
                        break
            symbol = attrs.get("gene") or attrs.get("Name") or gene_id
            biotype = attrs.get("gene_biotype") or ftype
            desc = attrs.get("description") or None
            rows.append((chrom, acc, int(start_s), int(end_s), strand, gene_id, symbol, biotype, desc))

    cur.executemany(
        """
        INSERT INTO genes (chrom, refseq_acc, start_pos, end_pos, strand, gene_id, symbol, biotype, description)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        rows,
    )
    cur.execute("CREATE INDEX idx_genes_chrom_range ON genes (chrom, start_pos, end_pos)")
    cur.execute("CREATE INDEX idx_genes_symbol ON genes (symbol)")
    conn.commit()
    conn.close()

    tmp_db.replace(OUT_SQLITE_PATH)
    md5_db, sha_db, bytes_db = file_hashes(OUT_SQLITE_PATH)
    return {
        "sqlitePath": str(OUT_SQLITE_PATH.relative_to(ROOT)).replace("\\", "/"),
        "geneCount": len(rows),
        "sqliteBytes": bytes_db,
        "sqliteMd5": md5_db,
        "sqliteSha256": sha_db,
    }


def main():
    t0 = time.time()
    expected_md5 = parse_md5checksums()
    for p in (REPORT_PATH, FNA_GZ_PATH, GFF_GZ_PATH):
        md5_hex, sha_hex, _ = file_hashes(p)
        exp = expected_md5.get(p.name)
        if exp and md5_hex != exp:
            raise RuntimeError(f"MD5 mismatch for {p.name}: got {md5_hex}, expected {exp}")
        print(f"[verify] {p.name}: md5={md5_hex} OK sha256={sha_hex}")

    entries = parse_assembly_report()
    print(f"[report] parsed {len(entries)} assembly records from {REPORT_PATH.name}")

    fasta_meta = stage_fasta(entries)
    print(
        f"[fasta] staged {fasta_meta['totalContigs']} contigs "
        f"({fasta_meta['nuclearChromosomeCount']} nuclear chr, {fasta_meta['totalBp']:,} bp, "
        f"lowercased_normalized={fasta_meta['lowercaseBasesNormalized']:,}, N={fasta_meta['ambiguousNBases']:,})"
    )

    gff_meta = stage_gff_sqlite(entries)
    print(f"[gff3] indexed {gff_meta['geneCount']:,} genes into {gff_meta['sqlitePath']}")

    fna_gz_md5, fna_gz_sha, _ = file_hashes(FNA_GZ_PATH)
    gff_gz_md5, gff_gz_sha, _ = file_hashes(GFF_GZ_PATH)
    manifest = {
        "assemblyId": "IRGSP-1.0",
        "organism": "Oryza sativa",
        "assemblyAccession": "GCF_001433935.1",
        "genbankAccession": "GCA_001433935.1",
        "source": "NCBI RefSeq",
        "sourceUrl": "https://ftp.ncbi.nlm.nih.gov/genomes/all/GCF/001/433/935/GCF_001433935.1_IRGSP-1.0/",
        "sourceFnaGzSha256": fna_gz_sha,
        "sourceFnaGzMd5": fna_gz_md5,
        "sourceGffGzSha256": gff_gz_sha,
        "sourceGffGzMd5": gff_gz_md5,
        "stagedAtUtc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "elapsedSec": round(time.time() - t0, 2),
        "fasta": fasta_meta,
        "annotation": gff_meta,
    }
    OUT_MANIFEST_PATH.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"[done] wrote manifest {OUT_MANIFEST_PATH.name} in {manifest['elapsedSec']}s")


if __name__ == "__main__":
    main()
