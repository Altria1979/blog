---
title: Pi Harness Features and Architecture
seoTitle: Inside Pi Harness — The Agent Loop, Session Trees, Extensions, and SDK Integration
description: Pi lets you explore several designs in one conversation. What happens to the model’s history and the code on disk when you switch branches? We’ll start with the session tree in the terminal, look at tool scheduling, skills, MCP, and subagents, then integrate Pi with Node.js and Python.
date: 2026-12-26
category: 技术
tags: [Pi, Agent, TypeScript, Node.js, Python, MCP]
cover: /images/posts/pi-harness/cover-b4bb733d.webp
coverFilter: brightness(0.8) saturate(1.05)
type: tech
locale: en
translationKey: pi-harness
---

[Pi](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/README.md) is a coding assistant that runs in your terminal. Open a project directory, pick a model, and ask it to read code, edit files, or run tests. You can also use Pi’s session API to bring those capabilities into your own editor or developer platform.

Pi has a command I particularly like for talking through design decisions. It’s called `/tree`.

Suppose we’re adding a time zone parameter to an export endpoint. I’ve just tracked down the callers, and I have two questions. How much code would have to change if clients sent the time zone with every request? Who would be affected if the server looked it up in the user’s settings instead? Both approaches draw on the same findings, and each leads to its own set of follow-up questions.

In Pi, I can finish exploring the first approach, use `/tree` to jump back to the message with the list of callers, and start exploring the second. The two conversations share the initial research, then branch off in different directions. I can always switch back to see why I ruled out an approach.

One detail is easy to miss. **Switching session branches changes the conversation the model sees. The code on disk stays as you left it.** To see how the two fit together, let’s look at how Pi manages sessions and gives the model access to files.

## What Pi Harness can do

