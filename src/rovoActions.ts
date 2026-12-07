import {
  analyzeBlockerGraph,
  auditRunbookContent,
  draftConfluenceReleaseNotes,
  evaluateReleaseReadiness,
} from './analyzer.js';
import type {
  AtlassianDataProvider,
  ReleaseReadinessReport,
} from './types.js';

export interface AssessReleaseReadinessPayload {
  projectKey: string;
  releaseVersion?: string;
  sprintName?: string;
  runbookPageId?: string;
  plannedReleaseDate?: string;
}

export interface AnalyzeBlockerChainPayload {
  projectKey: string;
  rootIssueKey?: string;
}

export interface AuditConfluenceRunbookPayload {
  pageId: string;
  maxStaleDays?: number;
}

export interface DraftReleaseNotesPayload {
  projectKey: string;
  releaseVersion: string;
  spaceKey?: string;
  publishToConfluence?: boolean;
}

export interface JiraTriggerEvent {
  issue?: {
    key?: string;
    fields?: {
      project?: { key?: string };
      fixVersions?: Array<{ name?: string }>;
      priority?: { name?: string };
      issuetype?: { name?: string };
      status?: { statusCategory?: { key?: string } };
      labels?: string[];
    };
  };
}

export async function assessReleaseReadinessAction(
  payload: AssessReleaseReadinessPayload,
  provider: AtlassianDataProvider,
  now?: Date,
) {
  if (!payload.projectKey || typeof payload.projectKey !== 'string') {
    throw new Error('projectKey is required');
  }

  const projectKey = payload.projectKey.trim().toUpperCase();
  const issues = await provider.fetchProjectIssues({
    projectKey,
    releaseVersion: payload.releaseVersion,
    sprintName: payload.sprintName,
  });

  const runbook = payload.runbookPageId
    ? await provider.fetchConfluencePage(payload.runbookPageId)
    : await provider.findLinkedRunbookPage(projectKey, payload.releaseVersion);

  const report = evaluateReleaseReadiness({
    projectKey,
    releaseVersion: payload.releaseVersion,
    sprintName: payload.sprintName,
    issues,
    runbook,
    plannedReleaseDate: payload.plannedReleaseDate,
    now,
  });

  return {
    score: report.score,
    grade: report.grade,
    verdict: report.verdict,
    summary: report.executiveSummaryMarkdown,
    report,
  };
}

export async function analyzeBlockerChainAction(
  payload: AnalyzeBlockerChainPayload,
  provider: AtlassianDataProvider,
) {
  if (!payload.projectKey || typeof payload.projectKey !== 'string') {
    throw new Error('projectKey is required');
  }

  const projectKey = payload.projectKey.trim().toUpperCase();
  const issues = await provider.fetchProjectIssues({ projectKey });
  const analysis = analyzeBlockerGraph(issues, payload.rootIssueKey?.trim().toUpperCase());

  return {
    totalBlockedIssues: analysis.totalBlockedIssues,
    cycleCount: analysis.cycles.length,
    maxChainDepth: analysis.maxChainDepth,
    report: analysis.reportMarkdown,
    analysis,
  };
}

export async function auditConfluenceRunbookAction(
  payload: AuditConfluenceRunbookPayload,
  provider: AtlassianDataProvider,
  now?: Date,
) {
  if (!payload.pageId || typeof payload.pageId !== 'string') {
    throw new Error('pageId is required');
  }

  const page = await provider.fetchConfluencePage(payload.pageId.trim());
  if (!page) {
    throw new Error(`Confluence runbook page ${payload.pageId} not found`);
  }

  const audit = auditRunbookContent(page, {
    maxStaleDays: payload.maxStaleDays ?? 90,
    now,
  });

  return {
    runbookScore: audit.runbookScore,
    hasRollbackPlan: audit.hasRollbackPlan,
    isStale: audit.isStale,
    auditSummary: audit.auditSummary,
    audit,
  };
}

