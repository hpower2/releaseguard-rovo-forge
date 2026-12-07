import api, { route } from '@forge/api';
import type {
  AtlassianDataProvider,
  CiStatus,
  ConfluenceRunbook,
  IssueLink,
  IssuePriority,
  IssueStatusCategory,
  IssueType,
  JiraIssue,
  PrStatus,
} from './types.js';

interface RawJiraIssue {
  key: string;
  fields: {
    summary?: string;
    issuetype?: { name?: string };
    status?: { name?: string; statusCategory?: { key?: string } };
    priority?: { name?: string };
    assignee?: { displayName?: string } | null;
    customfield_10016?: number | null;
    labels?: string[];
    fixVersions?: Array<{ name?: string }>;
    sprint?: { name?: string } | null;
    issuelinks?: Array<{
      type?: { name?: string; inward?: string; outward?: string };
      inwardIssue?: {
        key: string;
        fields?: {
          summary?: string;
          status?: { statusCategory?: { key?: string } };
          priority?: { name?: string };
        };
      };
      outwardIssue?: {
        key: string;
        fields?: {
          summary?: string;
          status?: { statusCategory?: { key?: string } };
          priority?: { name?: string };
        };
      };
    }>;
    updated?: string;
    description?: unknown;
  };
}

function normalizeStatusCategory(key?: string): IssueStatusCategory {
  if (key === 'done') return 'done';
  if (key === 'indeterminate') return 'indeterminate';
  return 'new';
}

function normalizePriority(name?: string): IssuePriority {
  const valid: IssuePriority[] = ['Highest', 'High', 'Medium', 'Low', 'Lowest'];
  return valid.includes(name as IssuePriority) ? (name as IssuePriority) : 'Medium';
}

function normalizeIssueType(name?: string): IssueType {
  const valid: IssueType[] = ['Story', 'Bug', 'Task', 'Epic', 'Incident', 'Sub-task'];
  return valid.includes(name as IssueType) ? (name as IssueType) : 'Task';
}

function inferCiStatusFromLabels(labels: string[]): CiStatus {
  const lower = labels.map((l) => l.toLowerCase());
  if (lower.includes('ci-failed') || lower.includes('build-red')) return 'failed';
  if (lower.includes('ci-passed') || lower.includes('build-green')) return 'passed';
  if (lower.includes('ci-pending')) return 'pending';
  return 'unknown';
}

function inferPrStatusFromLabels(labels: string[], statusCategory: IssueStatusCategory): PrStatus {
  const lower = labels.map((l) => l.toLowerCase());
  if (lower.includes('pr-changes-requested')) return 'changes_requested';
  if (lower.includes('pr-open')) return 'open';
  if (lower.includes('pr-approved')) return 'approved';
  if (lower.includes('pr-merged') || statusCategory === 'done') return 'merged';
  return 'none';
}

