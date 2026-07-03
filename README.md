# youtrack-agent-mcp

English | [日本語](README.ja.md)

An MCP server for driving YouTrack from an agent: create and update issues, move them through their state machine, comment, search, and manage attachments and knowledge-base articles — all over the YouTrack REST API.

Nothing about a project's workflow is hardcoded. Issue types, custom fields, and state transitions are read from YouTrack at runtime, so the server works against whatever your instance is configured with. Every tool is prefixed `yt_`.

## Requirements

- Node.js 20 or newer
- A YouTrack permanent token that can read and write issues, comments, and articles
- Your instance URL, e.g. `https://example.youtrack.cloud`

## Install

```bash
npm install
npm run build
```

## Configuration

The server reads two environment variables:

```bash
export YOUTRACK_URL="https://example.youtrack.cloud"
export YOUTRACK_TOKEN="perm:xxxxxxxxxxxx"
```

Register it with an MCP client (Claude Code, Codex, and so on) over stdio:

```json
{
  "mcpServers": {
    "youtrack": {
      "command": "node",
      "args": ["/path/to/youtrack-agent-mcp/dist/index.js"],
      "env": {
        "YOUTRACK_URL": "https://example.youtrack.cloud",
        "YOUTRACK_TOKEN": "perm:xxxxxxxxxxxx"
      }
    }
  }
}
```

## Tools

`issueId` accepts either the readable id (`PRJ-15`) or the internal id (`3-15`).

| Tool | What it does |
| --- | --- |
| `yt_create_issue` | Create an issue. Optional `type`, custom `fields`, `tags`, `parentIssueId`, `dependencies`. |
| `yt_get_issue` | Read an issue: fields, available transitions, and optionally comments and links. |
| `yt_update_issue` | Change summary, description, tags, or custom fields. |
| `yt_transition_issue` | Move an issue through its state machine, with an optional handoff comment. |
| `yt_get_available_transitions` | List the transitions allowed from the current state. |
| `yt_add_comment` | Add a comment. |
| `yt_set_comment_reaction` | React to a comment. |
| `yt_apply_command` | Run a raw YouTrack command. For one-off field, link, or bulk edits the other tools don't cover. |
| `yt_search_issues` | Search issues with a YouTrack query. |
| `yt_search_articles` | Search knowledge-base articles. |
| `yt_get_article` / `yt_create_article` | Read or create a knowledge-base article. |
| `yt_list_attachments` / `yt_upload_attachment` / `yt_download_attachment` | Manage attachments. |
| `yt_list_projects` | List the projects the token can reach. |
| `yt_get_me` | The current user and group memberships. |

## Transitions

A state change goes through the state machine, so ask what's allowed first, then apply it:

```jsonc
yt_get_available_transitions({ issueId: "PRJ-42" })
// -> State: In Progress, transitions: ["Fix", "Won't fix"]

yt_transition_issue({ issueId: "PRJ-42", transition: "Fix" })
```

When an issue has more than one state-machine field, pass `field` to say which one. YouTrack rejects any transition that isn't valid from the current state.

### Send the note with the transition

When a transition needs a note, pass it as `handoffMessage` rather than posting a separate comment first. The comment and the state change then land together as one handoff:

```jsonc
yt_transition_issue({
  issueId: "PRJ-42",
  transition: "Fix",
  handoffMessage: "Root cause was a stale cache key. Fixed in the last commit."
})
```

### Attaching an image

A file is always uploaded on its own and then referenced by name — YouTrack can't carry the bytes inside a comment. Upload first, then embed it in the handoff note:

```jsonc
yt_upload_attachment({ issueId: "PRJ-42", filePath: "/abs/path/before-after.png" })
// -> { name: "before-after.png", ... }

yt_transition_issue({
  issueId: "PRJ-42",
  transition: "Fix",
  handoffMessage: "Verified, see the diff:\n\n![before/after](before-after.png)"
})
```

Order matters: the `![](name)` reference resolves against the attachment, so the upload has to come first. To include several images, upload each file and reference each by its name.

## Setting fields

`yt_create_issue` and `yt_update_issue` take a `fields` map for custom fields:

```jsonc
yt_update_issue({ issueId: "PRJ-42", fields: { Priority: "Critical", Assignee: "jane" } })
```

For anything the typed tools don't cover — linking issues, tagging, bulk edits — use `yt_apply_command` with YouTrack command syntax:

```jsonc
yt_apply_command({ issueId: "PRJ-42", command: "tag regression Assignee me" })
```

## Development

```bash
npm run dev     # run from source
npm run build   # compile to dist/
npm run check   # type-check
npm test        # run tests
```

## Releasing

Pushing a version tag publishes the package to npm from GitHub Actions:

```bash
npm version patch      # bumps package.json and creates a v* tag
git push --follow-tags
```

The workflow in `.github/workflows/release.yml` builds, tests, and publishes the tagged version. Publishing uses [npm trusted publishing](https://docs.npmjs.com/trusted-publishers) over OIDC — no token to manage once the repository is registered as a trusted publisher for the package. If you'd rather use a token, add an `NPM_TOKEN` secret and the same workflow picks it up.

## License

MIT