export async function draftReleaseNotesAction(
  payload: DraftReleaseNotesPayload,
  provider: AtlassianDataProvider,
  now?: Date,
) {
  if (!payload.projectKey || !payload.releaseVersion) {
    throw new Error('projectKey and releaseVersion are required');
  }

  const projectKey = payload.projectKey.trim().toUpperCase();
  const releaseVersion = payload.releaseVersion.trim();
  const issues = await provider.fetchProjectIssues({ projectKey, releaseVersion });
  const runbook = await provider.findLinkedRunbookPage(projectKey, releaseVersion);

  const report = evaluateReleaseReadiness({
    projectKey,
    releaseVersion,
    issues,
    runbook,
    now,
  });

  const draft = draftConfluenceReleaseNotes({
    report,
    issues,
    releaseVersion,
  });

  let publishedPageUrl: string | null = null;
  if (payload.publishToConfluence && payload.spaceKey) {
    const created = await provider.createConfluenceDraftPage({
      spaceKey: payload.spaceKey.trim().toUpperCase(),
      title: draft.title,
      storageXhtml: draft.confluenceStorageXhtml,
    });
    publishedPageUrl = created.url;
  }

  return {
    title: draft.title,
    markdown: draft.markdown,
    publishedPageUrl,
    confluenceStorageXhtml: draft.confluenceStorageXhtml,
    verdict: draft.verdict,
    readinessScore: draft.readinessScore,
  };
}

/**
 * Autonomous Forge trigger handler invoked on `avi:jira:updated:issue` and `avi:jira:created:issue`.
 * Automatically evaluates release risk when a high-priority bug/incident or failing-CI issue
 * attached to a fixVersion is updated, posting an actionable ReleaseGuard alert comment if NO_GO.
 */
export async function onIssueUpdatedTrigger(
  event: JiraTriggerEvent,
  provider: AtlassianDataProvider,
  now?: Date,
): Promise<{
  evaluated: boolean;
  alertPosted: boolean;
  verdict?: ReleaseReadinessReport['verdict'];
  score?: number;
}> {
  const issueKey = event.issue?.key;
  const projectKey = event.issue?.fields?.project?.key;
  const fixVersion = event.issue?.fields?.fixVersions?.[0]?.name;

  if (!issueKey || !projectKey || !fixVersion) {
    return { evaluated: false, alertPosted: false };
  }

  const statusCat = event.issue?.fields?.status?.statusCategory?.key;
  const priority = event.issue?.fields?.priority?.name;
  const labels = (event.issue?.fields?.labels ?? []).map((l) => l.toLowerCase());
  const isRiskSignal =
    statusCat !== 'done' &&
    (priority === 'Highest' ||
      priority === 'High' ||
      labels.includes('ci-failed') ||
      labels.includes('breaking-change'));

  if (!isRiskSignal) {
    return { evaluated: false, alertPosted: false };
  }

  const result = await assessReleaseReadinessAction(
    { projectKey, releaseVersion: fixVersion },
    provider,
    now,
  );

  if (result.verdict === 'NO_GO') {
    const topFindings = result.report.findings
      .slice(0, 3)
      .map((f) => `[${f.severity}] ${f.title}`)
      .join('; ');
    await provider.addJiraIssueComment(
      issueKey,
      `[ReleaseGuard Autonomous Alert] Release ${fixVersion} is currently NO_GO (Score: ${result.score}/100, Grade ${result.grade}). Top blockers: ${topFindings}. Ask @ReleaseGuard Rovo for a full remediation plan.`,
    );
    return {
      evaluated: true,
      alertPosted: true,
      verdict: result.verdict,
      score: result.score,
    };
  }

  return {
    evaluated: true,
    alertPosted: false,
    verdict: result.verdict,
    score: result.score,
  };
}

/**
 * Resolver backing the `jira:issuePanel` UI Kit 2 component.
 */
export async function getIssueReadinessForPanel(
  issueKey: string,
  provider: AtlassianDataProvider,
  now?: Date,
) {
  const issue = await provider.fetchIssueByKey(issueKey);
  if (!issue) {
    throw new Error(`Issue ${issueKey} not found`);
  }

  const projectKey = issue.key.split('-')[0];
  const releaseVersion = issue.fixVersions[0];

  const assessment = await assessReleaseReadinessAction(
    {
      projectKey,
      releaseVersion,
      sprintName: releaseVersion ? undefined : issue.sprintName,
    },
    provider,
    now,
  );

  return {
    issueKey: issue.key,
    issueSummary: issue.summary,
    releaseVersion: releaseVersion ?? issue.sprintName ?? 'Active Scope',
    ...assessment,
  };
}
