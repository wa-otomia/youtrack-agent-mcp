#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  addCommentInputSchema,
  applyCommandInputSchema,
  createArticleInputSchema,
  createIssueInputSchema,
  downloadAttachmentInputSchema,
  getArticleInputSchema,
  getAvailableTransitionsInputSchema,
  getIssueInputSchema,
  getMeInputSchema,
  listAttachmentsInputSchema,
  listProjectsInputSchema,
  searchArticlesInputSchema,
  searchIssuesInputSchema,
  setCommentReactionInputSchema,
  transitionIssueInputSchema,
  updateIssueInputSchema,
  uploadAttachmentInputSchema,
} from "./schemas.js";
import { YouTrackClient } from "./youtrack.js";

function toResult(data: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(data, null, 2),
      },
    ],
    structuredContent: {
      result: data,
    },
  };
}

function compact<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;
}

const server = new McpServer(
  {
    name: "youtrack-agent-mcp",
    version: "0.1.0",
  },
  {
    capabilities: {
      logging: {},
    },
  },
);

server.registerTool(
  "yt_create_issue",
  {
    description: "Create a YouTrack issue in a project. Optionally set the Type field, arbitrary custom fields, tags, a parent issue, dependencies, and a raw YouTrack command.",
    inputSchema: createIssueInputSchema,
  },
  async ({ projectId, summary, description, type, fields, parentIssueId, dependencies, tags, command, dryRun }) => {
    if (dryRun) {
      return toResult({ ok: true, dryRun: true, args: compact({ projectId, summary, description, type, fields, parentIssueId, dependencies, tags, command }) });
    }
    const client = new YouTrackClient();
    return toResult(await client.createIssue(compact({
      projectId,
      summary,
      description,
      type,
      fields,
      parentIssueId,
      dependencies,
      tags,
      command,
    })));
  },
);

server.registerTool(
  "yt_get_issue",
  {
    description: "Get a YouTrack issue with its summary, description, tags, all custom fields, available state-machine transitions, and optionally comments and links.",
    inputSchema: getIssueInputSchema,
  },
  async ({ issueId, includeComments, includeLinks }) => {
    const client = new YouTrackClient();
    return toResult(await client.getIssue(issueId, includeComments, includeLinks));
  },
);

server.registerTool(
  "yt_update_issue",
  {
    description: "Update a YouTrack issue summary, description, tags, and/or custom fields. Custom fields are applied through YouTrack's command language.",
    inputSchema: updateIssueInputSchema,
  },
  async ({ issueId, summary, description, appendDescription, fields, tags, command, appendComment, dryRun }) => {
    if (dryRun) {
      return toResult({ ok: true, dryRun: true, args: compact({ issueId, summary, description, appendDescription, fields, tags, command, appendComment }) });
    }
    const client = new YouTrackClient();
    return toResult(await client.updateIssue(compact({
      issueId,
      summary,
      description,
      appendDescription,
      fields,
      tags,
      command,
      appendComment,
    })));
  },
);

server.registerTool(
  "yt_apply_command",
  {
    description: "Run a YouTrack command against an issue. This is the generic escape hatch for setting fields, assigning users, changing state, tagging, or linking, e.g. 'State Fixed Assignee john.doe'.",
    inputSchema: applyCommandInputSchema,
  },
  async ({ issueId, command, comment, dryRun }) => {
    if (dryRun) {
      return toResult({ ok: true, dryRun: true, args: compact({ issueId, command, comment }) });
    }
    const client = new YouTrackClient();
    return toResult(await client.applyCommand(issueId, command, comment));
  },
);

server.registerTool(
  "yt_get_available_transitions",
  {
    description: "Return the available state-machine transitions for an issue by reading YouTrack's possibleEvents. Works with any state-machine custom field (State, Stage, ...).",
    inputSchema: getAvailableTransitionsInputSchema,
  },
  async ({ issueId, field }) => {
    const client = new YouTrackClient();
    return toResult(await client.getAvailableTransitions(issueId, field));
  },
);

server.registerTool(
  "yt_transition_issue",
  {
    description: "Apply a state-machine transition to an issue through YouTrack's custom-field event API. Field-agnostic; optionally posts a handoff comment first. Use yt_get_available_transitions to discover valid transition names.",
    inputSchema: transitionIssueInputSchema,
  },
  async ({ issueId, transition, field, handoffMessage, expectedValue, dryRun }) => {
    if (dryRun) {
      return toResult({ ok: true, dryRun: true, args: compact({ issueId, transition, field, handoffMessage, expectedValue }) });
    }
    const client = new YouTrackClient();
    return toResult(await client.transitionIssue(issueId, transition, field, handoffMessage, expectedValue));
  },
);

