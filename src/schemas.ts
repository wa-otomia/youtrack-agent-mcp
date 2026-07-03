import { z } from "zod";

export const paginationSchema = z.object({
  top: z.number().int().min(1).max(100).default(10),
  skip: z.number().int().min(0).default(0),
});

export const issueIdSchema = z.object({
  issueId: z.string().min(1).describe("YouTrack issue id. Accepts the readable id such as PRJ-15 or the database id such as 3-15"),
});

// A generic custom-field bag. Keys are YouTrack custom-field names, values are the
// desired value as a string/number/boolean. These are applied through YouTrack's
// command language, so any field the project defines is supported.
export const customFieldsSchema = z
  .record(z.string().min(1), z.union([z.string(), z.number(), z.boolean()]))
  .describe('Custom fields to set, keyed by field name, e.g. { "Priority": "Critical", "Assignee": "john.doe" }');

export const createIssueInputSchema = z.object({
  projectId: z.string().min(1).describe("Project short name (key), e.g. PRJ"),
  summary: z.string().min(1).describe("Issue summary / title"),
  description: z.string().min(1).optional().describe("Markdown description to store on the issue"),
  type: z.string().min(1).optional().describe('Value for the built-in Type field, e.g. Bug or Feature'),
  fields: customFieldsSchema.optional(),
  parentIssueId: z.string().min(1).optional().describe("Parent issue id; the new issue is linked as its subtask"),
  dependencies: z.array(z.string().min(1)).optional().describe("Issue ids this issue should 'depend on'"),
  tags: z.array(z.string().min(1)).optional().describe("Tag names to attach"),
  command: z.string().min(1).optional().describe("Optional raw YouTrack command applied after creation, e.g. 'Priority Critical Assignee me'"),
  dryRun: z.boolean().optional().describe("Echo the resolved arguments without writing anything"),
});

export const getIssueInputSchema = issueIdSchema.extend({
  includeComments: z.boolean().optional().default(true),
  includeLinks: z.boolean().optional().default(true),
});

export const updateIssueInputSchema = issueIdSchema.extend({
  summary: z.string().min(1).optional(),
  description: z.string().min(1).optional().describe("Replace the description with this markdown"),
  appendDescription: z.string().min(1).optional().describe("Append this markdown to the existing description"),
  fields: customFieldsSchema.optional(),
  tags: z.array(z.string().min(1)).optional(),
  command: z.string().min(1).optional().describe("Optional raw YouTrack command applied as part of the update"),
  appendComment: z.string().min(1).optional().describe("Optional markdown comment explaining the update"),
  dryRun: z.boolean().optional(),
});

export const applyCommandInputSchema = issueIdSchema.extend({
  command: z.string().min(1).describe("A YouTrack command to run against the issue, e.g. 'State Fixed', 'Assignee john.doe', 'tag hotfix', 'depends on PRJ-3'"),
  comment: z.string().min(1).optional().describe("Optional markdown comment recorded together with the command"),
  dryRun: z.boolean().optional(),
});

export const getAvailableTransitionsInputSchema = issueIdSchema.extend({
  field: z.string().min(1).optional().describe("Optional state-machine field name to inspect (e.g. State, Stage). If omitted, returns transitions for every state-machine field on the issue"),
});

export const transitionIssueInputSchema = issueIdSchema.extend({
  transition: z.string().min(1).describe("Transition to apply, matched against the event presentation or id returned by yt_get_available_transitions"),
  field: z.string().min(1).optional().describe("State-machine field name to transition. Required only when the issue has more than one state-machine field"),
  handoffMessage: z.string().min(1).optional().describe("Optional markdown comment added to the issue before the transition is applied"),
  expectedValue: z.string().min(1).optional().describe("Optional optimistic guard: the field's current value must equal this or the call fails"),
  dryRun: z.boolean().optional(),
});

export const addCommentInputSchema = issueIdSchema.extend({
  text: z.string().min(1).describe("Markdown comment body"),
  mentions: z.array(z.string().min(1)).optional().describe("Optional user logins to @mention at the top of the comment"),
});

export const setCommentReactionInputSchema = issueIdSchema.extend({
  commentId: z.string().min(1),
  reaction: z.string().min(1).describe("Reaction name or emoji to add/remove"),
  action: z.enum(["add", "remove"]).default("add"),
});

export const searchIssuesInputSchema = paginationSchema.extend({
  query: z.string().min(1).describe("YouTrack search query, e.g. 'summary: login #Unresolved'"),
  projectId: z.string().min(1).optional().describe("Restrict to a project short name"),
  assignee: z.string().min(1).optional(),
  updatedAfter: z.string().min(1).optional().describe("ISO-8601 lower bound for the updated date"),
  updatedBefore: z.string().min(1).optional().describe("ISO-8601 upper bound for the updated date"),
  resolvedOnly: z.boolean().optional(),
  includeComments: z.boolean().optional().default(false),
  includeLinks: z.boolean().optional().default(false),
});

export const searchArticlesInputSchema = paginationSchema.extend({
  query: z.string().min(1),
  space: z.string().min(1).optional().describe("Optional article project / knowledge-base space filter (project short name)"),
  tags: z.array(z.string().min(1)).optional(),
});

export const getArticleInputSchema = z.object({
  articleId: z.string().min(1).describe("YouTrack article id (database id or readable id such as PRJ-A-3)"),
});

export const createArticleInputSchema = z.object({
  projectId: z.string().min(1).describe("Project / space short name the article belongs to, e.g. PRJ"),
  summary: z.string().min(1).describe("Article title"),
  content: z.string().min(1).optional().describe("Markdown content body of the article"),
  parentArticleId: z.string().min(1).optional().describe("Optional parent article id to nest this article under"),
  tags: z.array(z.string().min(1)).optional(),
  dryRun: z.boolean().optional(),
});

export const listAttachmentsInputSchema = issueIdSchema;

export const uploadAttachmentInputSchema = issueIdSchema.extend({
  filePath: z.string().min(1).describe("Absolute path to the local file to upload"),
  fileName: z.string().min(1).optional().describe("Optional file name override; defaults to the basename of filePath"),
});

export const downloadAttachmentInputSchema = issueIdSchema.extend({
  attachmentId: z.string().min(1).describe("YouTrack attachment id"),
  savePath: z.string().min(1).optional().describe("Optional absolute path to save the downloaded file; if omitted only metadata and the URL are returned"),
});

export const listProjectsInputSchema = z.object({
  query: z.string().min(1).optional().describe("Optional text filter matched against project name or short name"),
  includeArchived: z.boolean().optional().default(false).describe("Include archived projects; defaults to false"),
  top: z.number().int().min(1).max(100).default(50),
  skip: z.number().int().min(0).default(0),
});

export const getMeInputSchema = z.object({});
