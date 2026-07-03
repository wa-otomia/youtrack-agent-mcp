import { readFile, writeFile, mkdir } from "node:fs/promises";
import { basename, dirname } from "node:path";
import { URLSearchParams } from "node:url";

type QueryValue = string | number | boolean | undefined;

interface RequestOptions {
  query?: Record<string, QueryValue>;
  body?: unknown;
}

interface FieldValue {
  id?: string;
  name?: string;
  login?: string;
  fullName?: string;
  text?: string;
  presentation?: string;
  minutes?: number;
}

interface PossibleEvent {
  id?: string;
  presentation?: string;
}

interface CustomField {
  id?: string;
  name?: string;
  $type?: string;
  value?: FieldValue | FieldValue[] | null;
  possibleEvents?: PossibleEvent[];
}

interface Comment {
  id: string;
  text?: string;
  created?: number;
  updated?: number;
  author?: {
    login?: string;
    fullName?: string;
  };
}

interface LinkIssue {
  id?: string;
  idReadable?: string;
  summary?: string;
}

interface IssueLink {
  linkType?: {
    name?: string;
    sourceToTarget?: string;
    targetToSource?: string;
  };
  direction?: string;
  issues?: LinkIssue[];
}

interface IssueRecord {
  id: string;
  idReadable: string;
  summary?: string;
  description?: string;
  created?: number;
  updated?: number;
  resolved?: number | null;
  project?: { shortName?: string; name?: string };
  reporter?: { login?: string; fullName?: string };
  customFields?: CustomField[];
  comments?: Comment[];
  links?: IssueLink[];
  tags?: Array<{ name?: string }>;
}

interface CreateIssueArgs {
  projectId: string;
  summary: string;
  description?: string | undefined;
  type?: string | undefined;
  fields?: Record<string, string | number | boolean> | undefined;
  parentIssueId?: string | undefined;
  dependencies?: string[] | undefined;
  tags?: string[] | undefined;
  command?: string | undefined;
}

interface UpdateIssueArgs {
  issueId: string;
  summary?: string | undefined;
  description?: string | undefined;
  appendDescription?: string | undefined;
  fields?: Record<string, string | number | boolean> | undefined;
  tags?: string[] | undefined;
  command?: string | undefined;
  appendComment?: string | undefined;
}

interface SearchIssuesArgs {
  query: string;
  projectId?: string | undefined;
  assignee?: string | undefined;
  updatedAfter?: string | undefined;
  updatedBefore?: string | undefined;
  resolvedOnly?: boolean | undefined;
  includeComments?: boolean | undefined;
  includeLinks?: boolean | undefined;
  top?: number | undefined;
  skip?: number | undefined;
}

interface AttachmentRecord {
  id: string;
  name?: string;
  size?: number;
  mimeType?: string;
  created?: number;
  url?: string;
}

interface ArticleRecord {
  id: string;
  idReadable?: string;
  summary?: string;
  content?: string;
  updated?: number;
  project?: { shortName?: string; name?: string };
  tags?: Array<{ name?: string }>;
}

interface CreateArticleArgs {
  projectId: string;
  summary: string;
  content?: string | undefined;
  parentArticleId?: string | undefined;
  tags?: string[] | undefined;
}

interface ProjectRecord {
  id: string;
  name?: string;
  shortName?: string;
  archived?: boolean;
  leader?: { login?: string; fullName?: string };
}

interface ListProjectsArgs {
  query?: string | undefined;
  includeArchived?: boolean | undefined;
  top?: number | undefined;
  skip?: number | undefined;
}

interface MeRecord {
  id: string;
  login?: string;
  fullName?: string;
  email?: string;
  ringId?: string;
  guest?: boolean;
  banned?: boolean;
  online?: boolean;
  groups?: Array<{ id?: string; name?: string }>;
}

const ATTACHMENT_FIELDS = [
  "id",
  "name",
  "size",
  "mimeType",
  "created",
  "url",
].join(",");