export function mapRawJiraIssue(raw: RawJiraIssue): JiraIssue {
  const fields = raw.fields ?? {};
  const labels = fields.labels ?? [];
  const statusCategory = normalizeStatusCategory(fields.status?.statusCategory?.key);
  const links: IssueLink[] = [];

  for (const link of fields.issuelinks ?? []) {
    const typeName = (link.type?.name ?? '').toLowerCase();
    if (link.inwardIssue) {
      const inwardDesc = (link.type?.inward ?? '').toLowerCase();
      const linkType: IssueLink['type'] =
        inwardDesc.includes('blocked by') || typeName.includes('block')
          ? 'is_blocked_by'
          : 'relates_to';
      links.push({
        type: linkType,
        targetKey: link.inwardIssue.key,
        targetStatusCategory: normalizeStatusCategory(
          link.inwardIssue.fields?.status?.statusCategory?.key,
        ),
        targetPriority: normalizePriority(link.inwardIssue.fields?.priority?.name),
        targetSummary: link.inwardIssue.fields?.summary,
      });
    }
    if (link.outwardIssue) {
      const outwardDesc = (link.type?.outward ?? '').toLowerCase();
      const linkType: IssueLink['type'] =
        outwardDesc.includes('blocks') || typeName.includes('block') ? 'blocks' : 'relates_to';
      links.push({
        type: linkType,
        targetKey: link.outwardIssue.key,
        targetStatusCategory: normalizeStatusCategory(
          link.outwardIssue.fields?.status?.statusCategory?.key,
        ),
        targetPriority: normalizePriority(link.outwardIssue.fields?.priority?.name),
        targetSummary: link.outwardIssue.fields?.summary,
      });
    }
  }

  return {
    key: raw.key,
    summary: fields.summary ?? '(No summary)',
    issueType: normalizeIssueType(fields.issuetype?.name),
    statusName: fields.status?.name ?? 'Unknown',
    statusCategory,
    priority: normalizePriority(fields.priority?.name),
    assignee: fields.assignee?.displayName,
    storyPoints: typeof fields.customfield_10016 === 'number' ? fields.customfield_10016 : undefined,
    labels,
    fixVersions: (fields.fixVersions ?? []).map((v) => v.name ?? '').filter(Boolean),
    sprintName: fields.sprint?.name,
    links,
    prStatus: inferPrStatusFromLabels(labels, statusCategory),
    ciStatus: inferCiStatusFromLabels(labels),
    updatedAt: fields.updated ?? new Date().toISOString(),
  };
}

function stripHtmlTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export class ForgeAtlassianProvider implements AtlassianDataProvider {
  async fetchProjectIssues(params: {
    projectKey: string;
    releaseVersion?: string;
    sprintName?: string;
  }): Promise<JiraIssue[]> {
    const clauses = [`project = "${params.projectKey}"`];
    if (params.releaseVersion) {
      clauses.push(`fixVersion = "${params.releaseVersion}"`);
    }
    if (params.sprintName) {
      clauses.push(`sprint = "${params.sprintName}"`);
    }
    const jql = `${clauses.join(' AND ')} ORDER BY priority DESC, updated DESC`;

    const response = await api
      .asApp()
      .requestJira(
        route`/rest/api/3/search/jql?jql=${jql}&maxResults=100&fields=summary,issuetype,status,priority,assignee,labels,fixVersions,issuelinks,updated,customfield_10016`,
        {
          headers: { Accept: 'application/json' },
        },
      );

    if (!response.ok) {
      throw new Error(`Jira search failed (${response.status}): ${await response.text()}`);
    }

    const data = (await response.json()) as { issues?: RawJiraIssue[] };
    return (data.issues ?? []).map(mapRawJiraIssue);
  }

  async fetchIssueByKey(issueKey: string): Promise<JiraIssue | null> {
    const response = await api
      .asApp()
      .requestJira(
        route`/rest/api/3/issue/${issueKey}?fields=summary,issuetype,status,priority,assignee,labels,fixVersions,issuelinks,updated,customfield_10016`,
        {
          headers: { Accept: 'application/json' },
        },
      );

    if (response.status === 404) return null;
    if (!response.ok) {
      throw new Error(`Jira issue fetch failed (${response.status}): ${await response.text()}`);
    }

    const raw = (await response.json()) as RawJiraIssue;
    return mapRawJiraIssue(raw);
  }

  async fetchConfluencePage(pageId: string): Promise<ConfluenceRunbook | null> {
    const response = await api
      .asApp()
      .requestConfluence(route`/wiki/api/v2/pages/${pageId}?body-format=storage`, {
        headers: { Accept: 'application/json' },
      });

    if (response.status === 404) return null;
    if (!response.ok) {
      throw new Error(`Confluence page fetch failed (${response.status}): ${await response.text()}`);
    }

    const data = (await response.json()) as {
      id: string;
      title: string;
      spaceId?: string;
      body?: { storage?: { value?: string } };
      version?: { number?: number; createdAt?: string };
      _links?: { webui?: string };
    };

    return {
      pageId: String(data.id),
      title: data.title,
      spaceKey: data.spaceId ?? 'UNKNOWN',
      url: data._links?.webui,
      bodyText: stripHtmlTags(data.body?.storage?.value ?? ''),
      lastUpdatedAt: data.version?.createdAt ?? new Date().toISOString(),
      version: data.version?.number ?? 1,
    };
  }

  async findLinkedRunbookPage(
    projectKey: string,
    releaseVersion?: string,
  ): Promise<ConfluenceRunbook | null> {
    const queryTerms = [projectKey, 'runbook', releaseVersion].filter(Boolean).join(' ');
    const cql = `type = page AND text ~ "${queryTerms}"`;

    const response = await api
      .asApp()
      .requestConfluence(route`/wiki/rest/api/content/search?cql=${cql}&limit=1`, {
        headers: { Accept: 'application/json' },
      });

    if (!response.ok) return null;
    const data = (await response.json()) as { results?: Array<{ id: string }> };
    const firstId = data.results?.[0]?.id;
    if (!firstId) return null;
    return this.fetchConfluencePage(firstId);
  }

  async createConfluenceDraftPage(params: {
    spaceKey: string;
    title: string;
    storageXhtml: string;
  }): Promise<{ pageId: string; url: string }> {
    const response = await api.asApp().requestConfluence(route`/wiki/rest/api/content`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        type: 'page',
        status: 'draft',
        title: params.title,
        space: { key: params.spaceKey },
        body: {
          storage: {
            value: params.storageXhtml,
            representation: 'storage',
          },
        },
      }),
    });

    if (!response.ok) {
      throw new Error(
        `Confluence draft creation failed (${response.status}): ${await response.text()}`,
      );
    }

    const data = (await response.json()) as {
      id: string;
      _links?: { base?: string; webui?: string };
    };
    const url = `${data._links?.base ?? ''}${data._links?.webui ?? `/wiki/pages/${data.id}`}`;
    return { pageId: data.id, url };
  }

  async addJiraIssueComment(issueKey: string, commentBody: string): Promise<void> {
    const response = await api
      .asApp()
      .requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          body: {
            type: 'doc',
            version: 1,
            content: [
              {
                type: 'paragraph',
                content: [{ type: 'text', text: commentBody }],
              },
            ],
          },
        }),
      });

    if (!response.ok) {
      throw new Error(`Jira comment post failed (${response.status}): ${await response.text()}`);
    }
  }
}

