import * as XLSX from 'xlsx';
import type {
  CodebaseBundle,
  OrphanFunctionRecord,
  ParsedDoorsSpec,
  RequirementAnalysisResult,
} from '../types/harness';

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Identifies functions/methods in Codebase A and Codebase B that have no active
 * requirement mapping (neither via Gemini 3-way analysis nor valid active @req tags).
 */
export function computeOrphanFunctions(
  spec: ParsedDoorsSpec | null,
  codebaseA: CodebaseBundle | null,
  codebaseB: CodebaseBundle | null,
  analyses: Record<string, RequirementAnalysisResult>,
  orphanAssessments: Record<string, OrphanFunctionRecord['phantomAssessment']> = {}
): OrphanFunctionRecord[] {
  const activeReqIds = new Set(
    (spec?.rows || [])
      .filter((r) => r.kind === 'REQUIREMENT')
      .map((r) => r.objectId.toUpperCase())
  );

  const collectForBundle = (bundle: CodebaseBundle | null): OrphanFunctionRecord[] => {
    if (!bundle || !bundle.graph) return [];
    const results: OrphanFunctionRecord[] = [];
    const analysisList = Object.values(analyses);

    for (const node of bundle.graph.nodes) {
      if (node.kind === 'state' || node.kind === 'external' || node.kind === 'module') {
        continue;
      }

      const mappedReqIds = new Set<string>();

      // Check AI mapped symbols
      for (const res of analysisList) {
        const contract = bundle.id === 'A' ? res.contractA : res.contractB;
        const matched = contract.mappedSymbols.some((sym) => {
          const s = sym.toLowerCase();
          return (
            s === node.id.toLowerCase() ||
            s === node.label.toLowerCase() ||
            node.id.toLowerCase().endsWith(`.${s}`) ||
            s.endsWith(`.${node.label.toLowerCase()}`)
          );
        });
        if (matched && contract.implementationPresent) {
          mappedReqIds.add(res.reqId);
        }
      }

      // Check valid active @req tags pointing to this symbol
      const symbolTags = bundle.allReqTags.filter(
        (t) =>
          (t.symbolId && t.symbolId === node.id) ||
          (t.symbolName && t.symbolName.toLowerCase() === node.label.toLowerCase())
      );

      for (const tag of symbolTags) {
        if (activeReqIds.size === 0 || activeReqIds.has(tag.reqId.toUpperCase())) {
          mappedReqIds.add(tag.reqId);
        }
      }

      if (mappedReqIds.size === 0) {
        const key = `${bundle.id}:${node.id}`;
        results.push({
          codebase: bundle.id,
          nodeId: node.id,
          symbol: node.label,
          file: node.file || 'unknown',
          lineStart: node.lineStart,
          lineEnd: node.lineEnd,
          inDegree: bundle.graph.adjIn[node.id]?.length ?? 0,
          outDegree: bundle.graph.adjOut[node.id]?.length ?? 0,
          hasReqTag: symbolTags.length > 0,
          mappedReqIds: Array.from(mappedReqIds),
          phantomAssessment: orphanAssessments[key],
        });
      }
    }

    return results;
  };

  return [...collectForBundle(codebaseA), ...collectForBundle(codebaseB)];
}