const CUSTOM_FIELDS = "customFields(id,name,$type,value(id,name,login,fullName,text,presentation,minutes),possibleEvents(id,presentation))";

const ISSUE_FIELDS_MINIMAL = [
  "id",
  "idReadable",
  "summary",
  "description",
  "created",
  "updated",
  "resolved",
  "project(shortName,name)",
  "reporter(login,fullName)",
  CUSTOM_FIELDS,
  "tags(name)",
].join(",");

const ISSUE_FIELDS_FULL = [
  ISSUE_FIELDS_MINIMAL,
  "comments(id,text,created,updated,author(login,fullName))",
  "links(direction,linkType(name,sourceToTarget,targetToSource),issues(id,idReadable,summary))",
].join(",");

const STATE_MACHINE_FIELDS = [
  "id",
  "idReadable",
  "customFields(id,name,$type,value(name,login,fullName),possibleEvents(id,presentation))",
].join(",");

const ARTICLE_FIELDS = [
  "id",
  "idReadable",
  "summary",
  "content",
  "updated",
  "project(shortName,name)",
  "tags(name)",
].join(",");

const PROJECT_FIELDS = [
  "id",
  "name",
  "shortName",
  "archived",
  "leader(login,fullName)",
].join(",");

const ME_FIELDS = [
  "id",
  "login",
  "fullName",
  "email",
  "ringId",
  "guest",
  "banned",
  "online",
  "groups(id,name)",
].join(",");

export class YouTrackClient {
  private readonly baseUrl: string;
  private readonly token: string;

  constructor(baseUrl = process.env.YOUTRACK_URL, token = process.env.YOUTRACK_TOKEN) {
    if (!baseUrl) {
      throw new Error("Missing YOUTRACK_URL");
    }
    if (!token) {
      throw new Error("Missing YOUTRACK_TOKEN");
    }
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.token = token;
  }

  async createIssue(args: CreateIssueArgs) {
    const body = compact({
      summary: args.summary,
      description: args.description,
      project: { shortName: args.projectId },
      tags: args.tags?.map((tag) => ({ name: tag })),
    });

    const created = await this.request<IssueRecord>("POST", "/api/issues", {
      query: { fields: ISSUE_FIELDS_MINIMAL },
      body,
    });

    const setup = joinCommands(buildFieldCommand(args.type, args.fields), args.command);
    if (setup) {
      await this.applyCommandToIssue(created.idReadable, setup);
    }
    if (args.parentIssueId) {
      await this.applyCommandToIssue(created.idReadable, `subtask of ${args.parentIssueId}`);
    }
    for (const dependency of args.dependencies ?? []) {
      await this.applyCommandToIssue(created.idReadable, `depends on ${dependency}`);
    }

    return {
      ok: true as const,
      issueId: created.idReadable,
      summary: created.summary ?? args.summary,
      projectId: created.project?.shortName ?? args.projectId,
      url: this.issueUrl(created.idReadable),
    };
  }

  async getIssue(issueId: string, includeComments = true, includeLinks = true) {
    const issue = await this.resolveIssue(issueId, includeComments, includeLinks);
    return this.normalizeIssue(issue, includeComments, includeLinks);
  }

  async updateIssue(args: UpdateIssueArgs) {
    const issue = await this.resolveIssue(args.issueId, false, false);
    const current = this.normalizeIssue(issue, false, false);
    const description = appendMarkdown(current.description ?? "", args.description, args.appendDescription);
    const body = compact({
      summary: args.summary,
      description: sameString(description, current.description) ? undefined : description,
      tags: args.tags?.map((tag) => ({ name: tag })),
    });

    if (isMeaningfulBody(body)) {
      await this.request<IssueRecord>("POST", `/api/issues/${issue.id}`, {
        query: { fields: "id,idReadable" },
        body,
      });
    }

    const setup = joinCommands(buildFieldCommand(undefined, args.fields), args.command);
    if (setup) {
      await this.applyCommandToIssue(issue.idReadable, setup);
    }
    if (args.appendComment) {
      await this.addCommentByDbId(issue.id, args.appendComment);
    }
    return { ok: true as const, issueId: issue.idReadable, url: this.issueUrl(issue.idReadable) };
  }