/**
 * Deterministic in-memory provider used by the standalone MCP server `--demo` mode
 * and local development workflows without requiring live Atlassian credentials.
 */
export class DemoAtlassianProvider implements AtlassianDataProvider {
  public readonly commentsAdded: Array<{ issueKey: string; commentBody: string }> = [];
  public readonly draftsCreated: Array<{ spaceKey: string; title: string; pageId: string }> = [];

  private readonly issues: JiraIssue[] = [
    {
      key: 'ENG-101',
      summary: 'Implement zero-downtime checkout ledger migration',
      issueType: 'Story',
      statusName: 'Done',
      statusCategory: 'done',
      priority: 'High',
      assignee: 'Ayu Pratama',
      storyPoints: 5,
      labels: ['payments', 'db-migration', 'pr-merged', 'ci-passed'],
      fixVersions: ['v2.4.0'],
      sprintName: 'ENG-S42',
      links: [],
      prStatus: 'merged',
      ciStatus: 'passed',
      updatedAt: '2026-12-05T10:00:00Z',
    },
    {
      key: 'ENG-102',
      summary: 'Fix race condition in idempotency token cache',
      issueType: 'Bug',
      statusName: 'In Progress',
      statusCategory: 'indeterminate',
      priority: 'Highest',
      assignee: 'Budi Santoso',
      storyPoints: 3,
      labels: ['payments', 'ci-failed', 'pr-open'],
      fixVersions: ['v2.4.0'],
      sprintName: 'ENG-S42',
      links: [
        {
          type: 'is_blocked_by',
          targetKey: 'ENG-103',
          targetStatusCategory: 'indeterminate',
          targetPriority: 'High',
        },
      ],
      prStatus: 'open',
      ciStatus: 'failed',
      updatedAt: '2026-12-06T15:30:00Z',
    },
    {
      key: 'ENG-103',
      summary: 'Upgrade Redis cluster TLS client certificate rotation',
      issueType: 'Task',
      statusName: 'In Progress',
      statusCategory: 'indeterminate',
      priority: 'High',
      assignee: 'Clara Wijaya',
      storyPoints: 2,
      labels: ['security', 'pr-approved', 'ci-passed'],
      fixVersions: ['v2.4.0'],
      sprintName: 'ENG-S42',
      links: [
        {
          type: 'is_blocked_by',
          targetKey: 'PLAT-88',
          targetStatusCategory: 'new',
          targetPriority: 'High',
        },
      ],
      prStatus: 'approved',
      ciStatus: 'passed',
      updatedAt: '2026-12-06T12:00:00Z',
    },
    {
      key: 'ENG-104',
      summary: 'Add OpenTelemetry spans for webhook delivery latency',
      issueType: 'Story',
      statusName: 'Done',
      statusCategory: 'done',
      priority: 'Medium',
      assignee: 'Dian Kusuma',
      storyPoints: 3,
      labels: ['pr-merged', 'ci-passed'],
      fixVersions: ['v2.4.0'],
      sprintName: 'ENG-S42',
      links: [],
      prStatus: 'merged',
      ciStatus: 'passed',
      updatedAt: '2026-12-04T09:00:00Z',
    },
  ];

