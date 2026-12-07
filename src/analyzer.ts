import type {
  BlockerChain,
  BlockerGraphAnalysis,
  ConfluenceRunbook,
  JiraIssue,
  LetterGrade,
  PillarScore,
  ReleaseAnalysisInput,
  ReleaseNotesDraft,
  ReleaseReadinessReport,
  ReleaseVerdict,
  RiskFinding,
  RunbookAuditResult,
  RunbookSectionCheck,
} from './types.js';

const HIGH_RISK_LABELS = new Set([
  'breaking-change',
  'db-migration',
  'schema-change',
  'auth',
  'security',
  'payments',
  'billing',
  'infra-core',
]);

const RUNBOOK_SECTION_PATTERNS: Array<{
  key: 'rollback' | 'featureFlags' | 'monitoring' | 'onCall' | 'dbMigration';
  label: string;
  weight: number;
  regex: RegExp;
}> = [
  {
    key: 'rollback',
    label: 'Rollback Plan',
    weight: 35,
    regex: /\b(rollback|roll back|revert|backout|back-out|restore previous version)\b/i,
  },
  {
    key: 'monitoring',
    label: 'Monitoring & Alerts',
    weight: 20,
    regex: /\b(monitoring|observability|dashboard|datadog|grafana|prometheus|alert|slo|error rate|latency)\b/i,
  },
  {
    key: 'onCall',
    label: 'On-Call Owner & Escalation',
    weight: 20,
    regex: /\b(on-call|oncall|pagerduty|opsgenie|escalation|release captain|incident commander|owner)\b/i,
  },
  {
    key: 'featureFlags',
    label: 'Feature Flags / Kill Switch',
    weight: 15,
    regex: /\b(feature flag|kill switch|canary|gradual rollout|launchdarkly|toggle|dark launch)\b/i,
  },
  {
    key: 'dbMigration',
    label: 'Database Migration Safety',
    weight: 10,
    regex: /\b(migration|backward[- ]compatible|zero[- ]downtime|schema|expand[- ]and[- ]contract|no db changes)\b/i,
  },
];

export function scoreToGrade(score: number): LetterGrade {
  if (score >= 90) return 'A';
  if (score >= 80) return 'B';
  if (score >= 70) return 'C';
  if (score >= 60) return 'D';
  return 'F';
}

export function computeVerdict(score: number, findings: RiskFinding[]): ReleaseVerdict {
  const hasCritical = findings.some((f) => f.severity === 'CRITICAL');
  const highCount = findings.filter((f) => f.severity === 'HIGH').length;

  if (hasCritical || score < 60) {
    return 'NO_GO';
  }
  if (score < 80 || highCount >= 2) {
    return 'CONDITIONAL_GO';
  }
  return 'GO';
}

