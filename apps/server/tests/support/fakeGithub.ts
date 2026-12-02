export interface FakeIssue {
  number: number;
  nodeId: string;
  title: string;
  body: string;
  labels: string[];
  state: "open" | "closed";
  stateReason?: "completed" | "not_planned";
  updatedAt: string;
  isPullRequest?: boolean;
  movedTo?: string;
}

export interface Scripted {
  readonly match: RegExp;
  readonly status: number;
  readonly headers?: Record<string, string>;
  readonly body?: unknown;
  times?: number;
}

export interface FakeRequest {
  readonly method: string;
  readonly path: string;
  readonly ifNoneMatch: string | null;
}

const hash = (text: string): string => {
  let h = 0;
  for (let i = 0; i < text.length; i += 1) h = (Math.imul(31, h) + text.charCodeAt(i)) | 0;
  return `"${(h >>> 0).toString(16)}"`;
};

export class FakeGithub {
  readonly issues = new Map<number, FakeIssue>();
  readonly deleted = new Set<number>();
  readonly requests: FakeRequest[] = [];
  readonly scripted: Scripted[] = [];
  pageSize = 100;
  remaining = 4_000;
  resetEpoch = 2_000_000_000;
  delayMs = 0;
  openIssuesCount: number | null = null;

  constructor(readonly owner: string, readonly repo: string) {}

  add(issue: Partial<FakeIssue> & { number: number }): FakeIssue {
    const full: FakeIssue = {
      nodeId: `I_${this.owner}_${this.repo}_${issue.number}`,
      title: `Issue ${issue.number}`,
      body: "",
      labels: [],
      state: "open",
      updatedAt: "2026-01-01T00:00:00Z",
      ...issue,
    };
    this.issues.set(full.number, full);
    return full;
  }

  update(number: number, patch: Partial<FakeIssue>, updatedAt: string): void {
    const issue = this.issues.get(number);
    if (issue === undefined) throw new Error(`no fake issue ${number}`);
    Object.assign(issue, patch, { updatedAt });
  }

  get listCalls(): FakeRequest[] {
    return this.requests.filter((request) => /\/issues\?/.test(request.path));
  }

  private wire(issue: FakeIssue) {
    const repoPath = issue.movedTo ?? `${this.owner}/${this.repo}`;
    return {
      number: issue.number,
      node_id: issue.nodeId,
      title: issue.title,
      body: issue.body,
      html_url: `https://github.com/${repoPath}/${issue.isPullRequest ? "pull" : "issues"}/${issue.number}`,
      state: issue.state,
      state_reason: issue.stateReason ?? null,
      updated_at: issue.updatedAt,
      labels: issue.labels.map((name) => ({ name })),
      ...(issue.isPullRequest ? { pull_request: { url: "x" } } : {}),
    };
  }

  private headers(extra: Record<string, string> = {}): Headers {
    return new Headers({
      "x-ratelimit-remaining": String(this.remaining),
      "x-ratelimit-reset": String(this.resetEpoch),
      ...extra,
    });
  }

  readonly fetch = async (input: string, init?: RequestInit): Promise<Response> => {
    const url = new URL(input);
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    const path = `${url.pathname}${url.search}`;
    this.requests.push({ method, path, ifNoneMatch: headers.get("If-None-Match") });
    if (this.delayMs > 0) await Bun.sleep(this.delayMs);
    const scripted = this.scripted.find((entry) => entry.match.test(path) && (entry.times ?? 1) > 0);
    if (scripted !== undefined) {
      scripted.times = (scripted.times ?? 1) - 1;
      return Response.json(scripted.body ?? { message: "scripted" }, {
        status: scripted.status,
        headers: this.headers(scripted.headers),
      });
    }
    const base = `/repos/${this.owner}/${this.repo}`;
    if (url.pathname === base) {
      return Response.json({ open_issues_count: this.openIssuesCount }, { headers: this.headers() });
    }
    const single = new RegExp(`^${base}/issues/(\\d+)$`).exec(url.pathname);
    if (single !== null) {
      const number = Number(single[1]);
      const issue = this.issues.get(number);
      if (this.deleted.has(number) || issue === undefined) {
        return Response.json({ message: "Not Found" }, { status: 404, headers: this.headers() });
      }
      return Response.json(this.wire(issue), { headers: this.headers() });
    }
    if (url.pathname !== `${base}/issues`) {
      return Response.json({ message: "Not Found" }, { status: 404, headers: this.headers() });
    }
    const state = url.searchParams.get("state") ?? "open";
    const since = url.searchParams.get("since");
    const sort = url.searchParams.get("sort") ?? "created";
    const direction = url.searchParams.get("direction") ?? "desc";
    const perPage = Math.min(Number(url.searchParams.get("per_page") ?? 30), this.pageSize);
    const page = Number(url.searchParams.get("page") ?? 1);
    let rows = [...this.issues.values()].filter(
      (issue) =>
        !this.deleted.has(issue.number) &&
        (state === "all" || issue.state === state) &&
        (since === null || Date.parse(issue.updatedAt) >= Date.parse(since)),
    );
    rows.sort((a, b) =>
      sort === "updated"
        ? Date.parse(a.updatedAt) - Date.parse(b.updatedAt) || a.number - b.number
        : a.number - b.number,
    );
    if (direction === "desc") rows = rows.reverse();
    const slice = rows.slice((page - 1) * perPage, page * perPage);
    const etag = hash(JSON.stringify(rows.map((issue) => [issue.number, issue.updatedAt])));
    if (page === 1 && headers.get("If-None-Match") === etag) {
      return new Response(null, { status: 304, headers: this.headers({ etag }) });
    }
    const hasNext = page * perPage < rows.length;
    return Response.json(slice.map((issue) => this.wire(issue)), {
      headers: this.headers({
        etag,
        ...(hasNext
          ? { link: `<https://api.github.com${base}/issues?page=${page + 1}>; rel="next"` }
          : {}),
      }),
    });
  };
}