  private readonly runbooks: Record<string, ConfluenceRunbook> = {
    '99001': {
      pageId: '99001',
      title: 'ENG v2.4.0 Production Deployment Runbook',
      spaceKey: 'ENG',
      url: 'https://example.atlassian.net/wiki/spaces/ENG/pages/99001',
      bodyText:
        'Deployment steps: enable canary feature flag at 5%. Monitor Datadog error rate and p99 latency dashboard. On-call owner: SRE Release Captain via PagerDuty. Note: database migration is backward-compatible.',
      lastUpdatedAt: '2026-11-28T08:00:00Z',
      version: 4,
    },
  };

  async fetchProjectIssues(params: {
    projectKey: string;
    releaseVersion?: string;
    sprintName?: string;
  }): Promise<JiraIssue[]> {
    return this.issues.filter((i) => {
      if (!i.key.startsWith(`${params.projectKey.toUpperCase()}-`)) return false;
      if (params.releaseVersion && !i.fixVersions.includes(params.releaseVersion)) return false;
      if (params.sprintName && i.sprintName !== params.sprintName) return false;
      return true;
    });
  }

  async fetchIssueByKey(issueKey: string): Promise<JiraIssue | null> {
    return this.issues.find((i) => i.key === issueKey) ?? null;
  }

  async fetchConfluencePage(pageId: string): Promise<ConfluenceRunbook | null> {
    return this.runbooks[pageId] ?? null;
  }

  async findLinkedRunbookPage(projectKey: string): Promise<ConfluenceRunbook | null> {
    return Object.values(this.runbooks).find((r) => r.spaceKey === projectKey.toUpperCase()) ?? null;
  }

  async createConfluenceDraftPage(params: {
    spaceKey: string;
    title: string;
    storageXhtml: string;
  }): Promise<{ pageId: string; url: string }> {
    const pageId = String(99500 + this.draftsCreated.length + 1);
    this.draftsCreated.push({ spaceKey: params.spaceKey, title: params.title, pageId });
    return {
      pageId,
      url: `https://example.atlassian.net/wiki/spaces/${params.spaceKey}/pages/${pageId}`,
    };
  }

  async addJiraIssueComment(issueKey: string, commentBody: string): Promise<void> {
    this.commentsAdded.push({ issueKey, commentBody });
  }
}
