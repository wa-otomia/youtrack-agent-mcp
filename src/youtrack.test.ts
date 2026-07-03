import { readFile, writeFile, mkdir } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { YouTrackClient, buildFieldCommand } from "./youtrack.js";

vi.mock("node:fs/promises", () => ({
  readFile: vi.fn(),
  writeFile: vi.fn(),
  mkdir: vi.fn(),
}));

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
    },
  });
}

describe("buildFieldCommand", () => {
  it("returns undefined when there is nothing to set", () => {
    expect(buildFieldCommand(undefined, undefined)).toBeUndefined();
    expect(buildFieldCommand(undefined, {})).toBeUndefined();
  });

  it("builds a command for the Type field and custom fields", () => {
    expect(buildFieldCommand("Bug", { Priority: "Critical" })).toBe("Type Bug Priority Critical");
  });

  it("wraps multi-word field names and values in braces", () => {
    expect(buildFieldCommand(undefined, { State: "In Progress" })).toBe("State {In Progress}");
    expect(buildFieldCommand(undefined, { "Fix versions": "2.0" })).toBe("{Fix versions} 2.0");
  });
});

describe("YouTrackClient", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("creates an issue and applies type/fields/parent/dependency commands", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(jsonResponse({
        id: "3-21",
        idReadable: "PRJ-21",
        summary: "Implement feature",
        description: "desc",
        project: { shortName: "PRJ", name: "Project" },
        customFields: [],
        tags: [],
      }))
      .mockResolvedValueOnce(jsonResponse({ id: "cmd-setup" }))
      .mockResolvedValueOnce(jsonResponse({ id: "cmd-parent" }))
      .mockResolvedValueOnce(jsonResponse({ id: "cmd-depend" }));

    const client = new YouTrackClient("https://yt.example.com", "perm:test");
    const result = await client.createIssue({
      projectId: "PRJ",
      summary: "Implement feature",
      description: "desc",
      type: "Feature",
      fields: { Priority: "Major" },
      parentIssueId: "PRJ-3",
      dependencies: ["PRJ-7"],
      tags: ["backend"],
    });

    expect(result).toEqual({
      ok: true,
      issueId: "PRJ-21",
      summary: "Implement feature",
      projectId: "PRJ",
      url: "https://yt.example.com/issue/PRJ-21",
    });

    const createBody = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body ?? "{}"));
    expect(createBody).toEqual({
      summary: "Implement feature",
      description: "desc",
      project: { shortName: "PRJ" },
      tags: [{ name: "backend" }],
    });

    const setup = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body ?? "{}"));
    expect(setup).toEqual({ query: "Type Feature Priority Major", issues: [{ idReadable: "PRJ-21" }] });

    const parent = JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body ?? "{}"));
    expect(parent).toEqual({ query: "subtask of PRJ-3", issues: [{ idReadable: "PRJ-21" }] });

    const depend = JSON.parse(String(fetchMock.mock.calls[3]?.[1]?.body ?? "{}"));
    expect(depend).toEqual({ query: "depends on PRJ-7", issues: [{ idReadable: "PRJ-21" }] });
  });

  it("creates a bare issue without extra commands", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce(jsonResponse({
      id: "3-22",
      idReadable: "PRJ-22",
      summary: "Bare issue",
      project: { shortName: "PRJ" },
      customFields: [],
    }));

    const client = new YouTrackClient("https://yt.example.com", "perm:test");
    await client.createIssue({ projectId: "PRJ", summary: "Bare issue" });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("/api/issues");
  });

  it("returns generic custom fields and available transitions from get_issue", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce(jsonResponse({
      id: "3-2",
      idReadable: "PRJ-2",
      summary: "Task",
      description: "body",
      project: { shortName: "PRJ" },
      reporter: { login: "reporter" },
      resolved: null,
      tags: [{ name: "urgent" }],
      customFields: [
        { name: "Priority", $type: "SingleEnumIssueCustomField", value: { name: "Major" } },
        { name: "Assignee", $type: "SingleUserIssueCustomField", value: { login: "john" } },
        {
          id: "1-1",
          name: "State",
          $type: "StateMachineIssueCustomField",
          value: { name: "Open" },
          possibleEvents: [{ id: "start", presentation: "Start" }],
        },
      ],
    }));

    const client = new YouTrackClient("https://yt.example.com", "perm:test");
    const issue = await client.getIssue("PRJ-2", false, false);

    expect(issue.issueId).toBe("PRJ-2");
    expect(issue.tags).toEqual(["urgent"]);
    expect(issue.fields).toEqual([
      { name: "Priority", type: "SingleEnumIssueCustomField", value: "Major" },
      { name: "Assignee", type: "SingleUserIssueCustomField", value: "john" },
      { name: "State", type: "StateMachineIssueCustomField", value: "Open" },
    ]);
    expect(issue.availableTransitions).toEqual([
      { field: "State", currentValue: "Open", transitions: [{ id: "start", transition: "Start" }] },
    ]);
    expect(issue.url).toBe("https://yt.example.com/issue/PRJ-2");
  });

  it("updates summary and applies field commands", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(jsonResponse({
        id: "3-2",
        idReadable: "PRJ-2",
        summary: "Old",
        description: "body",
        project: { shortName: "PRJ" },
        customFields: [],
      }))
      .mockResolvedValueOnce(jsonResponse({ id: "3-2", idReadable: "PRJ-2" }))
      .mockResolvedValueOnce(jsonResponse({ id: "cmd-1" }));

    const client = new YouTrackClient("https://yt.example.com", "perm:test");
    const result = await client.updateIssue({
      issueId: "PRJ-2",
      summary: "New",
      fields: { Priority: "Critical" },
    });

    expect(result).toEqual({ ok: true, issueId: "PRJ-2", url: "https://yt.example.com/issue/PRJ-2" });
    const updateBody = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body ?? "{}"));
    expect(updateBody).toEqual({ summary: "New" });
    const commandBody = JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body ?? "{}"));
    expect(commandBody).toEqual({ query: "Priority Critical", issues: [{ idReadable: "PRJ-2" }] });
  });

  it("applies a raw command with an optional comment", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ id: "3-2", idReadable: "PRJ-2", summary: "Task", customFields: [] }))
      .mockResolvedValueOnce(jsonResponse({ id: "cmd-1" }));

    const client = new YouTrackClient("https://yt.example.com", "perm:test");
    const result = await client.applyCommand("PRJ-2", "State Fixed", "done here");

    expect(result).toEqual({ ok: true, issueId: "PRJ-2", command: "State Fixed" });
    const body = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body ?? "{}"));
    expect(body).toEqual({ query: "State Fixed", comment: "done here", issues: [{ id: "3-2" }] });
  });

  it("returns state-machine transitions from YouTrack possibleEvents", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce(jsonResponse({
      id: "3-50",
      idReadable: "PRJ-50",
      customFields: [
        {
          id: "1-1",
          name: "State",
          $type: "StateMachineIssueCustomField",
          value: { name: "Open" },
          possibleEvents: [
            { id: "start", presentation: "Start Progress" },
            { id: "fixed", presentation: "Fix" },
          ],
        },
        { id: "1-2", name: "Priority", $type: "SingleEnumIssueCustomField", value: { name: "Major" } },
      ],
    }));

    const client = new YouTrackClient("https://yt.example.com", "perm:test");
    const result = await client.getAvailableTransitions("PRJ-50");

    expect(result).toEqual({
      issueId: "PRJ-50",
      fields: [
        {
          field: "State",
          currentValue: "Open",
          transitions: [
            { id: "start", transition: "Start Progress" },
            { id: "fixed", transition: "Fix" },
          ],
        },
      ],
    });
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("/api/issues/PRJ-50");
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("possibleEvents");
  });

  it("applies a transition through the custom field event endpoint", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(jsonResponse({
        id: "3-50",
        idReadable: "PRJ-50",
        customFields: [
          {
            id: "1-1",
            name: "State",
            $type: "StateMachineIssueCustomField",
            value: { name: "Open" },
            possibleEvents: [{ id: "fixed", presentation: "Fix" }],
          },
        ],
      }))
      .mockResolvedValueOnce(jsonResponse({ id: "7-1", text: "handoff" }))
      .mockResolvedValueOnce(jsonResponse({ id: "1-1", name: "State", value: { name: "Fixed" } }))
      .mockResolvedValueOnce(jsonResponse({
        id: "3-50",
        idReadable: "PRJ-50",
        customFields: [
          {
            id: "1-1",
            name: "State",
            $type: "StateMachineIssueCustomField",
            value: { name: "Fixed" },
            possibleEvents: [],
          },
        ],
      }));

    const client = new YouTrackClient("https://yt.example.com", "perm:test");
    const result = await client.transitionIssue("PRJ-50", "Fix", undefined, "moving to fixed");

    expect(result).toEqual({
      issueId: "PRJ-50",
      field: "State",
      fromValue: "Open",
      toValue: "Fixed",
      transition: "Fix",
    });

    expect(String(fetchMock.mock.calls[1]?.[0])).toContain("/api/issues/3-50/comments");
    expect(String(fetchMock.mock.calls[2]?.[0])).toContain("/api/issues/3-50/customFields/1-1");
    const [, init] = fetchMock.mock.calls[2] ?? [];
    expect(init?.method).toBe("POST");
    const body = JSON.parse(String(init?.body ?? "{}"));
    expect(body).toEqual({
      $type: "StateMachineIssueCustomField",
      id: "1-1",
      event: { $type: "Event", id: "fixed" },
    });
  });

  it("requires an explicit field when an issue has multiple state-machine fields", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce(jsonResponse({
      id: "3-50",
      idReadable: "PRJ-50",
      customFields: [
        { id: "1-1", name: "State", $type: "StateMachineIssueCustomField", value: { name: "Open" }, possibleEvents: [] },
        { id: "1-2", name: "Stage", $type: "StateMachineIssueCustomField", value: { name: "Dev" }, possibleEvents: [] },
      ],
    }));

    const client = new YouTrackClient("https://yt.example.com", "perm:test");
    await expect(client.transitionIssue("PRJ-50", "Fix")).rejects.toThrow("multiple state-machine fields");
  });

  it("filters article search results by query, space and tags", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce(jsonResponse([
      {
        id: "article-1",
        idReadable: "KB-A-1",
        summary: "Webhook retry playbook",
        content: "Use dedupe key for duplicate webhook events.",
        updated: 1773984300000,
        project: { shortName: "KB" },
        tags: [{ name: "runbook" }, { name: "webhook" }],
      },
      {
        id: "article-2",
        idReadable: "OPS-A-1",
        summary: "Database cleanup",
        content: "Unrelated maintenance note.",
        updated: 1773984300001,
        project: { shortName: "OPS" },
        tags: [{ name: "ops" }],
      },
    ]));

    const client = new YouTrackClient("https://yt.example.com", "perm:test");
    const result = await client.searchArticles("dedupe", 5, 0, "KB", ["runbook"]);

    expect(result).toEqual([
      {
        articleId: "article-1",
        idReadable: "KB-A-1",
        title: "Webhook retry playbook",
        space: "KB",
        snippet: expect.stringContaining("dedupe key"),
        updatedAt: 1773984300000,
      },
    ]);
  });

  it("adds a comment reaction through the reactions endpoint", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ id: "3-17", idReadable: "PRJ-17", summary: "Task", customFields: [] }))
      .mockResolvedValueOnce(jsonResponse({ id: "334-1", reaction: "thumbs-up", author: { login: "bot" } }));

    const client = new YouTrackClient("https://yt.example.com", "perm:test");
    const result = await client.setCommentReaction("PRJ-17", "4-17", "thumbs-up", "add");

    expect(result).toEqual({ id: "334-1", reaction: "thumbs-up", author: { login: "bot" } });
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain("/api/issues/3-17/comments/4-17/reactions");
  });

  it("rejects comment reaction removal explicitly", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce(jsonResponse({ id: "3-17", idReadable: "PRJ-17", summary: "Task", customFields: [] }));

    const client = new YouTrackClient("https://yt.example.com", "perm:test");
    await expect(client.setCommentReaction("PRJ-17", "4-17", "thumbs-up", "remove")).rejects.toThrow("not supported");
  });

  it("resolves issues by readable id for get_issue and add_comment", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ id: "3-2", idReadable: "PRJ-2", summary: "Task", customFields: [] }))
      .mockResolvedValueOnce(jsonResponse({ id: "3-2", idReadable: "PRJ-2", summary: "Task", customFields: [] }))
      .mockResolvedValueOnce(jsonResponse({ id: "7-2", text: "hello" }));

    const client = new YouTrackClient("https://yt.example.com", "perm:test");

    const issue = await client.getIssue("PRJ-2", false, false);
    const comment = await client.addComment("PRJ-2", "hello");

    expect(issue.issueId).toBe("PRJ-2");
    expect(comment).toEqual({ ok: true, commentId: "7-2" });
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("/api/issues/PRJ-2");
    expect(String(fetchMock.mock.calls[2]?.[0])).toContain("/api/issues/3-2/comments");
  });

  it("mentions logins at the top of a comment", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ id: "3-2", idReadable: "PRJ-2", summary: "Task", customFields: [] }))
      .mockResolvedValueOnce(jsonResponse({ id: "7-3" }));

    const client = new YouTrackClient("https://yt.example.com", "perm:test");
    await client.addComment("PRJ-2", "please review", ["alice", "bob"]);

    const body = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body ?? "{}"));
    expect(body.text).toBe("@alice @bob\n\nplease review");
  });

  it("searches issues and returns a compact field map", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce(jsonResponse([
      {
        id: "3-2",
        idReadable: "PRJ-2",
        summary: "Login bug",
        description: "cannot login",
        project: { shortName: "PRJ" },
        resolved: null,
        updated: 1773984300000,
        customFields: [
          { name: "Priority", $type: "SingleEnumIssueCustomField", value: { name: "Critical" } },
          { name: "Assignee", $type: "SingleUserIssueCustomField", value: { login: "john" } },
        ],
      },
    ]));

    const client = new YouTrackClient("https://yt.example.com", "perm:test");
    const result = await client.searchIssues({ query: "login", projectId: "PRJ" });

    expect(result).toEqual([
      {
        issueId: "PRJ-2",
        summary: "Login bug",
        projectId: "PRJ",
        fields: { Priority: "Critical", Assignee: "john" },
        resolved: false,
        updatedAt: 1773984300000,
        snippet: expect.stringContaining("login"),
        url: "https://yt.example.com/issue/PRJ-2",
        comments: undefined,
        links: undefined,
      },
    ]);
    const requestedUrl = String(fetchMock.mock.calls[0]?.[0]);
    expect(requestedUrl).toContain("project%3A+PRJ");
  });

  it("lists attachments for an issue", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ id: "3-10", idReadable: "PRJ-10", summary: "Task", customFields: [] }))
      .mockResolvedValueOnce(jsonResponse([
        { id: "att-1", name: "screenshot.png", size: 1024, mimeType: "image/png", created: 1773984300000, url: "/api/files/att-1" },
      ]));

    const client = new YouTrackClient("https://yt.example.com", "perm:test");
    const result = await client.listAttachments("PRJ-10");

    expect(result).toEqual([
      { id: "att-1", name: "screenshot.png", size: 1024, mimeType: "image/png", created: 1773984300000, url: "/api/files/att-1" },
    ]);
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain("/api/issues/3-10/attachments");
  });

  it("uploads a file attachment via multipart/form-data", async () => {
    const fetchMock = vi.mocked(fetch);
    vi.mocked(readFile).mockResolvedValueOnce(Buffer.from("file content"));
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ id: "3-10", idReadable: "PRJ-10", summary: "Task", customFields: [] }))
      .mockResolvedValueOnce(jsonResponse({ id: "att-new", name: "report.pdf", size: 12, mimeType: "application/pdf" }));

    const client = new YouTrackClient("https://yt.example.com", "perm:test");
    const result = await client.uploadAttachment("PRJ-10", "/tmp/report.pdf");

    expect(result).toEqual({
      ok: true,
      issueId: "PRJ-10",
      id: "att-new",
      name: "report.pdf",
      size: 12,
      mimeType: "application/pdf",
    });
    const [, init] = fetchMock.mock.calls[1] ?? [];
    expect(init?.method).toBe("POST");
    expect(init?.body).toBeInstanceOf(FormData);
  });

  it("downloads and saves an attachment when savePath is provided", async () => {
    const fetchMock = vi.mocked(fetch);
    vi.mocked(mkdir).mockResolvedValueOnce(undefined);
    vi.mocked(writeFile).mockResolvedValueOnce(undefined);
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ id: "3-10", idReadable: "PRJ-10", summary: "Task", customFields: [] }))
      .mockResolvedValueOnce(jsonResponse({ id: "att-1", name: "screenshot.png", size: 1024, mimeType: "image/png", url: "/api/files/att-1" }))
      .mockResolvedValueOnce(new Response(Buffer.from("binary data"), { status: 200, headers: { "Content-Type": "image/png" } }));

    const client = new YouTrackClient("https://yt.example.com", "perm:test");
    const result = await client.downloadAttachment("PRJ-10", "att-1", "/tmp/downloads/screenshot.png");

    expect(result).toEqual({
      savedPath: "/tmp/downloads/screenshot.png",
      name: "screenshot.png",
      size: 1024,
      mimeType: "image/png",
      url: "/api/files/att-1",
    });
    expect(mkdir).toHaveBeenCalledWith("/tmp/downloads", { recursive: true });
    expect(writeFile).toHaveBeenCalledWith("/tmp/downloads/screenshot.png", expect.any(Buffer));
  });

  it("creates a knowledge base article via POST /api/articles", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce(jsonResponse({
      id: "226-15",
      idReadable: "PRJ-A-8",
      summary: "Release runbook",
      content: "Deploy steps.",
      project: { shortName: "PRJ", name: "Project" },
      tags: [{ name: "runbook" }],
    }));

    const client = new YouTrackClient("https://yt.example.com", "perm:test");
    const result = await client.createArticle({
      projectId: "PRJ",
      summary: "Release runbook",
      content: "Deploy steps.",
      tags: ["runbook"],
    });

    expect(result).toEqual({
      ok: true,
      articleId: "226-15",
      idReadable: "PRJ-A-8",
      title: "Release runbook",
      space: "PRJ",
    });
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body ?? "{}"));
    expect(body).toEqual({
      summary: "Release runbook",
      content: "Deploy steps.",
      project: { shortName: "PRJ" },
      tags: [{ name: "runbook" }],
    });
  });

  it("lists accessible projects and filters out archived ones by default", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce(jsonResponse([
      { id: "0-0", name: "Project", shortName: "PRJ", archived: false, leader: { login: "lead", fullName: "Lead" } },
      { id: "0-1", name: "Legacy", shortName: "LG", archived: true, leader: { login: "old" } },
    ]));

    const client = new YouTrackClient("https://yt.example.com", "perm:test");
    const result = await client.listProjects();

    expect(result).toEqual([
      { projectId: "PRJ", name: "Project", id: "0-0", archived: false, leader: "lead" },
    ]);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("/api/admin/projects");
  });

  it("returns the current user identity and group memberships", async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce(jsonResponse({
      id: "1-7",
      login: "bot",
      fullName: "Bot",
      email: "bot@example.com",
      ringId: "ring-1",
      guest: false,
      banned: false,
      online: true,
      groups: [{ id: "g-1", name: "Developers" }],
    }));

    const client = new YouTrackClient("https://yt.example.com", "perm:test");
    const result = await client.getMe();

    expect(result).toEqual({
      id: "1-7",
      login: "bot",
      fullName: "Bot",
      email: "bot@example.com",
      ringId: "ring-1",
      guest: false,
      banned: false,
      online: true,
      groups: [{ id: "g-1", name: "Developers" }],
    });
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("/api/users/me");
  });
});