A model can ask to open a file. The software around it decides which tool to use, how to feed the contents back to the model, and whether the record will be available in a later conversation. This runtime, which lets the model keep working across steps, is commonly called an **agent harness**. I’m using [Pi 1.12.0](https://github.com/earendil-works/pi/releases/tag/v1.12.0) here.

| What you want to do | What Pi provides |
| --- | --- |
| Search a project, edit files, and run tests | Terminal chat, file tools, and shell commands |
| Explore several approaches and pick up the next day | Saved sessions, branch switching, history restoration, and context compaction |
| Change the requirements partway through a task | Steering messages, queued follow-ups, and cancellation |
| Give the team a consistent review process | Project instructions, prompt templates, and skills loaded on demand |
| Connect internal services and control when a tool runs | MCP tools, TypeScript extensions, and tool call events |
| Add a coding assistant to your app | Command-line output, bidirectional RPC, and a TypeScript SDK |

### Try it in the terminal

If you have Node.js 22.19 or later, you can [install Pi](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/quickstart.md) with npm. Run these commands in the project directory you want to explore.

```bash
npm install -g --ignore-scripts @earendil-works/pi-coding-agent@1.12.0
pi --no-extensions --tools read,grep,find,ls
```

The first time you open Pi, use `/login` to sign in to a supported model provider, or configure the provider’s API key ahead of time. Use `/model` to pick a model that supports tool calls. Then ask a question you can easily verify in your project.

> How do I run a single test file in this project? Find the test script and its configuration, give me a command I can run as is, and show me what you based it on.

We gave the model just four tools this time. `ls` lists directories, `find` looks up files by name, `grep` searches their contents, and `read` opens a file. With those four tools, it can find the test command but has no way to run it.

If you just type `pi`, the default tools are `read`, `bash`, `edit`, and `write`. Because `bash` can run arbitrary shell commands, removing only `edit` and `write` still leaves a way to change files. The command above also uses `--no-extensions` to disable automatically loaded extensions, including built-in MCP support. The [tool list](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/cli.md#tools) controls which operations the model can request. Operating system permissions still determine which directories and credentials the process can access.

## System architecture

If you replace the terminal with a web interface, how much of Pi can you reuse? That depends on how much work your app wants to take on. The diagram shows two integration paths. On the right is the ready-to-use coding assistant. On the left is an app that defines its own tools and session rules.

![Pi’s coding assistant and a custom app can share the execution loop in pi-agent-core and access models through pi-ai.](/figures/pi-harness/architecture.webp)

### pi-coding-agent manages a coding session

What you launch in the terminal is [`pi-coding-agent`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/how-pi-works.md). It provides file tools, project configuration, session history, and an extension system. The CLI, RPC interface, and SDK all give you access to this layer.

Two objects here have very similar names. **AgentSession** manages the live conversation. It tracks the selected model, available tools, queued messages, and when to compact the context. **SessionManager** manages the tree of session entries. It knows which node you’re on and can follow the parent links to recover the history of that branch.

So if you add a “Switch approach” button to a web page, the backend needs to switch Pi’s active session branch. Simply hiding a few messages in the UI leaves the model with the same history on the next request.

### pi-agent-core coordinates the model and tools

[`pi-agent-core`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/agent/README.md) runs the execution loop. When the model asks to search the code, Core looks up the function by tool name, validates the arguments, schedules the call, and adds the result to the message list. An app can subscribe to events to show which tool is running, what it returns, and the answer as it streams in.

Core itself has no idea which project `grep` should search. On the right, Pi’s coding assistant sets up the tools and working directory. On the left, a custom app could give Core a single lookup function that finds callers through an existing code index. If you use Core directly, your app decides which messages to keep and how to restore a session.

### pi-ai talks to model providers

[`pi-ai`](https://github.com/earendil-works/pi/blob/v1.12.0/packages/ai/README.md) converts messages and tool definitions into requests each provider accepts. It then normalizes the text chunks, tool calls, and stop reasons the providers send back into a common format.

Say you switch providers with `/model`. The call sites you found earlier are still in the session. How much history the new model can read and whether it can keep using tools depend on its context window and tool support. Whether the search runs against local files or a remote index depends on which tool the layer above registered.

**All three layers can run in a single Node.js process.** With the SDK, Pi shares a process with your app. With RPC, your app starts a separate Pi child process and exchanges messages over its standard input and output. Both options give you a full coding session.

## How the agent loop handles a query

Back to the export endpoint. Suppose we have two call sites, one for CSV exports and one for PDF. We ask Pi, “Where do we call `POST /v1/exports`, and which callers still omit `timeZone`?”

![The model requests a search. Pi runs it and returns the results. The model can answer from those results or keep looking.](/figures/pi-harness/loop.webp)

If the request parameters are written directly at both call sites, Pi may be able to answer in two turns.

| Turn | What the model receives | What happens next |
| --- | --- | --- |
| First | The user’s question, project instructions, and available tools | The model asks `grep` to search for the endpoint path. Pi runs the search and records two matching lines in the session. |
| Second | The original question, the tool call, and the search results | The model compares the two request bodies and points out that CSV omits the time zone while PDF explicitly passes `UTC`. |

If the search turns up only `post(url, options)`, drawing a conclusion from that line alone could easily give you the wrong answer. The model can use `read` to open the function that builds `options` and check whether it adds the time zone there. **One question can trigger several model requests, each of which can draw on earlier tool results.** That cycle is the agent loop.

A single model response can also contain several tool calls. If the two call sites are in separate files, Pi can read them in parallel by default. If the second search needs a function name from the first, the model has to wait for that result before requesting another search on the next turn.

### Changing the instructions mid-task

![Steering the current task, queuing a follow-up, and stopping execution are three distinct actions.](/figures/pi-harness/state.webp)

While Pi is looking up callers, you can type another message. With the [default terminal shortcuts](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/usage.md), the key you press determines when it takes effect.

- **Enter** sends a steering message. For example, “Only look at publicly released clients.” Once the current turn’s tool calls finish, the model continues with that constraint in mind.
- **Alt + Enter** sends a follow-up. For example, “When you’re done, suggest a migration plan.” Pi finishes the work at hand before moving on to the next task.
- **Esc** asks Pi to stop the current task. Stopping leaves any writes already made to disk in place.

In a chat UI of my own, I’d label the first two actions “Update instructions” and “Queue message.” When someone types “Hold off on editing the code,” they need to know whether Pi will get that message before it finishes making the edits.

## Session trees and context compaction

By default, Pi stores sessions under `~/.pi/agent/sessions/`, organized by working directory. Each session gets one JSONL file with a JSON entry on each line. Each entry has its own ID and records its parent’s ID. Follow the parent links back and you can see where the branch began.

Here’s a rough sketch of the two time zone approaches from the opening example, with the intervening tool calls left out.

```text
Find callers of the export endpoint
└─ CSV omits the time zone, PDF passes UTC
   ├─ Option A — Have clients send the time zone
   │  └─ How do we support older clients?
   └─ Option B — Read the time zone from user settings
      └─ Whose settings do we use for scheduled exports?
```

### Revisit an earlier answer or start a separate session?

Select “CSV omits the time zone, PDF passes UTC” in `/tree` and you can start asking about option B from there. If you select one of your own questions, Pi puts the original text back into the input box. Edit and resend it to create another branch.

As you explore option B, the search results shared by both branches remain available. The model won’t receive the entire discussion that followed on branch A. If you choose to generate a summary when leaving a branch, Pi can carry the key findings over to the new one.

| Action | Result |
| --- | --- |
| `/tree` | Switch branches within the same session history |
| `/fork` | Start a separate session from an earlier user message |
| `/clone` | Copy the current branch into a new session and pick up where you left off |
| `pi --continue` | Reopen the most recent session for the current directory in the terminal |
| `pi --resume` | Choose a saved session to resume |

If you’ve already edited `csv.ts` on branch A, you’ll see those edits when you switch to B and read the file. For discussing designs, `/tree` is enough. To run both implementations, you can use Git worktrees to create two working directories and launch Pi in each.

### How much of the saved history can the model see at once?

The [session file](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/sessions.md) keeps the entire discussion. Each request to the model has a limited context window. Along with the conversation on the current branch, it needs to fit system instructions, project conventions, tool descriptions, and tool results.

As you approach the limit, Pi automatically [compacts the context](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/compaction.md), summarizing older material to make room for recent messages. You can also tell Pi what to focus on in the summary.

```text
/compact Keep the filenames for both call sites, the time zone parameters, and the compatibility requirements for older clients
```

After compaction, the original entries remain in the session tree. If you want to know why Pi said yesterday that CSV omitted the time zone, go back to the search results from that turn. If you want to know whether it’s fixed in today’s version, have Pi check the files again.

## What skills, extensions, and MCP each do

Suppose the team wants a compatibility report before every API change. It should list call sites, missing parameters, and affected clients. The callers are scattered across several repositories, and the team already has a cross-repository search service. Finally, a developer needs to approve the report before it’s written to disk.

Pi handles each of these three requirements in a different place.

### Define the review process in a skill

A rule that always applies, such as “Interpret all export times in the user’s selected time zone,” can go in the project’s `AGENTS.md`. The detailed compatibility review only comes up when changing an API, so it’s a good fit for a separate [skill](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/skills.md).

Create `.pi/skills/api-review/SKILL.md` in your project.

```markdown [SKILL.md] wrap
---
name: api-review
description: Check compatibility with existing callers when adding a required API parameter.
---

1. Locate the endpoint definition and every call site you can find.
2. Trace where the request parameters come from. Check whether a shared request function fills in defaults.
3. Group the findings under “Present,” “Confirmed missing,” and “Needs verification.” Include filenames and line numbers.
4. Report only the review findings. Wait for the user to decide whether to make changes.
```

Once you’ve marked the project as trusted and loaded its resources, enter `/reload`, then send `/skill:api-review Check the new timeZone parameter on POST /v1/exports`.

Normally, Pi gives the model just the name, description, and path of each available skill. It reads the full instructions when it needs that skill. You can also invoke one by name, as we did above. When the team changes its review criteria, you only need to edit this file.

### Search other repositories with MCP

The skill says to find all callers, but the current directory might contain only the server code. To find clients in another repository, you also need a tool with access to that repository.

[MCP (Model Context Protocol)](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/mcp.md) lets Pi call tools provided by external services. This version of the Pi CLI ships with an MCP extension that can start local processes or connect to remote HTTP services. If your team’s code index already exposes an MCP endpoint, replace the example URL below with that endpoint and run the command in your project directory.

```bash
pi mcp add -l code-search --url https://example.com/mcp
```

The `-l` flag writes the configuration to `.pi/mcp.json` in the current project. Restart `pi`, trust the project, and check the connection with `/mcp`. Leave off `--no-extensions` this time, since it would disable the built-in MCP extension too.

If the code index offers dozens of search tools, Pi has several ways to make them available to the model.

| Mode | How the model calls tools |
| --- | --- |
| `direct` | The model sees tool names and parameters up front. This works well for a small set of frequent queries. |
| `deferred` | The model first finds a matching tool with `tool_search` and receives its definition on the next request. |
| `codemode` | The model writes a small program to call tools. The program can combine the results and return a summary to the model. This is the default in this version. |

The index service ultimately decides which repositories a caller can search based on their identity. Even if you change “all callers” in the skill to “all projects,” the service should return only what that person is authorized to see.

### Control writes with an extension

The last step in the skill says to wait for the user’s decision. If your product requires confirmation for every file write, you can enforce it in code before the tool runs.

Pi [extensions](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/extensions.md#tool_call) are TypeScript modules loaded into the Pi process. This one handles only the built-in `write` and `edit` tools. Save it as `confirm.ts` in your project.

```typescript [confirm.ts] wrap
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function confirmChanges(pi: ExtensionAPI) {
  pi.on("tool_call", async (event, ctx) => {
    if (event.toolName !== "write" && event.toolName !== "edit") return;

    const path = String(event.input.path);
    const ok = ctx.hasUI && await ctx.ui.confirm("Allow changes to this file?", path);
    if (!ok) return { block: true, reason: "The user did not authorize this change." };
  });
}
```

```bash
pi --no-extensions -e ./confirm.ts --tools read,grep,find,ls,edit,write
```

Here `-e` explicitly loads a single extension while automatic extension loading is disabled. In a new session, try asking, “Find the command for running this project’s tests and write it to report.md.” When Pi requests a write, the terminal shows the target path. Decline and the extension blocks the write and sends the reason back to the model.

This dialog only asks you to confirm the path. To review the report’s contents, you’d also need to display the text or a diff. I deliberately left `bash` out of the command because it would let the model write files through the shell. Extensions themselves run with the Pi process’s permissions, so check what code a third-party extension runs before loading it.

## How Pi coordinates multiple agents

A session tree works well for one person exploring different approaches. If you want two assistants to work at once, one investigating the client and the other the server, each needs its own execution loop.

Pi 1.12.0 leaves this to extensions. The Pi project provides an installable [subagent example](https://github.com/earendil-works/pi/tree/v1.12.0/packages/coding-agent/examples/extensions/subagent). Installing it gives the main agent a tool called `subagent`. Each time the agent delegates work, the extension starts a separate Pi child process. Each subagent has its own instructions, tool list, and context.

For example, if the main agent needs to assess whether we can make the time zone mandatory, it can separate the investigation from the review.

| Assignment | Available material | Findings to return |
| --- | --- | --- |
| Investigate clients | Call sites in each version | Which clients omit the time zone and which fill it in automatically |
| Investigate the server | Endpoint definition and defaulting logic | How the current version handles a missing time zone |
| Review compatibility | Findings from both investigations | Which versions are affected and what else we need to know to decide how long to support them |

The first two tasks can run in parallel. The review needs both sets of findings, so the main agent can delegate it once both are in, or you can chain steps that depend on each other. Each child process handles its own tool output, and the main agent combines the findings and supporting evidence it gets back. The official example starts child processes with `--no-session`, so once they exit, there’s no separate session to resume for each specialist.

Separate processes isolate the models’ contexts, but both can still operate on the same directory. For the investigation, search and read tools are enough. If both agents will edit code at once, give them separate working directories and agree on who will merge the changes and run the tests.

## Integrating Pi into your project

If you already have an app, start by deciding how much interaction it needs with Pi.

| What the app needs | How to integrate |
| --- | --- |
| Run a script once and get only the final answer | `pi -p "question"` |
| Receive text, tool calls, and results in chronological order | Run `pi --mode json "question"` and read events line by line from standard output |
| Keep a session alive in the process and continue on the next message | Use the `pi-coding-agent` SDK in Node.js |
| Ask questions, add instructions, and handle confirmations from Python or another language | Use `pi --mode rpc` for two-way communication with a long-running child process |
| Reuse the execution loop in an app that already manages sessions | Use `pi-agent-core` directly and supply your own tools and message history |

### Create a session directly in Node.js

In an existing Node.js project, run `npm install --ignore-scripts @earendil-works/pi-coding-agent@1.12.0`. Save the code below as `review.mjs`. Using an account with a model already configured, run `node review.mjs` in the project directory you want to inspect.

```javascript [review.mjs] wrap
import { createAgentSession, SessionManager } from "@earendil-works/pi-coding-agent";

const { session } = await createAgentSession({
  cwd: process.cwd(),
  tools: ["read", "grep", "find", "ls"],
  sessionManager: SessionManager.inMemory(),
});

try {
  session.subscribe(event => {
    if (event.type === "tool_execution_start") {
      console.error("Calling tool", event.toolName);
    }
  });
  await session.prompt("How do I run a single test file in this project? Show me what you based your answer on.");
  console.log(session.getLastAssistantText());
} finally {
  session.dispose();
}
```

To follow up with “Does the configuration exclude any test directories?”, call `session.prompt()` again on the same session before `dispose()`. This example uses an in-memory session, so the history disappears when the process exits. To pick up in a different process, use a persistent [SessionManager](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/sdk.md#sessionmanager-api) and have your app keep track of which Pi session belongs to each user and project.

A common question when moving from the CLI to the SDK is “I already configured MCP. Where did my tools go?” The CLI automatically sets up the MCP, `codemode`, and `tool_search` extensions. The SDK leaves them out by default. Add the relevant extensions explicitly to the resource loader and call `session.bindExtensions()` so that MCP services connect when the session starts. The [official SDK example](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/examples/sdk/14-codemode-mcp.ts) shows the full configuration.

### Control Pi from Python over RPC

A Python backend can launch `pi --mode rpc` directly. Here, RPC means [sending commands and receiving events over standard input and output](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/rpc.md). Both sides read and write one JSON object per line, saving you the work of deploying a separate HTTP service.

The command below submits a question to Pi. The client assigns the command its `id`.

```json
{"type":"prompt","id":"q1","message":"How do I run a single test file in this project? Show me what you based your answer on."}
```

Pi returns a `response` with the same `id`. A value of `success: true` means Pi accepted the command. Tool calls and the answer then produce a stream of events. These [events](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/json.md) are particularly useful for a page that displays progress.

| Incoming event | What the UI should do |
| --- | --- |
| `text_delta` in `message_update` | Append the next piece of the answer. |
| `tool_execution_start` | Show the requested tool. An extension could still block the call at this point. |
| `tool_execution_end` | Match the operation by `toolCallId` and display the result or error. |
| `turn_end` | Mark the model response and its tool calls as complete for this turn. Another model request may follow. |
| `agent_end` | The underlying execution loop has ended. The session may still retry automatically or process queued messages. |
| `agent_settled` | This run of the session won’t continue automatically. Check `aborted` and the stop reason on the last assistant message to determine the outcome. |

::folding{title="Show the Python example for asking a question and reading the answer"}
Once you’ve installed the Pi CLI and configured a model as above, save this code as `review.py` and run `python3 review.py` in your project directory. The example handles a single question, with extensions and session persistence disabled.

```python [review.py] wrap
import json
import subprocess

command = [
    "pi", "--mode", "rpc", "--no-session", "--no-extensions",
    "--tools", "read,grep,find,ls",
]
request = {
    "type": "prompt", "id": "q1",
    "message": "How do I run a single test file in this project? Show me what you based your answer on.",
}

with subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as pi:
    pi.stdin.write(json.dumps(request).encode() + b"\n")
    pi.stdin.flush()
    last = settled = None
    for line in pi.stdout:
        event = json.loads(line)
        kind = event["type"]
        if kind == "response" and event.get("id") == request["id"] and not event["success"]:
            raise RuntimeError(event["error"])
        elif kind == "message_end" and event["message"]["role"] == "assistant":
            last = event["message"]
        elif kind == "agent_settled":
            settled = event
            pi.stdin.close()

    if pi.wait() or not settled or settled["aborted"]:
        raise RuntimeError("Pi was interrupted or exited abnormally")
    if not last or last["stopReason"] != "stop":
        raise RuntimeError("Pi did not return a complete answer")
    print("".join(p["text"] for p in last["content"] if p["type"] == "text"))
```
::

Since the example asks just one question, it closes standard input when it receives `agent_settled`, reads the remaining output, and waits for the child process to exit. A chat app can keep the connection open and continue the same session. Ordinary session events usually lack a command ID, so the backend needs to remember whose session each connection belongs to.

If you need write confirmation, add `-e ./confirm.ts` at startup, include `edit,write` in the tool list, and handle [interaction requests from the extension](https://github.com/earendil-works/pi/blob/v1.12.0/packages/coding-agent/docs/rpc-extension-ui.md). When an `extension_ui_request` asks for `confirm`, the client should show the question to the user and reply with an `extension_ui_response` using **the confirmation request’s own ID**. If the client only reads output and never sends the choice back, Pi will keep waiting.

## When to use pi-agent-core directly

To put Pi in a web app, the SDK and RPC approaches above already preserve its session tree, tools, and context compaction. Now imagine your product already has its own session and approval systems, and all you want is for the model to call two business functions. That’s when the path on the left of the architecture diagram comes in.

[Download the Node.js and Python sample project](/examples/pi-harness/pi-harness.zip). Unzip it, change into the `pi-harness` directory, and make sure you have Node.js 24.3 or later and npm. By default, the example simulates the model with scripted responses. Local tools perform real file searches and writes. You won’t need an API key.

```bash
npm ci --ignore-scripts
node src/first.ts
npm start -- --task review-a
```

The first command installs dependencies. The second has Core call just `find_callers` to inspect the two bundled files. Line 4 of `csv.ts` omits `timeZone`, and line 4 of `pdf.ts` passes `UTC`. The third command also registers a `save_report` tool. The terminal shows the report before writing it. The prompts in the sample project are in Chinese.

![The sample app displays the full report before saving. The user can decline the write and still see the search results.](/figures/pi-harness/approval.webp)

Type `n` in the terminal and you can still read the results, but the app won’t create `report.md`. This uses Core’s `beforeToolCall` callback. The example waits there for a decision. If the user declines, it blocks the tool call and keeps the search results separately for display. Drafts and activity logs may still be saved locally.

### Resuming a session and resuming a task

Suppose you type `y` to save the report, close the program, and run it again with the same task ID. How does it know if the previous write succeeded?

![Session history records the discussion. The sample app separately stores task state and a write receipt to verify the file.](/figures/pi-harness/storage.webp)

Reopening the Pi session tells you what the model said at the time. To check whether the file is still there and whether it has changed, the example looks in `.runs/review-a/` and compares the actual `report.md` with the approved text and the write receipt. If the report matches the approved text and the program simply didn’t get a chance to record the receipt, it can do so now. If the file has changed, the program stops.

You’ll find this check in `src/storage.ts` in the example. If you later replace “save report” with “submit code review,” the equivalent would be to save the review ID and check the review system before retrying.

### Calling the two custom tools from Python

Run `python3 client.py` with Python 3.10 or later. It starts the example’s Node.js service, receives tool progress and a report preview over a local HTTP connection, and sends the user’s decision back.

![The example’s Python client communicates with a Node.js service over HTTP. The Node.js process runs Core and the two custom tools.](/figures/pi-harness/bridge.webp)

This example needs a Node.js service because the app itself implements `find_callers`, `save_report`, and write receipts. The earlier Python example launched Pi’s official coding assistant directly. Each entry point corresponds to one path in the architecture diagram.

Back to the time zone question we started with. To compare two designs, it’s easiest to discuss them in the same session tree. To edit the code and run tests independently, give each one a separate working directory. To find out which design you finally chose and which code you committed, look at the repository history. **Pi remembers how you arrived at the design. Git remembers what changed in the project.**