server.registerTool(
  "yt_add_comment",
  {
    description: "Add a markdown comment to an issue, optionally prefixing @mentions of the given user logins.",
    inputSchema: addCommentInputSchema,
  },
  async ({ issueId, text, mentions }) => {
    const client = new YouTrackClient();
    return toResult(await client.addComment(issueId, text, mentions));
  },
);

server.registerTool(
  "yt_set_comment_reaction",
  {
    description: "Add a reaction to a YouTrack issue comment. add is supported; remove returns an explicit unsupported error.",
    inputSchema: setCommentReactionInputSchema,
  },
  async ({ issueId, commentId, reaction, action }) => {
    const client = new YouTrackClient();
    return toResult(await client.setCommentReaction(issueId, commentId, reaction, action));
  },
);

server.registerTool(
  "yt_search_issues",
  {
    description: "Search issues using a YouTrack query, with optional project/assignee/updated/resolved filters. Returns summary, custom fields, and snippets.",
    inputSchema: searchIssuesInputSchema,
  },
  async ({ query, projectId, assignee, updatedAfter, updatedBefore, resolvedOnly, includeComments, includeLinks, top, skip }) => {
    const client = new YouTrackClient();
    return toResult(await client.searchIssues(compact({
      query,
      projectId,
      assignee,
      updatedAfter,
      updatedBefore,
      resolvedOnly,
      includeComments,
      includeLinks,
      top,
      skip,
    })));
  },
);

server.registerTool(
  "yt_search_articles",
  {
    description: "Search YouTrack knowledge base articles using lightweight text filtering over articles fetched from the REST API.",
    inputSchema: searchArticlesInputSchema,
  },
  async ({ query, top, skip, space, tags }) => {
    const client = new YouTrackClient();
    return toResult(await client.searchArticles(query, top, skip, space, tags));
  },
);

server.registerTool(
  "yt_get_article",
  {
    description: "Fetch a specific YouTrack knowledge base article by article id.",
    inputSchema: getArticleInputSchema,
  },
  async ({ articleId }) => {
    const client = new YouTrackClient();
    return toResult(await client.getArticle(articleId));
  },
);

server.registerTool(
  "yt_create_article",
  {
    description: "Create a YouTrack knowledge base article in the given project/space, with optional markdown content, parent article, and tags. Requires the Create Article permission.",
    inputSchema: createArticleInputSchema,
  },
  async ({ projectId, summary, content, parentArticleId, tags, dryRun }) => {
    if (dryRun) {
      return toResult({ ok: true, dryRun: true, args: compact({ projectId, summary, content, parentArticleId, tags }) });
    }
    const client = new YouTrackClient();
    return toResult(await client.createArticle(compact({
      projectId,
      summary,
      content,
      parentArticleId,
      tags,
    })));
  },
);

server.registerTool(
  "yt_list_attachments",
  {
    description: "List all attachments on a YouTrack issue, returning id, name, size, mimeType, created, and url for each.",
    inputSchema: listAttachmentsInputSchema,
  },
  async ({ issueId }) => {
    const client = new YouTrackClient();
    return toResult(await client.listAttachments(issueId));
  },
);

server.registerTool(
  "yt_upload_attachment",
  {
    description: "Upload a local file as an attachment to a YouTrack issue. Reads the file from the given absolute path and sends it via multipart/form-data. For best results keep files under 10 MB.",
    inputSchema: uploadAttachmentInputSchema,
  },
  async ({ issueId, filePath, fileName }) => {
    const client = new YouTrackClient();
    return toResult(await client.uploadAttachment(issueId, filePath, fileName));
  },
);

server.registerTool(
  "yt_download_attachment",
  {
    description: "Download or retrieve metadata for a YouTrack issue attachment. If savePath is provided the file is saved locally; otherwise only the download URL and metadata are returned.",
    inputSchema: downloadAttachmentInputSchema,
  },
  async ({ issueId, attachmentId, savePath }) => {
    const client = new YouTrackClient();
    return toResult(await client.downloadAttachment(issueId, attachmentId, savePath));
  },
);

server.registerTool(
  "yt_list_projects",
  {
    description: "List the YouTrack projects the current token can access, returning the projectId (short name), name, id, archived flag, and leader. Use the returned projectId for issue and article operations.",
    inputSchema: listProjectsInputSchema,
  },
  async ({ query, includeArchived, top, skip }) => {
    const client = new YouTrackClient();
    return toResult(await client.listProjects(compact({ query, includeArchived, top, skip })));
  },
);

server.registerTool(
  "yt_get_me",
  {
    description: "Get the current authenticated user (the agent's own identity), including login, full name, email, and the group memberships that determine roles and permissions in YouTrack.",
    inputSchema: getMeInputSchema,
  },
  async () => {
    const client = new YouTrackClient();
    return toResult(await client.getMe());
  },
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("youtrack-agent-mcp running on stdio");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
