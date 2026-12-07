import Resolver from '@forge/resolver';
import { ForgeAtlassianProvider } from './jiraClient.js';
import {
  analyzeBlockerChainAction,
  assessReleaseReadinessAction,
  auditConfluenceRunbookAction,
  draftReleaseNotesAction,
  getIssueReadinessForPanel,
  onIssueUpdatedTrigger,
  type AnalyzeBlockerChainPayload,
  type AssessReleaseReadinessPayload,
  type AuditConfluenceRunbookPayload,
  type DraftReleaseNotesPayload,
  type JiraTriggerEvent,
} from './rovoActions.js';

const defaultProvider = new ForgeAtlassianProvider();

export async function assessReadinessHandler(payload: AssessReleaseReadinessPayload) {
  const result = await assessReleaseReadinessAction(payload, defaultProvider);
  return {
    score: result.score,
    grade: result.grade,
    verdict: result.verdict,
    summary: result.summary,
  };
}

export async function analyzeBlockersHandler(payload: AnalyzeBlockerChainPayload) {
  const result = await analyzeBlockerChainAction(payload, defaultProvider);
  return {
    totalBlockedIssues: result.totalBlockedIssues,
    cycleCount: result.cycleCount,
    maxChainDepth: result.maxChainDepth,
    report: result.report,
  };
}

export async function auditRunbookHandler(payload: AuditConfluenceRunbookPayload) {
  const result = await auditConfluenceRunbookAction(payload, defaultProvider);
  return {
    runbookScore: result.runbookScore,
    hasRollbackPlan: result.hasRollbackPlan,
    isStale: result.isStale,
    auditSummary: result.auditSummary,
  };
}

export async function draftNotesHandler(payload: DraftReleaseNotesPayload) {
  const result = await draftReleaseNotesAction(payload, defaultProvider);
  return {
    title: result.title,
    markdown: result.markdown,
    publishedPageUrl: result.publishedPageUrl,
  };
}

export async function issueTriggerHandler(event: JiraTriggerEvent) {
  return onIssueUpdatedTrigger(event, defaultProvider);
}

const ResolverCtor = (
  Resolver as unknown as {
    default?: new () => {
      define: (
        key: string,
        cb: (req: { payload?: unknown; context?: unknown }) => Promise<unknown>,
      ) => void;
      getDefinitions: () => unknown;
    };
  }
).default ?? (Resolver as unknown as new () => {
  define: (
    key: string,
    cb: (req: { payload?: unknown; context?: unknown }) => Promise<unknown>,
  ) => void;
  getDefinitions: () => unknown;
});

const resolver = new ResolverCtor();

resolver.define('getIssueReadiness', async ({ context }) => {
  const issueKey = (context as { extension?: { issue?: { key?: string } } })?.extension?.issue
    ?.key;
  if (!issueKey) {
    throw new Error('Unable to resolve Jira issue key from panel context');
  }
  return getIssueReadinessForPanel(issueKey, defaultProvider);
});

resolver.define('draftReleaseNotesFromPanel', async ({ payload }) => {
  const typed = payload as DraftReleaseNotesPayload;
  return draftReleaseNotesAction(typed, defaultProvider);
});

export const panelResolver = resolver.getDefinitions();