export function analyzeBlockerGraph(
  issues: JiraIssue[],
  rootIssueKey?: string,
): BlockerGraphAnalysis {
  const issueMap = new Map<string, JiraIssue>();
  for (const issue of issues) {
    issueMap.set(issue.key, issue);
  }

  // Build adjacency list: blockedIssue -> list of unresolved upstream blockers
  const blockedByMap = new Map<string, Set<string>>();
  const unlinkedExternalBlockers = new Set<string>();
  let unresolvedBlockerEdges = 0;

  const addBlockerEdge = (blockedKey: string, blockerKey: string) => {
    const blockedIssue = issueMap.get(blockedKey);
    if (blockedIssue && blockedIssue.statusCategory === 'done') {
      return;
    }

    const blockerIssue = issueMap.get(blockerKey);
    if (blockerIssue) {
      if (blockerIssue.statusCategory === 'done') {
        return; // Resolved blocker
      }
    } else {
      unlinkedExternalBlockers.add(blockerKey);
    }

    if (!blockedByMap.has(blockedKey)) {
      blockedByMap.set(blockedKey, new Set());
    }
    const existing = blockedByMap.get(blockedKey)!;
    if (!existing.has(blockerKey)) {
      existing.add(blockerKey);
      unresolvedBlockerEdges += 1;
    }
  };

  for (const issue of issues) {
    for (const link of issue.links) {
      if (link.type === 'is_blocked_by') {
        if (link.targetStatusCategory !== 'done') {
          addBlockerEdge(issue.key, link.targetKey);
        }
      } else if (link.type === 'blocks') {
        if (issue.statusCategory !== 'done') {
          addBlockerEdge(link.targetKey, issue.key);
        }
      }
    }
  }

  const candidateRoots = rootIssueKey
    ? [rootIssueKey]
    : Array.from(blockedByMap.keys()).sort();

  const cycles: string[][] = [];
  const seenCycleSignatures = new Set<string>();
  const chains: BlockerChain[] = [];
  let maxChainDepth = 0;

  const dfs = (current: string, path: string[], visitedInPath: Set<string>) => {
    const blockers = blockedByMap.get(current);
    if (!blockers || blockers.size === 0) {
      if (path.length > 1) {
        const depth = path.length - 1;
        if (depth > maxChainDepth) maxChainDepth = depth;
        chains.push({
          rootKey: path[0],
          path: [...path],
          depth,
          containsCycle: false,
        });
      }
      return;
    }

    for (const nextBlocker of Array.from(blockers).sort()) {
      if (visitedInPath.has(nextBlocker)) {
        const cycleStartIdx = path.indexOf(nextBlocker);
        const cycleNodes = [...path.slice(cycleStartIdx), nextBlocker];
        const canonical = [...cycleNodes.slice(0, -1)].sort().join('->');
        if (!seenCycleSignatures.has(canonical)) {
          seenCycleSignatures.add(canonical);
          cycles.push(cycleNodes);
        }
        const depth = path.length;
        if (depth > maxChainDepth) maxChainDepth = depth;
        chains.push({
          rootKey: path[0],
          path: [...path, nextBlocker],
          depth,
          containsCycle: true,
        });
        continue;
      }

      visitedInPath.add(nextBlocker);
      path.push(nextBlocker);
      dfs(nextBlocker, path, visitedInPath);
      path.pop();
      visitedInPath.delete(nextBlocker);
    }
  };

  for (const root of candidateRoots) {
    if (blockedByMap.has(root)) {
      dfs(root, [root], new Set([root]));
    }
  }

  const totalBlockedIssues = candidateRoots.filter((k) => (blockedByMap.get(k)?.size ?? 0) > 0).length;

  const reportLines: string[] = [
    `### Blocker Dependency Graph Analysis`,
    `- **Blocked Issues:** ${totalBlockedIssues}`,
    `- **Unresolved Blocker Edges:** ${unresolvedBlockerEdges}`,
    `- **Max Chain Depth:** ${maxChainDepth}`,
    `- **Circular Dependencies Detected:** ${cycles.length}`,
  ];

  if (cycles.length > 0) {
    reportLines.push('', '#### Circular Dependencies (CRITICAL)');
    for (const cycle of cycles) {
      reportLines.push(`- \`${cycle.join(' -> ')}\``);
    }
  }

  if (chains.length > 0) {
    const topChains = [...chains].sort((a, b) => b.depth - a.depth).slice(0, 5);
    reportLines.push('', '#### Longest Active Blocker Chains');
    for (const chain of topChains) {
      const cycleTag = chain.containsCycle ? ' *(CYCLE)*' : '';
      reportLines.push(`- Depth ${chain.depth}: \`${chain.path.join(' -> ')}\`${cycleTag}`);
    }
  }

  if (unlinkedExternalBlockers.size > 0) {
    reportLines.push(
      '',
      '#### External / Unscoped Blockers (Not in Release Scope)',
      ...Array.from(unlinkedExternalBlockers)
        .sort()
        .map((key) => `- \`${key}\``),
    );
  }

  return {
    totalBlockedIssues,
    unresolvedBlockerEdges,
    cycles,
    chains,
    maxChainDepth,
    unlinkedExternalBlockers: Array.from(unlinkedExternalBlockers).sort(),
    reportMarkdown: reportLines.join('\n'),
  };
}

