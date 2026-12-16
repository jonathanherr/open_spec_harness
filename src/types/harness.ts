export type DoorsRowKind = 'REQUIREMENT' | 'HEADING' | 'DEPRECATED' | 'INFO';

export interface AtomicClause {
  clauseId: string;
  parentReqId: string;
  clauseIndex: number;
  text: string;
  sectionPath: string;
  rowHash: string;
  rawRowIndex: number;
  hasNormativeVerb: boolean;
}

export interface DoorsRow {
  rowIndex: number;
  objectId: string;
  objectLevel: number;
  outlineNumber: string;
  heading: string;
  text: string;
  status: string;
  verificationMethod: string;
  priority: string;
  kind: DoorsRowKind;
  sectionPath: string;
  rowHash: string;
  clauses: AtomicClause[];
  rawRecord: Record<string, string>;
}

export interface ParsedDoorsSpec {
  fileName: string;
  sheetName: string;
  parsedAt: string;
  headers: string[];
  rows: DoorsRow[];
  clauses: AtomicClause[];
  counts: {
    totalRows: number;
    requirements: number;
    headings: number;
    deprecated: number;
    info: number;
    atomicClauses: number;
  };
}

export type ConfidenceLevel = 'EXTRACTED' | 'INFERRED' | 'AMBIGUOUS';

export interface GraphifyNode {
  id: string;
  label: string;
  kind: string;
  file?: string;
  lineStart?: number;
  lineEnd?: number;
  signature?: string;
  community?: number | string;
  metadata?: Record<string, unknown>;
}

export interface GraphifyEdge {
  id: string;
  src: string;
  tgt: string;
  relation: string;
  confidence: ConfidenceLevel;
  weight?: number;
  evidence?: string;
  sourceFile?: string;
  sourceLine?: number;
}

export interface GodNodeSummary {
  node: GraphifyNode;
  inDegree: number;
  outDegree: number;
  totalDegree: number;
}

export interface GraphStats {
  nodeCount: number;
  edgeCount: number;
  declaredDirectedFlag: boolean;
  confidenceCounts: Record<ConfidenceLevel, number>;
  relationCounts: Record<string, number>;
  avgOutDegree: number;
  isolatedNodeCount: number;
  componentCount: number;
}

export interface DirectedPathResult {
  found: boolean;
  nodes: GraphifyNode[];
  edges: GraphifyEdge[];
  hops: number;
  reversePathExists: boolean;
}

export interface ImpactHop {
  node: GraphifyNode;
  depth: number;
  viaEdge: GraphifyEdge;
}

export interface DirectionSafeGraphIndex {
  declaredDirectedFlag: boolean;
  nodesById: Record<string, GraphifyNode>;
  nodes: GraphifyNode[];
  edges: GraphifyEdge[];
  adjOut: Record<string, GraphifyEdge[]>;
  adjIn: Record<string, GraphifyEdge[]>;
  godNodes: GodNodeSummary[];
  stats: GraphStats;
}

export interface ReqTagMatch {
  reqId: string;
  file: string;
  line: number;
  rawLine: string;
  symbolName: string | null;
  symbolId: string | null;
}

export interface SourceFile {
  path: string;
  content: string;
  language: string;
  lineCount: number;
  reqTags: ReqTagMatch[];
}

export interface CodebaseBundle {
  id: 'A' | 'B';
  label: string;
  files: Record<string, SourceFile>;
  graph: DirectionSafeGraphIndex | null;
  graphFileName: string | null;
  allReqTags: ReqTagMatch[];
}

export type DriftCategory =
  | 'SPEC_GAP'
  | 'SPEC_CONTRACT_DRIFT'
  | 'CROSS_IMPL_SEMANTIC_DRIFT'
  | 'PHANTOM_BEHAVIOR'
  | 'TRACE_TAG_DRIFT';

export type AlignmentStatus = 'ALIGNED' | 'DRIFT' | 'GAP' | 'PARTIAL';

export interface CodeAnchor {
  codebase: 'A' | 'B';
  file: string;
  lineStart: number;
  lineEnd: number;
  symbol: string;
  quote: string;
}

export interface BehavioralContract {
  codebase: 'A' | 'B';
  mappedSymbols: string[];
  thresholdsAndUnits: string;
  errorAndNanHandling: string;
  stateTransitions: string;
  anchors: CodeAnchor[];
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  implementationPresent: boolean;
}

export interface DriftFinding {
  id: string;
  category: DriftCategory;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  comparison: 'SPEC_VS_A' | 'SPEC_VS_B' | 'A_VS_B' | 'CODEBASE_A' | 'CODEBASE_B';
  title: string;
  explanation: string;
  specClauseText?: string;
  anchors: CodeAnchor[];
}

export interface RequirementAnalysisResult {
  reqId: string;
  sectionPath: string;
  analyzedAt: string;
  provider?: string;
  model: string;
  specSummary: string;
  specVsA: AlignmentStatus;
  specVsB: AlignmentStatus;
  aVsB: AlignmentStatus;
  contractA: BehavioralContract;
  contractB: BehavioralContract;
  findings: DriftFinding[];
  traceTagIssues: string[];
  recommendedAction: string;
}

export interface ProviderInfo {
  id: string;
  name: string;
  protocol: 'gemini' | 'openai-compatible';
  configured: boolean;
  requiredEnvVar: string;
  optionalUrlEnvVar?: string;
  defaultModel: string;
  presetModels: string[];
  allowCustomModel: boolean;
  endpointDisplay: string;
}

export type ThinkingLevelOption = 'low' | 'medium' | 'high';

export interface LlmConfig {
  providerId: string;
  model: string;
  thinkingLevel: ThinkingLevelOption;
  temperature: number;
  maxContextChars: number;
  includeGraphContext: boolean;
  includeReqTags: boolean;
  includeDeprecatedInBatch: boolean;
  customInstructions: string;
}

export interface OrphanFunctionRecord {
  codebase: 'A' | 'B';
  nodeId: string;
  symbol: string;
  file: string;
  lineStart?: number;
  lineEnd?: number;
  inDegree: number;
  outDegree: number;
  hasReqTag: boolean;
  mappedReqIds: string[];
  phantomAssessment?: {
    isPhantomBehavior: boolean;
    riskLevel: 'HIGH' | 'MEDIUM' | 'LOW';
    summary: string;
    anchor?: CodeAnchor;
  };
}

export type WorkspaceTab = 'inputs' | 'spec' | 'inspector' | 'analyzer' | 'matrix' | 'help';