  async applyCommand(issueId: string, command: string, comment?: string) {
    const issue = await this.resolveIssue(issueId, false, false);
    await this.request("POST", "/api/commands", {
      query: { fields: "id" },
      body: compact({
        query: command,
        comment,
        issues: [{ id: issue.id }],
      }),
    });
    return { ok: true as const, issueId: issue.idReadable, command };
  }

  async getAvailableTransitions(issueId: string, field?: string) {
    const issue = await this.fetchIssueWithEvents(issueId);
    const fields = stateMachineFields(issue.customFields, field);
    if (field && fields.length === 0) {
      throw new Error(`No state-machine field named ${field} on ${issue.idReadable}`);
    }
    return {
      issueId: issue.idReadable,
      fields: fields.map((stateField) => ({
        field: stateField.name ?? "",
        currentValue: firstFieldValue(stateField.value)?.name ?? null,
        transitions: (stateField.possibleEvents ?? []).map((event) => ({
          id: event.id ?? "",
          transition: event.presentation ?? "",
        })),
      })),
    };
  }

  async transitionIssue(issueId: string, transition: string, field?: string, handoffMessage?: string, expectedValue?: string) {
    const issue = await this.fetchIssueWithEvents(issueId);
    const candidates = stateMachineFields(issue.customFields, field);
    if (candidates.length === 0) {
      throw new Error(field
        ? `No state-machine field named ${field} on ${issue.idReadable}`
        : `Issue ${issue.idReadable} has no state-machine field to transition`);
    }
    if (candidates.length > 1) {
      const names = candidates.map((stateField) => stateField.name).join(", ");
      throw new Error(`Issue ${issue.idReadable} has multiple state-machine fields (${names}); specify which one with "field"`);
    }
    const target = candidates[0]!;
    const currentValue = firstFieldValue(target.value)?.name ?? null;
    if (expectedValue && currentValue !== expectedValue) {
      throw new Error(`Expected ${target.name} to be ${expectedValue} but found ${currentValue ?? "unknown"}`);
    }
    const event = (target.possibleEvents ?? []).find((item) => item.presentation === transition || item.id === transition);
    if (!event) {
      const options = (target.possibleEvents ?? []).map((item) => item.presentation).filter(Boolean).join(", ") || "none";
      throw new Error(`Transition ${transition} is not available on ${target.name} (current value ${currentValue ?? "unknown"}). Available: ${options}`);
    }
    if (handoffMessage) {
      await this.addCommentByDbId(issue.id, handoffMessage);
    }
    await this.request("POST", `/api/issues/${issue.id}/customFields/${encodeURIComponent(target.id ?? "")}`, {
      query: { fields: "id,name,value(name)" },
      body: {
        $type: "StateMachineIssueCustomField",
        id: target.id,
        event: { $type: "Event", id: event.id },
      },
    });
    const after = await this.fetchIssueWithEvents(issue.idReadable);
    const afterField = stateMachineFields(after.customFields, target.name)[0];
    return {
      issueId: after.idReadable,
      field: target.name ?? "",
      fromValue: currentValue,
      toValue: afterField ? firstFieldValue(afterField.value)?.name ?? null : null,
      transition: event.presentation ?? transition,
    };
  }

  async addComment(issueId: string, text: string, mentions?: string[]) {
    const issue = await this.resolveIssue(issueId, false, false);
    return this.addCommentByDbId(issue.id, text, mentions);
  }

  private async addCommentByDbId(issueDbId: string, text: string, mentions?: string[]) {
    const bodyText = mentionify(text, mentions);
    const comment = await this.request<Comment>("POST", `/api/issues/${issueDbId}/comments`, {
      query: { fields: "id" },
      body: { text: bodyText },
    });
    return { ok: true as const, commentId: comment.id };
  }

