---
title: Alma Harness Features and Architecture
seoTitle: How Alma Harness Works, from the Agent Loop to Legion Squads and Digital Workers
description: How does Alma put its own agent, Codex, and Claude Code on the same squad? Explore the architecture, configure specialists, assign and verify tasks, and put an agent to work on a schedule with Skills and MCP.
date: 2026-12-26
category: 技术
tags: [Alma, Agent, 多智能体, MCP, Python, Node.js]
cover: /images/posts/alma-harness/cover-6d9cc9a2.webp
coverPosition: top
coverFilter: brightness(0.74) saturate(1.06)
type: tech
locale: en
translationKey: alma-harness
---

[Alma](https://github.com/yetone/alma) is an agent runtime with a graphical interface. Its built-in agent can read and write files, run commands, and use a browser. You can also connect instances of Codex, Claude Code, and pi already running in your terminal to the same interface. Assign work from your computer, then check progress and answer questions from your phone.

Say you ask Codex to write the code and Claude Code to review it. Who tells the reviewer which directory to look in? And when both assistants say “Done,” who checks whether the code runs once you put it all together?

The software that calls models, runs tools, and manages sessions is commonly called a harness. Alma has a harness of its own. It can also bring agents that use other runtimes together in a standing squad. This feature is called **Legion**. Squad members each make their own model and tool calls, but they share a plan for dividing up the work and a set of acceptance criteria.

This article covers [the Alma repository as of December 26, 2026](https://github.com/yetone/alma/tree/e41fc31d3562406bacd6344a3b66081da82242f7). At the end you'll find a desktop quick start, server deployment instructions, and examples of calling Alma from Python and Node.js.

## What Alma Harness can do

| Feature | What you can do with it |
| --- | --- |
| Built-in agent | Read files, change code, and run tests in a project directory you choose, or use a browser for research |
| External agents | View terminal coding assistants as chats and see who's working and who's waiting for your approval |
| Threads and memory | Ask follow-up questions, inspect tool calls, and carry saved preferences into new conversations |
| Specialists and subtasks | Give roles such as reviewer and researcher their own instructions and models, then delegate part of a job as needed |
| Multi-agent collaboration | Track independent tasks on a board or use Legion to give a project its own long-term squad |
| Scheduled automation | Start tasks on a calendar schedule or at regular intervals, call tools, and send results back to a conversation or a chosen channel |

To use the built-in agent, first [configure a model provider](https://alma.now/docs/zh/guide/quick-start). To let it work on a project, choose a model that supports tool calls, specify a workspace, and make sure the process doing the work has access to the files it needs. The workspace is the project directory associated with the thread.

You might already have several coding assistants running on your development machine and just want to check in on them from time to time. That's where [herdr](https://herdr.dev/) comes in. It manages workspaces and terminal panes, keeping the processes in those panes alive after you close the terminal window. Connect Alma to herdr and you can control those processes through a graphical interface.

## System architecture

When you send “Run the tests” from your phone, which machine runs the command? That depends on what's handling the thread you selected.

![You can monitor tasks from the desktop app, a browser, or a phone. Alma Server coordinates threads and progress. The built-in agent and external agents in herdr panes each carry out their own tasks.](/figures/alma-harness/architecture.webp)

**Clients handle interaction.** The desktop app gives you workspaces, conversations, and task panels. You can also open the server's web interface in a browser or use a paired phone to check progress and answer questions. Approve a file change on your phone, for example, and the project stays on the computer doing the work.

**Alma Server manages threads and tasks.** The desktop app starts this background service locally. You can also [deploy it separately on Linux](https://alma.now/docs/zh/guide/server). Clients submit requests and retrieve history over HTTP, then receive new messages and status updates over a persistent WebSocket connection. The backend stores data for built-in agent threads on the machine running the service, using SQLite and other local storage.

**The built-in agent calls models and tools.** It assembles the input the model needs from the current thread, carries out the actions the model proposes, and includes the results in the next request. File operations and terminal commands use the environment on the machine running the agent. Through MCP (Model Context Protocol), the agent can also use query tools hosted on another server.

**External agents keep working in their original panes.** Open a [herdr pane](https://alma.now/docs/zh/features/herdr) and Alma presents its activity as a conversation. Anything you add in the input box goes back to that pane. If Codex is running there, that instance of Codex still decides which model to call next and which tools are available.

This explains how two conversations in the same interface can produce different test results. One might run on a Linux server while the other connects to a terminal on your laptop. Both machines may have directories with the same name but entirely different branches checked out and dependencies installed.

### How Go and Node.js split the work

[The backend in this version](https://github.com/yetone/alma/blob/e41fc31d3562406bacd6344a3b66081da82242f7/README.md#repository-layout) is partway through a migration from Node.js to Go. When you use the Go entry point, the Go service listens on the port and handles requests for the endpoints already migrated. It starts a Node.js child process and forwards the remaining requests there.

For example, the main agent can call the Task tool to delegate work to another agent. Go already handles ordinary delegation. It passes [Sprint Harness tasks](https://github.com/yetone/alma/blob/e41fc31d3562406bacd6344a3b66081da82242f7/server-go/internal/turns/native_task.go#L132-L144) that require execution and evaluation in stages to Node.js. Clients use the same service address for both.

## The agent loop and tool execution

Ask Alma to “Find the command that starts this project's development server and check which port it listens on by default.” If the README only says `npm run dev`, the model will have to inspect the corresponding script and may need to read a configuration file as well.

![One question can lead to several model requests. Tool results become context for the next request. The model can also answer directly to end the turn.](/figures/alma-harness/turn.webp)

This cycle of querying the model, calling tools, and continuing with the results is the **agent loop**. Here's how a single question might play out with Alma's built-in agent.

| What the model has at this step | What it proposes | What Alma returns |
| --- | --- | --- |
| The question, workspace details, and available tools | Read the README | The documentation recommends `npm run dev` |
| The startup command | Read `package.json` | The `dev` script runs `vite --port 4100` |
| The script and its port argument | Answer and cite the source | The interface shows the startup command and the port specified by the script |

If the script has no port argument, the next step might be to read the Vite configuration. Even finding `4100` only tells you which port the script specifies. To answer “Which port is it running on right now?” you still need to check the actual startup output. **Tools give the model evidence. What you can conclude from that evidence depends on exactly what ran.**

### Tools the model can see and permissions it needs

The model receives tool descriptions and parameter requirements. The process that reads a file needs read permission from the operating system. To connect an internal data service, you can expose queries to the agent through [MCP](https://alma.now/docs/zh/features/mcp). The service providing the tool still has to check the caller's identity and access rights to determine which data it can return.

A standalone Alma Server also has a [tool approval setting](https://alma.now/docs/zh/guide/server#工具审批). When a tool call requires approval, `ALMA_TOOL_APPROVAL` determines what happens next. The default, `auto`, allows the call. The `deny` option rejects it, and `ask` prompts the user for confirmation.

![With ask enabled, Alma Server prompts an online web client or a paired phone. If both are offline, it rejects the operation that requires approval.](/figures/alma-harness/approval.webp)

This matters for scheduled tasks. Suppose a check at 3 a.m. needs approval and neither your browser nor your phone is online. A server set to `ask` will reject the call. When you open your phone the next morning, there'll be no pending request to approve. One approach is to give routine checks a read-only query tool and ask a person to approve changes to the data separately.

## Threads, context, and execution state

Reopen yesterday's conversation and you'll see yesterday's commands and replies. When you ask a follow-up question, which parts will the model receive? Is the command you started yesterday still running? To answer those questions you need to look in different places.

| Concept | What it records or describes |
| --- | --- |
| Thread | The messages, tool activity, and replies that accumulate over the course of a job |
| Context | The instructions, relevant history, tool descriptions, and tool results actually sent to the model in this request |
| Run state | Which jobs are still running and whether the previous turn finished normally, failed, or was stopped |
| Memory | Preferences or facts that can be retrieved in other conversations |

For example, “From now on, include a source whenever you give me a startup command” is a good [personal preference](https://alma.now/docs/zh/features/memory) to save. The port number you found on a particular branch last week belongs in the record of that query. Once you switch branches, it's safer to read the script again.

### Merging live updates with message history

When you open a thread, the interface requests its history and starts receiving live updates at the same time. Say the thread has ten messages when the request goes out. A new reply arrives over WebSocket first, so the page already shows an eleventh message by the time the history request returns the original ten.

Replacing the page contents with that response would make the eleventh message disappear. Alma's [message merge rules](https://github.com/yetone/alma/blob/e41fc31d3562406bacd6344a3b66081da82242f7/shared/lib/threadStateLedger.ts#L3-L26) compare the time the query started with the time of each message's last live update. Messages updated after the query began stay in place. The interface removes one only on an explicit delete or rollback, or when a later query confirms it's gone from the current history.

### Why a thread can still be busy after a reply appears

The [thread status endpoint](https://github.com/yetone/alma/blob/e41fc31d3562406bacd6344a3b66081da82242f7/electron/threadFanout.ts#L235-L285) can return both the latest assistant reply and the current busy flag. They sometimes refer to different turns. As soon as you send a second question, a new turn starts while the most recent complete reply still belongs to the first turn.

Or the assistant may have just said “I've started the tests.” It has finished generating text, but the test command is still running in the background. To decide whether a thread is busy, Alma also checks [background commands, subtasks, and queued input](https://github.com/yetone/alma/blob/e41fc31d3562406bacd6344a3b66081da82242f7/electron/threadFanout.ts#L218-L233). You can't infer all of that from the last sentence on the page.

## Configuring specialists and delegating tasks

An agent might ask for a quick second opinion in the middle of a conversation or serve as a project's regular reviewer. Alma offers several ways to organize that work. The key question is who collects the results and decides when the work is done.

| Approach | How work is assigned | Who collects the results |
| --- | --- | --- |
| Task subagent | The main agent delegates part of a job | The main agent receives the result and continues the current conversation |
| Board | Each card represents an independent piece of work | You review each card and send it back individually if it needs changes |
| Legion | A project squad divides up the work toward a common goal | The commander coordinates the effort and closes the operation against the squad's acceptance criteria |

Alma also has a [Team](https://alma.now/docs/zh/features/team) feature that lets people discuss their work and use Alma in shared channels. Here, a team of specialists means multiple agents working on the same job.

### How a specialist gets picked

Suppose you need a specialist to review installation docs. It should identify where readers following the commands in order will get stuck and flag any missing prerequisites. Save those requirements as role instructions, and next time the main agent can simply specify the project and document to review.

![A specialist's configuration describes responsibilities, role instructions, the model to use, and whom to delegate to. The runtime still checks permissions before tools can run.](/figures/alma-harness/expert.webp)

Different parts of [a single configuration](https://github.com/yetone/alma/blob/e41fc31d3562406bacd6344a3b66081da82242f7/shared/lib/managedAgents.ts#L10-L56) come into play as the main agent selects a specialist and that specialist gets to work.

- **Choosing a specialist.** The main agent can see names, responsibilities, and areas of expertise in a directory of available specialists and decide who should check the installation steps.
- **Starting work.** The main agent calls the [Task tool](https://github.com/yetone/alma/blob/e41fc31d3562406bacd6344a3b66081da82242f7/electron/tools/taskSchema.ts#L28-L43) and specifies the specialist by `agent_id`. Alma selects an execution method and adds the role instructions from the configuration. Specialists can also have their own model and reasoning effort settings.
- **Delegating further.** If the installation script needs checking too, the configuration can list engineering specialists suited to the job. Alma [includes that list in the role instructions](https://github.com/yetone/alma/blob/e41fc31d3562406bacd6344a3b66081da82242f7/shared/lib/managedAgents.ts#L516-L544) to guide the next handoff.

Role instructions can tell a reviewer to “Read files only. Leave the code untouched.” To enforce that, you still have to restrict the tools and directory permissions available to it. Once you've configured a specialist, you also have to enable its profile and allow subagents in the current conversation. When you [disable subagents](https://github.com/yetone/alma/blob/e41fc31d3562406bacd6344a3b66081da82242f7/electron/tools/managedAgents.ts#L46-L70), the server removes Task from the tool list.

### Background work, mid-task instructions, and resuming a task

While drafting an upgrade guide, the main agent could ask two subagents to investigate “Which release removed this setting?” and “Where does the project still use it?” in parallel. One checks release notes while the other searches the code. When it's time to put the findings together, the main agent can call `TaskOutput` to retrieve the background results.

Suppose the first subagent is already on page three when you remember that only stable releases matter. How do you get that instruction to it?

For subagents that Alma runs itself, `alma subagent send` first puts the message in a [pending queue](https://github.com/yetone/alma/blob/e41fc31d3562406bacd6344a3b66081da82242f7/server-go/internal/turns/subagent_control.go#L97-L141). A read already in progress continues. The subagent picks up the new instruction [just before its next model request](https://github.com/yetone/alma/blob/e41fc31d3562406bacd6344a3b66081da82242f7/server-go/internal/turns/subagent.go#L600-L608). If the task ends after the current read, the instruction may arrive too late to take effect.

For a finished subtask, pass its original ID in Task's `resume` parameter to ask follow-up questions with the previous context. You can't use that parameter to start a second instance of a running task. Which control messages an external command-line assistant can receive depends on [how it's connected](https://github.com/yetone/alma/blob/e41fc31d3562406bacd6344a3b66081da82242f7/electron/tools/subagentControl.ts#L184-L208).

### Why the board has a separate “Awaiting review” column

Put “Check the installation docs” on the board and drag it from “To do” to “In progress.” Alma opens a new conversation for it. When the agent needs more information, the card shows “Needs you.” Once the agent stops, the card moves to “Awaiting review” with the last reply attached.

That reply could be “I fixed the installation steps” or “I couldn't find the script mentioned in the docs.” That's why the [board](https://github.com/yetone/alma/blob/e41fc31d3562406bacd6344a3b66081da82242f7/website/docs-src/zh/features/legion.md) leaves the final step to you. Move the card to “Done” or choose “Send back with notes” to have the same agent keep working.

Several cards can run at once, and you can review each independently. When a feature can only be verified once the frontend and backend changes come together, someone needs to coordinate those jobs.

## Multi-agent collaboration with Legion

[Legion](https://github.com/yetone/alma/blob/e41fc31d3562406bacd6344a3b66081da82242f7/docs/legion.md) organizes agents into a standing project squad. You might put Alma in charge of coordination, have Codex write the code, and ask Claude Code to review it. You can configure the agent, model, and machine for each member separately.

![The commander assigns work and receives reports. The scout investigates the scope of the changes, engineers implement them, and the reviewer checks the results.](/figures/alma-harness/dispatch.webp)

### How a squad comes together

Each **unit** has a call sign, a role, and a work history. A **squad** ties units to a project and stores the collaboration strategy, budget, and acceptance commands. Each new assignment for the squad creates an **operation**. Units and squads can stay in place for the long term. Each operation gets its own plan, progress log, questions, and debrief.

The one-click setup inspects project directories and packages, their test commands, and recently changed files. It also checks which agents and computers are available. The [standard template](https://github.com/yetone/alma/blob/e41fc31d3562406bacd6344a3b66081da82242f7/docs/legion.md#the-scaffold-one-click) assigns engineers to up to three areas, prioritizing those with the most recent activity, and adds a commander, a scout, and a reviewer.

The payoff becomes clearer on the second assignment. If a member had work sent back last time for skipping a compatibility check, the reason can be saved as a lesson and included in its next briefing. The squad can also reuse the test commands configured for the previous operation.

### Who decides what runs in parallel and who handles conflicts?

Suppose a project needs CSV and JSON exports. The scout reads the code and finds that each format has its own implementation file, but both need to be registered in `export/index.ts`. The commander assigns one format to each of two engineers and flags that shared change in the plan.

When there's a scout or briefing approval is enabled, the operation begins with a [briefing](https://github.com/yetone/alma/blob/e41fc31d3562406bacd6344a3b66081da82242f7/server-go/internal/legion/ops.go#L151-L215). By default, the user must approve the plan. During this phase the scout can investigate while the other implementers wait for the go-ahead. For a shared file, you can put one member in charge or have one edit it first and the other follow.

![Legion's four formations cover sequential handoffs, parallel work by area, competing solutions, and step-by-step review.](/figures/alma-harness/formations.webp)

| Formation | How work is scheduled | When to use it |
| --- | --- | --- |
| Relay | Once one engineer finishes and passes the checks, the next takes over | Change a shared interface first, then update its callers |
| Pincer | Split implementation by area and review everything together at the end | Develop CSV and JSON separately and agree on one person to update the registry |
| Race | Several engineers solve the same problem independently and a reviewer compares their results | Compare memory usage for two ways to export large files |
| Cover | Review each step as it's completed | Migrate legacy formats one at a time, checking that old files still open after each change |

In a race, each solution can use a separate Git worktree. With different working directories for the same repository, both implementations can coexist. If you want to combine parts of the two solutions, you still have to check how each one changed any files they share.

For scheduling, Alma [puts the formation rules in the commander's briefing](https://github.com/yetone/alma/blob/e41fc31d3562406bacd6344a3b66081da82242f7/server-go/internal/legion/core.go#L915-L937). The commander plans the rounds and activates squad members. The server separately checks conditions such as whether the squad is idle and the briefing has been approved. For example, a squad can have only one active operation at a time. The server rejects a second dispatch.

### How members communicate

The commander has a main thread, and each member has a separate work thread. When assigning work, the commander sends each member its task and the background it needs. Members report back when they finish or get stuck. If you want to know why a CSV header changed, open the engineer's thread from its report and check which files it read and commands it ran.

The [operations panel](https://github.com/yetone/alma/blob/e41fc31d3562406bacd6344a3b66081da82242f7/docs/legion.md#the-battle) tracks how much time each member spends working, waiting, and reworking tasks. When a member starts waiting for user input, Alma brings the question to the panel and can notify a paired phone. You can answer, pause the squad, or reassign work. Messages to a busy commander can queue up for delivery together once it's free.

There's also a cost that's easy to miss. Split a task among three engineers and each one has to read the project and make model calls. A race even implements the same feature several times. Squads support budgets and configurable behavior for overruns. To keep spending in check, have the squad pause and ask you when it exceeds the budget.

## Acceptance checks and Sprint Harness

### How Legion decides an operation is complete

Two engineers might both report “Tests passed” when each worktree contains only one export format. Test the combined code and you may find only one format works because both used the same registration name.

Legion stores a set of acceptance commands in the squad configuration. The interface calls them “Campaign objectives.” Click “Debrief” and the service runs each command in its designated project directory, such as `npm test` in the frontend directory and `go test ./...` in the Go service directory. The directories under test must already contain the changes you intend to ship together.

The [debrief results](https://github.com/yetone/alma/blob/e41fc31d3562406bacd6344a3b66081da82242f7/server-go/internal/legion/ops.go#L326-L373) determine what happens to the operation next.

- If any check fails, the operation stays open. You can send the failure details to the responsible member and rerun the checks after the fix.
- If every command passes and the squad also requires sign-off, a recorded sign-off is still required to close the operation.
- If no acceptance commands are configured, the sign-off record determines whether the operation passes.

That [sign-off can come from a reviewer agent](https://github.com/yetone/alma/blob/e41fc31d3562406bacd6344a3b66081da82242f7/server-go/internal/legion/core.go#L883-L889). Teams that require a person to approve a production release should keep a human approval step in their release process.

### How Sprint Harness retries a stage

**Sprint Harness** is useful when a task has several sequential stages and each needs criteria defined up front, a deliverable, and an evaluation against each criterion. It's an [optional execution mode for Task](https://github.com/yetone/alma/blob/e41fc31d3562406bacd6344a3b66081da82242f7/electron/tools/task.ts#L70-L82) that you can use without setting up a Legion squad. It takes an explicit user request for staged execution and acceptance checks, plus an agent call to Task with `handoff.harness.enabled` set to `true`, to start this workflow.

![The planner lists acceptance criteria for each stage. The executor submits the result, and the evaluator checks each criterion and sends specific feedback to the executor if the stage fails.](/figures/alma-harness/sprint.webp)

Take an archive export. The first stage checks that the archive contains every selected file. After extraction, the second stage checks two things. Did any Chinese filenames change? Do the file contents match the originals?

What if the evaluator scores only the filenames and still marks the overall result as a pass? Alma [checks the evaluation report criterion by criterion](https://github.com/yetone/alma/blob/e41fc31d3562406bacd6344a3b66081da82242f7/electron/tools/harnessGrading.ts#L12-L60) against the plan. Each criterion must have exactly one score, meet the score threshold, and be marked as passed. Leave out the file contents and the stage fails.

This catches missing evaluations. If the evaluator gives both criteria high marks without ever comparing the files, the scores alone won't tell you. For a question with a definite answer, such as whether two files have identical contents, it's better to have a test compare them byte by byte.

A failed stage runs again with the feedback. [By default, each stage gets up to five attempts](https://github.com/yetone/alma/blob/e41fc31d3562406bacd6344a3b66081da82242f7/electron/tools/missionHarness.ts#L419-L482), including the first. Once those are exhausted, the current stage is marked as failed and later stages are skipped. Planning or execution errors can also end the process early.

In the original thread, Task can request that a previous job resume with [`handoff.harness.resume=true`](https://github.com/yetone/alma/blob/e41fc31d3562406bacd6344a3b66081da82242f7/electron/tools/task.ts#L251-L286). If the database still has the plan and valid acceptance records, it can skip passed stages and continue from the first unfinished one. Resumption works at the stage level. An extraction command interrupted halfway through may need to run again.

## Digital workers and scheduled tasks

Say you want an agent to look after dependency updates over the long term. Every day at a set time, it should check release notes and send changes worth knowing about to a team channel. Which parts of Alma do you need?

![A timer starts a turn on schedule. The agent uses skills and tools to process data and sends the result to the chosen channel. Each run gets its own record.](/figures/alma-harness/schedule.webp)

A “digital worker” here is a way to use an agent. To give it an ongoing job, decide in advance when it works, which data it can access, what rules it should follow, and who receives the results.

### Triggering a run, doing the work, and delivering results

[Scheduled tasks](https://alma.now/docs/zh/features/scheduled-tasks) support one-time reminders, fixed intervals, and cron expressions. For example, `0 9 * * 1-5` means 9 a.m. Monday through Friday. If your team and the machine running the task are in different time zones, you can specify a time zone such as `Asia/Shanghai` for the task.

At the scheduled time, Alma starts a turn. Reminders can go back to the original conversation. Other scheduled jobs usually run in a new one. Tasks can use tools and skills, and results can go to Telegram, Discord, or WeChat if you've configured them. The run history shows the time, result, errors, and associated thread for each run. The default time limit is ten minutes per run, which you can adjust.

In the [task configuration](https://github.com/yetone/alma/blob/e41fc31d3562406bacd6344a3b66081da82242f7/electron/services/cronService.ts#L25-L90), starting an agent turn and choosing a delivery channel are independent settings. For example, rescheduling “Check dependency versions” to run on Mondays leaves the destination channel unchanged. If you want your standing squad to assess the risks of upgrading, you'll also need to launch a separate Legion operation.

### What Skills and MCP each provide

**A Skill records how to do a job.** A “Release digest” skill might specify that only stable releases count, breaking changes go first, and every finding includes the original text from the release notes. You can store project-specific skills under [`.alma/skills/`](https://alma.now/docs/zh/features/skills). Each skill has its own directory with a `SKILL.md` describing when to use it and what steps to follow.

**MCP makes tools available to call.** If your company already has a service that can look up releases by repository, expose that query to Alma through MCP. The Skill can say “Only consider this project's dependencies,” while the tool service restricts queries based on project identity. To change the digest format later, just update the instructions in the skill.

### Why a scheduled job still needs to track progress

Suppose the instructions read “Every weekday at 9 a.m., summarize the stable releases published in the past 24 hours.” On Monday morning, that window skips any release published on Saturday. The timer ran right on schedule every time and the daily digest still missed an update.

I'd keep a separate progress record for this digest with the last release ID successfully delivered. On the next run, I'd work backward from the latest release until I reached that ID, then summarize all the stable releases in between. If the query fails, I'd keep the old position so a failure to retrieve data doesn't turn into a report of “No updates.”

What if the digest was generated but the message never went out? Have the delivery service update progress only after it receives confirmation of success, and deduplicate retries by repository and release ID. **The scheduled task's history tells you which runs took place. The digest also needs to know which releases reached their recipients.** Your application needs to track that second piece of information.

If you run Alma only on a laptop, the timer stops when you close the lid and the laptop goes to sleep. For round-the-clock operation, move the job to an always-on Alma Server. Under “Settings → Scheduled Tasks,” you can check the last and next run times. Open a run record to return to the corresponding conversation.

## Integrating Alma with your application

### Should you give Alma tools or call Alma from your service?

| What the project needs | How to integrate |
| --- | --- |
| Reuse the team's procedures and output formats in Alma | Write them up as a project Skill |
| Let Alma query data in an existing application | Expose narrowly scoped tools through MCP and let the application service enforce access controls |
| Let people ask questions and track progress in the team's own interface | Have your backend call Alma Server's thread endpoints |
| Have the same squad handle recurring work on a project | Use Legion's dispatch and debrief features and keep a separate record of each operation |

The first two approaches let you keep Alma's existing interface. With the third, users interact with your product. Your backend needs to know which workspace each user can access, which conversations they can continue, and whether they can stop or approve an operation.

### What a single HTTP request can tell you

Suppose a user opens conversation 42 in your application. The backend checks ownership, then looks up the corresponding Alma `threadId`. Those two IDs can stay linked for the life of the conversation. Each question takes up just one turn.

Before sending, call [`GET /api/threads/{threadId}/run-status?reply=1`](https://github.com/yetone/alma/blob/e41fc31d3562406bacd6344a3b66081da82242f7/electron/threadFanout.ts#L235-L285) to read the thread status and record the `messageId` of the previous reply. Once you've confirmed the thread is idle, submit JSON containing `text` to [`POST /api/threads/{threadId}/send`](https://github.com/yetone/alma/blob/e41fc31d3562406bacd6344a3b66081da82242f7/electron/server.ts#L21746-L21862). Even if you've just checked, another client could still get a message in ahead of you.

| Send result | What the backend does next |
| --- | --- |
| `202` with `started: true` | A new turn has started. Keep polling the run status. |
| `200` with `steered: true` | The input was added to an ongoing turn. Track the result in the original thread. |
| `409` | The thread is busy. Keep the current input and avoid sending it twice. |

With multiple callers, the “latest reply” can easily belong to someone else's turn. In the examples below, one script has exclusive use of a thread and waits only if a new turn has started. It prints a new reply only when `busy` is false, `state` is `done`, and the reply ID differs from the previous one. A multi-user system also needs to serialize writes to each thread and isolate workspaces and tool credentials.

### Architectural trade-offs

One advantage of Alma is that existing coding assistants can keep their working environments. If your team has already configured models and tools on different computers, you can put those agents to work together right away. The trade-off is that each member may see different files, branches, and system dependencies. Make sure the directories tested in the squad's debrief contain the code you plan to ship.

Integrating with an application involves a similar trade-off. A read-only MCP tool is often enough to let an agent query a system. To bring the full agent experience into your product, your backend has to manage thread ownership, progress, concurrency, and authorization. The HTTP endpoints above come from the implementation in the version used here. Check request and response compatibility when you upgrade the service.

If you're displaying project progress, choose the right source. **Thread status tells you whether the current turn has finished. The board records whether the user accepted the card. The operation's debrief tells you whether the squad achieved its objective.** Those three moments are often a long way apart.

## Appendix · Running Alma locally and connecting to it

### Start your first conversation on the desktop

Download the macOS, Windows, or Linux desktop app from the [official website](https://alma.now/zh/#download). Under “Settings → Providers,” add a model provider you can use and follow the prompts to sign in or enter an API key. Start a conversation, choose a model that supports tool calls, and set a public project as the workspace.

> Read only the README in the project root and tell me how the author recommends starting the development server. Cite the relevant section. If the README doesn't say, tell me that.

Expand the tool card to see which file the agent actually read. Before using your own project, check which files you're allowed to share with the model provider. Content read locally can still end up in a model request.

### Set up a project squad

On your computer, open “Legion” in the Agent sidebar, choose a project, and select the one-click setup. Check each member's coding assistant, working directory, and acceptance commands. Set a budget, then click “Deploy” and enter the assignment. You can also start from scratch if you'd prefer to pick the members yourself.

If you have the Alma CLI installed, you can also create a squad and inspect its configuration from the project directory. The first command creates the squad and the second checks it.

```bash
alma legion init
alma legion status
```

Check the configuration before dispatching the squad. This step starts real work and may change files and use model credits.

```bash wrap
alma legion deploy "Add a test for Chinese column headers in CSV exports. Keep the existing output format."
```

### Start Alma Server on Linux

To keep scheduled tasks running while your laptop sleeps, deploy the service on an always-on Linux machine. Prepare the model configuration, skills, tool dependencies, and files the agent needs on the machine that will run the tasks.

For this example, use a Linux server with Docker and Compose installed. Download the [official Compose file](https://github.com/yetone/alma-releases/blob/main/docker/compose.yaml) into an empty directory.

```bash wrap
curl -fsSLO https://raw.githubusercontent.com/yetone/alma-releases/main/docker/compose.yaml
```

Open `compose.yaml` and find `ALMA_TOOL_APPROVAL` under `services.alma.environment`. The official example uses `auto`. For a first run, I'd change it to `ask` before starting the service so you can see which actions it requests.

```bash
docker compose up -d
```

This configuration stores the container's `/home/alma` in the `alma` volume declared in Compose. Keep that volume when recreating the container so the service can continue using the same data.

By default, the service listens on `127.0.0.1:23001`. Open a terminal on your own computer and replace `user@server` below with the username and address you normally use to log in to the server.

```bash
ssh -N -L 23001:127.0.0.1:23001 user@server
```

Leave that terminal open and visit `http://127.0.0.1:23001` in your local browser. This port gives you control over Alma, including the ability to run commands as the service process. Keep it bound to localhost and connect over SSH. Don't expose the control port directly to the public internet.

### Call Alma from Python or Node.js

First, create a dedicated thread in Alma and choose a model. If you have the CLI, use `alma threads` to find the thread ID and `alma thread info "YOUR_THREAD_ID"` to check it. The examples connect to `127.0.0.1:23001` on your machine by default. You can also use the SSH tunnel from the previous section.

[Download the Python and Node.js examples](/examples/alma-harness/clients.zip), unzip them, and open the `clients` directory. Both scripts use only the standard library. Run either one with your thread ID in place of the placeholder.

::tab
---
tabs: [Python, Node.js]
active: 1
---
#tab1
Requires Python 3.10 or later.

```bash
python3 ask.py "YOUR_THREAD_ID"
```

To check thread status first in your own program, you can call just the status endpoint.

```python wrap
import json
from urllib.request import urlopen

thread_id = "YOUR_THREAD_ID"
base = "http://127.0.0.1:23001"
url = f"{base}/api/threads/{thread_id}/run-status?reply=1"

with urlopen(url, timeout=10) as response:
    status = json.load(response)

print(status["state"], status["busy"])
```
#tab2
Requires Node.js 18 or later.

```bash
node ask.mjs "YOUR_THREAD_ID"
```

In your own ES module, use the built-in `fetch` to query thread status.

```javascript wrap
const threadId = 'YOUR_THREAD_ID'
const base = 'http://127.0.0.1:23001'
const url = base + '/api/threads/' + threadId + '/run-status?reply=1'

const response = await fetch(url, { signal: AbortSignal.timeout(10000) })
if (!response.ok) throw new Error('HTTP ' + response.status)
const status = await response.json()
console.log(status.state, status.busy)
```
::

Checking the status alone makes no model request. Running `ask.py` or `ask.mjs` from the download uses model credits. In the thread you specified, the script asks in Chinese, “Explain what a context window is in just one sentence.” It prints the new reply to the terminal. You'll also see the message in the original conversation.

If no result arrives after about two minutes, the script exits. The server may still be working, so check the original thread before deciding whether to send the question again.
