# ADR 0005 — Team board

- **Status:** Accepted
- **Date:** 2026-12-25
- **Decider(s):** Hrishikesh (owner)
- **Related:** 04-existing-system-inventory (Board), P13 After launch

## Context
The build plan left the Board for after launch. The owner asked for it on 2026-12-25, following the internal tool's `/board`.

## Decision
- Ported: seven columns, board and list views, filters and grouping, task details with comments, mentions, files and links, history, and "only the reviewer moves it to Done".
- Columns are a fixed list, not rows a workspace can edit. The internal tool had no screen to edit them either.
- Every change goes through a `board_*` database function; signed-in people only read the tables.
- Stricter than the internal tool: only full board access changes who does, checks or raised a task. There, someone could name themselves reviewer of their own task and accept it.
- Where the plan asks for a second person (as for posts), nobody accepts their own work, not even an admin.
- Access: view = read; edit = create, comment, add files, change tasks you are on; full = everything.
- Tasks are numbered per workspace (T-1, T-2). A task may belong to a brand; tasks without one show under every brand.

## Not included
- Linking a task to a post, video or blog (the internal screen did not offer it).
- "Due tomorrow" and "overdue" reminders.
- Live updates: the board refreshes after your own changes and when the page is opened.