export function auditRunbookContent(
  runbook: ConfluenceRunbook,
  options?: { maxStaleDays?: number; now?: Date },
): RunbookAuditResult {
  const maxStaleDays = options?.maxStaleDays ?? 90;
  const now = options?.now ?? new Date();
  const updatedDate = new Date(runbook.lastUpdatedAt);
  const daysSinceUpdate = Number.isNaN(updatedDate.getTime())
    ? 999
    : Math.max(0, Math.floor((now.getTime() - updatedDate.getTime()) / (1000 * 60 * 60 * 24)));
  const isStale = daysSinceUpdate > maxStaleDays;

  const checks: RunbookSectionCheck[] = [];
  const missingSections: string[] = [];
  let rawScore = 0;

  const flags = {
    rollback: false,
    featureFlags: false,
    monitoring: false,
    onCall: false,
    dbMigration: false,
  };

  for (const spec of RUNBOOK_SECTION_PATTERNS) {
    const match = runbook.bodyText.match(spec.regex);
    const found = Boolean(match);
    flags[spec.key] = found;
    if (found) {
      rawScore += spec.weight;
      checks.push({
        section: spec.label,
        found: true,
        evidence: match?.[0],
      });
    } else {
      missingSections.push(spec.label);
      checks.push({
        section: spec.label,
        found: false,
      });
    }
  }

  // Staleness penalty
  if (isStale) {
    rawScore = Math.max(0, rawScore - 15);
  }

  const lines: string[] = [
    `### Confluence Runbook Audit: ${runbook.title} (ID: ${runbook.pageId})`,
    `- **Runbook Score:** ${rawScore}/100`,
    `- **Last Updated:** ${daysSinceUpdate} days ago (${isStale ? `STALE > ${maxStaleDays}d` : 'Fresh'})`,
    '',
    '#### Safety Checklist',
    ...checks.map(
      (c) =>
        `- [${c.found ? 'x' : ' '}] **${c.section}**${c.found && c.evidence ? ` (matched: "${c.evidence}")` : ' — MISSING'}`,
    ),
  ];

  if (missingSections.length > 0) {
    lines.push(
      '',
      '#### Recommended Remediations',
      ...missingSections.map((s) => `- Add an explicit **${s}** section to the Confluence runbook before production cutover.`),
    );
  }

  return {
    pageId: runbook.pageId,
    title: runbook.title,
    runbookScore: rawScore,
    hasRollbackPlan: flags.rollback,
    hasFeatureFlags: flags.featureFlags,
    hasMonitoringAlerts: flags.monitoring,
    hasOnCallOwner: flags.onCall,
    hasDbMigrationPlan: flags.dbMigration,
    isStale,
    daysSinceUpdate,
    checks,
    missingSections,
    auditSummary: lines.join('\n'),
  };
}