  async setCommentReaction(issueId: string, commentId: string, reaction: string, action: "add" | "remove") {
    const issue = await this.resolveIssue(issueId, false, false);
    if (action === "remove") {
      throw new Error("YouTrack comment reaction removal is not supported by this MCP because the current public API docs only expose GET and POST for comment reactions");
    }
    return this.request("POST", `/api/issues/${issue.id}/comments/${encodeURIComponent(commentId)}/reactions`, {
      query: { fields: "id,author(login),reaction" },
      body: { reaction },
    });
  }

  async searchIssues(args: SearchIssuesArgs) {
    const query = buildIssueSearchQuery(args);
    const fields = [
      ISSUE_FIELDS_MINIMAL,
      args.includeComments ? "comments(id,text,created,updated,author(login,fullName))" : "",
      args.includeLinks ? "links(direction,linkType(name,sourceToTarget,targetToSource),issues(id,idReadable,summary))" : "",
    ].filter(Boolean).join(",");
    const issues = await this.request<IssueRecord[]>("GET", "/api/issues", {
      query: {
        query,
        fields,
        $top: args.top ?? 10,
        $skip: args.skip ?? 0,
      },
    });
    return issues.map((issue) => ({
      issueId: issue.idReadable,
      summary: issue.summary ?? "",
      projectId: issue.project?.shortName ?? "",
      fields: fieldMap(issue.customFields),
      resolved: (issue.resolved ?? null) !== null,
      updatedAt: issue.updated ?? null,
      snippet: excerpt(issue.description ?? "", args.query.toLowerCase()),
      url: this.issueUrl(issue.idReadable),
      comments: args.includeComments ? issue.comments ?? [] : undefined,
      links: args.includeLinks ? issue.links ?? [] : undefined,
    }));
  }

  async searchArticles(query: string, top = 10, skip = 0, space?: string, tags?: string[]) {
    // The Articles API does not expose a dedicated search endpoint, so we fetch a page
    // and apply lightweight text filtering client-side.
    const articles = await this.request<Array<Record<string, unknown>>>("GET", "/api/articles", {
      query: {
        fields: ARTICLE_FIELDS,
        $top: Math.min(Math.max(top + skip, 25), 100),
        $skip: 0,
      },
    });
    const lowered = query.toLowerCase();
    const filtered = articles.filter((article) => {
      const articleText = `${article["summary"] ?? ""}\n${article["content"] ?? ""}`.toLowerCase();
      const articleSpace = String((article["project"] as { shortName?: string } | undefined)?.shortName ?? "");
      const articleTags = ((article["tags"] as Array<{ name?: string }> | undefined) ?? []).map((tag) => tag.name ?? "");
      if (space && articleSpace !== space) {
        return false;
      }
      if (tags && tags.length > 0 && !tags.every((tag) => articleTags.includes(tag))) {
        return false;
      }
      return articleText.includes(lowered);
    });
    return filtered.slice(skip, skip + top).map((article) => ({
      articleId: String(article["id"] ?? ""),
      idReadable: String(article["idReadable"] ?? ""),
      title: String(article["summary"] ?? ""),
      space: String((article["project"] as { shortName?: string } | undefined)?.shortName ?? ""),
      snippet: excerpt(String(article["content"] ?? ""), lowered),
      updatedAt: article["updated"] ?? null,
    }));
  }

  async getArticle(articleId: string) {
    return this.request<Record<string, unknown>>("GET", `/api/articles/${encodeURIComponent(articleId)}`, {
      query: { fields: ARTICLE_FIELDS },
    });
  }

  async createArticle(args: CreateArticleArgs) {
    const body = compact({
      summary: args.summary,
      content: args.content,
      project: { shortName: args.projectId },
      parentArticle: args.parentArticleId ? { id: args.parentArticleId } : undefined,
      tags: args.tags?.map((tag) => ({ name: tag })),
    });
    const created = await this.request<ArticleRecord>("POST", "/api/articles", {
      query: { fields: ARTICLE_FIELDS },
      body,
    });
    return {
      ok: true as const,
      articleId: created.id,
      idReadable: created.idReadable ?? "",
      title: created.summary ?? "",
      space: created.project?.shortName ?? "",
    };
  }

