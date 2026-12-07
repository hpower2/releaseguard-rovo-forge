import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Badge,
  Button,
  Heading,
  Inline,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Text,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import type { PillarScore, ReleaseVerdict, RiskFinding } from '../types.js';

interface PanelReadinessData {
  issueKey: string;
  issueSummary: string;
  releaseVersion: string;
  score: number;
  grade: string;
  verdict: ReleaseVerdict;
  summary: string;
  report: {
    projectKey: string;
    totalIssues: number;
    doneIssues: number;
    pillars: PillarScore[];
    findings: RiskFinding[];
  };
}

function verdictAppearance(verdict: ReleaseVerdict): 'success' | 'moved' | 'removed' {
  if (verdict === 'GO') return 'success';
  if (verdict === 'CONDITIONAL_GO') return 'moved';
  return 'removed';
}

function severityAppearance(severity: RiskFinding['severity']): 'removed' | 'moved' | 'default' {
  if (severity === 'CRITICAL') return 'removed';
  if (severity === 'HIGH') return 'moved';
  return 'default';
}

function unwrapInvoke<T>(res: unknown): T {
  if (res && typeof res === 'object' && 'payload' in res) {
    return (res as { payload: T }).payload;
  }
  return res as T;
}

const App = () => {
  const [data, setData] = useState<PanelReadinessData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draftStatus, setDraftStatus] = useState<string | null>(null);
  const [drafting, setDrafting] = useState(false);

  useEffect(() => {
    invoke<PanelReadinessData>('getIssueReadiness')
      .then((res) => setData(unwrapInvoke<PanelReadinessData>(res)))
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }, []);

  const handleDraftNotes = async () => {
    if (!data) return;
    setDrafting(true);
    setDraftStatus(null);
    try {
      const raw = await invoke<{ title: string; publishedPageUrl: string | null }>(
        'draftReleaseNotesFromPanel',
        {
          projectKey: data.report.projectKey,
          releaseVersion: data.releaseVersion,
          spaceKey: data.report.projectKey,
          publishToConfluence: true,
        },
      );
      const result = unwrapInvoke<{ title: string; publishedPageUrl: string | null }>(raw);
      setDraftStatus(
        result.publishedPageUrl
          ? `Draft created: ${result.title} (${result.publishedPageUrl})`
          : `Draft generated: ${result.title}`,
      );
    } catch (err) {
      setDraftStatus(`Failed to draft release notes: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setDrafting(false);
    }
  };

  if (error) {
    return (
      <SectionMessage appearance="error" title="ReleaseGuard Error">
        <Text>{error}</Text>
      </SectionMessage>
    );
  }

  if (!data) {
    return (
      <Inline space="space.100" alignBlock="center">
        <Spinner size="small" />
        <Text>Computing release readiness across Jira &amp; Confluence...</Text>
      </Inline>
    );
  }

  return (
    <Stack space="space.150">
      <Inline space="space.100" alignBlock="center" spread="space-between">
        <Heading as="h3">ReleaseGuard · {data.releaseVersion}</Heading>
        <Inline space="space.100" alignBlock="center">
          <Badge appearance={data.score >= 80 ? 'added' : 'important'}>{`${data.score}/100 (${data.grade})`}</Badge>
          <Lozenge appearance={verdictAppearance(data.verdict)}>{data.verdict}</Lozenge>
        </Inline>
      </Inline>

      <Text>
        <Strong>Scope:</Strong> {data.report.doneIssues}/{data.report.totalIssues} issues completed in{' '}
        {data.report.projectKey}
      </Text>

      <Stack space="space.050">
        <Heading as="h4">Readiness Pillars</Heading>
        {data.report.pillars.map((pillar) => (
          <Inline key={pillar.key} space="space.100" spread="space-between">
            <Text>{pillar.name}</Text>
            <Text>
              <Strong>
                {pillar.score}/{pillar.maxScore}
              </Strong>{' '}
              ({pillar.status})
            </Text>
          </Inline>
        ))}
      </Stack>

      {data.report.findings.length > 0 ? (
        <Stack space="space.075">
          <Heading as="h4">Top Risk Findings</Heading>
          {data.report.findings.slice(0, 4).map((finding) => (
            <Inline key={finding.id} space="space.100" alignBlock="center">
              <Lozenge appearance={severityAppearance(finding.severity)}>{finding.severity}</Lozenge>
              <Text>{finding.title}</Text>
            </Inline>
          ))}
        </Stack>
      ) : (
        <SectionMessage appearance="success" title="All Readiness Gates Passed">
          <Text>No blocking risks detected for this release.</Text>
        </SectionMessage>
      )}

      <Inline space="space.100">
        <Button appearance="primary" isDisabled={drafting} onClick={handleDraftNotes}>
          {drafting ? 'Drafting Confluence Release Notes...' : 'Draft Confluence Release Notes'}
        </Button>
      </Inline>

      {draftStatus ? (
        <SectionMessage appearance="information" title="Release Notes">
          <Text>{draftStatus}</Text>
        </SectionMessage>
      ) : null}
    </Stack>
  );
};

const Reconciler =
  (ForgeReconciler as unknown as { default?: { render: (el: React.ReactElement) => void } })
    .default ?? (ForgeReconciler as unknown as { render: (el: React.ReactElement) => void });

Reconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
