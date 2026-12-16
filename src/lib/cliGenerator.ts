/**
 * Generates a self-contained, executable Python (>= 3.9) CLI tool (`osh_cli.py`)
 * that runs all deterministic Open Spec Harness engines offline and scales to very large repos:
 *   1. DOORS .xlsx/.csv parsing, section hierarchy reconstruction, row classification,
 *      decimal-safe compound "shall" splitting, and identical 64-bit FNV-1a row hashing.
 *   2. Direction-safe Graphify graph.json indexing (_src -> _tgt into adjOut / adjIn),
 *      god nodes, shortest directed path, and upstream/downstream impact queries.
 *   3. Recursive source directory scanning for @req tags + symbol attribution +
 *      deterministic TRACE_TAG_DRIFT & orphan function detection.
 *   4. Disk-backed BM25/IDF Graphify function-slice retrieval + 1-2 hop call expansion
 *      into compact `osh-bundle-v1` JSON bundles for large repositories (`build-bundle`).
 *   5. Headless bounded-concurrency batch verification (`verify`) with hash-based incremental
 *      caching, crash-safe JSONL checkpoints, and exponential backoff on 429/5xx rate limits.
 */
export function generateOfflineCliSource(): string {
  return `#!/usr/bin/env python3
"""
Open Spec Harness — Offline Deterministic & Large-Repo CLI (osh_cli.py)

Capabilities:
  - parse-doors   : DOORS .xlsx/.csv parsing, section hierarchy & atomic "shall" splitting
  - inspect-graph : Direction-safe Graphify graph.json analyzer (adjOut / adjIn from _src -> _tgt)
  - scan-tags     : Source tree @req scanning, symbol attribution & TRACE_TAG_DRIFT detection
  - audit         : Full offline deterministic audit (JSON + Markdown, zero LLM calls)
  - build-bundle  : Disk-backed BM25 function-slice indexer + 1-2 hop Graphify subgraph extractor
                    that compresses huge repos into a compact osh-bundle-v1 JSON for the Web UI or CI
  - verify        : Bounded-concurrency batch runner with FNV-1a hash caching, resumable JSONL
                    checkpoints, and exponential rate-limit backoff (calls /api/analyze-requirement)

Prerequisites:
  Python >= 3.9  (zero third-party dependencies for CSV, graph.json, tags, bundles, and batch verify)
  pip install openpyxl   (only required when reading DOORS .xlsx workbooks)

Usage:
  python3 osh_cli.py parse-doors <doors.xlsx> [--out spec.json]
  python3 osh_cli.py inspect-graph <graph.json> [--node <id>] [--from <id> --to <id>] [--impact <id>]
  python3 osh_cli.py scan-tags <src_dir> [--doors <doors.xlsx>] [--graph <graph.json>]
  python3 osh_cli.py audit --doors <doors.xlsx> --srcA <dirA> [--graphA <graphA.json>] [--srcB <dirB>] [--graphB <graphB.json>] [--outDir ./osh-out]
  python3 osh_cli.py build-bundle --doors <doors.xlsx> --srcA <dirA> [--graphA <graphA.json>] [--srcB <dirB>] [--graphB <graphB.json>] [--out osh_candidate_bundle.json]
  python3 osh_cli.py verify --bundle osh_candidate_bundle.json --endpoint http://localhost:3000/api/analyze-requirement --concurrency 3 --checkpoint ./osh-out/checkpoint.jsonl --outDir ./osh-out
"""

from __future__ import annotations

import argparse
import csv
import json
import math
import os
import random
import re
import sys
import threading
import time
import urllib.error
import urllib.request
from collections import deque
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

# ---------------------------------------------------------------------------
# 1. Deterministic 64-bit FNV-1a Hash & Compound "shall" Splitter
# ---------------------------------------------------------------------------

MASK32 = 0xFFFFFFFF


def compute_deterministic_hash(text: str) -> str:
    """Matches the web workbench 64-bit dual-lane FNV-1a hex hash exactly."""
    h1 = 0x811C9DC5
    h2 = (0x811C9DC5 ^ 0x9E3779B9) & MASK32
    for idx, ch in enumerate(text):
        c = ord(ch)
        h1 = ((h1 ^ c) * 0x01000193) & MASK32
        h2 = ((h2 ^ (c ^ (idx & 0xFF))) * 0x01000193) & MASK32
    return f"{h1:08x}{h2:08x}"


ABBREVIATIONS = {
    "e.g.", "i.e.", "vs.", "etc.", "fig.", "sec.", "no.", "nos.",
    "approx.", "min.", "max.", "avg.", "std.", "deg.", "ref.",
    "dr.", "mr.", "ms.", "inc.", "ltd.", "rev.",
}

NORMATIVE_RE = re.compile(r"\\b(shall|shall\\s+not|must|must\\s+not|should|required\\s+to)\\b", re.IGNORECASE)


def split_compound_shall_statements(raw_text: str) -> List[str]:
    normalized = re.sub(r"\\s+", " ", (raw_text or "").replace("\\r\\n", "\\n")).strip()
    if not normalized:
        return []

    segments: List[str] = []
    buf: List[str] = []
    n = len(normalized)

    for i, ch in enumerate(normalized):
        prev_ch = normalized[i - 1] if i > 0 else ""
        next_ch = normalized[i + 1] if i + 1 < n else ""
        next2_ch = normalized[i + 2] if i + 2 < n else ""

        if ch == ";":
            trimmed = "".join(buf).strip()
            if len(trimmed) >= 6:
                segments.append(trimmed)
                buf = []
                continue

        buf.append(ch)

        if ch in (".", "?", "!"):
            # Never split decimals like 0.15 or 85.5
            if ch == "." and prev_ch.isdigit() and next_ch.isdigit():
                continue

            # Never split dot-separated identifiers like sensor.temp_c or v2.1
            if ch == "." and (prev_ch.isalnum() or prev_ch == "_") and (next_ch.isalnum() or next_ch == "_"):
                continue

            at_end = i == n - 1
            followed_by_space = next_ch.isspace()
            if not at_end and not followed_by_space:
                continue

            if ch == ".":
                joined = "".join(buf)
                m = re.search(r"([A-Za-z.]+)$", joined)
                if m:
                    tok = m.group(1).lower()
                    if tok in ABBREVIATIONS or re.match(r"^[a-z]\\.$", tok):
                        continue
                if not at_end and next2_ch and not re.match(r"[A-Z0-9[(]", next2_ch):
                    continue

            trimmed = "".join(buf).strip()
            if trimmed:
                segments.append(trimmed)
                buf = []

    tail = "".join(buf).strip()
    if tail:
        segments.append(tail)

    cleaned = [
        re.sub(r"^(and|or)\\s+", "", s, flags=re.IGNORECASE).strip()
        for s in segments
    ]
    cleaned = [s for s in cleaned if s]
    return cleaned if cleaned else [normalized]


# ---------------------------------------------------------------------------
# 2. DOORS .xlsx / .csv Parser
# ---------------------------------------------------------------------------

def _find_column_key(headers: List[str], candidates: List[str]) -> Optional[str]:
    lowered = [(h, re.sub(r"[^a-z0-9]+", " ", h.strip().lower()).strip()) for h in headers]
    for cand in candidates:
        for raw, norm in lowered:
            if norm == cand:
                return raw
    for cand in candidates:
        for raw, norm in lowered:
            if cand in norm:
                return raw
    return None


def _infer_level_from_outline(outline: str) -> int:
    cleaned = outline.strip().rstrip(".")
    if not cleaned:
        return 1
    if re.match(r"^\\d+(\\.\\d+)*$", cleaned):
        return len(cleaned.split("."))
    return 1


def _classify_doors_row(heading: str, text: str, status: str, object_id: str) -> str:
    status_norm = status.strip().lower()
    combined = f"{heading} {text}".strip()

    if (
        re.search(r"\\b(deprecated|obsolete|retired|deleted|superseded|cancelled|canceled)\\b", status_norm)
        or re.match(r"^\\[?(deprecated|obsolete|retired)\\]?", text.strip(), re.IGNORECASE)
        or re.match(r"^\\[?(deprecated|obsolete|retired)\\]?", heading.strip(), re.IGNORECASE)
    ):
        return "DEPRECATED"

    if heading.strip() and not text.strip():
        return "HEADING"

    if NORMATIVE_RE.search(text):
        return "REQUIREMENT"

    if text.strip() and not heading.strip() and re.search(r"(req|srs|sys|swr|hlr|llr|spec|mqtt)[-_]?\\d+", object_id, re.IGNORECASE):
        return "REQUIREMENT"

    if heading.strip() and combined and not NORMATIVE_RE.search(text):
        return "HEADING"

    return "INFO"


def _read_tabular_file(file_path: Path) -> Tuple[str, List[List[str]]]:
    ext = file_path.suffix.lower()
    if ext == ".csv":
        with file_path.open("r", encoding="utf-8-sig", newline="") as fh:
            matrix = [list(row) for row in csv.reader(fh)]
        return file_path.stem, matrix

    try:
        import openpyxl  # type: ignore
    except ImportError:
        sys.stderr.write('Error: "openpyxl" is required to parse .xlsx DOORS workbooks.\\n')
        sys.stderr.write("Install it with: pip install openpyxl\\n")
        sys.exit(2)

    wb = openpyxl.load_workbook(filename=str(file_path), read_only=True, data_only=True)
    sheet_name = wb.sheetnames[0]
    ws = wb[sheet_name]
    matrix: List[List[str]] = []
    for row in ws.iter_rows(values_only=True):
        matrix.append(["" if v is None else str(v) for v in row])
    wb.close()
    return sheet_name, matrix


def parse_doors_workbook(file_path_str: str) -> Dict[str, Any]:
    file_path = Path(file_path_str)
    sheet_name, matrix = _read_tabular_file(file_path)
    if len(matrix) < 2:
        raise ValueError("DOORS worksheet must contain a header row and at least one data row.")

    headers = [str(c).strip() or f"Column_{i + 1}" for i, c in enumerate(matrix[0])]
    col_id = _find_column_key(headers, ["object identifier", "req id", "requirement id", "id", "doors id", "identifier"])
    col_level = _find_column_key(headers, ["object level", "level", "depth", "hierarchy level"])
    col_outline = _find_column_key(headers, ["object number", "outline", "outline number", "section", "paragraph", "number"])
    col_heading = _find_column_key(headers, ["object heading", "heading", "section title", "title"])
    col_text = _find_column_key(headers, ["object text", "requirement text", "requirement", "text", "description", "statement"])
    col_status = _find_column_key(headers, ["status", "state", "lifecycle", "maturity", "req status"])

    heading_stack: List[Tuple[int, str]] = []
    rows: List[Dict[str, Any]] = []
    all_clauses: List[Dict[str, Any]] = []

    for r_idx in range(1, len(matrix)):
        row_arr = matrix[r_idx]
        if not row_arr or all(str(v).strip() == "" for v in row_arr):
            continue

        raw: Dict[str, str] = {}
        for c_idx, h in enumerate(headers):
            val = row_arr[c_idx] if c_idx < len(row_arr) else ""
            raw[h] = str(val).strip()

        outline_number = raw.get(col_outline, "") if col_outline else ""
        level_raw = raw.get(col_level, "") if col_level else ""
        try:
            parsed_level = int(level_raw)
        except ValueError:
            parsed_level = 0
        object_level = parsed_level if parsed_level > 0 else _infer_level_from_outline(outline_number)

        heading = raw.get(col_heading, "") if col_heading else ""
        text = raw.get(col_text, "") if col_text else ""
        status = (raw.get(col_status, "") if col_status else "") or "Active"
        object_id = (raw.get(col_id, "") if col_id else "") or f"ROW-{r_idx:03d}"

        if not heading and not text and not (col_id and raw.get(col_id)):
            continue

        kind = _classify_doors_row(heading, text, status, object_id)

        if heading:
            while heading_stack and heading_stack[-1][0] >= object_level:
                heading_stack.pop()
            label = f"{outline_number} {heading}" if outline_number else heading
            heading_stack.append((object_level, label))

        section_path = " / ".join(lbl for _, lbl in heading_stack) if heading_stack else (outline_number or "Root")
        row_hash = compute_deterministic_hash(f"{object_id}|{section_path}|{heading}|{text}")

        clauses: List[Dict[str, Any]] = []
        if kind == "REQUIREMENT" and text:
            parts = split_compound_shall_statements(text)
            for idx, part_text in enumerate(parts):
                clause_id = f"{object_id}.{idx + 1}" if len(parts) > 1 else object_id
                clause = {
                    "clauseId": clause_id,
                    "parentReqId": object_id,
                    "clauseIndex": idx + 1,
                    "text": part_text,
                    "sectionPath": section_path,
                    "rowHash": compute_deterministic_hash(f"{clause_id}|{section_path}|{part_text}"),
                    "hasNormativeVerb": bool(NORMATIVE_RE.search(part_text)),
                }
                clauses.append(clause)
                all_clauses.append(clause)

        rows.append({
            "rowIndex": r_idx - 1,
            "objectId": object_id,
            "objectLevel": object_level,
            "outlineNumber": outline_number,
            "heading": heading,
            "text": text,
            "status": status,
            "kind": kind,
            "sectionPath": section_path,
            "rowHash": row_hash,
            "clauses": clauses,
        })

    return {
        "fileName": file_path.name,
        "sheetName": sheet_name,
        "rows": rows,
        "clauses": all_clauses,
        "counts": {
            "totalRows": len(rows),
            "requirements": sum(1 for r in rows if r["kind"] == "REQUIREMENT"),
            "headings": sum(1 for r in rows if r["kind"] == "HEADING"),
            "deprecated": sum(1 for r in rows if r["kind"] == "DEPRECATED"),
            "info": sum(1 for r in rows if r["kind"] == "INFO"),
            "atomicClauses": len(all_clauses),
        },
    }


# ---------------------------------------------------------------------------
# 3. Direction-Safe Graphify Loader
# ---------------------------------------------------------------------------

def _normalize_confidence(raw: Optional[str]) -> str:
    u = (raw or "").strip().upper()
    if u in ("EXTRACTED", "DIRECT", "AST"):
        return "EXTRACTED"
    if u in ("AMBIGUOUS", "UNCERTAIN", "LOW"):
        return "AMBIGUOUS"
    return "INFERRED"


def build_direction_safe_graph_index(graph_path: str) -> Dict[str, Any]:
    with open(graph_path, "r", encoding="utf-8") as fh:
        data = json.load(fh)

    declared_directed = bool(data.get("directed", False))
    raw_nodes = data.get("nodes") or []
    raw_links = data.get("links") if isinstance(data.get("links"), list) else (data.get("edges") or [])

    nodes_by_id: Dict[str, Dict[str, Any]] = {}
    adj_out: Dict[str, List[Dict[str, Any]]] = {}
    adj_in: Dict[str, List[Dict[str, Any]]] = {}

    for rn in raw_nodes:
        if rn.get("id") is None:
            continue
        nid = str(rn["id"])
        nodes_by_id[nid] = {
            "id": nid,
            "label": str(rn.get("label") or rn.get("name") or nid),
            "kind": str(rn.get("kind") or rn.get("type") or "function"),
            "file": rn.get("file") or rn.get("source_file") or rn.get("path"),
            "lineStart": rn.get("lineStart") or rn.get("line_start") or rn.get("line"),
            "lineEnd": rn.get("lineEnd") or rn.get("line_end"),
        }
        adj_out[nid] = []
        adj_in[nid] = []

    edges: List[Dict[str, Any]] = []
    confidence_counts = {"EXTRACTED": 0, "INFERRED": 0, "AMBIGUOUS": 0}

    for idx, rl in enumerate(raw_links):
        src_raw = rl["_src"] if "_src" in rl else rl.get("source")
        tgt_raw = rl["_tgt"] if "_tgt" in rl else rl.get("target")
        if src_raw is None or tgt_raw is None:
            continue
        src = str(src_raw)
        tgt = str(tgt_raw)

        for stub in (src, tgt):
            if stub not in nodes_by_id:
                nodes_by_id[stub] = {"id": stub, "label": stub, "kind": "external"}
                adj_out[stub] = []
                adj_in[stub] = []

        confidence = _normalize_confidence(rl.get("confidence"))
        edge = {
            "id": f"e_{idx}_{src}_{tgt}",
            "src": src,
            "tgt": tgt,
            "relation": str(rl.get("relation") or rl.get("type") or rl.get("label") or "calls"),
            "confidence": confidence,
            "sourceFile": rl.get("source_file"),
            "sourceLine": rl.get("source_line"),
        }
        edges.append(edge)
        adj_out[src].append(edge)
        adj_in[tgt].append(edge)
        confidence_counts[confidence] += 1

    nodes = list(nodes_by_id.values())
    god_nodes = sorted(
        [
            {
                "node": node,
                "inDegree": len(adj_in[node["id"]]),
                "outDegree": len(adj_out[node["id"]]),
                "totalDegree": len(adj_in[node["id"]]) + len(adj_out[node["id"]]),
            }
            for node in nodes
        ],
        key=lambda g: (g["totalDegree"], g["inDegree"]),
        reverse=True,
    )

    return {
        "declaredDirectedFlag": declared_directed,
        "nodesById": nodes_by_id,
        "nodes": nodes,
        "edges": edges,
        "adjOut": adj_out,
        "adjIn": adj_in,
        "godNodes": god_nodes,
        "confidenceCounts": confidence_counts,
    }


def find_shortest_directed_path(graph: Dict[str, Any], start_id: str, end_id: str) -> Optional[List[Dict[str, Any]]]:
    nodes_by_id = graph["nodesById"]
    if start_id not in nodes_by_id or end_id not in nodes_by_id:
        return None
    if start_id == end_id:
        return []

    queue: deque[str] = deque([start_id])
    visited = {start_id}
    parent: Dict[str, Dict[str, Any]] = {}

    while queue:
        cur = queue.popleft()
        for edge in graph["adjOut"].get(cur, []):
            nxt = edge["tgt"]
            if nxt in visited:
                continue
            visited.add(nxt)
            parent[nxt] = edge
            if nxt == end_id:
                path_edges: List[Dict[str, Any]] = []
                cursor = end_id
                while cursor != start_id:
                    pe = parent[cursor]
                    path_edges.append(pe)
                    cursor = pe["src"]
                path_edges.reverse()
                return path_edges
            queue.append(nxt)
    return None


def traverse_directed(graph: Dict[str, Any], start_id: str, direction: str, max_depth: int = 4) -> List[Dict[str, Any]]:
    if start_id not in graph["nodesById"]:
        return []
    results: List[Dict[str, Any]] = []
    visited = {start_id}
    queue: deque[Tuple[str, int]] = deque([(start_id, 0)])

    while queue:
        cur, depth = queue.popleft()
        if depth >= max_depth:
            continue
        edges = graph["adjIn"].get(cur, []) if direction == "in" else graph["adjOut"].get(cur, [])
        for edge in edges:
            nxt = edge["src"] if direction == "in" else edge["tgt"]
            if nxt in visited:
                continue
            visited.add(nxt)
            results.append({
                "nodeId": nxt,
                "depth": depth + 1,
                "relation": edge["relation"],
                "confidence": edge["confidence"],
            })
            queue.append((nxt, depth + 1))
    return results


# ---------------------------------------------------------------------------
# 4. Source Scanner & @req Trace Tag Auditor
# ---------------------------------------------------------------------------

SOURCE_EXTS = {".ts", ".tsx", ".js", ".jsx", ".py", ".java", ".cpp", ".cc", ".c", ".h", ".hpp", ".rs", ".go"}
SKIP_DIRS = {"node_modules", ".git", "dist", "build", "target", "graphify-out", "__pycache__", ".venv", "venv"}
REQ_TAG_RE = re.compile(r"@req(?:\\s*[:(]\\s*|\\s+)([A-Z0-9][A-Z0-9_.\\-,\\s]*)", re.IGNORECASE)
SINGLE_REQ_RE = re.compile(r"[A-Z]{2,10}[-_][A-Z0-9]{1,8}(?:[-_][A-Z0-9]{1,8})*(?:\\.\\d+)?")
SYMBOL_RES = [
    re.compile(r"^\\s*(?:export\\s+)?(?:async\\s+)?function\\s+([A-Za-z_][A-Za-z0-9_]*)"),
    re.compile(r"^\\s*(?:public|private|protected|static|final|virtual|inline|constexpr|synchronized|override|\\s)*(?:[A-Za-z_][A-Za-z0-9_<>:[\\]*&\\s]+?)\\s+([A-Za-z_][A-Za-z0-9_:~]*)\\s*\\([^;]*\\)"),
    re.compile(r"^\\s*(?:async\\s+)?def\\s+([A-Za-z_][A-Za-z0-9_]*)\\s*\\("),
    re.compile(r"^\\s*(?:pub\\s+)?(?:async\\s+)?fn\\s+([A-Za-z_][A-Za-z0-9_]*)\\s*[<(]"),
]


def walk_source_files(root_dir: str) -> List[Path]:
    out: List[Path] = []
    for dirpath, dirnames, filenames in os.walk(root_dir):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        for fname in filenames:
            p = Path(dirpath) / fname
            if p.suffix.lower() in SOURCE_EXTS:
                out.append(p)
    return sorted(out)


def scan_directory_tags(root_dir: str, graph: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    root = Path(root_dir)
    files = walk_source_files(root_dir)
    tags: List[Dict[str, Any]] = []

    for full_path in files:
        rel_path = full_path.relative_to(root).as_posix()
        lines = full_path.read_text(encoding="utf-8", errors="replace").splitlines()
        for idx, raw_line in enumerate(lines):
            for match in REQ_TAG_RE.finditer(raw_line):
                captured = match.group(1)
                ids = SINGLE_REQ_RE.findall(captured) or [
                    tok.strip() for tok in re.split(r"[,\\s)]+", captured) if len(tok.strip()) >= 3
                ]
                line_num = idx + 1
                symbol_name: Optional[str] = None
                symbol_id: Optional[str] = None

                if graph:
                    for node in graph["nodes"]:
                        nf = (node.get("file") or "").lstrip("./")
                        ls = node.get("lineStart")
                        le = node.get("lineEnd")
                        if nf and ls and le and (nf == rel_path or nf.endswith(rel_path) or rel_path.endswith(nf)):
                            if max(1, int(ls) - 6) <= line_num <= int(le):
                                symbol_name = node["label"]
                                symbol_id = node["id"]
                                break

                if not symbol_name:
                    for off in range(0, min(9, len(lines) - idx)):
                        for rx in SYMBOL_RES:
                            sm = rx.match(lines[idx + off])
                            if sm and sm.group(1) not in ("if", "for", "while", "switch", "catch"):
                                symbol_name = sm.group(1)
                                break
                        if symbol_name:
                            break

                for req_id in ids:
                    tags.append({
                        "reqId": req_id.rstrip("),;"),
                        "file": rel_path,
                        "line": line_num,
                        "symbolName": symbol_name,
                        "symbolId": symbol_id,
                        "rawLine": raw_line.strip(),
                    })

    return {"fileCount": len(files), "tags": tags}


def audit_codebase_deterministic(
    spec: Dict[str, Any],
    src_dir: str,
    graph_path: Optional[str],
    label: str,
) -> Dict[str, Any]:
    graph = build_direction_safe_graph_index(graph_path) if graph_path else None
    scanned = scan_directory_tags(src_dir, graph)
    spec_map = {r["objectId"].upper(): r for r in spec["rows"]}

    tag_findings: List[Dict[str, Any]] = []
    for tag in scanned["tags"]:
        row = spec_map.get(tag["reqId"].upper())
        if not row:
            tag_findings.append({"type": "TRACE_TAG_DRIFT", "reason": "Unknown DOORS ID", **tag})
        elif row["kind"] == "DEPRECATED":
            tag_findings.append({"type": "TRACE_TAG_DRIFT", "reason": "References DEPRECATED requirement", **tag})

    orphans: List[Dict[str, Any]] = []
    if graph:
        for node in graph["nodes"]:
            if node["kind"] in ("state", "external", "module"):
                continue
            matching_tags = [
                t for t in scanned["tags"]
                if t["symbolId"] == node["id"]
                or (t["symbolName"] and t["symbolName"].lower() == node["label"].lower())
            ]
            valid_tags = [
                t for t in matching_tags
                if (row := spec_map.get(t["reqId"].upper())) and row["kind"] == "REQUIREMENT"
            ]
            if not valid_tags:
                orphans.append({
                    "nodeId": node["id"],
                    "symbol": node["label"],
                    "file": node.get("file") or "unknown",
                    "lineStart": node.get("lineStart"),
                    "inDegree": len(graph["adjIn"][node["id"]]),
                    "outDegree": len(graph["adjOut"][node["id"]]),
                    "hasStaleTag": len(matching_tags) > 0,
                })

    tagged_ids = {t["reqId"].upper() for t in scanned["tags"]}
    unreferenced_reqs = [
        r["objectId"]
        for r in spec["rows"]
        if r["kind"] == "REQUIREMENT" and r["objectId"].upper() not in tagged_ids
    ]

    return {
        "label": label,
        "fileCount": scanned["fileCount"],
        "graphStats": {
            "nodes": len(graph["nodes"]),
            "edges": len(graph["edges"]),
            "confidenceCounts": graph["confidenceCounts"],
        } if graph else None,
        "tagCount": len(scanned["tags"]),
        "tags": scanned["tags"],
        "tagFindings": tag_findings,
        "orphans": orphans,
        "unreferencedReqs": unreferenced_reqs,
    }


# ---------------------------------------------------------------------------
# 5. Disk-Backed BM25 Function-Slice Retrieval & Compact Bundle Builder
# ---------------------------------------------------------------------------

STOPWORDS = {
    "the", "and", "for", "with", "that", "this", "from", "into", "upon",
    "shall", "must", "should", "will", "have", "has", "been", "were",
    "when", "where", "which", "while", "only", "each", "than", "then",
    "also", "such", "more", "less", "within", "after", "before", "between",
    "under", "over", "without", "does", "not", "are", "its", "any", "all",
    "both", "can", "may", "use", "using", "used", "value", "values", "data",
    "state", "system", "server", "client", "function", "method", "class",
    "return", "returns", "true", "false", "null", "void", "const", "public",
    "private", "static", "int", "bool", "string", "double", "float",
}


def tokenize_identifier_text(text: str) -> List[str]:
    if not text:
        return []
    expanded = re.sub(r"([a-z0-9])([A-Z])", r"\\1 \\2", text)
    expanded = re.sub(r"([A-Z]+)([A-Z][a-z])", r"\\1 \\2", expanded).lower()
    out: List[str] = []
    for tok in re.split(r"[^a-z0-9]+", expanded):
        if len(tok) < 3 or tok in STOPWORDS or tok.isdigit():
            continue
        out.append(tok)
    return out


def _resolve_disk_file(src_root: Path, rel_files: List[str], target: Optional[str]) -> Optional[str]:
    if not target:
        return None
    clean = target.replace("\\\\", "/").lstrip("./")
    if (src_root / clean).is_file():
        return clean
    for rf in rel_files:
        if rf == clean or rf.endswith("/" + clean) or clean.endswith("/" + rf) or rf.endswith(clean):
            return rf
    return None


def _read_lines_cached(src_root: Path, rel_path: str, cache: Dict[str, List[str]]) -> List[str]:
    if rel_path not in cache:
        try:
            cache[rel_path] = (src_root / rel_path).read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError:
            cache[rel_path] = []
    return cache[rel_path]


def _compact_file_preserving_line_numbers(lines: List[str], kept_spans: List[Tuple[int, int]], full_threshold: int = 450) -> str:
    """For small files, retain verbatim. For large files, keep only relevant slices while preserving 1-indexed line numbers."""
    if len(lines) <= full_threshold or not kept_spans:
        return "\\n".join(lines)
    keep_mask = [False] * len(lines)
    # Keep top 12 lines (package/imports/headers) + every matched function span (+/- 5 lines)
    for i in range(min(12, len(lines))):
        keep_mask[i] = True
    for s, e in kept_spans:
        lo = max(0, s - 6)
        hi = min(len(lines), e + 5)
        for i in range(lo, hi):
            keep_mask[i] = True

    out: List[str] = []
    in_gap = False
    for idx, ln in enumerate(lines):
        if keep_mask[idx]:
            in_gap = False
            out.append(ln)
        else:
            if not in_gap:
                out.append("// ... [osh_cli compacted untouched lines to reduce bundle size] ...")
                in_gap = True
            else:
                out.append("")
    return "\\n".join(out)


def index_codebase_for_bundle(
    spec: Dict[str, Any],
    src_dir: str,
    graph_path: Optional[str],
    label: str,
    top_k: int = 5,
    max_nodes_per_req: int = 12,
    hops: int = 1,
    max_context_chars: int = 18000,
) -> Tuple[Dict[str, Any], Dict[str, Dict[str, Any]]]:
    """Disk-backed BM25/IDF function-slice retriever + 1-2 hop directed call expansion."""
    src_root = Path(src_dir).resolve()
    all_files = walk_source_files(src_root)
    rel_files = [str(f.relative_to(src_root)).replace("\\\\", "/") for f in all_files]
    graph = build_direction_safe_graph_index(graph_path) if graph_path else None
    scanned = scan_directory_tags(src_dir, graph)
    line_cache: Dict[str, List[str]] = {}

    # Pre-index @req tags by uppercase req ID
    tags_by_req: Dict[str, List[Dict[str, Any]]] = {}
    for t in scanned["tags"]:
        tags_by_req.setdefault(t["reqId"].upper(), []).append(t)

    # Pre-tokenize Graphify nodes & compute IDF across the repository
    node_tokens: Dict[str, Tuple[Set[str], Set[str], Set[str], Optional[str]]] = {}
    df: Dict[str, int] = {}
    if graph:
        for node in graph["nodes"]:
            id_toks = set(tokenize_identifier_text(f"{node['id']} {node['label']} {node.get('signature') or ''}"))
            rel_path = _resolve_disk_file(src_root, rel_files, node.get("file"))
            path_toks = set(tokenize_identifier_text(rel_path or node.get("file") or ""))
            body_toks: Set[str] = set()
            if rel_path and node.get("lineStart"):
                flines = _read_lines_cached(src_root, rel_path, line_cache)
                ls = max(1, int(node["lineStart"]) - 2)
                le = min(len(flines), int(node.get("lineEnd") or (ls + 30)) + 2)
                body_toks = set(tokenize_identifier_text("\\n".join(flines[ls - 1 : le])))
            node_tokens[node["id"]] = (id_toks, path_toks, body_toks, rel_path)
            for tok in (id_toks | path_toks | body_toks):
                df[tok] = df.get(tok, 0) + 1

    total_docs = max(1, len(graph["nodes"])) if graph else 1
    retained_spans_by_file: Dict[str, List[Tuple[int, int]]] = {}
    retained_node_ids: Set[str] = set()
    req_contexts: Dict[str, Dict[str, Any]] = {}

    # Also retain files containing @req tags so TRACE_TAG_DRIFT is always visible
    for t in scanned["tags"]:
        retained_spans_by_file.setdefault(t["file"], []).append((t["line"], t["line"] + 15))
        if t.get("symbolId"):
            retained_node_ids.add(t["symbolId"])

    verifiable_rows = [r for r in spec["rows"] if r["kind"] in ("REQUIREMENT", "DEPRECATED")]
    conf_weight = {"EXTRACTED": 1.0, "INFERRED": 0.65, "AMBIGUOUS": 0.35}

    for row in verifiable_rows:
        req_id = row["objectId"]
        upper_id = req_id.upper()
        req_toks = list(dict.fromkeys(tokenize_identifier_text(f"{row.get('sectionPath', '')} {row.get('text', '')}")))
        tagged_ids = {t["symbolId"] for t in tags_by_req.get(upper_id, []) if t.get("symbolId")}

        candidates: List[Dict[str, Any]] = []
        if graph and graph["nodes"]:
            scored: List[Tuple[float, str, Dict[str, Any], str, List[str]]] = []
            for node in graph["nodes"]:
                id_toks, path_toks, body_toks, _ = node_tokens[node["id"]]
                score = 100.0 if node["id"] in tagged_ids else 0.0
                matched_terms: List[str] = []
                for tok in req_toks:
                    doc_freq = df.get(tok, 0)
                    if doc_freq == 0:
                        continue
                    idf = math.log(1.0 + (total_docs - doc_freq + 0.5) / (doc_freq + 0.5)) + 0.6
                    hit = False
                    if tok in id_toks:
                        score += 6.0 * idf
                        hit = True
                    if tok in path_toks:
                        score += 2.5 * idf
                        hit = True
                    if tok in body_toks:
                        score += 1.8 * idf
                        hit = True
                    if hit:
                        matched_terms.append(tok)
                if node["id"] in tagged_ids or score >= 3.5:
                    reason = "REQ_TAG" if node["id"] in tagged_ids else "LEXICAL"
                    scored.append((round(score, 2), node["id"], node, reason, matched_terms[:8]))

            scored.sort(key=lambda x: (-x[0], x[1]))
            seeds = scored[:top_k]

            selected: Dict[str, Dict[str, Any]] = {}
            q: deque[Tuple[str, int, float]] = deque()
            for sc, nid, node, reason, terms in seeds:
                selected[nid] = {"node": node, "score": sc, "reason": reason, "hop": 0, "terms": terms}
                q.append((nid, 0, sc))

            while q and len(selected) < max_nodes_per_req:
                curr_id, depth, pscore = q.popleft()
                if depth >= hops:
                    continue
                nbs: List[Tuple[float, str]] = []
                for e in graph["adjOut"].get(curr_id, []):
                    nbs.append((conf_weight.get(e["confidence"], 0.5) * 1.0, e["tgt"]))
                for e in graph["adjIn"].get(curr_id, []):
                    nbs.append((conf_weight.get(e["confidence"], 0.5) * 0.75, e["src"]))
                nbs.sort(key=lambda x: -x[0])
                for w, nb_id in nbs:
                    if len(selected) >= max_nodes_per_req:
                        break
                    if nb_id in selected or nb_id not in graph["nodesById"]:
                        continue
                    decayed = round(pscore * 0.35 * w, 2)
                    selected[nb_id] = {
                        "node": graph["nodesById"][nb_id],
                        "score": decayed,
                        "reason": "CALL_NEIGHBOR",
                        "hop": depth + 1,
                        "terms": [],
                    }
                    q.append((nb_id, depth + 1, decayed))

            for item in sorted(selected.values(), key=lambda x: (x["hop"], -x["score"], x["node"]["id"])):
                nd = item["node"]
                rel_path = node_tokens[nd["id"]][3] or (nd.get("file") or "unknown")
                ls = int(nd.get("lineStart") or 1)
                le = int(nd.get("lineEnd") or (ls + 30))
                retained_node_ids.add(nd["id"])
                if rel_path in rel_files:
                    retained_spans_by_file.setdefault(rel_path, []).append((ls, le))
                candidates.append({
                    "nodeId": nd["id"],
                    "symbol": nd["label"],
                    "file": rel_path,
                    "lineStart": ls,
                    "lineEnd": le,
                    "score": item["score"],
                    "matchReason": item["reason"],
                    "hopDepth": item["hop"],
                    "matchedTerms": item["terms"],
                })

        # Build compact per-requirement filesPayload + graphSummary + contextHash for verify command
        files_payload: List[Dict[str, str]] = []
        used_chars = 0
        spans_by_file: Dict[str, List[Tuple[int, int, str, float]]] = {}
        for c in candidates:
            if c["file"] in rel_files:
                spans_by_file.setdefault(c["file"], []).append((c["lineStart"], c["lineEnd"], c["symbol"], c["score"]))

        ordered_files = sorted(
            spans_by_file.items(),
            key=lambda kv: (-max(x[3] for x in kv[1]), kv[0]),
        )
        for rf, sp_list in ordered_files:
            flines = _read_lines_cached(src_root, rf, line_cache)
            if not flines:
                continue
            sp_sorted = sorted(sp_list, key=lambda x: x[0])
            merged: List[List[Any]] = []
            for s, e, sym, _ in sp_sorted:
                lo = max(1, s - 3)
                hi = min(len(flines), max(s, e) + 3)
                if merged and lo <= merged[-1][1] + 4:
                    merged[-1][1] = max(merged[-1][1], hi)
                    merged[-1][2].append(sym)
                else:
                    merged.append([lo, hi, [sym]])
            if len(flines) <= 140:
                rendered = "\\n".join(f"{i + 1:4d} | {ln}" for i, ln in enumerate(flines))
            else:
                chunks = []
                for lo, hi, syms in merged:
                    body = "\\n".join(f"{lo + idx:4d} | {ln}" for idx, ln in enumerate(flines[lo - 1 : hi]))
                    uniq_syms = ", ".join(dict.fromkeys(syms))
                    chunks.append(f"// --- Function slice: {uniq_syms} (lines {lo}-{hi}) ---\\n{body}")
                rendered = "\\n\\n".join(chunks)
            if used_chars + len(rendered) > max_context_chars and files_payload:
                break
            files_payload.append({"path": rf, "numberedContent": rendered})
            used_chars += len(rendered)

        if graph and candidates:
            g_lines = []
            for c in candidates:
                nd = graph["nodesById"].get(c["nodeId"])
                if not nd:
                    continue
                outs = ", ".join(f"{e['relation']}({e['confidence']})->{e['tgt']}" for e in graph["adjOut"].get(nd["id"], [])[:10])
                ins = ", ".join(f"{e['src']}->{e['relation']}" for e in graph["adjIn"].get(nd["id"], [])[:6])
                g_lines.append(
                    f"- {nd['id']} [{nd['kind']}] ({c['file']}:{c['lineStart']}-{c['lineEnd']}) OUT: {outs or 'none'} | IN: {ins or 'none'}"
                )
            graph_summary = "\\n".join(g_lines)
        else:
            graph_summary = "No matching Graphify nodes."

        sel_file_set = {f["path"] for f in files_payload}
        rel_tags = [t for t in scanned["tags"] if t["reqId"].upper() == upper_id or t["file"] in sel_file_set]
        fp_input = "||".join([
            label,
            "|".join(f"{f['path']}:{compute_deterministic_hash(f['numberedContent'])}" for f in files_payload),
            compute_deterministic_hash(graph_summary),
            "|".join(f"{t['reqId']}@{t['file']}:{t['line']}" for t in rel_tags),
        ])
        req_contexts[req_id] = {
            "label": label,
            "reqTagMatches": rel_tags,
            "graphSummary": graph_summary,
            "filesPayload": files_payload,
            "candidates": candidates,
            "contextHash": compute_deterministic_hash(fp_input),
        }

    # Build compacted source map and pruned subgraph JSON for browser-safe bundle import
    compacted_files: Dict[str, str] = {}
    for rf, spans in retained_spans_by_file.items():
        flines = _read_lines_cached(src_root, rf, line_cache)
        if flines:
            compacted_files[rf] = _compact_file_preserving_line_numbers(flines, spans)

    pruned_graph = None
    if graph:
        kept_nodes = [
            {
                "id": nd["id"],
                "label": nd["label"],
                "kind": nd["kind"],
                "file": node_tokens[nd["id"]][3] or nd.get("file"),
                "line_start": nd.get("lineStart"),
                "line_end": nd.get("lineEnd"),
                "signature": nd.get("signature"),
            }
            for nd in graph["nodes"]
            if nd["id"] in retained_node_ids or len(graph["nodes"]) <= 120
        ]
        kept_id_set = {n["id"] for n in kept_nodes}
        kept_links = [
            {
                "_src": e["src"],
                "_tgt": e["tgt"],
                "relation": e["relation"],
                "confidence": e["confidence"],
                "source_file": e.get("sourceFile"),
                "source_line": e.get("sourceLine"),
            }
            for e in graph["edges"]
            if e["src"] in kept_id_set and e["tgt"] in kept_id_set
        ]
        pruned_graph = {
            "directed": graph["declaredDirectedFlag"],
            "nodes": kept_nodes,
            "links": kept_links,
        }

    bundle_codebase = {
        "label": label,
        "graphFileName": Path(graph_path).name if graph_path else None,
        "graph": pruned_graph,
        "files": compacted_files,
        "totalRepoFiles": len(rel_files),
        "retainedFiles": len(compacted_files),
    }
    return bundle_codebase, req_contexts


# ---------------------------------------------------------------------------
# 6. Headless Bounded-Concurrency Verifier with Resumable Checkpoints
# ---------------------------------------------------------------------------

def _post_json_with_backoff(
    url: str,
    payload: Dict[str, Any],
    max_retries: int = 4,
    timeout_sec: int = 120,
) -> Dict[str, Any]:
    data = json.dumps(payload).encode("utf-8")
    headers = {"Content-Type": "application/json", "Accept": "application/json"}

    for attempt in range(max_retries + 1):
        req = urllib.request.Request(url, data=data, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as err:
            body = ""
            try:
                body = err.read().decode("utf-8", errors="replace")[:400]
            except Exception:
                pass
            retryable = err.code in (429, 500, 502, 503, 504)
            if not retryable or attempt >= max_retries:
                raise RuntimeError(f"HTTP {err.code} from {url}: {body or err.reason}") from err
            retry_after = err.headers.get("Retry-After") if err.headers else None
            delay = float(retry_after) if (retry_after and retry_after.isdigit()) else (2.0 ** attempt) + random.uniform(0.2, 0.9)
            time.sleep(min(delay, 30.0))
        except (urllib.error.URLError, TimeoutError, OSError) as err:
            if attempt >= max_retries:
                raise RuntimeError(f"Network error calling {url}: {err}") from err
            time.sleep(min((2.0 ** attempt) + random.uniform(0.2, 0.9), 20.0))

    raise RuntimeError("Exhausted retry attempts.")


def _compute_req_spec_hash(row: Dict[str, Any]) -> str:
    clause_hashes = "|".join(c.get("rowHash", "") for c in row.get("clauses", []))
    return compute_deterministic_hash(f"{row['objectId']}|{row['kind']}|{row['rowHash']}|{clause_hashes}")


def _compute_cache_key(
    spec_hash: str,
    code_a_hash: str,
    code_b_hash: str,
    provider_id: str,
    model: str,
    thinking_level: str,
    temperature: float,
    custom_instructions: str,
) -> str:
    cfg_sig = "|".join([
        provider_id,
        model,
        thinking_level,
        str(temperature),
        compute_deterministic_hash(custom_instructions.strip()),
    ])
    return compute_deterministic_hash(f"{spec_hash}||{code_a_hash}||{code_b_hash}||{cfg_sig}")


def run_batch_verify(args: argparse.Namespace) -> None:
    bundle_path = Path(args.bundle)
    bundle = json.loads(bundle_path.read_text(encoding="utf-8"))
    if bundle.get("schemaVersion") != "osh-bundle-v1":
        raise SystemExit("Error: --bundle must be an osh-bundle-v1 JSON file from 'build-bundle'.")

    spec = bundle["spec"]
    req_ctxs_a = bundle.get("requirementContextsA") or {}
    req_ctxs_b = bundle.get("requirementContextsB") or {}

    out_dir = Path(args.outDir)
    out_dir.mkdir(parents=True, exist_ok=True)
    checkpoint_path = Path(args.checkpoint) if args.checkpoint else (out_dir / "checkpoint.jsonl")
    checkpoint_path.parent.mkdir(parents=True, exist_ok=True)

    # Load existing crash-safe checkpoint cache keyed by cacheKey
    cached_by_key: Dict[str, Dict[str, Any]] = {}
    if checkpoint_path.exists() and not args.force:
        for line in checkpoint_path.read_text(encoding="utf-8", errors="replace").splitlines():
            line = line.strip()
            if not line:
                continue
            try:
                rec = json.loads(line)
                if rec.get("cacheKey") and rec.get("result"):
                    cached_by_key[rec["cacheKey"]] = rec["result"]
            except json.JSONDecodeError:
                continue

    targets = [
        r for r in spec["rows"]
        if r["kind"] == "REQUIREMENT" or (args.include_deprecated and r["kind"] == "DEPRECATED")
    ]
    if not targets:
        print("No verifiable requirements found in bundle.")
        return

    analyses: Dict[str, Dict[str, Any]] = {}
    pending_jobs: List[Tuple[Dict[str, Any], str, str, str, str, Optional[Dict[str, Any]], Optional[Dict[str, Any]]]] = []

    for row in targets:
        req_id = row["objectId"]
        ctx_a = req_ctxs_a.get(req_id)
        ctx_b = req_ctxs_b.get(req_id)
        spec_hash = _compute_req_spec_hash(row)
        code_a_hash = ctx_a.get("contextHash", "none") if ctx_a else "none"
        code_b_hash = ctx_b.get("contextHash", "none") if ctx_b else "none"
        cache_key = _compute_cache_key(
            spec_hash, code_a_hash, code_b_hash,
            args.provider, args.model, args.thinking_level,
            args.temperature, args.custom_instructions or "",
        )
        if not args.force and cache_key in cached_by_key:
            hit = dict(cached_by_key[cache_key])
            hit["cachedHit"] = True
            analyses[req_id] = hit
        else:
            pending_jobs.append((row, spec_hash, code_a_hash, code_b_hash, cache_key, ctx_a, ctx_b))

    print(
        f"Batch verify: {len(targets)} total requirements | {len(analyses)} cached hits (skipped) | "
        f"{len(pending_jobs)} to analyze (concurrency={args.concurrency})"
    )

    write_lock = threading.Lock()
    completed = 0
    errors: List[str] = []

    def _run_one(job: Tuple[Dict[str, Any], str, str, str, str, Optional[Dict[str, Any]], Optional[Dict[str, Any]]]) -> None:
        nonlocal completed
        row, spec_hash, code_a_hash, code_b_hash, cache_key, ctx_a, ctx_b = job
        req_id = row["objectId"]
        payload = {
            "providerId": args.provider,
            "model": args.model,
            "thinkingLevel": args.thinking_level,
            "temperature": args.temperature,
            "customInstructions": args.custom_instructions or "",
            "requirement": {
                "objectId": req_id,
                "kind": row["kind"],
                "status": row.get("status", ""),
                "sectionPath": row.get("sectionPath", ""),
                "text": row.get("text", ""),
                "clauses": row.get("clauses", []),
            },
            "codebaseA": {
                "label": ctx_a["label"],
                "reqTagMatches": ctx_a.get("reqTagMatches", []),
                "graphSummary": ctx_a.get("graphSummary", ""),
                "filesPayload": ctx_a.get("filesPayload", []),
            } if ctx_a else None,
            "codebaseB": {
                "label": ctx_b["label"],
                "reqTagMatches": ctx_b.get("reqTagMatches", []),
                "graphSummary": ctx_b.get("graphSummary", ""),
                "filesPayload": ctx_b.get("filesPayload", []),
            } if ctx_b else None,
        }
        try:
            result = _post_json_with_backoff(args.endpoint, payload, max_retries=args.max_retries)
            result["cacheKey"] = cache_key
            result["specHash"] = spec_hash
            result["codeAHash"] = code_a_hash
            result["codeBHash"] = code_b_hash
            result["cachedHit"] = False
            with write_lock:
                analyses[req_id] = result
                with checkpoint_path.open("a", encoding="utf-8") as fp:
                    fp.write(json.dumps({"cacheKey": cache_key, "reqId": req_id, "result": result}) + "\\n")
                completed += 1
                print(
                    f"  [{completed}/{len(pending_jobs)}] {req_id} -> "
                    f"SpecVsA={result.get('specVsA')} SpecVsB={result.get('specVsB')} AvsB={result.get('aVsB')} "
                    f"({len(result.get('findings', []))} findings)"
                )
        except Exception as exc:
            with write_lock:
                errors.append(f"{req_id}: {exc}")
                print(f"  [ERROR] {req_id}: {exc}", file=sys.stderr)

    if pending_jobs:
        with ThreadPoolExecutor(max_workers=max(1, min(8, args.concurrency))) as pool:
            futs = [pool.submit(_run_one, j) for j in pending_jobs]
            for fut in as_completed(futs):
                fut.result()

    # Emit enriched verified_bundle.json (droppable directly into the Web UI) + traceability_matrix.json + drift_report.md
    verified_bundle = dict(bundle)
    verified_bundle["analyses"] = analyses
    verified_bundle["verifiedAt"] = datetime.now(timezone.utc).isoformat()
    (out_dir / "verified_bundle.json").write_text(json.dumps(verified_bundle, indent=2), encoding="utf-8")
    (out_dir / "traceability_matrix.json").write_text(
        json.dumps({"generatedAt": datetime.now(timezone.utc).isoformat(), "spec": spec["fileName"], "analyses": analyses}, indent=2),
        encoding="utf-8",
    )

    md = [
        "# Open Spec Harness — Batch Verification Drift Report",
        "",
        f"- **Spec**: \`{spec['fileName']}\`",
        f"- **Provider / Model**: \`{args.provider}\` / \`{args.model}\`",
        f"- **Verified**: {len(analyses)} / {len(targets)} ({len(errors)} errors)",
        "",
        "| Req ID | Spec vs A | Spec vs B | A vs B | Findings |",
        "| --- | --- | --- | --- | ---: |",
    ]
    for r in targets:
        res = analyses.get(r["objectId"])
        if res:
            md.append(
                f"| \`{r['objectId']}\` | {res.get('specVsA', '—')} | {res.get('specVsB', '—')} | "
                f"{res.get('aVsB', '—')} | {len(res.get('findings', []))} |"
            )
        else:
            md.append(f"| \`{r['objectId']}\` | PENDING | PENDING | PENDING | 0 |")
    (out_dir / "drift_report.md").write_text("\\n".join(md) + "\\n", encoding="utf-8")
    print(f"Done. Outputs written to {out_dir} (verified_bundle.json, traceability_matrix.json, drift_report.md)")
    if errors:
        raise SystemExit(f"Completed with {len(errors)} requirement error(s). Re-run the same command to resume from checkpoint.")


# ---------------------------------------------------------------------------
# 7. CLI Entrypoint
# ---------------------------------------------------------------------------

def main() -> None:
    parser = argparse.ArgumentParser(
        prog="osh_cli.py",
        description="Open Spec Harness — Offline Deterministic & Large-Repo CLI",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_doors = sub.add_parser("parse-doors", help="Parse DOORS .xlsx/.csv into atomic clauses & FNV-1a hashes")
    p_doors.add_argument("doors_file", help="Path to DOORS .xlsx or .csv file")
    p_doors.add_argument("--out", help="Optional output JSON path")

    p_graph = sub.add_parser("inspect-graph", help="Direction-safe Graphify graph.json analyzer")
    p_graph.add_argument("graph_file", help="Path to graphify-out/graph.json")
    p_graph.add_argument("--node", help="Explain incoming/outgoing edges for a node ID")
    p_graph.add_argument("--from", dest="src_node", help="Source node ID for shortest directed path")
    p_graph.add_argument("--to", dest="tgt_node", help="Target node ID for shortest directed path")
    p_graph.add_argument("--impact", help="Compute upstream callers and downstream callees for node ID")

    p_tags = sub.add_parser("scan-tags", help="Scan a source directory for @req tags and TRACE_TAG_DRIFT")
    p_tags.add_argument("src_dir", help="Root source directory to scan")
    p_tags.add_argument("--doors", help="Optional DOORS .xlsx/.csv to validate @req IDs against")
    p_tags.add_argument("--graph", help="Optional graph.json for symbol span resolution")

    p_audit = sub.add_parser("audit", help="Run full offline deterministic audit across Codebase A & B")
    p_audit.add_argument("--doors", required=True, help="Path to DOORS .xlsx or .csv export")
    p_audit.add_argument("--srcA", required=True, help="Path to Codebase A source directory")
    p_audit.add_argument("--graphA", help="Optional Codebase A graphify-out/graph.json")
    p_audit.add_argument("--srcB", help="Optional Codebase B source directory")
    p_audit.add_argument("--graphB", help="Optional Codebase B graphify-out/graph.json")
    p_audit.add_argument("--outDir", default="./osh-out", help="Output directory for JSON & Markdown reports")

    p_bundle = sub.add_parser(
        "build-bundle",
        help="Index large repos on disk via BM25 function-slice retrieval + 1-2 hop Graphify expansion into a compact osh-bundle-v1 JSON",
    )
    p_bundle.add_argument("--doors", required=True, help="Path to DOORS .xlsx or .csv export")
    p_bundle.add_argument("--srcA", required=True, help="Path to Codebase A root directory")
    p_bundle.add_argument("--graphA", help="Path to Codebase A graphify-out/graph.json")
    p_bundle.add_argument("--labelA", default="Codebase A", help="Display label for Codebase A")
    p_bundle.add_argument("--srcB", help="Path to Codebase B root directory")
    p_bundle.add_argument("--graphB", help="Path to Codebase B graphify-out/graph.json")
    p_bundle.add_argument("--labelB", default="Codebase B", help="Display label for Codebase B")
    p_bundle.add_argument("--top-k", type=int, default=5, help="Top seed functions retrieved per requirement (default: 5)")
    p_bundle.add_argument("--max-nodes", type=int, default=12, help="Max Graphify nodes per requirement after call expansion (default: 12)")
    p_bundle.add_argument("--hops", type=int, choices=[1, 2], default=1, help="Directed call-graph expansion depth (1 or 2)")
    p_bundle.add_argument("--max-context-chars", type=int, default=18000, help="Max source chars packed per codebase per requirement")
    p_bundle.add_argument("--out", default="./osh_candidate_bundle.json", help="Output osh-bundle-v1 JSON file")

    p_verify = sub.add_parser(
        "verify",
        help="Run bounded-concurrency 3-way verification on a bundle with hash caching, resumable checkpoints & rate-limit backoff",
    )
    p_verify.add_argument("--bundle", required=True, help="Path to osh_candidate_bundle.json from build-bundle")
    p_verify.add_argument("--endpoint", default="http://localhost:3000/api/analyze-requirement", help="Open Spec Harness analysis API URL")
    p_verify.add_argument("--provider", default="gemini", help="Provider ID (gemini, openai, openrouter, groq, deepseek, custom-openai)")
    p_verify.add_argument("--model", default="gemini-4-hydrogen", help="Model identifier")
    p_verify.add_argument("--thinking-level", default="high", choices=["low", "medium", "high"])
    p_verify.add_argument("--temperature", type=float, default=0.0)
    p_verify.add_argument("--custom-instructions", default="")
    p_verify.add_argument("--concurrency", type=int, default=3, help="Max concurrent requests (1-8, default: 3)")
    p_verify.add_argument("--max-retries", type=int, default=4, help="Max retries on 429/5xx with exponential backoff")
    p_verify.add_argument("--checkpoint", help="Resumable JSONL checkpoint path (default: <outDir>/checkpoint.jsonl)")
    p_verify.add_argument("--include-deprecated", action="store_true", help="Also verify DEPRECATED DOORS rows")
    p_verify.add_argument("--force", action="store_true", help="Ignore cached checkpoint hits and re-verify all requirements")
    p_verify.add_argument("--outDir", default="./osh-out", help="Output directory for verified_bundle.json & reports")

    args = parser.parse_args()

    if args.command == "parse-doors":
        spec = parse_doors_workbook(args.doors_file)
        if args.out:
            Path(args.out).write_text(json.dumps(spec, indent=2), encoding="utf-8")
            c = spec["counts"]
            print(f"Wrote parsed DOORS spec ({c['requirements']} reqs, {c['atomicClauses']} clauses) to {args.out}")
        else:
            print(json.dumps(spec, indent=2))
        return

    if args.command == "inspect-graph":
        graph = build_direction_safe_graph_index(args.graph_file)
        if args.src_node and args.tgt_node:
            fwd = find_shortest_directed_path(graph, args.src_node, args.tgt_node)
            rev = None if fwd is not None else find_shortest_directed_path(graph, args.tgt_node, args.src_node)
            print(json.dumps({
                "from": args.src_node,
                "to": args.tgt_node,
                "found": fwd is not None,
                "hops": len(fwd) if fwd is not None else 0,
                "path": fwd,
                "reversePathExists": rev is not None,
            }, indent=2))
            return
        if args.impact:
            print(json.dumps({
                "node": args.impact,
                "upstreamCallers": traverse_directed(graph, args.impact, "in"),
                "downstreamCallees": traverse_directed(graph, args.impact, "out"),
            }, indent=2))
            return
        if args.node:
            print(json.dumps({
                "node": graph["nodesById"].get(args.node),
                "incoming": graph["adjIn"].get(args.node, []),
                "outgoing": graph["adjOut"].get(args.node, []),
            }, indent=2))
            return

        print(json.dumps({
            "declaredDirectedFlag": graph["declaredDirectedFlag"],
            "nodeCount": len(graph["nodes"]),
            "edgeCount": len(graph["edges"]),
            "confidenceCounts": graph["confidenceCounts"],
            "topGodNodes": [
                {
                    "id": g["node"]["id"],
                    "file": g["node"].get("file"),
                    "inDegree": g["inDegree"],
                    "outDegree": g["outDegree"],
                    "totalDegree": g["totalDegree"],
                }
                for g in graph["godNodes"][:10]
            ],
        }, indent=2))
        return

    if args.command == "scan-tags":
        if args.doors:
            spec = parse_doors_workbook(args.doors)
            result = audit_codebase_deterministic(spec, args.src_dir, args.graph, args.src_dir)
            print(json.dumps(result, indent=2))
        else:
            graph = build_direction_safe_graph_index(args.graph) if args.graph else None
            print(json.dumps(scan_directory_tags(args.src_dir, graph), indent=2))
        return

    if args.command == "audit":
        spec = parse_doors_workbook(args.doors)
        audit_a = audit_codebase_deterministic(spec, args.srcA, args.graphA, "Codebase A")
        audit_b = audit_codebase_deterministic(spec, args.srcB, args.graphB, "Codebase B") if args.srcB else None

        report = {
            "generatedAt": datetime.now(timezone.utc).isoformat(),
            "mode": "OFFLINE_DETERMINISTIC",
            "spec": {"fileName": spec["fileName"], "counts": spec["counts"]},
            "codebaseA": audit_a,
            "codebaseB": audit_b,
        }

        out_dir = Path(args.outDir)
        out_dir.mkdir(parents=True, exist_ok=True)
        json_path = out_dir / "deterministic_traceability.json"
        json_path.write_text(json.dumps(report, indent=2), encoding="utf-8")

        md_lines = [
            "# Open Spec Harness — Offline Deterministic Audit Report",
            "",
            f"- **DOORS Spec**: \`{spec['fileName']}\` ({spec['counts']['requirements']} requirements, {spec['counts']['atomicClauses']} atomic clauses, {spec['counts']['deprecated']} deprecated)",
            f"- **Codebase A**: {audit_a['fileCount']} files, {audit_a['tagCount']} @req tags, {len(audit_a['tagFindings'])} tag drift issues, {len(audit_a['orphans'])} orphans",
        ]
        if audit_b:
            md_lines.append(
                f"- **Codebase B**: {audit_b['fileCount']} files, {audit_b['tagCount']} @req tags, {len(audit_b['tagFindings'])} tag drift issues, {len(audit_b['orphans'])} orphans"
            )
        md_lines.extend([
            "",
            "## Unreferenced Requirements (No @req Tag Found)",
            f"- Codebase A: {', '.join(audit_a['unreferencedReqs']) or 'None'}",
        ])
        if audit_b:
            md_lines.append(f"- Codebase B: {', '.join(audit_b['unreferencedReqs']) or 'None'}")

        md_path = out_dir / "deterministic_report.md"
        md_path.write_text("\\n".join(md_lines) + "\\n", encoding="utf-8")
        print(f"Offline audit complete.\\n  JSON: {json_path}\\n  Report: {md_path}")
        return

    if args.command == "build-bundle":
        spec = parse_doors_workbook(args.doors)
        cb_a, ctx_a = index_codebase_for_bundle(
            spec, args.srcA, args.graphA, args.labelA,
            top_k=args.top_k, max_nodes_per_req=args.max_nodes,
            hops=args.hops, max_context_chars=args.max_context_chars,
        )
        cb_b, ctx_b = (
            index_codebase_for_bundle(
                spec, args.srcB, args.graphB, args.labelB,
                top_k=args.top_k, max_nodes_per_req=args.max_nodes,
                hops=args.hops, max_context_chars=args.max_context_chars,
            )
            if args.srcB
            else (None, {})
        )
        bundle = {
            "schemaVersion": "osh-bundle-v1",
            "generatedAt": datetime.now(timezone.utc).isoformat(),
            "generator": "osh_cli.py",
            "spec": spec,
            "codebaseA": cb_a,
            "codebaseB": cb_b,
            "requirementContextsA": ctx_a,
            "requirementContextsB": ctx_b,
        }
        out_path = Path(args.out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(bundle, indent=2), encoding="utf-8")
        print(
            f"Built compact candidate bundle: {out_path}\\n"
            f"  Codebase A: retained {cb_a['retainedFiles']}/{cb_a['totalRepoFiles']} files\\n"
            + (f"  Codebase B: retained {cb_b['retainedFiles']}/{cb_b['totalRepoFiles']} files\\n" if cb_b else "")
            + "  Import this file in the Open Spec Harness Web UI (Inputs -> Import CLI Bundle) or run: python3 osh_cli.py verify --bundle ..."
        )
        return

    if args.command == "verify":
        run_batch_verify(args)


if __name__ == "__main__":
    main()
`;
}

export function downloadOfflineCliScript() {
  const source = generateOfflineCliSource();
  const blob = new Blob([source], { type: 'text/x-python;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'osh_cli.py';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