export function evaluateReleaseReadiness(input: ReleaseAnalysisInput): ReleaseReadinessReport {
  const now = input.now ?? new Date();
  const issues = input.issues;
  const totalIssues = issues.length;
  const doneIssues = issues.filter((i) => i.statusCategory === 'done').length;
  const findings: RiskFinding[] = [];

  // -------------------------------------------------------------------------
  // Pillar 1: Sprint Completion & Scope Stability (25 pts)
  // -------------------------------------------------------------------------
  let sprintScore = 25;
  const openCriticalBugs = issues.filter(
    (i) =>
      i.statusCategory !== 'done' &&
      (i.issueType === 'Bug' || i.issueType === 'Incident') &&
      (i.priority === 'Highest' || i.priority === 'High'),
  );
  const completionRatio = totalIssues === 0 ? 1 : doneIssues / totalIssues;

  if (totalIssues === 0) {
    sprintScore = 10;
    findings.push({
      id: 'NO_ISSUES_IN_SCOPE',
      pillar: 'sprint_completion',
      severity: 'MEDIUM',
      title: 'No Jira issues found for release scope',
      detail: `No issues matched project ${input.projectKey}${input.releaseVersion ? ` version ${input.releaseVersion}` : ''}.`,
      remediation: 'Verify fixVersion or sprint filter so release scope is explicitly tracked in Jira.',
    });
  } else {
    sprintScore = Math.round(completionRatio * 25);
    if (completionRatio < 0.8) {
      findings.push({
        id: 'LOW_COMPLETION_RATE',
        pillar: 'sprint_completion',
        severity: completionRatio < 0.6 ? 'HIGH' : 'MEDIUM',
        title: `Release completion at ${Math.round(completionRatio * 100)}% (${doneIssues}/${totalIssues})`,
        detail: `${totalIssues - doneIssues} issues remain open in this release scope.`,
        issueKeys: issues.filter((i) => i.statusCategory !== 'done').map((i) => i.key),
        remediation: 'Complete remaining issues or descope non-critical items to the next fixVersion.',
      });
    }
  }

  if (openCriticalBugs.length > 0) {
    sprintScore = Math.max(0, sprintScore - openCriticalBugs.length * 8);
    findings.push({
      id: 'OPEN_CRITICAL_BUGS',
      pillar: 'sprint_completion',
      severity: 'CRITICAL',
      title: `${openCriticalBugs.length} unresolved High/Highest Bug or Incident issue(s)`,
      detail: `Open high-severity defects block a safe production release: ${openCriticalBugs.map((b) => b.key).join(', ')}.`,
      issueKeys: openCriticalBugs.map((b) => b.key),
      remediation: 'Resolve and verify all High/Highest bugs or obtain formal incident waiver before shipping.',
    });
  }

  // -------------------------------------------------------------------------
  // Pillar 2: Blocker Dependency Graph (25 pts)
  // -------------------------------------------------------------------------
  const blockerAnalysis = analyzeBlockerGraph(issues);
  let blockerScore = 25;

  if (blockerAnalysis.cycles.length > 0) {
    blockerScore = 0;
    findings.push({
      id: 'BLOCKER_CYCLE_DETECTED',
      pillar: 'blocker_graph',
      severity: 'CRITICAL',
      title: `${blockerAnalysis.cycles.length} circular blocker dependency cycle(s) detected`,
      detail: `Circular chains prevent deterministic execution: ${blockerAnalysis.cycles.map((c) => c.join(' -> ')).join('; ')}.`,
      issueKeys: Array.from(new Set(blockerAnalysis.cycles.flat())),
      remediation: 'Break circular "blocks" links in Jira and re-sequence dependent tasks.',
    });
  } else {
    blockerScore = Math.max(
      0,
      25 - blockerAnalysis.totalBlockedIssues * 6 - Math.max(0, blockerAnalysis.maxChainDepth - 1) * 4,
    );
    if (blockerAnalysis.totalBlockedIssues > 0) {
      findings.push({
        id: 'UNRESOLVED_BLOCKERS',
        pillar: 'blocker_graph',
        severity: blockerAnalysis.maxChainDepth >= 3 ? 'HIGH' : 'MEDIUM',
        title: `${blockerAnalysis.totalBlockedIssues} issue(s) blocked (max chain depth ${blockerAnalysis.maxChainDepth})`,
        detail: `Unresolved blocker edges (${blockerAnalysis.unresolvedBlockerEdges}) threaten release cutover.`,
        issueKeys: blockerAnalysis.chains.map((c) => c.rootKey),
        remediation: 'Clear upstream blockers or split blocked work behind a feature flag.',
      });
    }
  }

  if (blockerAnalysis.unlinkedExternalBlockers.length > 0) {
    blockerScore = Math.max(0, blockerScore - 5);
    findings.push({
      id: 'EXTERNAL_UNSCOPED_BLOCKERS',
      pillar: 'blocker_graph',
      severity: 'HIGH',
      title: `${blockerAnalysis.unlinkedExternalBlockers.length} external blocker(s) outside release scope`,
      detail: `Issues ${blockerAnalysis.unlinkedExternalBlockers.join(', ')} block this release but are not assigned to this release version/sprint.`,
      issueKeys: blockerAnalysis.unlinkedExternalBlockers,
      remediation: 'Coordinate with owning teams and link external blockers into the release tracking board.',
    });
  }

  // -------------------------------------------------------------------------
  // Pillar 3: PR & CI/CD Verification (20 pts)
  // -------------------------------------------------------------------------
  let ciScore = 20;
  const failedCiIssues = issues.filter((i) => i.ciStatus === 'failed');
  const unmergedPrIssues = issues.filter(
    (i) => i.prStatus === 'open' || i.prStatus === 'changes_requested',
  );

  if (failedCiIssues.length > 0) {
    ciScore = Math.max(0, ciScore - failedCiIssues.length * 10);
    findings.push({
      id: 'FAILING_CI_CHECKS',
      pillar: 'pr_ci_verification',
      severity: 'CRITICAL',
      title: `${failedCiIssues.length} issue(s) have failing CI pipelines`,
      detail: `CI failure detected on ${failedCiIssues.map((i) => i.key).join(', ')}.`,
      issueKeys: failedCiIssues.map((i) => i.key),
      remediation: 'Fix failing automated tests/builds and ensure green CI on the release branch.',
    });
  }

  if (unmergedPrIssues.length > 0) {
    ciScore = Math.max(0, ciScore - unmergedPrIssues.length * 4);
    findings.push({
      id: 'UNMERGED_PULL_REQUESTS',
      pillar: 'pr_ci_verification',
      severity: 'HIGH',
      title: `${unmergedPrIssues.length} issue(s) have unmerged or changes-requested PRs`,
      detail: `Pending PRs on ${unmergedPrIssues.map((i) => i.key).join(', ')}.`,
      issueKeys: unmergedPrIssues.map((i) => i.key),
      remediation: 'Complete code review and merge approved PRs prior to cutting the release tag.',
    });
  }

  // -------------------------------------------------------------------------
  // Pillar 4: Confluence Runbook & Rollback Readiness (20 pts)
  // -------------------------------------------------------------------------
  let runbookScoreNormalized = 0;
  let runbookAudit: RunbookAuditResult | undefined;

  if (!input.runbook) {
    runbookScoreNormalized = 0;
    findings.push({
      id: 'MISSING_CONFLUENCE_RUNBOOK',
      pillar: 'runbook_readiness',
      severity: 'HIGH',
      title: 'No Confluence deployment runbook linked',
      detail: 'No deployment or rollback runbook was found for this release.',
      remediation: 'Create or link a Confluence runbook containing rollback steps, monitoring links, and on-call owners.',
    });
  } else {
    runbookAudit = auditRunbookContent(input.runbook, { now });
    runbookScoreNormalized = Math.round((runbookAudit.runbookScore / 100) * 20);

    if (!runbookAudit.hasRollbackPlan) {
      findings.push({
        id: 'MISSING_ROLLBACK_PLAN',
        pillar: 'runbook_readiness',
        severity: 'CRITICAL',
        title: 'Confluence runbook is missing a Rollback Plan',
        detail: `Runbook "${runbookAudit.title}" (ID: ${runbookAudit.pageId}) has no verifiable rollback/revert instructions.`,
        remediation: 'Document exact rollback commands, database backward-compatibility steps, and verification checks.',
      });
    }

    if (runbookAudit.isStale) {
      findings.push({
        id: 'STALE_RUNBOOK',
        pillar: 'runbook_readiness',
        severity: 'MEDIUM',
        title: `Confluence runbook is stale (${runbookAudit.daysSinceUpdate} days old)`,
        detail: `Runbook "${runbookAudit.title}" has not been updated in over 90 days.`,
        remediation: 'Review and refresh runbook steps, dashboards, and on-call contacts for this release.',
      });
    }
  }

  // -------------------------------------------------------------------------
  // Pillar 5: Incident & Change Risk Signals (10 pts)
  // -------------------------------------------------------------------------
  let changeRiskScore = 10;
  const highRiskIssues = issues.filter((i) =>
    i.labels.some((lbl) => HIGH_RISK_LABELS.has(lbl.toLowerCase())),
  );

  if (highRiskIssues.length > 0) {
    const deduction = Math.min(6, highRiskIssues.length * 2);
    changeRiskScore = Math.max(0, changeRiskScore - deduction);
    const matchedLabels = Array.from(
      new Set(
        highRiskIssues.flatMap((i) =>
          i.labels.filter((l) => HIGH_RISK_LABELS.has(l.toLowerCase())),
        ),
      ),
    );
    findings.push({
      id: 'HIGH_RISK_CHANGE_SURFACE',
      pillar: 'change_risk',
      severity: highRiskIssues.length >= 3 ? 'HIGH' : 'MEDIUM',
      title: `${highRiskIssues.length} high-risk change(s) (${matchedLabels.join(', ')})`,
      detail: `Release modifies sensitive surfaces on ${highRiskIssues.map((i) => i.key).join(', ')}.`,
      issueKeys: highRiskIssues.map((i) => i.key),
      remediation: 'Use canary/gradual rollout with active SRE monitoring during deployment.',
    });
  }

  if (input.plannedReleaseDate) {
    const releaseDate = new Date(input.plannedReleaseDate);
    if (!Number.isNaN(releaseDate.getTime())) {
      const utcDay = releaseDate.getUTCDay(); // 5 = Fri, 6 = Sat, 0 = Sun
      const utcHour = releaseDate.getUTCHours();
      if ((utcDay === 5 && utcHour >= 14) || utcDay === 6 || utcDay === 0) {
        changeRiskScore = Math.max(0, changeRiskScore - 4);
        findings.push({
          id: 'RISKY_RELEASE_WINDOW',
          pillar: 'change_risk',
          severity: 'MEDIUM',
          title: 'Planned release falls in a high-risk window (Friday afternoon / weekend UTC)',
          detail: `Planned deployment ${input.plannedReleaseDate} occurs when engineering response capacity is reduced.`,
          remediation: 'Shift deployment to Monday–Thursday business hours or ensure dedicated weekend on-call coverage.',
        });
      }
    }
  }

  // -------------------------------------------------------------------------
  // Aggregate Pillars & Final Verdict
  // -------------------------------------------------------------------------
  const pillars: PillarScore[] = [
    {
      name: 'Sprint Completion & Defects',
      key: 'sprint_completion',
      score: sprintScore,
      maxScore: 25,
      status: sprintScore >= 20 ? 'PASS' : sprintScore >= 13 ? 'WARN' : 'FAIL',
      summary: `${doneIssues}/${totalIssues} issues done; ${openCriticalBugs.length} open High/Highest bugs`,
    },
    {
      name: 'Blocker Dependency Graph',
      key: 'blocker_graph',
      score: blockerScore,
      maxScore: 25,
      status: blockerScore >= 20 ? 'PASS' : blockerScore >= 13 ? 'WARN' : 'FAIL',
      summary: `${blockerAnalysis.totalBlockedIssues} blocked, ${blockerAnalysis.cycles.length} cycles, max depth ${blockerAnalysis.maxChainDepth}`,
    },
    {
      name: 'PR & CI/CD Verification',
      key: 'pr_ci_verification',
      score: ciScore,
      maxScore: 20,
      status: ciScore >= 16 ? 'PASS' : ciScore >= 10 ? 'WARN' : 'FAIL',
      summary: `${failedCiIssues.length} failing CI, ${unmergedPrIssues.length} unmerged PRs`,
    },
    {
      name: 'Confluence Runbook & Rollback',
      key: 'runbook_readiness',
      score: runbookScoreNormalized,
      maxScore: 20,
      status:
        runbookScoreNormalized >= 16 ? 'PASS' : runbookScoreNormalized >= 10 ? 'WARN' : 'FAIL',
      summary: runbookAudit
        ? `Runbook ${runbookAudit.runbookScore}/100 (rollback: ${runbookAudit.hasRollbackPlan ? 'yes' : 'NO'})`
        : 'No runbook linked',
    },
    {
      name: 'Incident & Change Risk',
      key: 'change_risk',
      score: changeRiskScore,
      maxScore: 10,
      status: changeRiskScore >= 8 ? 'PASS' : changeRiskScore >= 5 ? 'WARN' : 'FAIL',
      summary: `${highRiskIssues.length} high-risk labeled issues`,
    },
  ];

  const totalScore = Math.max(
    0,
    Math.min(100, pillars.reduce((acc, p) => acc + p.score, 0)),
  );
  const grade = scoreToGrade(totalScore);
  const verdict = computeVerdict(totalScore, findings);

  // Sort findings by severity
  const severityRank: Record<string, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
  findings.sort((a, b) => severityRank[a.severity] - severityRank[b.severity]);

  const scopeLabel = [
    input.projectKey,
    input.releaseVersion ? `Release ${input.releaseVersion}` : null,
    input.sprintName ? `Sprint ${input.sprintName}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const summaryLines = [
    `## ReleaseGuard Readiness Report — ${scopeLabel}`,
    `**Score:** ${totalScore}/100 (Grade **${grade}**) | **Verdict:** \`${verdict}\``,
    '',
    '### Pillar Breakdown',
    '| Pillar | Score | Status | Details |',
    '| --- | --- | --- | --- |',
    ...pillars.map((p) => `| ${p.name} | ${p.score}/${p.maxScore} | ${p.status} | ${p.summary} |`),
  ];

  if (findings.length > 0) {
    summaryLines.push('', '### Prioritized Risk Findings');
    for (const f of findings) {
      summaryLines.push(`- **[${f.severity}] ${f.title}** — ${f.detail} *Action:* ${f.remediation}`);
    }
  } else {
    summaryLines.push('', '### Risk Findings', '- No release risks detected. All readiness gates passed.');
  }

  return {
    projectKey: input.projectKey,
    releaseVersion: input.releaseVersion,
    sprintName: input.sprintName,
    evaluatedAt: now.toISOString(),
    score: totalScore,
    grade,
    verdict,
    totalIssues,
    doneIssues,
    pillars,
    findings,
    blockerAnalysis,
    runbookAudit,
    executiveSummaryMarkdown: summaryLines.join('\n'),
  };
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function draftConfluenceReleaseNotes(params: {
  report: ReleaseReadinessReport;
  issues: JiraIssue[];
  releaseVersion: string;
}): ReleaseNotesDraft {
  const { report, issues, releaseVersion } = params;
  const title = `${report.projectKey} Release ${releaseVersion} — Release Notes & Risk Brief`;

  const features = issues.filter(
    (i) => i.issueType === 'Story' || i.issueType === 'Epic' || i.issueType === 'Task',
  );
  const bugFixes = issues.filter((i) => i.issueType === 'Bug' || i.issueType === 'Incident');

  const mdLines: string[] = [
    `# ${title}`,
    '',
    `> **ReleaseGuard Verdict:** \`${report.verdict}\` | **Readiness Score:** **${report.score}/100 (${report.grade})** | **Evaluated:** ${report.evaluatedAt}`,
    '',
    '## Highlights & Delivered Changes',
    ...(features.length > 0
      ? features.map((f) => `- **${f.key}**: ${f.summary} *(${f.statusName})*`)
      : ['- No feature stories recorded in this release.']),
    '',
    '## Bug Fixes & Stability',
    ...(bugFixes.length > 0
      ? bugFixes.map((b) => `- **${b.key}**: ${b.summary} *(${b.priority} · ${b.statusName})*`)
      : ['- No bug fixes recorded in this release.']),
    '',
    '## Stakeholder Risk Summary',
    ...(report.findings.length > 0
      ? report.findings.map((f) => `- **[${f.severity}]** ${f.title}: ${f.remediation}`)
      : ['- All automated ReleaseGuard readiness checks passed with zero blocking risks.']),
  ];

  if (report.runbookAudit) {
    mdLines.push(
      '',
      '## Operational Runbook Reference',
      `- **Runbook:** ${report.runbookAudit.title} (Page ID: \`${report.runbookAudit.pageId}\`) — Score: ${report.runbookAudit.runbookScore}/100`,
      `- **Rollback Plan Verified:** ${report.runbookAudit.hasRollbackPlan ? 'Yes' : 'NO — REQUIRED BEFORE DEPLOY'}`,
    );
  }

  const statusMacroColor =
    report.verdict === 'GO' ? 'Green' : report.verdict === 'CONDITIONAL_GO' ? 'Yellow' : 'Red';

  const featureItemsHtml =
    features.length > 0
      ? features
          .map(
            (f) =>
              `<li><strong>${escapeXml(f.key)}</strong>: ${escapeXml(f.summary)} <em>(${escapeXml(f.statusName)})</em></li>`,
          )
          .join('')
      : '<li>No feature stories recorded in this release.</li>';

  const bugItemsHtml =
    bugFixes.length > 0
      ? bugFixes
          .map(
            (b) =>
              `<li><strong>${escapeXml(b.key)}</strong>: ${escapeXml(b.summary)} <em>(${escapeXml(b.priority)} · ${escapeXml(b.statusName)})</em></li>`,
          )
          .join('')
      : '<li>No bug fixes recorded in this release.</li>';

  const riskItemsHtml =
    report.findings.length > 0
      ? report.findings
          .map(
            (f) =>
              `<li><strong>[${escapeXml(f.severity)}]</strong> ${escapeXml(f.title)} — ${escapeXml(f.remediation)}</li>`,
          )
          .join('')
      : '<li>All automated ReleaseGuard readiness checks passed with zero blocking risks.</li>';

  const confluenceStorageXhtml = [
    `<ac:structured-macro ac:name="info"><ac:rich-text-body>`,
    `<p><strong>ReleaseGuard Verdict:</strong> <ac:structured-macro ac:name="status"><ac:parameter ac:name="colour">${statusMacroColor}</ac:parameter><ac:parameter ac:name="title">${escapeXml(report.verdict)}</ac:parameter></ac:structured-macro> `,
    `| <strong>Readiness Score:</strong> ${report.score}/100 (${escapeXml(report.grade)})</p>`,
    `</ac:rich-text-body></ac:structured-macro>`,
    `<h2>Highlights &amp; Delivered Changes</h2><ul>${featureItemsHtml}</ul>`,
    `<h2>Bug Fixes &amp; Stability</h2><ul>${bugItemsHtml}</ul>`,
    `<h2>Stakeholder Risk Summary</h2><ul>${riskItemsHtml}</ul>`,
  ].join('\n');

  return {
    title,
    projectKey: report.projectKey,
    releaseVersion,
    verdict: report.verdict,
    readinessScore: report.score,
    markdown: mdLines.join('\n'),
    confluenceStorageXhtml,
    publishedPageUrl: null,
  };
}