  async listAttachments(issueId: string) {
    const issue = await this.resolveIssue(issueId, false, false);
    const attachments = await this.request<AttachmentRecord[]>("GET", `/api/issues/${issue.id}/attachments`, {
      query: { fields: ATTACHMENT_FIELDS },
    });
    return attachments.map((a) => ({
      id: a.id,
      name: a.name ?? "",
      size: a.size ?? 0,
      mimeType: a.mimeType ?? "",
      created: a.created ?? null,
      url: a.url ?? "",
    }));
  }

  async uploadAttachment(issueId: string, filePath: string, fileName?: string) {
    const issue = await this.resolveIssue(issueId, false, false);
    const fileBuffer = await readFile(filePath);
    const resolvedName = fileName ?? basename(filePath);
    const blob = new Blob([fileBuffer]);
    const formData = new FormData();
    formData.append("upload", blob, resolvedName);

    const url = `${this.baseUrl}/api/issues/${issue.id}/attachments?fields=${encodeURIComponent(ATTACHMENT_FIELDS)}`;
    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
      },
      body: formData,
    });
    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`YouTrack API POST /api/issues/${issue.id}/attachments failed: ${response.status} ${response.statusText} - ${errorText}`);
    }
    if (response.status === 204) {
      return { ok: true as const, issueId: issue.idReadable, fileName: resolvedName };
    }
    const result = await response.json() as AttachmentRecord | AttachmentRecord[];
    const attachment = Array.isArray(result) ? result[0] : result;
    return {
      ok: true as const,
      issueId: issue.idReadable,
      id: attachment?.id ?? "",
      name: attachment?.name ?? resolvedName,
      size: attachment?.size ?? 0,
      mimeType: attachment?.mimeType ?? "",
    };
  }

  async downloadAttachment(issueId: string, attachmentId: string, savePath?: string) {
    const issue = await this.resolveIssue(issueId, false, false);
    const attachment = await this.request<AttachmentRecord>("GET", `/api/issues/${issue.id}/attachments/${encodeURIComponent(attachmentId)}`, {
      query: { fields: ATTACHMENT_FIELDS },
    });
    const meta = {
      name: attachment.name ?? "",
      size: attachment.size ?? 0,
      mimeType: attachment.mimeType ?? "",
      url: attachment.url ?? "",
    };
    if (!savePath) {
      return { ...meta };
    }
    const downloadUrl = meta.url.startsWith("http") ? meta.url : `${this.baseUrl}${meta.url}`;
    const response = await fetch(downloadUrl, {
      headers: {
        Authorization: `Bearer ${this.token}`,
      },
    });
    if (!response.ok) {
      throw new Error(`Failed to download attachment: ${response.status} ${response.statusText}`);
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    await mkdir(dirname(savePath), { recursive: true });
    await writeFile(savePath, buffer);
    return { savedPath: savePath, ...meta };
  }

  async listProjects(args: ListProjectsArgs = {}) {
    const projects = await this.request<ProjectRecord[]>("GET", "/api/admin/projects", {
      query: {
        fields: PROJECT_FIELDS,
        query: args.query,
        $top: args.top ?? 50,
        $skip: args.skip ?? 0,
      },
    });
    const visible = args.includeArchived ? projects : projects.filter((project) => !project.archived);
    return visible.map((project) => ({
      projectId: project.shortName ?? "",
      name: project.name ?? "",
      id: project.id,
      archived: project.archived ?? false,
      leader: project.leader?.login ?? project.leader?.fullName ?? "",
    }));
  }

  async getMe() {
    const me = await this.request<MeRecord>("GET", "/api/users/me", {
      query: { fields: ME_FIELDS },
    });
    return {
      id: me.id,
      login: me.login ?? "",
      fullName: me.fullName ?? "",
      email: me.email ?? "",
      ringId: me.ringId ?? "",
      guest: me.guest ?? false,
      banned: me.banned ?? false,
      online: me.online ?? false,
      groups: (me.groups ?? []).map((group) => ({ id: group.id ?? "", name: group.name ?? "" })),
    };
  }

  private issueUrl(idReadable: string): string {
    return `${this.baseUrl}/issue/${idReadable}`;
  }

  private async fetchIssueWithEvents(issueId: string): Promise<IssueRecord> {
    try {
      return await this.request<IssueRecord>("GET", `/api/issues/${encodeURIComponent(issueId)}`, {
        query: { fields: STATE_MACHINE_FIELDS },
      });
    } catch (error) {
      if (error instanceof Error && error.message.includes("404")) {
        throw new Error(`Issue not found: ${issueId}`);
      }
      throw error;
    }
  }

  private async resolveIssue(issueId: string, includeComments: boolean, includeLinks: boolean) {
    const fields = includeComments || includeLinks ? ISSUE_FIELDS_FULL : ISSUE_FIELDS_MINIMAL;
    try {
      return await this.request<IssueRecord>("GET", `/api/issues/${encodeURIComponent(issueId)}`, {
        query: { fields },
      });
    } catch (error) {
      if (error instanceof Error && error.message.includes("404")) {
        throw new Error(`Issue not found: ${issueId}`);
      }
      throw error;
    }
  }

  private normalizeIssue(issue: IssueRecord, includeComments: boolean, includeLinks: boolean) {
    return {
      issueId: issue.idReadable,
      issueDbId: issue.id,
      summary: issue.summary ?? "",
      description: issue.description ?? "",
      projectId: issue.project?.shortName ?? "",
      reporter: issue.reporter?.login ?? issue.reporter?.fullName ?? "",
      resolved: (issue.resolved ?? null) !== null,
      tags: (issue.tags ?? []).map((tag) => tag.name ?? "").filter(Boolean),
      fields: (issue.customFields ?? []).map((field) => ({
        name: field.name ?? "",
        type: field.$type ?? "",
        value: presentFieldValue(field.value),
      })),
      availableTransitions: (issue.customFields ?? [])
        .filter((field) => field.$type === "StateMachineIssueCustomField")
        .map((field) => ({
          field: field.name ?? "",
          currentValue: firstFieldValue(field.value)?.name ?? null,
          transitions: (field.possibleEvents ?? []).map((event) => ({
            id: event.id ?? "",
            transition: event.presentation ?? "",
          })),
        })),
      createdAt: issue.created ?? null,
      updatedAt: issue.updated ?? null,
      url: this.issueUrl(issue.idReadable),
      comments: includeComments ? issue.comments ?? [] : undefined,
      links: includeLinks ? issue.links ?? [] : undefined,
    };
  }

  private async applyCommandToIssue(issueIdReadable: string, command: string) {
    return this.request("POST", "/api/commands", {
      query: { fields: "id" },
      body: {
        query: command,
        issues: [{ idReadable: issueIdReadable }],
      },
    });
  }

  private async request<T>(method: "GET" | "POST", path: string, options: RequestOptions = {}): Promise<T> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined) {
        params.set(key, String(value));
      }
    }
    const url = `${this.baseUrl}${path}${params.size > 0 ? `?${params.toString()}` : ""}`;
    const response = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: "application/json",
        ...(options.body ? { "Content-Type": "application/json" } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : null,
    });
    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`YouTrack API ${method} ${path} failed: ${response.status} ${response.statusText} - ${errorText}`);
    }
    if (response.status === 204) {
      return { ok: true } as T;
    }
    return response.json() as Promise<T>;
  }
}

