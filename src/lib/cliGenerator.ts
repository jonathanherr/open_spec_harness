/**
 * Generates a self-contained, executable Python (>= 3.9) CLI tool (`osh_cli.py`)
 * that runs all deterministic Open Spec Harness engines offline:
 *   1. DOORS .xlsx/.csv parsing, section hierarchy reconstruction, row classification,
 *      decimal-safe compound "shall" splitting, and identical 64-bit FNV-1a row hashing.
 *   2. Direction-safe Graphify graph.json indexing (_src -> _tgt into adjOut / adjIn),
 *      god nodes, shortest directed path, and upstream/downstream impact queries.
 *   3. Recursive source directory scanning for @req tags + symbol attribution +
 *      deterministic TRACE_TAG_DRIFT & orphan function detection.
 *   4. Offline deterministic_traceability.json and deterministic_report.md generation.
 */
export function generateOfflineCliSource(): string {
  return `#!/usr/bin/env python3
"""
Open Spec Harness — Offline Deterministic CLI (osh_cli.py)

Runs all deterministic verification steps completely offline (no LLM/network calls):
  - DOORS .xlsx/.csv parsing, section hierarchy reconstruction & atomic "shall" splitting
  - Direction-safe Graphify graph.json indexing (adjOut / adjIn from _src -> _tgt)
  - Source tree @req tag scanning, enclosing symbol attribution & TRACE_TAG_DRIFT detection
  - Orphan function identification & offline JSON / Markdown report generation

Prerequisites:
  Python >= 3.9
  pip install openpyxl   (only required when reading DOORS .xlsx workbooks; .csv & graph.json work with stdlib)

Usage:
  python3 osh_cli.py parse-doors <doors.xlsx> [--out spec.json]
  python3 osh_cli.py inspect-graph <graph.json> [--node <id>] [--from <id> --to <id>] [--impact <id>]
  python3 osh_cli.py scan-tags <src_dir> [--doors <doors.xlsx>] [--graph <graph.json>]
  python3 osh_cli.py audit --doors <doors.xlsx> --srcA <dirA> [--graphA <graphA.json>] [--srcB <dirB>] [--graphB <graphB.json>] [--outDir ./osh-out]
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import re
import sys
from collections import deque
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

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
# 5. CLI Entrypoint
# ---------------------------------------------------------------------------

def main() -> None:
    parser = argparse.ArgumentParser(
        prog="osh_cli.py",
        description="Open Spec Harness — Offline Deterministic Verification CLI",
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
