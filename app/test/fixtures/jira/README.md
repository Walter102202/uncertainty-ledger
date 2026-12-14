# Jira REST responses for the adapter tests

Status: provisional, 2026-12-08. No demo site yet.

**Source of each file:** built by hand from the examples and schemas in the Jira Cloud REST v3 documentation
(developer.atlassian.com/cloud/jira/platform/rest/v3: api-group-issues, api-group-issue-comments, api-group-issue-worklogs,
api-group-issue-search, api-group-issue-properties, api-group-projects, api-group-myself, api-group-permissions,
api-group-jira-settings, api-group-project-versions). The field names, the dates with a time zone (`+0000`, `-0300`), the
person objects (`accountId`, `accountType`, `displayName`) and the pagination (`nextPageToken`/`isLast`, `startAt`/`total`)
copy those examples. The texts, keys and ids come from the sample data or are made up.

Each JSON file that is an object carries `_origin` with the same information; the adapter ignores that key.

**Next (2026-12-09), with the app installed on the demo site:** replace each file with the real response and note the
date and the site here.

| File | Call it imitates |
|---|---|
| `epic-DEMO-1.json` | `GET /rest/api/3/issue/DEMO-1?fields=…&properties=ul.sample` (real epic) |
| `issue-DEMO-2.json` | `GET /rest/api/3/issue/DEMO-2?fields=…&properties=ul.sample` (done story, with an epic and a subtask) |
| `search-children-p1.json` | `POST /rest/api/3/search/jql`, children of DEMO-1, page 1 (includes a ticket with a security level) |
| `search-children-p2.json` | The same search, page 2 (`nextPageToken`) |
| `search-subtasks.json` | `POST /rest/api/3/search/jql`, subtasks of DEMO-2 |
| `comments-DEMO-2-p1.json` | `GET /rest/api/3/issue/10002/comment?…&expand=properties`, page 1: mention, list and code; one restricted to a role |
| `comments-DEMO-2-p2.json` | Page 2: one from the app (property `ul.q`) and one edited by another person |
| `worklogs-DEMO-2.json` | `GET /rest/api/3/issue/10002/worklog` |
| `versions-DEMO.json` | `GET /rest/api/3/project/DEMO/versions` (an array: no `_origin`) |
| `configuration.json` | `GET /rest/api/3/configuration`. No longer used: since 2026-12-08 the app does not call that endpoint (it would need an admin scope) |
| `sample-epic-PW-1.json` | Sample epic `planner`, with the `ul.sample` property and the ids of its children |
| `sample-search-children.json` | Children of the sample epic, with `ul.sample` and the labels `ul-sample` and `ul-ref-<ref>` |
| `sample-comments-PW-3.json` | Comments of the sample ticket `planner-rewrite`: one loaded by the app, the app's question and the judge's answer |