function buildIssueSearchQuery(args: SearchIssuesArgs): string {
  const parts = [args.query];
  if (args.projectId) {
    parts.push(`project: ${args.projectId}`);
  }
  if (args.assignee) {
    parts.push(`assignee: ${args.assignee}`);
  }
  if (args.updatedAfter) {
    parts.push(`updated: ${args.updatedAfter} .. *`);
  }
  if (args.updatedBefore) {
    parts.push(`updated: * .. ${args.updatedBefore}`);
  }
  if (args.resolvedOnly) {
    parts.push("#Resolved");
  }
  return parts.join(" ");
}

// Build a YouTrack command that sets the Type field and/or arbitrary custom fields.
// Values (and multi-word field names) are wrapped in braces so the command parser
// treats them as a single token.
export function buildFieldCommand(type?: string, fields?: Record<string, string | number | boolean>): string | undefined {
  const clauses: string[] = [];
  if (type) {
    clauses.push(`Type ${braceToken(type)}`);
  }
  for (const [name, value] of Object.entries(fields ?? {})) {
    clauses.push(`${braceToken(name)} ${braceToken(String(value))}`);
  }
  return clauses.length > 0 ? clauses.join(" ") : undefined;
}

function braceToken(token: string): string {
  const cleaned = token.replace(/[{}]/g, "").trim();
  return /\s/.test(cleaned) ? `{${cleaned}}` : cleaned;
}

