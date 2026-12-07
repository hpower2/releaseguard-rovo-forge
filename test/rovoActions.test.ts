import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DemoAtlassianProvider } from '../src/jiraClient.js';
import {
  analyzeBlockerChainAction,
  assessReleaseReadinessAction,
  auditConfluenceRunbookAction,
  draftReleaseNotesAction,
  getIssueReadinessForPanel,
  onIssueUpdatedTrigger,
} from '../src/rovoActions.js';

const FIXED_NOW = new Date('2026-12-07T12:00:00Z');

describe('Rovo Agent Actions, Panel Resolver & Trigger Handler', () => {
  it('assessReleaseReadinessAction evaluates demo project ENG v2.4.0 end-to-end', async () => {
    const provider = new DemoAtlassianProvider();
    const result = await assessReleaseReadinessAction(
      {
        projectKey: 'eng',
        releaseVersion: 'v2.4.0',
      },
      provider,
      FIXED_NOW,
    );

    assert.equal(result.verdict, 'NO_GO');
    assert.ok(result.score < 60);
    assert.ok(result.summary.includes('ReleaseGuard Readiness Report'));
    assert.ok(result.report.findings.some((f) => f.id === 'MISSING_ROLLBACK_PLAN'));
    assert.ok(result.report.findings.some((f) => f.id === 'FAILING_CI_CHECKS'));
  });

  it('analyzeBlockerChainAction traces ENG-102 -> ENG-103 -> PLAT-88', async () => {
    const provider = new DemoAtlassianProvider();
    const result = await analyzeBlockerChainAction(
      { projectKey: 'ENG', rootIssueKey: 'ENG-102' },
      provider,
    );

    assert.equal(result.totalBlockedIssues, 1);
    assert.equal(result.cycleCount, 0);
    assert.equal(result.maxChainDepth, 2);
    assert.ok(result.report.includes('PLAT-88'));
  });

  it('auditConfluenceRunbookAction flags missing rollback plan on demo page 99001', async () => {
    const provider = new DemoAtlassianProvider();
    const result = await auditConfluenceRunbookAction({ pageId: '99001' }, provider, FIXED_NOW);

    assert.equal(result.hasRollbackPlan, false);
    assert.equal(result.isStale, false);
    assert.equal(result.runbookScore, 65);
    assert.ok(result.auditSummary.includes('Rollback Plan'));
  });

  it('draftReleaseNotesAction publishes a Confluence draft when publishToConfluence=true', async () => {
    const provider = new DemoAtlassianProvider();
    const result = await draftReleaseNotesAction(
      {
        projectKey: 'ENG',
        releaseVersion: 'v2.4.0',
        spaceKey: 'ENG',
        publishToConfluence: true,
      },
      provider,
      FIXED_NOW,
    );

    assert.ok(result.publishedPageUrl?.includes('/wiki/spaces/ENG/pages/'));
    assert.equal(provider.draftsCreated.length, 1);
    assert.ok(result.markdown.includes('ENG-101'));
  });

  it('onIssueUpdatedTrigger autonomously posts Jira alert comment when NO_GO risk is triggered', async () => {
    const provider = new DemoAtlassianProvider();
    const outcome = await onIssueUpdatedTrigger(
      {
        issue: {
          key: 'ENG-102',
          fields: {
            project: { key: 'ENG' },
            fixVersions: [{ name: 'v2.4.0' }],
            priority: { name: 'Highest' },
            status: { statusCategory: { key: 'indeterminate' } },
            labels: ['ci-failed'],
          },
        },
      },
      provider,
      FIXED_NOW,
    );

    assert.equal(outcome.evaluated, true);
    assert.equal(outcome.alertPosted, true);
    assert.equal(outcome.verdict, 'NO_GO');
    assert.equal(provider.commentsAdded.length, 1);
    assert.equal(provider.commentsAdded[0].issueKey, 'ENG-102');
    assert.ok(provider.commentsAdded[0].commentBody.includes('ReleaseGuard Autonomous Alert'));
  });

  it('onIssueUpdatedTrigger ignores low-risk completed issues to avoid comment noise', async () => {
    const provider = new DemoAtlassianProvider();
    const outcome = await onIssueUpdatedTrigger(
      {
        issue: {
          key: 'ENG-104',
          fields: {
            project: { key: 'ENG' },
            fixVersions: [{ name: 'v2.4.0' }],
            priority: { name: 'Low' },
            status: { statusCategory: { key: 'done' } },
            labels: [],
          },
        },
      },
      provider,
      FIXED_NOW,
    );

    assert.equal(outcome.evaluated, false);
    assert.equal(outcome.alertPosted, false);
    assert.equal(provider.commentsAdded.length, 0);
  });

  it('getIssueReadinessForPanel resolves issue context into full panel payload', async () => {
    const provider = new DemoAtlassianProvider();
    const panelData = await getIssueReadinessForPanel('ENG-101', provider, FIXED_NOW);

    assert.equal(panelData.issueKey, 'ENG-101');
    assert.equal(panelData.releaseVersion, 'v2.4.0');
    assert.equal(panelData.verdict, 'NO_GO');
  });
});
