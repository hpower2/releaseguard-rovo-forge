import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeBlockerGraph,
  auditRunbookContent,
  draftConfluenceReleaseNotes,
  evaluateReleaseReadiness,
  scoreToGrade,
} from '../src/analyzer.js';
import type { ConfluenceRunbook, JiraIssue } from '../src/types.js';

const FIXED_NOW = new Date('2026-12-07T12:00:00Z');

function makeHealthyRunbook(): ConfluenceRunbook {
  return {
    pageId: '5001',
    title: 'Payments Service Release Runbook',
    spaceKey: 'ENG',
    bodyText:
      'Rollback Plan: run helm rollback payments 12 and verify health checks. Feature flag: enable canary rollout at 10% via LaunchDarkly. Monitoring: watch Datadog error rate and p99 latency dashboard. On-call owner: SRE Release Captain on PagerDuty. Database migration is backward-compatible zero-downtime.',
    lastUpdatedAt: '2026-12-01T10:00:00Z',
    version: 6,
  };
}

function makeHealthyIssues(): JiraIssue[] {
  return [
    {
      key: 'ENG-1',
      summary: 'Add idempotency key header validation',
      issueType: 'Story',
      statusName: 'Done',
      statusCategory: 'done',
      priority: 'High',
      labels: ['pr-merged', 'ci-passed'],
      fixVersions: ['v3.0.0'],
      links: [],
      prStatus: 'merged',
      ciStatus: 'passed',
      updatedAt: '2026-12-06T09:00:00Z',
    },
    {
      key: 'ENG-2',
      summary: 'Fix retry jitter calculation',
      issueType: 'Bug',
      statusName: 'Done',
      statusCategory: 'done',
      priority: 'Medium',
      labels: ['pr-merged', 'ci-passed'],
      fixVersions: ['v3.0.0'],
      links: [],
      prStatus: 'merged',
      ciStatus: 'passed',
      updatedAt: '2026-12-06T10:00:00Z',
    },
  ];
}