function joinCommands(...commands: Array<string | undefined>): string | undefined {
  const parts = commands.filter((command): command is string => Boolean(command));
  return parts.length > 0 ? parts.join(" ") : undefined;
}

function stateMachineFields(fields: CustomField[] | undefined, name?: string): CustomField[] {
  const machines = (fields ?? []).filter((field) => field.$type === "StateMachineIssueCustomField");
  return name ? machines.filter((field) => field.name === name) : machines;
}

function firstFieldValue(value: CustomField["value"]): FieldValue | undefined {
  if (!value) {
    return undefined;
  }
  return Array.isArray(value) ? value[0] : value;
}

function presentSingleValue(value: FieldValue | undefined): string | number | null {
  if (!value) {
    return null;
  }
  if (value.name !== undefined) return value.name;
  if (value.login !== undefined) return value.login;
  if (value.fullName !== undefined) return value.fullName;
  if (value.text !== undefined) return value.text;
  if (value.presentation !== undefined) return value.presentation;
  if (typeof value.minutes === "number") return value.minutes;
  return null;
}

function presentFieldValue(value: CustomField["value"]): unknown {
  if (value === null || value === undefined) {
    return null;
  }
  if (Array.isArray(value)) {
    return value.map((item) => presentSingleValue(item)).filter((item) => item !== null);
  }
  return presentSingleValue(value);
}

function fieldMap(fields: CustomField[] | undefined): Record<string, unknown> {
  const map: Record<string, unknown> = {};
  for (const field of fields ?? []) {
    if (field.name) {
      map[field.name] = presentFieldValue(field.value);
    }
  }
  return map;
}

function mentionify(text: string, mentions?: string[]) {
  const uniqueMentions = dedupeStrings(mentions ?? []);
  if (uniqueMentions.length === 0) {
    return text;
  }
  const prefix = uniqueMentions.map((login) => `@${login}`).join(" ");
  return `${prefix}\n\n${text}`;
}

function dedupeStrings(values: string[]) {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

function excerpt(content: string, query: string) {
  if (!content) {
    return "";
  }
  const index = content.toLowerCase().indexOf(query);
  if (index < 0) {
    return content.slice(0, 200);
  }
  const start = Math.max(0, index - 60);
  const end = Math.min(content.length, index + 140);
  return content.slice(start, end);
}

function appendMarkdown(current: string, replacement?: string, appendix?: string) {
  let next = replacement ?? current;
  if (appendix) {
    next = next ? `${next}\n\n${appendix}` : appendix;
  }
  return next;
}

function sameString(a: string, b: string | undefined) {
  return (a ?? "") === (b ?? "");
}

function compact<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;
}

function isMeaningfulBody(body: Record<string, unknown>) {
  return Object.keys(body).length > 0;
}
