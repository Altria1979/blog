---
title: Codex Harness Features and Architecture
seoTitle: How the Codex Harness Works, from the Agent Loop and Subagents to App Server Integration
description: Why does the startup log still say 30 seconds when the config file says 5? Follow Codex as it reads code, calls tools, delegates work, and resumes a thread. Then connect to App Server with Python or Node.js.
date: 2026-12-25
category: 技术
tags: [Codex, Agent, Python, Node.js, MCP]
cover: /images/posts/codex-harness/cover-c7e036ba.webp
coverFilter: brightness(0.79) saturate(1.1)
type: tech
locale: en
translationKey: codex-harness
---

[Codex](https://github.com/openai/codex) is OpenAI’s coding agent. Open a project in your terminal, editor, or desktop app and ask it to explain the code, edit files, or run tests. You can also have it review your changes before you commit.

Say you’ve changed the request timeout in a configuration file from 30 seconds to 5. You restart the service and the log still says 30 seconds.

Ask a model about the problem and it might list a few common causes. Give Codex access to the project too, and it can work backward from the line that prints the timeout, read the startup script, check the order in which settings load, and run a test to see when it can reproduce that 30-second value.

The model uses each clue to decide where to look next. The [Codex Harness](https://openai.com/index/unlocking-the-codex-harness/) does the work. It runs searches in the project, sends the code it finds back to the model, and keeps track of the files it has checked. When an operation needs your permission, it waits for you to approve it. You get this runtime when you install Codex.

To bring those capabilities into your own product, Codex provides a background process called **App Server**. At the end of this guide, you’ll find clients in Python and Node.js and a look at how two projects handle conversations and approvals.

## What you can do with the Codex Harness

| Task | How Codex can help |
| --- | --- |
| Get to know a project | Trace execution from the entry point to the implementation and list the calls in order, with file names and line numbers |
| Diagnose a problem | Search the code, run a command that reproduces the issue, and use the output to narrow down the cause |
| Make and verify changes | Edit code and add tests in a writable workspace, then keep fixing issues if the tests fail |
| Review changes | Inspect uncommitted work or compare against a target branch to spot potential regressions |
| Pick up where you left off | Reopen yesterday’s conversation and build on its findings, or explore two approaches from the same history |
| Reuse your team’s expertise | Load project conventions, follow the team’s troubleshooting steps, and call tools provided by external systems |
| Investigate in parallel | Have subagents examine different modules and let the main agent bring their findings together |

### Try it in your own project

For everyday use, follow the [installation guide](https://learn.chatgpt.com/docs/codex/cli) to install the stable release. The commands and protocol in this article are for [0.181.0-alpha.22](https://github.com/openai/codex/releases/tag/rust-v0.181.0-alpha.22). On macOS or Linux with npm installed, you can put this prerelease in its own directory. The change to your search path applies only to the current shell.

```bash wrap
npm install --prefix "$HOME/.local/share/codex-alpha22" @openai/codex@0.181.0-alpha.22
export PATH="$HOME/.local/share/codex-alpha22/node_modules/.bin:$PATH"
codex login
```

If you’re using an OpenAI model, follow the prompts to [sign in](https://learn.chatgpt.com/docs/auth) with your ChatGPT account or an API key. For another provider, skip the last line and follow the [model configuration instructions](#switching-to-qwen-or-deepseek) below. If you just want the native executable, download the binary for your platform from the release page.

Open a terminal in a Git repository you can share with the model and run `codex` to start chatting. For the timeout issue, you might start with this prompt.

> Find the line that logs the timeout when the service starts and trace the value back to its source. List the files, line numbers, and order of precedence for the settings. Don’t change any code yet.

To limit local commands to read-only access, start Codex with `codex --sandbox read-only --ask-for-approval never`. Here, `never` means Codex won’t request additional permissions. Even when every command runs locally, Codex may send relevant code and command output to the model provider.

To review a teammate’s fix, switch to their branch and run `codex review --base main` to compare it against `main`. For changes still in your working tree, use `codex review --uncommitted`.

## System architecture

As Codex investigates, you’ll see the command it’s running. Sometimes a dialog pops up first, asking whether it can run the command at all. Where do those two kinds of messages come from?

Codex uses the same execution logic in the terminal and on a website you build yourself. The website has one extra job. It needs to send the user’s question from the browser to the machine running Codex and show the user what happens there. The diagram shows how that setup works.

![The website backend passes requests to App Server. Codex Core runs in the same process, calls the model, executes tools, and saves conversation history.](/figures/codex-harness/architecture.webp)

**The host application manages users and projects.** In this diagram, the host is the website. Its backend checks whether the user can access the project, then locates the working directory on the machine running Codex. The website manages the project name, conversation list, and approval buttons you see in the browser.

**App Server accepts requests, coordinates conversations, and sends events back.** A single long-running process can host several Codex threads at once. When a question comes in, App Server routes the input to the right thread. When a command starts, it sends progress updates to the website. If an action needs approval, App Server sends the website a request of its own and waits for a reply.

**Codex Core runs the agent.** This engine lives inside the App Server process. Its Thread Manager keeps separate runtime state for each thread. Core uses each thread’s history to prepare the next model request, schedules tools, and writes new execution records back to that thread. [OpenAI’s architecture overview](https://openai.com/index/unlocking-the-codex-harness/) shows how these components work together.

In the diagram, `stdio` refers to the child process’s standard input and output. `JSON-RPC` defines how the two sides exchange requests and results. These connect the website backend to App Server. Core uses a separate connection to call the model, so searches can run on the machine hosting the project even when the model runs in the cloud.

## Tracing a bug through the agent loop

Back to those 30 seconds. Suppose `main.py` writes the startup log and the model’s first search turns up this line.

```python [main.py · Logging the timeout]
print("request timeout:", settings["timeout_seconds"])
```

Neither 30 nor 5 appears here. The next question is where `settings` comes from. The model asks to read the initialization code, learns that `load_settings()` produces `settings`, and goes looking for the function definition.

![Core sends the question and project rules to the model. The model proposes a tool call. Core applies the current policy, runs the tool if allowed, and includes the result or error in the next request.](/figures/codex-harness/agent-loop.webp)

This cycle is the [agent loop](https://openai.com/index/unrolling-the-codex-agent-loop/). Before each call to the model, Core assembles the **context**, including the current question, relevant message history, project rules, and available tools. The model can answer directly or request one or more tool calls.

Suppose the model wants to run `rg -n 'def load_settings'` in the repository. Core runs the search with the current permissions. The output serves two purposes.

- In the interface, you see the command start, followed by the search results and exit status.
- In the next request, the model sees the tool call and its result. It can open a file from the results or try another search term if there were no matches.

Eventually, the search leads to this line in the function that loads the configuration.

```python [settings.py · Selecting the value] wrap
timeout = int(os.environ.get("REQUEST_TIMEOUT", config["timeout_seconds"]))
```

Whenever the process has `REQUEST_TIMEOUT` set, that value takes precedence. The 5 seconds in the file is the fallback.

**We’ve established the order of precedence. We still need one piece of evidence to explain why production shows exactly 30 seconds.** Did the deployment set `REQUEST_TIMEOUT=30` for this process? If Codex can only read the repository, it can point you to the next place to check. Printing the variable on a development machine will only tell you its value there.

::folding{title="Reproduce the 5-second and 30-second results in a few lines of Python"}
Put these three files in the same empty directory. All you need is Python 3. The example runs independently of Codex and any model service.

```json [config.json]
{"timeout_seconds": 5}
```

```python [settings.py] wrap
import json
import os
from pathlib import Path


def load_settings():
    path = Path(__file__).with_name("config.json")
    config = json.loads(path.read_text(encoding="utf-8"))
    timeout = int(os.environ.get("REQUEST_TIMEOUT", config["timeout_seconds"]))
    return {"timeout_seconds": timeout}
```

```python [main.py]
from settings import load_settings

settings = load_settings()
print("request timeout:", settings["timeout_seconds"])
```

In a macOS or Linux terminal, the first command prints 5 and the second prints 30. Both runs read the same configuration file.

```bash
env -u REQUEST_TIMEOUT python3 main.py
REQUEST_TIMEOUT=30 python3 main.py
```
::

By the time you get an answer to one question, the model may have run several times. A new constraint you add along the way, an error from a tool, or the reason an action was denied can all change the course of the investigation.

## Project rules, skills, and tools

If your team often investigates the same kind of problem, you may find yourself repeating instructions about where to start, which values to keep out of the output, and where to look up production settings. There are three places to put that information.

![A skill describes the steps to follow. MCP connects external tools. The sandbox limits local execution, and the approval policy determines when to ask for confirmation.](/figures/codex-harness/capabilities.webp)

### Put standing instructions in AGENTS.md

A repository’s [AGENTS.md](https://learn.chatgpt.com/docs/agent-configuration/agents-md) is a good place to document the test command, identify generated directories, and list files to avoid when checking settings. At startup, Codex reads the instructions that apply along the path from the repository root to the current working directory. Subdirectories can add their own conventions.

Say the frontend and backend live in the same repository. The root file might say, “Keep credentials out of the output.” The backend directory might add, “After changing the configuration loader, run the precedence tests.” Start Codex in the backend directory and it’ll pick up both instructions.

### Turn the steps for tracing configuration into a skill

A [skill](https://learn.chatgpt.com/docs/build-skills) is a set of instructions Codex can load on demand. You can include scripts and reference material too. Save this one in `.agents/skills/trace-config/SKILL.md` in the project.

```markdown [SKILL.md] wrap
---
name: trace-config
description: Trace a setting to its source and distinguish defaults in code from deployment overrides.
---

1. Work backward from the line that uses the setting and list the sources in order of precedence.
2. Verify the order with two sets of inputs. Include file names and line numbers.
3. In a separate list, note what still needs to be checked in the deployment environment. Keep credentials out of the output.
```

Next time, type “`$trace-config` Help me trace the request timeout” in Codex. Once Codex selects the skill, it reads the full instructions. When the team changes its procedure, there’s only one file to update.

### Connect to external systems with MCP

The [Model Context Protocol (MCP)](https://learn.chatgpt.com/docs/extend/mcp) lets Codex call tools provided by external services. Suppose your deployment platform offers a read-only lookup. Given a service name, release version, and setting, it can tell you whether that release overrides the value.

A reply as short as “Production sets `REQUEST_TIMEOUT=30` via a deployment variable” gives us the missing evidence. The full list of environment variables can stay on the deployment platform. For credentials, the tool could even return just the source and whether the setting exists.

### Who decides whether a command can run?

The [sandbox](https://openai.com/index/inside-the-codex-sandbox/) limits which directories local commands can read and write and whether they can access the network. The [approval policy](https://learn.chatgpt.com/docs/agent-approvals-security) determines whether an operation can request additional permissions and who can approve it.

Suppose the sandbox allows searches in the repository but restricts network access. With the `never` setting we used earlier, a network restriction won’t trigger a prompt. Switch to `on-request` and Codex can ask for permission to download test dependencies. If you decline, Codex can keep analyzing local code and tell you which tests it couldn’t run.

One distinction is easy to miss. A remote MCP service may have write access even when local commands can only read files. The deployment platform needs to check the user, project, and permitted actions itself. Instructions in `AGENTS.md` can’t enforce those permissions.

## What gets saved in a conversation?

On day one, you work out how the timeout is set. The next day you ask, “Can you add a test to lock in that order of precedence?” How does Codex know which order you mean?

![A thread can contain multiple turns. Each prompt, command, file change, and reply within a turn can be recorded separately.](/figures/codex-harness/state.webp)

In Codex, the whole conversation is a **thread**. The investigation on day one and the request for a test on day two each take up a **turn**. Each prompt, command, file change, and reply within a turn is an **item**.

That’s why Codex can still be working after a check mark appears next to a command. The search has finished. Codex may still need to read a file, edit a test, and run another command.

### Resuming and forking threads

When you run Codex locally, Core saves the history of regular threads in the [Codex data directory](https://learn.chatgpt.com/docs/config-file/config-advanced). It defaults to `~/.codex`. Set `CODEX_HOME` to use another location. Run `codex resume` and select yesterday’s thread to ask a follow-up.

If the team is still debating whether to keep the environment variable’s priority or switch entirely to the configuration file, use `codex fork` to branch off a new thread. Both threads keep yesterday’s findings and save subsequent discussions separately.

**Forking a thread doesn’t copy the working directory.** If both approaches involve code changes, use Git worktrees to give each its own checkout. Otherwise, edits in one thread will change the files the other thread reads.

### How much of a long history can the model see?

The amount of information a model can process at once is called its context window. Files you’ve read, test output, and discussion all take up space. As the conversation grows, Core can compact earlier material into a summary to make room for the work ahead.

You might be able to scroll back to yesterday’s full test output while the model gets only the conclusion that the environment variable takes precedence. To check whether today’s version fixes the issue, the surest approach is to have Codex reread the current files and run the relevant tests.

## Dividing work among agents

For a single setting, it’s usually quicker to follow one call chain. If the same parameter appears in the server, deployment scripts, and tests, you can investigate those places in parallel.

In a thread that supports [subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents), you can ask directly.

> Start two subagents in parallel. Have one trace the order in which the service reads timeout settings, starting at the entry point. Have the other look through the deployment templates and tests for anything that assumes a 30-second default. Both should only read files. Once both report back, list where their findings agree or conflict and cite the evidence.

The main agent hands out the assignments. Each subagent searches and reads in its own context and reports its findings. The main agent then has to decide whether the two are talking about the same thing.

One might find a 5-second default in the configuration file while the other finds 30 seconds in the deployment template. Given the loading order we saw earlier, both findings can be true. All that’s left is to check whether the release running in production uses that template.

This way the main thread only needs to collect each agent’s conclusions. The trade-off is that each subagent makes its own model calls, and they may read some of the same files. If two agents will edit the same configuration at once, agree in advance on which files each can touch or give them separate working directories.

## Choosing how to integrate Codex

![You can use Codex directly in a terminal, automate tasks with exec or an SDK, or build an interactive interface on top of App Server.](/figures/codex-harness/entry.webp)

If all the team wants is a check for configuration changes on every commit, start with [`codex exec`](https://learn.chatgpt.com/docs/non-interactive-mode). Run this command at the repository root. Codex exits when it finishes the task. Add `--json` to let a script read execution events one line at a time.

```bash wrap
codex --ask-for-approval never exec --sandbox read-only \
  'Where does this project load its configuration at startup? List the entry files and the order of calls. Do not read secrets or modify files.'
```

To start threads, ask follow-up questions, and consume streaming results in a backend service, use the official [Python or TypeScript SDK](https://learn.chatgpt.com/docs/codex-sdk). The SDK wraps connection management and message exchange in methods you can call from your language.

If you’re building a workspace that shows the status of each command and lets users add instructions mid-run, preview changes, and approve or decline actions, you can implement the [App Server protocol](https://learn.chatgpt.com/docs/app-server) directly. Both projects discussed below take this approach.

### Switching to Qwen or DeepSeek

When you switch models, the website backend still talks to App Server over the same protocol. What changes is the endpoint, model name, and credentials Codex uses to reach the model provider.

Check exactly which API a provider means by “OpenAI-compatible.” This version of Codex uses the [Responses API](https://learn.chatgpt.com/docs/config-file/config-reference). A service that only offers `/chat/completions` won’t work directly. To complete the search loop above, the model and gateway also need to support [streaming, tool calls, and the return of tool results](https://learn.chatgpt.com/docs/enterprise/gateway-compatibility).

Choose one of the following configurations and add it to `~/.codex/config.toml` on the machine running Codex. If the backend service runs under a dedicated account, make sure that account can read the configuration and access the environment variables.

::folding{title="Qwen through Alibaba Cloud Model Studio (Bailian)"}
This example uses the pay-as-you-go endpoint in the Beijing region. Replace `{WorkspaceId}` with your Model Studio workspace ID and set the `DASHSCOPE_API_KEY` environment variable.

```toml [config.toml · Qwen] wrap
model_provider = "bailian"
model = "qwen3.7-max"

[model_providers.bailian]
name = "Bailian"
base_url = "https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/compatible-mode/v1"
env_key = "DASHSCOPE_API_KEY"
wire_api = "responses"
```

The [Model Studio guide to integrating Codex](https://help.aliyun.com/zh/model-studio/codex) also lists the Token Plan. That plan is [limited to interactive use](https://help.aliyun.com/zh/model-studio/token-plan-faq). For your own application backend or automation scripts, use a pay-as-you-go API key.
::

::folding{title="Using the official DeepSeek API"}
The official DeepSeek API [supports Responses](https://api-docs.deepseek.com/zh-cn/guides/responses_api/). Prepare `models.json` as described in the manual configuration section of the [official integration guide](https://api-docs.deepseek.com/zh-cn/quick_start/agent_integrations/codex/). Replace the path below with the absolute path to that file and set the `DEEPSEEK_API_KEY` environment variable.

```toml [config.toml · DeepSeek] wrap
model_provider = "deepseek"
model = "deepseek-flash"
model_catalog_json = "/path/to/models.json"

[model_providers.deepseek]
name = "DeepSeek"
base_url = "https://api.deepseek.com/"
env_key = "DEEPSEEK_API_KEY"
wire_api = "responses"
```
::

## Connecting to App Server with Python and Node.js

Run `codex app-server --listen stdio://` from your backend to start a child process that can send and receive messages. With this local connection, there’s no need to open a port. Both clients below start the process in code.

![Python starts the child process with asyncio and Node.js uses spawn. The backend writes requests to standard input and reads responses and events from standard output.](/figures/codex-harness/clients.webp)

### Run a turn in your own repository

[Download the Python and Node.js sample clients](/examples/codex-harness/clients.zip), unzip the archive, and go into the `clients` directory. Both examples use only the standard library. Pick either Python 3.10+ or Node.js 18+. Before running them, install Codex and configure the model as described above.

```bash
CLIENTS="$PWD"
cd "/absolute/path/to/your/project"

# Pick one
python3 "$CLIENTS/demo.py"
node "$CLIENTS/demo.mjs"
```

Both demo scripts ask, in Chinese, where the project loads its configuration at startup. The scripts stay in the download directory while Codex reads the project you just switched to. The answer appears in your terminal at the end.

### Keep the first question and its follow-up in one thread

To use the client in your project, put `client.py` or `client.mjs` from the download next to the file that calls it. This example asks one more question after the first reply.

::tab
---
tabs: [Python, Node.js]
active: 1
---
#tab1
```python [ask.py] wrap
import asyncio
from pathlib import Path
from client import run_turn


async def main():
    workspace = Path.cwd()
    first = await run_turn(
        "Where does this project load its configuration at startup? List the entry files and the order of calls. Do not read secrets or modify files.",
        cwd=workspace,
    )
    print(first["text"])

    reply = await run_turn(
        "If both an environment variable and a config file set the request timeout, which takes precedence? Show me where in the code.",
        cwd=workspace,
        thread_id=first["threadId"],
    )
    print(reply["text"])


if __name__ == "__main__":
    asyncio.run(main())
```

In an async FastAPI route, just use `await run_turn(...)`. The `asyncio.run` call here lets you run the script on its own.

#tab2
```javascript [ask.mjs] wrap
import { runTurn } from "./client.mjs";

const workspace = process.cwd();
const first = await runTurn({
  prompt: "Where does this project load its configuration at startup? List the entry files and the order of calls. Do not read secrets or modify files.",
  cwd: workspace,
});
console.log(first.text);

const reply = await runTurn({
  prompt: "If both an environment variable and a config file set the request timeout, which takes precedence? Show me where in the code.",
  cwd: workspace,
  threadId: first.threadId,
});
console.log(reply.text);
```

In NestJS, you can put these calls in a service method. In a CommonJS project, load the client with `await import("./client.mjs")` inside an async method.
::

The sample clients provide the `run_turn` and `runTurn` wrappers. Each call starts an App Server child process and shuts it down at the end of the turn. Pass the `threadId` returned by the first call to the second, and the new process can pick up the conversation from its saved history. The two calls share a `threadId` and have different `turnId` values.

The first thing to change when moving these scripts into a backend is `cwd`. The script’s current directory is the repository you just picked. A web service usually starts in its own backend directory. Have the backend check the user’s access to the project, then pass in the absolute path to the repository on the execution host. To resume a thread, the process also needs access to the original conversation records.

**By default, the sample clients run in read-only mode, decline additional permissions, and time out after 120 seconds per turn.** They report progress and support interruption. To show an interactive approval dialog or accept new instructions while work is underway, you’ll also need to handle the protocol messages below.

### Messages exchanged during a turn

Python uses `asyncio.create_subprocess_exec` and Node.js uses `spawn`. Once connected, the backend writes a line of JSON to the child process’s standard input and keeps reading its standard output. Both sides exchange requests, responses, and notifications according to the [App Server protocol](https://github.com/openai/codex/blob/rust-v0.181.0-alpha.22/codex-rs/app-server/README.md).

![The backend starts a turn. App Server sends progress updates and can request approval. The backend returns the decision with the original request ID.](/figures/codex-harness/duplex.webp)

| When | Protocol message | What the backend does |
| --- | --- | --- |
| On each connection | `initialize` → `initialized` | Send the initialization request, wait for a successful response, then send the ready notification |
| Starting or continuing a conversation | `thread/start` or `thread/resume` | Save the new thread ID or resume with the existing ID |
| Submitting a question | `turn/start` | Record the turn ID. The final answer comes later |
| A command starts | `item/started` | Create a command card for an item of type `commandExecution` |
| The answer streams in | `item/agentMessage/delta` | Append text to the item with the matching ID |
| A message or command finishes | `item/completed` | Update the existing item with the complete record |
| The turn ends | `turn/completed` | Check `params.turn.status` to see whether the turn completed, failed, or was interrupted |

A single connection can carry messages from multiple threads at once. The backend uses `threadId` to find the conversation, `turnId` to find the turn, and the item ID to update a command or reply. If you’ve already displayed streaming text, replace the contents of that message bubble when the full reply arrives. Otherwise the text will appear twice.

The sample clients expose three common progress events through a callback. Pass `on_event` in Python or `onEvent` in Node.js. The `started` event gives you the thread and turn IDs, `command` gives you the command item ID, and `delta` gives you the new text. To display the command itself and its exit status, you’ll also need to send the underlying item to the page.

### Why keep reading messages while you wait for approval?

After the backend sends a request, the next line of JSON it reads could be the response, a progress update for another command, or even a request from App Server asking whether the user will allow an action.

- A message with `method` and no `id` is a notification, such as a new chunk of text.
- A message with both `method` and `id` is a server request. Reply with the same `id`.
- A message with `id` and either `result` or `error` is a response to an earlier request.

Say the command approval request `item/commandExecution/requestApproval` has ID `7`. When the user clicks “Decline this command,” the backend writes the following line back over the same connection.

```json
{"id":7,"result":{"decision":"decline"}}
```

The `7` identifies the approval request. Keep the read loop running while you wait for the user, since other threads may still be generating output. The page can display the options in the request’s `availableDecisions`. For [command approvals](https://learn.chatgpt.com/docs/app-server#approvals), `decline` rejects that command and `cancel` also interrupts the turn.

An [elicitation request from an MCP server](https://learn.chatgpt.com/docs/app-server#mcp-server-elicitation-requests) might ask the user to fill in a form or open a link. It arrives as `mcpServer/elicitation/request` and expects `action` in the reply. The command approval format above won’t work here.

### Steering, queuing, and stopping work

![turn/start begins a turn, turn/steer adds instructions, and turn/interrupt requests an interruption. Check turn/completed for the final status.](/figures/codex-harness/control.webp)

“Only check production” and “Add a test when you’re done” can come from the same input box. The backend needs to handle them differently.

**To refine the current request**, use `turn/steer`. Include `expectedTurnId` to keep a late message from landing in the next turn.

**To save a message for the next turn**, queue it in the application and send `turn/start` when the current turn ends. In [this version](https://github.com/openai/codex/blob/rust-v0.181.0-alpha.22/codex-rs/app-server-protocol/schema/typescript/v2/TurnStartParams.ts), sending another `turn/start` while work is in progress may feed the new input into the active turn.

**To request a stop**, use `turn/interrupt` with the `threadId` and `turnId`. The page can show “Stopping” when it gets the acknowledgment. Wait for a final status of `interrupted` before showing “Stopped.”

| Client | Create before calling | Pass to the call | Invoke on Stop |
| --- | --- | --- | --- |
| Python | `stop = asyncio.Event()` | `stop=stop` | `stop.set()` |
| Node.js | `const controller = new AbortController()` | `signal: controller.signal` | `controller.abort()` |

### When a page reopens, should you read the history or resume the thread?

Someone opening yesterday’s conversation may just want to find a command. Use `thread/read` to get the thread information, then page through the turns with `thread/turns/list`. The first call omits history by default, so `turns: []` alone won’t tell you whether the thread is empty.

Wait until the user asks a follow-up to call `thread/resume`. If the page has already loaded the history, pass `excludeTurns: true` to avoid receiving it again. The methods for forking a thread and explicitly compacting its context are `thread/fork` and `thread/compact/start`. A thread created with `ephemeral: true` won’t persist, so you can’t resume it by ID after the process exits.

## Integration decisions in two projects

### Why a Python and FastAPI workspace keeps two records

In a workspace with a built-in editor, Codex writes a draft. The user accepts half of it and edits three more lines by hand. Which version should the page show when they come back tomorrow?

Resuming the Codex thread alone brings back the original suggestion. Codex never saw the three lines the user changed in the editor. That’s why this workspace keeps two records. **Core saves the conversation and tool history. The workspace saves the user’s edited draft and a snapshot of the page.** If the user then asks, “Shorten the second paragraph,” relying on conversation history alone would mean editing the wrong version. The backend needs to send the current draft along with the request.

The same division of responsibilities applies to approvals. FastAPI pushes progress and action previews to the React page via server-sent events (SSE). When the user clicks Confirm, the browser sends a separate HTTP request. The backend verifies the user and the pending action, then returns the decision over the original App Server connection. The application’s own tools also check the user’s permissions in the current workspace at execution time.

When everything runs locally, the Python backend starts App Server directly. For remote execution, a service on the execution host prepares an isolated environment and starts the child process. In both setups, the program that reads and writes the child process’s standard streams runs on the same machine as Codex.

### How a Node.js and NestJS platform finds the task in progress

Another platform lets users choose among several agents. Its NestJS backend selects a model, skills, and tools based on the user’s permissions, then allocates an execution environment for the task. It gets the executable from `@openai/codex` and uses its own adapter to start App Server and exchange protocol messages directly.

One detail is easy to overlook. The platform may know which `threadId` corresponds to a conversation in the app and be able to pick up yesterday’s discussion, yet still have no way to deliver “Only check production” to the agent that’s working right now.

**To continue an old conversation, you need to find its history.** If the platform recycles remote sandboxes, keep the history you need somewhere that persists across tasks. Before resuming, the backend also needs to verify ownership of the thread and workspace.

**To intervene in a running task, you need to find the process that holds the connection.** After a refresh, the backend can help the new page [rejoin a running thread](https://github.com/openai/codex/blob/rust-v0.181.0-alpha.22/codex-rs/app-server/README.md#rejoining-a-running-thread) and catch up on missed messages. If the original process has exited, reopening the history won’t restart a command that stopped halfway through.

The platform also assigns IDs to application requests that write data and saves their receipts. If the connection drops and the user resubmits, the backend can look up the result using the original ID and avoid a duplicate write.

Back to those 30 seconds. If the running release really does set `REQUEST_TIMEOUT=30`, we know why the 5 seconds in the file never took effect. After changing the deployment variable, check the new process’s startup log. When you see `request timeout: 5`, you know the change worked.