export function exportTraceabilityMatrixJson(
  spec: ParsedDoorsSpec,
  codebaseA: CodebaseBundle | null,
  codebaseB: CodebaseBundle | null,
  analyses: Record<string, RequirementAnalysisResult>,
  orphans: OrphanFunctionRecord[]
) {
  const payload = {
    generatedAt: new Date().toISOString(),
    tool: 'Open Spec Harness',
    spec: {
      fileName: spec.fileName,
      sheetName: spec.sheetName,
      counts: spec.counts,
    },
    codebases: {
      A: codebaseA
        ? {
            label: codebaseA.label,
            fileCount: Object.keys(codebaseA.files).length,
            graphStats: codebaseA.graph?.stats || null,
            reqTagCount: codebaseA.allReqTags.length,
          }
        : null,
      B: codebaseB
        ? {
            label: codebaseB.label,
            fileCount: Object.keys(codebaseB.files).length,
            graphStats: codebaseB.graph?.stats || null,
            reqTagCount: codebaseB.allReqTags.length,
          }
        : null,
    },
    matrix: spec.rows
      .filter((r) => r.kind === 'REQUIREMENT' || r.kind === 'DEPRECATED')
      .map((row) => {
        const analysis = analyses[row.objectId] || null;
        return {
          objectId: row.objectId,
          kind: row.kind,
          sectionPath: row.sectionPath,
          rowHash: row.rowHash,
          text: row.text,
          atomicClauses: row.clauses,
          analysis,
        };
      }),
    orphanAudit: orphans,
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  triggerDownload(blob, 'traceability_matrix.json');
}

export function exportDriftReportMarkdown(
  spec: ParsedDoorsSpec,
  codebaseA: CodebaseBundle | null,
  codebaseB: CodebaseBundle | null,
  analyses: Record<string, RequirementAnalysisResult>,
  orphans: OrphanFunctionRecord[]
) {
  const analysisList = Object.values(analyses);
  const allFindings = analysisList.flatMap((a) =>
    a.findings.map((f) => ({ reqId: a.reqId, sectionPath: a.sectionPath, ...f }))
  );

  const lines: string[] = [
    `# Open Spec Harness — 3-Way Drift & Traceability Report`,
    ``,
    `- **Generated**: ${new Date().toISOString()}`,
    `- **DOORS Spec**: \`${spec.fileName}\` (${spec.counts.requirements} requirements, ${spec.counts.atomicClauses} atomic clauses, ${spec.counts.deprecated} deprecated)`,
    `- **Codebase A**: ${codebaseA?.label || 'Not loaded'}`,
    `- **Codebase B**: ${codebaseB?.label || 'Not loaded'}`,
    `- **Analyzed Requirements**: ${analysisList.length} / ${spec.counts.requirements}`,
    `- **Total Drift Findings**: ${allFindings.length}`,
    `- **Orphan Functions Identified**: ${orphans.length}`,
    ``,
    `## 1. 3-Way Traceability Summary`,
    ``,
    `| Req ID | Section | Spec vs A | Spec vs B | A vs B | Drift Categories |`,
    `| :--- | :--- | :--- | :--- | :--- | :--- |`,
  ];

  for (const row of spec.rows.filter((r) => r.kind === 'REQUIREMENT')) {
    const res = analyses[row.objectId];
    if (res) {
      const cats = Array.from(new Set(res.findings.map((f) => f.category))).join(', ') || 'None';
      lines.push(
        `| \`${row.objectId}\` | ${row.sectionPath} | ${res.specVsA} | ${res.specVsB} | ${res.aVsB} | ${cats} |`
      );
    } else {
      lines.push(`| \`${row.objectId}\` | ${row.sectionPath} | Pending | Pending | Pending | — |`);
    }
  }

  lines.push(``, `## 2. Detailed Behavioral Contracts & Drift Findings`, ``);

  for (const res of analysisList) {
    lines.push(`### ${res.reqId} — ${res.sectionPath}`);
    lines.push(
      ``,
      `**Verified By**: ${res.provider ? `${res.provider} / ` : ''}\`${res.model}\`  `,
      `**Spec Summary**: ${res.specSummary}`,
      ``
    );
    lines.push(
      `- **Spec vs A**: ${res.specVsA} | **Spec vs B**: ${res.specVsB} | **A vs B**: ${res.aVsB}`
    );
    lines.push(
      `- **Codebase A Contract** (${res.contractA.mappedSymbols.join(', ') || 'Unmapped'}):`
    );
    lines.push(`  - Thresholds & Units: ${res.contractA.thresholdsAndUnits}`);
    lines.push(`  - Error / NaN Handling: ${res.contractA.errorAndNanHandling}`);
    lines.push(`  - State Transitions: ${res.contractA.stateTransitions}`);
    lines.push(
      `- **Codebase B Contract** (${res.contractB.mappedSymbols.join(', ') || 'Unmapped'}):`
    );
    lines.push(`  - Thresholds & Units: ${res.contractB.thresholdsAndUnits}`);
    lines.push(`  - Error / NaN Handling: ${res.contractB.errorAndNanHandling}`);
    lines.push(`  - State Transitions: ${res.contractB.stateTransitions}`);
    lines.push(``);

    if (res.findings.length > 0) {
      lines.push(`#### Findings`);
      for (const f of res.findings) {
        lines.push(`- **[${f.category} / ${f.severity} / ${f.comparison}] ${f.title}**`);
        lines.push(`  - ${f.explanation}`);
        for (const anchor of f.anchors) {
          lines.push(
            `  - Evidence (Codebase ${anchor.codebase} \`${anchor.file}:${anchor.lineStart}-${anchor.lineEnd}\` \`${anchor.symbol}\`): \`${anchor.quote.replace(/\n/g, ' ')}\``
          );
        }
      }
      lines.push(``);
    }

    if (res.recommendedAction) {
      lines.push(`**Recommended Action**: ${res.recommendedAction}`, ``);
    }
  }

  lines.push(`## 3. Orphan Function Audit`, ``);
  if (orphans.length === 0) {
    lines.push(`No orphan functions detected.`);
  } else {
    lines.push(`| Codebase | Symbol | Location | Fan-In | Fan-Out | Phantom Behavior Assessment |`);
    lines.push(`| :--- | :--- | :--- | ---: | ---: | :--- |`);
    for (const o of orphans) {
      const loc = `${o.file}${o.lineStart ? `:${o.lineStart}` : ''}`;
      const assess = o.phantomAssessment
        ? `${o.phantomAssessment.isPhantomBehavior ? 'PHANTOM_BEHAVIOR' : 'Benign Utility'} (${o.phantomAssessment.riskLevel}): ${o.phantomAssessment.summary}`
        : o.hasReqTag
          ? 'Tagged to deprecated/unknown requirement'
          : 'Unmapped (pending AI audit)';
      lines.push(`| ${o.codebase} | \`${o.symbol}\` | \`${loc}\` | ${o.inDegree} | ${o.outDegree} | ${assess} |`);
    }
  }

  const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
  triggerDownload(blob, 'drift_report.md');
}

export function exportAnnotatedDoorsXlsx(
  spec: ParsedDoorsSpec,
  analyses: Record<string, RequirementAnalysisResult>,
  orphans: OrphanFunctionRecord[]
) {
  const wb = XLSX.utils.book_new();

  // Sheet 1: Original DOORS columns + 3-way traceability annotations
  const annotatedRows = spec.rows.map((row) => {
    const res = analyses[row.objectId];
    const driftCats = res
      ? Array.from(new Set(res.findings.map((f) => f.category))).join('; ')
      : '';
    const evidence = res
      ? res.findings
          .map(
            (f) =>
              `[${f.category}] ${f.title}: ${f.anchors
                .map((a) => `${a.codebase}:${a.file}:${a.lineStart}`)
                .join(', ')}`
          )
          .join(' | ')
      : '';

    return {
      ...row.rawRecord,
      'OSH Section Path': row.sectionPath,
      'OSH Row Kind': row.kind,
      'OSH Atomic Clause Count': row.clauses.length,
      'OSH Row Hash': row.rowHash,
      'OSH Codebase A Symbols': res ? res.contractA.mappedSymbols.join(', ') : '',
      'OSH Codebase B Symbols': res ? res.contractB.mappedSymbols.join(', ') : '',
      'OSH Spec vs A': res ? res.specVsA : row.kind === 'REQUIREMENT' ? 'UNANALYZED' : 'N/A',
      'OSH Spec vs B': res ? res.specVsB : row.kind === 'REQUIREMENT' ? 'UNANALYZED' : 'N/A',
      'OSH A vs B': res ? res.aVsB : row.kind === 'REQUIREMENT' ? 'UNANALYZED' : 'N/A',
      'OSH Drift Categories': driftCats,
      'OSH Evidence Anchors': evidence,
      'OSH Recommended Action': res?.recommendedAction || '',
    };
  });

  const wsAnnotated = XLSX.utils.json_to_sheet(annotatedRows);
  XLSX.utils.book_append_sheet(wb, wsAnnotated, 'DOORS_Annotated');

  // Sheet 2: Atomic clauses
  const clauseRows = spec.clauses.map((c) => {
    const res = analyses[c.parentReqId];
    return {
      'Clause ID': c.clauseId,
      'Parent Req ID': c.parentReqId,
      'Section Path': c.sectionPath,
      'Clause Text': c.text,
      'Normative': c.hasNormativeVerb ? 'YES' : 'NO',
      'Clause Hash': c.rowHash,
      'Spec vs A': res?.specVsA || 'UNANALYZED',
      'Spec vs B': res?.specVsB || 'UNANALYZED',
      'A vs B': res?.aVsB || 'UNANALYZED',
    };
  });
  const wsClauses = XLSX.utils.json_to_sheet(clauseRows);
  XLSX.utils.book_append_sheet(wb, wsClauses, 'Atomic_Clauses');

  // Sheet 3: Orphan function audit
  const orphanRows = orphans.map((o) => ({
    Codebase: o.codebase,
    'Node ID': o.nodeId,
    Symbol: o.symbol,
    File: o.file,
    'Line Start': o.lineStart ?? '',
    'Line End': o.lineEnd ?? '',
    'Fan-In': o.inDegree,
    'Fan-Out': o.outDegree,
    'Has @req Tag': o.hasReqTag ? 'YES (Stale/Deprecated)' : 'NO',
    'Phantom Behavior': o.phantomAssessment
      ? o.phantomAssessment.isPhantomBehavior
        ? 'YES'
        : 'NO'
      : 'UNAUDITED',
    'Risk Level': o.phantomAssessment?.riskLevel || '',
    Summary: o.phantomAssessment?.summary || '',
  }));
  const wsOrphans = XLSX.utils.json_to_sheet(
    orphanRows.length > 0
      ? orphanRows
      : [{ Codebase: '', 'Node ID': 'No orphan functions detected' }]
  );
  XLSX.utils.book_append_sheet(wb, wsOrphans, 'Orphan_Audit');

  const baseName = spec.fileName.replace(/\.[^.]+$/, '');
  XLSX.writeFile(wb, `${baseName}_annotated.xlsx`);
}
