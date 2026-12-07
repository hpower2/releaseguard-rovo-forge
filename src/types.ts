export type IssueStatusCategory = 'done' | 'indeterminate' | 'new';

export type IssuePriority = 'Highest' | 'High' | 'Medium' | 'Low' | 'Lowest';

export type IssueType = 'Story' | 'Bug' | 'Task' | 'Epic' | 'Incident' | 'Sub-task';

export type CiStatus = 'passed' | 'failed' | 'pending' | 'unknown';

export type PrStatus = 'merged' | 'approved' | 'open' | 'changes_requested' | 'none';

export interface IssueLink {
  type: 'blocks' | 'is_blocked_by' | 'relates_to' | 'causes';
  targetKey: string;
  targetStatusCategory?: IssueStatusCategory;
  targetPriority?: IssuePriority;
  targetSummary?: string;
}

export interface JiraIssue {
  key: string;
  summary: string;
  issueType: IssueType;
  statusName: string;
  statusCategory: IssueStatusCategory;
  priority: IssuePriority;
  assignee?: string;
  storyPoints?: number;
  labels: string[];
  fixVersions: string[];
  sprintName?: string;
  links: IssueLink[];
  prStatus?: PrStatus;
  ciStatus?: CiStatus;
  updatedAt: string;
  description?: string;
}

export interface ConfluenceRunbook {
  pageId: string;
  title: string;
  spaceKey: string;
  url?: string;
  bodyText: string;
  lastUpdatedAt: string;
  version: number;
}

export type RiskSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

export type ReleaseVerdict = 'GO' | 'CONDITIONAL_GO' | 'NO_GO';

export type LetterGrade = 'A' | 'B' | 'C' | 'D' | 'F';

export interface RiskFinding {
  id: string;
  pillar:
    | 'sprint_completion'
    | 'blocker_graph'
    | 'pr_ci_verification'
    | 'runbook_readiness'
    | 'change_risk';
  severity: RiskSeverity;
  title: string;
  detail: string;
  issueKeys?: string[];
  remediation: string;
}

export interface PillarScore {
  name: string;
  key:
    | 'sprint_completion'
    | 'blocker_graph'
    | 'pr_ci_verification'
    | 'runbook_readiness'
    | 'change_risk';
  score: number;
  maxScore: number;
  status: 'PASS' | 'WARN' | 'FAIL';
  summary: string;
}

export interface BlockerChain {
  rootKey: string;
  path: string[];
  depth: number;
  containsCycle: boolean;
}

export interface BlockerGraphAnalysis {
  totalBlockedIssues: number;
  unresolvedBlockerEdges: number;
  cycles: string[][];
  chains: BlockerChain[];
  maxChainDepth: number;
  unlinkedExternalBlockers: string[];
  reportMarkdown: string;
}

export interface RunbookSectionCheck {
  section: string;
  found: boolean;
  evidence?: string;
}

export interface RunbookAuditResult {
  pageId: string;
  title: string;
  runbookScore: number;
  hasRollbackPlan: boolean;
  hasFeatureFlags: boolean;
  hasMonitoringAlerts: boolean;
  hasOnCallOwner: boolean;
  hasDbMigrationPlan: boolean;
  isStale: boolean;
  daysSinceUpdate: number;
  checks: RunbookSectionCheck[];
  missingSections: string[];
  auditSummary: string;
}

export interface ReleaseReadinessReport {
  projectKey: string;
  releaseVersion?: string;
  sprintName?: string;
  evaluatedAt: string;
  score: number;
  grade: LetterGrade;
  verdict: ReleaseVerdict;
  totalIssues: number;
  doneIssues: number;
  pillars: PillarScore[];
  findings: RiskFinding[];
  blockerAnalysis: BlockerGraphAnalysis;
  runbookAudit?: RunbookAuditResult;
  executiveSummaryMarkdown: string;
}

export interface ReleaseNotesDraft {
  title: string;
  projectKey: string;
  releaseVersion: string;
  verdict: ReleaseVerdict;
  readinessScore: number;
  markdown: string;
  confluenceStorageXhtml: string;
  publishedPageUrl: string | null;
}

export interface ReleaseAnalysisInput {
  projectKey: string;
  releaseVersion?: string;
  sprintName?: string;
  issues: JiraIssue[];
  runbook?: ConfluenceRunbook | null;
  plannedReleaseDate?: string;
  now?: Date;
}

export interface AtlassianDataProvider {
  fetchProjectIssues(params: {
    projectKey: string;
    releaseVersion?: string;
    sprintName?: string;
  }): Promise<JiraIssue[]>;
  fetchIssueByKey(issueKey: string): Promise<JiraIssue | null>;
  fetchConfluencePage(pageId: string): Promise<ConfluenceRunbook | null>;
  findLinkedRunbookPage(projectKey: string, releaseVersion?: string): Promise<ConfluenceRunbook | null>;
  createConfluenceDraftPage(params: {
    spaceKey: string;
    title: string;
    storageXhtml: string;
  }): Promise<{ pageId: string; url: string }>;
  addJiraIssueComment(issueKey: string, commentBody: string): Promise<void>;
}

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}