describe('ReleaseGuard Analyzer Engine', () => {
  it('scores a clean, complete release as 100/100 Grade A GO', () => {
    const report = evaluateReleaseReadiness({
      projectKey: 'ENG',
      releaseVersion: 'v3.0.0',
      issues: makeHealthyIssues(),
      runbook: makeHealthyRunbook(),
      plannedReleaseDate: '2026-12-08T10:00:00Z', // Tuesday
      now: FIXED_NOW,
    });

    assert.equal(report.score, 100);
    assert.equal(report.grade, 'A');
    assert.equal(report.verdict, 'GO');
    assert.equal(report.findings.length, 0);
    assert.equal(report.pillars.length, 5);
  });

  it('returns NO_GO when an open Highest-priority bug and failing CI exist', () => {
    const issues = [
      ...makeHealthyIssues(),
      {
        key: 'ENG-3',
        summary: 'Checkout double-charge on timeout',
        issueType: 'Bug' as const,
        statusName: 'In Progress',
        statusCategory: 'indeterminate' as const,
        priority: 'Highest' as const,
        labels: ['payments', 'ci-failed', 'pr-open'],
        fixVersions: ['v3.0.0'],
        links: [],
        prStatus: 'open' as const,
        ciStatus: 'failed' as const,
        updatedAt: '2026-12-06T18:00:00Z',
      },
    ];

    const report = evaluateReleaseReadiness({
      projectKey: 'ENG',
      releaseVersion: 'v3.0.0',
      issues,
      runbook: makeHealthyRunbook(),
      now: FIXED_NOW,
    });

    assert.equal(report.verdict, 'NO_GO');
    assert.ok(report.findings.some((f) => f.id === 'OPEN_CRITICAL_BUGS'));
    assert.ok(report.findings.some((f) => f.id === 'FAILING_CI_CHECKS'));
    assert.ok(report.findings.some((f) => f.id === 'UNMERGED_PULL_REQUESTS'));
  });

  it('detects circular blocker dependency cycles and flags CRITICAL NO_GO', () => {
    const cyclicIssues: JiraIssue[] = [
      {
        key: 'ENG-10',
        summary: 'Service A contract',
        issueType: 'Task',
        statusName: 'In Progress',
        statusCategory: 'indeterminate',
        priority: 'High',
        labels: [],
        fixVersions: ['v3.1.0'],
        links: [{ type: 'is_blocked_by', targetKey: 'ENG-11', targetStatusCategory: 'indeterminate' }],
        updatedAt: '2026-12-06T00:00:00Z',
      },
      {
        key: 'ENG-11',
        summary: 'Service B schema',
        issueType: 'Task',
        statusName: 'In Progress',
        statusCategory: 'indeterminate',
        priority: 'High',
        labels: [],
        fixVersions: ['v3.1.0'],
        links: [{ type: 'is_blocked_by', targetKey: 'ENG-10', targetStatusCategory: 'indeterminate' }],
        updatedAt: '2026-12-06T00:00:00Z',
      },
    ];

    const graph = analyzeBlockerGraph(cyclicIssues);
    assert.equal(graph.cycles.length, 1);
    assert.equal(graph.totalBlockedIssues, 2);

    const report = evaluateReleaseReadiness({
      projectKey: 'ENG',
      releaseVersion: 'v3.1.0',
      issues: cyclicIssues,
      runbook: makeHealthyRunbook(),
      now: FIXED_NOW,
    });

    assert.equal(report.verdict, 'NO_GO');
    assert.ok(report.findings.some((f) => f.id === 'BLOCKER_CYCLE_DETECTED'));
  });

  it('detects multi-hop blocker chains and external unscoped blockers', () => {
    const chainIssues: JiraIssue[] = [
      {
        key: 'ENG-20',
        summary: 'Launch feature',
        issueType: 'Story',
        statusName: 'In Progress',
        statusCategory: 'indeterminate',
        priority: 'Medium',
        labels: [],
        fixVersions: ['v3.2.0'],
        links: [{ type: 'is_blocked_by', targetKey: 'ENG-21', targetStatusCategory: 'indeterminate' }],
        updatedAt: '2026-12-06T00:00:00Z',
      },
      {
        key: 'ENG-21',
        summary: 'Wire API gateway',
        issueType: 'Task',
        statusName: 'In Progress',
        statusCategory: 'indeterminate',
        priority: 'Medium',
        labels: [],
        fixVersions: ['v3.2.0'],
        links: [{ type: 'is_blocked_by', targetKey: 'INFRA-99', targetStatusCategory: 'new' }],
        updatedAt: '2026-12-06T00:00:00Z',
      },
    ];

    const graph = analyzeBlockerGraph(chainIssues);
    assert.equal(graph.maxChainDepth, 2);
    assert.deepEqual(graph.unlinkedExternalBlockers, ['INFRA-99']);
  });

  it('audits Confluence runbook for missing rollback plan and staleness', () => {
    const staleIncompleteRunbook: ConfluenceRunbook = {
      pageId: '7777',
      title: 'Legacy Deploy Notes',
      spaceKey: 'ENG',
      bodyText: 'Deploy to staging first, then production. Check Grafana dashboard.',
      lastUpdatedAt: '2026-06-01T00:00:00Z', // > 90 days before FIXED_NOW
      version: 2,
    };

    const audit = auditRunbookContent(staleIncompleteRunbook, { maxStaleDays: 90, now: FIXED_NOW });
    assert.equal(audit.hasRollbackPlan, false);
    assert.equal(audit.hasMonitoringAlerts, true);
    assert.equal(audit.isStale, true);
    assert.ok(audit.missingSections.includes('Rollback Plan'));
    assert.ok(audit.runbookScore < 30);

    const report = evaluateReleaseReadiness({
      projectKey: 'ENG',
      issues: makeHealthyIssues(),
      runbook: staleIncompleteRunbook,
      now: FIXED_NOW,
    });
    assert.equal(report.verdict, 'NO_GO');
    assert.ok(report.findings.some((f) => f.id === 'MISSING_ROLLBACK_PLAN'));
    assert.ok(report.findings.some((f) => f.id === 'STALE_RUNBOOK'));
  });

  it('flags Friday afternoon / weekend release windows and high-risk labels', () => {
    const issues = makeHealthyIssues().map((i, idx) =>
      idx === 0 ? { ...i, labels: [...i.labels, 'breaking-change', 'db-migration'] } : i,
    );

    const report = evaluateReleaseReadiness({
      projectKey: 'ENG',
      releaseVersion: 'v3.0.0',
      issues,
      runbook: makeHealthyRunbook(),
      plannedReleaseDate: '2026-12-11T17:30:00Z', // Friday 17:30 UTC
      now: FIXED_NOW,
    });

    assert.ok(report.findings.some((f) => f.id === 'RISKY_RELEASE_WINDOW'));
    assert.ok(report.findings.some((f) => f.id === 'HIGH_RISK_CHANGE_SURFACE'));
    assert.equal(report.score, 94);
    assert.equal(report.verdict, 'GO');
  });

  it('drafts Confluence release notes in both Markdown and escaped Storage XHTML', () => {
    const issues = makeHealthyIssues();
    const report = evaluateReleaseReadiness({
      projectKey: 'ENG',
      releaseVersion: 'v3.0.0',
      issues,
      runbook: makeHealthyRunbook(),
      now: FIXED_NOW,
    });

    const draft = draftConfluenceReleaseNotes({
      report,
      issues,
      releaseVersion: 'v3.0.0',
    });

    assert.ok(draft.title.includes('ENG Release v3.0.0'));
    assert.ok(draft.markdown.includes('ENG-1'));
    assert.ok(draft.markdown.includes('ENG-2'));
    assert.ok(draft.confluenceStorageXhtml.includes('ac:structured-macro'));
    assert.ok(draft.confluenceStorageXhtml.includes('Green'));
  });

  it('maps letter grades accurately across boundaries', () => {
    assert.equal(scoreToGrade(95), 'A');
    assert.equal(scoreToGrade(85), 'B');
    assert.equal(scoreToGrade(75), 'C');
    assert.equal(scoreToGrade(65), 'D');
    assert.equal(scoreToGrade(40), 'F');
  });
});
