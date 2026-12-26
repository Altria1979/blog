---
title: DeepSeek Harness Features and Architecture
seoTitle: DeepSeek Harness Plugin Architecture and Integration with Python and Node.js
description: How can an assistant tell you what percentage of a document library is Markdown without sending filenames to a model? Turn a counting function into a Cordis tool plugin and connect it to your Python or Node.js backend.
date: 2026-12-26
category: 技术
tags: [DeepSeek, Agent, Cordis, Python, Node.js, MCP]
cover: /images/posts/deepseek-harness/cover-9247e36a.webp
coverPosition: top
coverFilter: brightness(0.82) saturate(1.08)
type: tech
locale: en
translationKey: deepseek-harness
---

“Which file format is the most common in the library? What percentage of the files are Markdown?”

The document library’s admin panel already has a table with those numbers. Now we want to make them available in chat so that after seeing the percentage, users can ask, “What formats are the rest?” Filenames can contain client names, so all we can send to the model are file types and counts.

[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness), or `dsh` for short, is DeepSeek’s open-source agent runtime. You can use it as a desktop assistant or a web workspace. You can also launch it from a Python or Node.js backend to handle model requests, run tools, and save sessions.

There’s an easy detail to miss here. Even with a minimal dsh configuration, the model can still ask to run shell commands. You could give it a tool that returns only numbers, but if you leave it a shell that can list the entire directory, it can still read the filenames.

That leaves us with two changes to make. **Register the existing counting function as a tool, then remove the shell and image-reading tools from this assistant’s tool list.** We’ll use the dsh plugin system for both.

## Start with an existing counting function

[Download the sample project](/examples/deepseek-harness/examples.zip), unzip it, and change into the `examples` directory. This walkthrough uses the [dsh 0.3.0-rc.2](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.2) developer preview. I recommend Node.js 24.22.3 on macOS or Linux. For other versions, check the [CLI requirements](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/apps/cli/package.json) first.

```bash
node stats.mjs
```

This command uses only the Node.js standard library and needs no API key. Here’s the breakdown of the four files in `sample/`.

```json
{".md":2,".csv":1,".py":1}
```

Two Markdown files, one CSV file, and one Python file. Markdown accounts for exactly half. The function reads directory entries without opening the files.

Even extensions need filtering. Split a filename like `Quote.ClientA` at the last dot and “ClientA” becomes the extension. The example returns just six recognized formats and groups everything else under “Other.”

::folding{title="View the counting function in stats.mjs"}
```javascript [stats.mjs] wrap
import { readdir } from 'node:fs/promises'
import { extname } from 'node:path'

const formats = new Set(['.md', '.csv', '.py', '.pdf', '.docx', '.xlsx'])

export async function countExtensions(directory) {
  const files = await readdir(directory, { withFileTypes: true })
  const counts = Object.create(null)
  for (const file of files) {
    if (!file.isFile() || file.name.startsWith('.')) continue
    const ext = extname(file.name).toLowerCase()
    const type = formats.has(ext) ? ext : 'Other'
    counts[type] = (counts[type] ?? 0) + 1
  }
  return counts
}

if (import.meta.main) {
  const directory = process.argv[2] ?? new URL('./sample/', import.meta.url)
  console.log(JSON.stringify(await countExtensions(directory)))
}
```

The function counts only regular files at the top level of the directory. It skips hidden files, subdirectories, and symbolic links. To try it on your own directory, append a path to the command, as in `node stats.mjs ../reports`.
::

If the page only ever displays one percentage, the backend can calculate it on its own. Chat adds two decisions. What does the user’s question call for, and when can we reuse the last result? We’ll hand those decisions to dsh.

## Where plugins fit in the architecture

![Desktop, web, CLI, and SDK clients can all use dsh. Components are grouped by responsibility. Plugins also provide the agent loop and session log.](/figures/deepseek-harness/system.webp)

When you add this assistant to an existing website, the browser still talks to your backend. The backend checks which library the user can access and then launches a dsh child process through the SDK. **The counting plugin runs inside that child process.** If you deploy the service to a server, the directory the plugin reads is on that server.

**Cordis** in the diagram is the plugin framework dsh uses. One plugin can provide a service and another can declare a dependency on it. For example, the tool registry keeps track of available tools. Once the registry is ready, the counting plugin registers `count_extensions` with it. When the model actually requests a count, the agent loop looks up the tool in the registry.

Plugins can work together in two ways here. A query needs a result, so the plugin calls the service directly. A page that just wants to know which tool ran can subscribe to events. If you later replace the page with a scheduled task, the counting function can stay as it is. The [official architecture guide](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/architecture.zh.md) also explains how the model adapters, session log, and agent loop fit together.

### Startup profiles and session presets

The distinction is easy to see in the workspace. To try the interface first, download the [desktop app](https://www.deepseek.com/zh/harness/) or run the command below to start the web version. The SDK examples later in this post run independently.

```bash
npx @deepseek-ai/dsh@0.3.0-rc.2 web
```

Follow the prompts to configure a model and choose a sample directory you’re comfortable making public as the workspace. When you start a session, you’ll see options including Chat, Standard, and Minimal. Switch presets and look at which tools the assistant can use.

![The five presets in the web workspace. The Minimal preset keeps the shell and image-reading tools.](/figures/deepseek-harness/modes.webp)

In Chat mode, the assistant can search and read web pages. Minimal mode has fewer tools, yet it can change files with shell commands. To understand why, it helps to distinguish two terms.

- A **Profile** is the configuration you select when you start a dsh process. It lists the plugin bundles to load, such as a web interface, a model service, and a set of tools.
- A **Preset** applies to an individual agent. In a process that supports presets, the same workspace can host sessions with their own instructions and tools. An agent may also see globally registered tools, depending on [tool scope](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/core/scope/README.zh.md).

Minimal in the web menu is a preset. The `sdk-minimal` we’ll use next is a separate profile. Despite the similar names, changing one leaves the other untouched.

| What your backend needs to do | Profile to start with |
| --- | --- |
| Add a few specific tools to an existing application | [`sdk-minimal`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/bundle/sdk-minimal/README.zh.md), with the default tools adjusted as needed |
| Use the built-in project tools, skills, background jobs, and subagents | [`sdk`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/bundle/sdk-app/README.zh.md) |
| Let users switch among the same five presets as in the web app | [`sdk-preset`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/bundle/sdk-preset/README.zh.md), which defaults to Standard for new sessions |
| Run a single task in a script, print the result, and exit | [`headless`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/bundle/headless/README.zh.md), with `--json` to read events line by line |

In the web app’s [model settings](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/user/guide/providers.zh.md), you can choose a provider such as DeepSeek, OpenAI, or Anthropic, or configure your own gateway. The `sdk-minimal` profile we’re using comes with a DeepSeek adapter. If your company’s gateway uses a different protocol, configure the matching model adapter too. Changing the model name alone leaves the request protocol unchanged.

## Add your own tool to dsh

Back in the `examples` directory, install the runtime, the Node.js client, and the tool development package, then generate the startup configuration.

```bash
npm ci
node setup.mjs
```

### Register the counting function with Cordis

Open `plugin.mjs`. You’ll see two names. `extension-counter` is the Cordis plugin name, and `count_extensions` is the tool name the model sees. A single plugin can register several tools.

```javascript [plugin.mjs] wrap
import { isAbsolute } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { countExtensions } from './stats.mjs'

export const name = 'extension-counter'
export const inject = ['tools']

export function apply(ctx, { directory }) {
  if (!isAbsolute(directory)) throw new Error('Provide the absolute path to the directory to scan')

  ctx.tools.register(defineTool({
    name: 'count_extensions',
    description: 'Count non-hidden regular files by format at the top level of the library. Group unlisted formats under Other.',
    parameters: {},
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute() {
      try {
        const counts = await countExtensions(directory)
        return JSON.stringify(counts)
      } catch {
        throw new Error('Could not count files in the library. Check the data source.')
      }
    },
  }))
}
```

`inject = ['tools']` declares the plugin’s dependency on the tool registry. Once the registry is ready, Cordis calls `apply`. Cordis passes the plugin a context, `ctx`, through which it can access other services. The call to `ctx.tools.register(...)` registers the tool’s purpose, parameters, and implementation.

**Registering the tool doesn’t read the directory.** Only when the model requests `count_extensions` does dsh call `execute()`. It converts the counts into a JSON string, which `output.render` passes to the model. For details on validating parameters and formatting return values, see the [official tool plugin example](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/user/develop/basic/tool.zh.md).

The user has already selected a library, so the backend knows the scope of the count. That’s why `parameters` is empty. The model can request a count, but it can’t supply a different directory in the request.

### Why adding the tool is only half the job

The `cordis.yml` file generated by `setup.mjs` is a **Patch**, a set of configuration changes applied on top of the profile at startup. The paths below are stand-ins for local absolute paths. The sample project generates the actual values for you.

```yaml [cordis.yml] wrap
- id: persistent-bash
  disabled: true
- id: persistent-pwsh
  disabled: true
- id: tool-fs
  disabled: true
- id: sandbox-policy
  config:
    mode: read-only
- insert:
    - id: extension-counter
      name: "/app/examples/plugin.mjs"
      config:
        directory: "/app/examples/sample"
```

The first two entries disable Bash and PowerShell respectively. The third disables the image-reading tool in this configuration. By default, `sdk-minimal` [provides a privileged shell and an image reader](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/bundle/sdk-minimal/README.zh.md). Even in a read-only sandbox, a shell may still be able to list filenames. So we remove the tools we don’t need, tighten the file write policy, and finally use `insert` to load the counting plugin.

The `directory` in `apply(ctx, { directory })` comes from that last `config` block. To query a different directory, say an existing `reports` directory alongside `examples`, run `node setup.mjs ../reports`. New processes will use that data source. Run `node setup.mjs` again to switch back to the sample directory.

In this version, when you override an existing entry by `id`, the later `config` [replaces the entire previous value](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/user/develop/basic/publish.zh.md). There’s no field-by-field merge. Before changing a plugin parameter, check which other settings you need to keep.

`stats.mjs` calls the Node.js `readdir` function directly. The system account running dsh determines which directories it can read. The dsh [process sandbox](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/subsystems/sandbox.zh.md) doesn’t automatically cover arbitrary plugin code. Load only plugins you trust and give the process the minimum file permissions it needs.

## Query the library from Python or Node.js

![Both SDKs launch a dsh child process and exchange JSON-RPC messages over standard input and output.](/figures/deepseek-harness/sdk.webp)

A Python backend can use the official Python SDK directly, without a separate Node.js service for this plugin. Both SDKs can start dsh, and the plugin runs inside the dsh process. In this example, both clients share the runtime we just installed through npm.

Have your [DeepSeek API key](https://platform.deepseek.com/api_keys) ready. Run the following line in Bash or Zsh, paste the key, and press Enter. Your input won’t appear on screen.

```bash wrap
read -rs DEEPSEEK_API_KEY && export DEEPSEEK_API_KEY
```

Choose either client below. The downloaded scripts ask their questions in Chinese. The examples here use English. Both default to [`deepseek-flash`](https://api-docs.deepseek.com/zh-cn/quick_start/pricing), and model calls incur charges. Start with the sample data. Along with the question and tool results, the model may receive context such as the session’s working directory.

::tab
---
tabs: [Python, Node.js]
active: 1
---
#tab1
Use Python 3.10 or later. Run these commands in `examples`. Since `dsh_bin` points to the existing runtime, we only need to install the [Python client](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/python/sdk/README.zh.md) and its validation dependency.

```bash wrap
python3 -m venv .venv
. .venv/bin/activate
python -m pip install pydantic==2.14.4
python -m pip install --no-deps deepseek-harness-sdk==0.3.0rc2
python client.py
```

Here’s the full `client.py`. The official SDK provides the `DeepSeekHarness` class. The example wraps it in an `ask` function you can import into an existing Python route with `from client import ask`.

```python [client.py] wrap
import os
from pathlib import Path

from deepseek_harness import DeepSeekHarness

root = Path(__file__).resolve().parent


def ask(question, saved_id=None, on_progress=None):
    def progress(notification):
        if notification.method == "session.event" and on_progress:
            event = notification.payload["event"]["type"]
            if event in ("tool/call", "tool/result"):
                on_progress(event)

    with DeepSeekHarness(
        profile="sdk-minimal",
        cwd=str(root / "workspace"),
        dsh_bin=str(root / "node_modules/.bin/dsh"),
        dsh_home=str(root / ".dsh-home"),
        patches=(str(root / "cordis.yml"),),
        model=os.getenv("DSH_MODEL", "deepseek-flash"),
    ) as harness:
        session = (harness.resume_session(saved_id) if saved_id is not None
                   else harness.start_session())
        result = session.run(question, on_notification=progress)
        if result.finish_reason != "completed":
            raise RuntimeError(result.finish_reason)
        return {"sessionId": result.session_id, "answer": result.final_response}


if __name__ == "__main__":
    first = ask("Call count_extensions and list file counts by extension.", on_progress=print)
    print(first["answer"])
    second = ask(
        "Use only the previous result. Do not query again. Which format is most common, and what percentage of the total does it represent?",
        first["sessionId"],
        on_progress=print,
    )
    print(second["answer"])
```

#tab2
The earlier `npm ci` installed the [TypeScript SDK](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/sdk/client/README.zh.md). Run the client directly from `examples`.

```bash
node client.mjs
```

Here’s the full `client.mjs`. The official SDK provides `DeepSeekHarness`. To use the example’s wrapper function in another ES module, import it with `import { ask } from './client.mjs'`.

```javascript [client.mjs] wrap
import { join } from 'node:path'
import { DeepSeekHarness } from '@deepseek-ai/dsh-sdk-client'

const root = import.meta.dirname
const workspace = join(root, 'workspace')

export async function ask(question, savedId, onProgress) {
  const harness = new DeepSeekHarness({
    profile: 'sdk-minimal',
    cwd: workspace,
    processCwd: workspace,
    dshHome: join(root, '.dsh-home'),
    patches: [join(root, 'cordis.yml')],
    model: process.env.DSH_MODEL || 'deepseek-flash',
  })
  function onNotification({ method, params }) {
    if (method !== 'session.event') return
    const type = params.event.type
    if (type === 'tool/call' || type === 'tool/result') onProgress?.(type)
  }

  try {
    const session = savedId == null
      ? harness.session()
      : await harness.resumeSession(savedId)
    const result = await session.run(question, { onNotification })
    if (result.finishReason !== 'completed') throw new Error(result.finishReason)
    return { sessionId: result.sessionId, answer: result.finalResponse }
  } finally {
    await harness.close()
  }
}

if (import.meta.main) {
  const first = await ask('Call count_extensions and list file counts by extension.', null, console.log)
  console.log(first.answer)
  const second = await ask(
    'Use only the previous result. Do not query again. Which format is most common, and what percentage of the total does it represent?',
    first.sessionId,
    console.log,
  )
  console.log(second.answer)
}
```
::

The first prompt asks the model to call the tool and list the counts by format. The second explicitly asks it to use only the previous result. In the sample directory, the two Markdown files account for 50% of the total. Both calls print any tool events. If `tool/call` appears again on the second question, the model requested another tool call. Identical answers alone won’t tell you whether it ran the query again.

The script deliberately shuts down the dsh process between calls. The second call passes just the new question and the `sessionId` returned by the first. We never copy the counts back into the prompt. The follow-up works because dsh saved the session.

### What happens if you change the wrong directory?

| Setting | Purpose | Where it points in this example |
| --- | --- | --- |
| `config.directory` | The data source the counting plugin actually reads | `sample/` |
| `cwd` | The agent’s working directory for this session | `workspace/` |
| `dsh_home` or `dshHome` | Where dsh stores configuration and session history | `.dsh-home/` |

If you change `cwd` to your reports directory and still get two Markdown files, the first row explains why. The counting plugin reads the `directory` it receives from the startup patch. Conversely, if you change `dshHome`, a new process may be unable to find the original conversation even if you still have the session ID.

Another easy setting to miss is `patches`. All `setup.mjs` does is write the file. The patch takes effect when you pass the path to `cordis.yml` at SDK startup. Leave it out and dsh will start as usual, but `count_extensions` won’t be registered.

## Connect the query to an existing application

Say a user sends a message in conversation 42 in the document library. The browser only needs to submit the question and the application’s conversation ID. The backend looks up the library linked to conversation 42 for the signed-in user, confirms they still have read access, and then decides which dsh session to use.

### Reuse your existing reporting endpoint

`countExtensions` reads a directory so you can run the example locally on its own. Most document libraries already store file types in a database. If your documents table has `library_id` and `extension` columns, the existing reporting endpoint might be as simple as this query.

```sql [Aggregate query in the document library service] wrap
SELECT CASE
         WHEN LOWER(extension) IN ('.md', '.csv', '.py', '.pdf', '.docx', '.xlsx')
           THEN LOWER(extension)
         ELSE 'Other'
       END AS file_type,
       COUNT(*) AS file_count
FROM documents
WHERE library_id = :library_id
GROUP BY 1
```

This assumes each extension includes the dot and each row represents one document. The application service checks permissions before binding `library_id`. The query returns only approved formats and their counts. Filenames never need to reach the model.

Once you switch to the database, `setup.mjs` no longer needs to check the directory with `realpath` and `stat`. Replace `config.directory` in the patch with a server-selected `config.libraryId` and have the plugin receive that ID via `apply(ctx, { libraryId })`. Remove the local path check and change the tool description to “Count documents in the current library by format.”

Assuming your project’s `reports` client can call the endpoint above, you can rewrite the plugin’s `execute` method like this.

```javascript [plugin.mjs · Using an existing document library service] wrap
async execute() {
  try {
    const rows = await reports.countByExtension(libraryId)
    return JSON.stringify(Object.fromEntries(
      rows.map(row => [row.file_type, Number(row.file_count)])
    ))
  } catch {
    throw new Error('Library statistics are temporarily unavailable.')
  }
}
```

Keep `parameters: {}` empty. Users can ask “What about just the PDFs?” without giving the model control over which library to query. The library service checks authorization on every request. If the endpoint times out or denies access, return an error to the model without exposing internal addresses or credentials. If you turn an exception into an empty result, the model may well tell the user, “There are no files in the library.”

### Map application conversations to dsh sessions

The example’s `ask` function returns `sessionId` and `answer`. Here’s how an existing Python route might use it. In this code, `conversations` is your application’s data access layer. The example assumes that each conversation is tied to one authorized library and that the runtime is already configured for it.

```python [Example route · Save the session mapping on the server] wrap
from client import ask

def reply(user, conversation_id, question, push):
    chat = conversations.get_authorized(user, conversation_id)
    result = ask(question, chat.dsh_session_id, on_progress=push)
    conversations.save_session_id(chat.id, result["sessionId"])
    return {"answer": result["answer"]}
```

On the first request, `dsh_session_id` is empty and the SDK creates a session. On the second request, the route retrieves the original ID and uses `resume_session(id)`. The Node.js equivalent is `await harness.resumeSession(id)`. If you keep the same process running, you can also retain the session object and save the cost of starting up and loading plugins each time.

**When you switch libraries, switch sessions too.** If a user switches from A to B and you only change the plugin’s data source, the counts for A stay in the history. As soon as the next question refers to “the previous result,” the model may mix up the two libraries.

The download assumes a single trusted workspace. Each run of `setup.mjs` overwrites the same configuration. In a multiuser system, avoid rewriting that file on each request. Give each permission scope its own configuration and runtime directory, and queue messages for the same session. A conversation ID just locates a record. Check permissions every time someone reads a conversation, asks a follow-up, or stops a task.

### Show progress in the UI and handle approvals on the backend

The SDK exchanges [JSON-RPC messages](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/sdk/protocol/README.zh.md) with the child process over standard input and output (stdio). After calling `run()`, the backend can receive `session.event` notifications while it waits for the final result. The example reduces progress updates to two event names, `tool/call` and `tool/result`, and passes them to `on_progress` or `onProgress`. The `push` function above could stream them to the page over SSE.

To show whether each call succeeded, have the client keep the result alongside the event name. Get the raw event from `notification.payload["event"]` in Python or `params.event` in Node.js. Match `data.callId` on the call to `data.message.toolCallId` on the result, then read `data.message.isError`. A `completed` status means the turn ended normally. The model might have answered without calling a tool at all.

The counting plugin only runs queries, so there’s no approval prompt. If you later add a write operation such as “Publish report,” a configuration that supports approvals can handle [`approval/request`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/sdk/client/README.zh.md). This request goes in the other direction, from dsh to your backend. Before `run()` finishes, the backend needs to ask an authorized person to confirm the operation and return their decision to dsh. If you wait for the final answer before processing approvals, each side will wait indefinitely for the other.

## How the agent loop handles a query

One question can generate two requests to the model. On the first, the model sees the user’s question and the tool description and decides to call `count_extensions`. It gets to see the counts for the three formats on the second request.

![The agent loop assembles context and sends a request to the model. When the model calls a tool, the loop runs it and records the result before deciding what comes next.](/figures/deepseek-harness/runtime-loop.webp)

In dsh, a **Turn** runs from the moment input arrives until work on that input ends. One model request and any tool calls it triggers make up a **Step**. In our example, the first question takes one turn with two steps. The follow-up asking about the Markdown percentage starts another turn. As long as the previous counts are still in context, the model can answer directly.

The [Agent Loop](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/agent-lifecycle.zh.md) that drives these steps is itself a Cordis plugin. At the start of each step, it selects the model and available tools, then assembles the instructions, project context, and message history. A tool registered while the model is generating a response first becomes eligible for selection in the next step. Retries within the same step keep the original model and tools. For more detail, see [how steps and retries work](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/architecture.zh.md#turn-flow).

### Where a plugin can stop an operation

Suppose we extend the counter to generate and publish a weekly report. Querying and publishing now need different permissions. The query can run immediately, but someone should review the report before publication. That check belongs just before the tool runs.

![The session first records the tool call request. If policy requires approval, dsh waits for the user’s decision before recording the result or the reason for denial.](/figures/deepseek-harness/guards.webp)

| What the plugin needs to do | Where to hook in |
| --- | --- |
| Check permissions before publishing and block the operation if necessary | [`tools/pre-execute`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/tool-execution-pipeline.zh.md) lets the plugin participate in the decision to proceed |
| Switch between busy and idle indicators in the workspace | `agent/status` reports the current state |
| Reconstruct what happened during a run | Subscribe to `session/event` and read the `tool/call` and `tool/result` records already written to the session |

A plugin that only subscribes to recorded events can see that a report is about to be published, but it has no say in whether publication goes ahead. For operations requiring human confirmation, the [approval policy](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/subsystems/approval.zh.md) can use `ask` to prompt the user or `never` to deny the request. To restrict which files a command can actually write, you also need to set permissions in the execution environment.

A single step can request several sets of statistics at once. The [tool scheduler](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/subsystems/tools.zh.md) runs calls marked as parallel-safe together. An exclusive operation waits for the earlier calls to finish. Even if the tools finish out of order, results are recorded in the order the model requested them.

## Why is it still 50% today?

Add a file named `more.md` to `sample/` and run `node stats.mjs`. Three of the five files are now Markdown, bringing the share to 60%. Rerunning `client.py` or `client.mjs` creates a new session, and its first question will retrieve the new numbers.

If you resume yesterday’s session and simply ask, “What number did we get last time?” then 50% is a perfectly reasonable answer. For today’s share, you need to call the tool again. **Resuming a session brings back the previous counts. It doesn’t refresh the data.**

![Live progress and session history. The page can display content as it’s generated. Reopening a session reads from the saved log.](/figures/deepseek-harness/session.webp)

A [Session](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/subsystems/session.zh.md) is an append-only log of user input, model responses, tool calls, and return values, in order. The `sdk-minimal` profile stores these records under `.dsh-home/sessions/`. After the process exits, the resume API reads the history from there. Resuming a session won’t restore the running shell or background processes.

Sometimes you can expand a long report from last year in the UI, yet the model can’t quote a particular line. The UI can read the entire session log. Each model request gets only the context selected from that log. With [context compaction](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/subsystems/compaction.zh.md) enabled, older tool output may be trimmed and earlier exchanges may survive only as summaries. For figures you’ll need to verify later, have the query endpoint return the calculation time and data version as well.

To draft two versions of a weekly report from yesterday’s counts, fork a session at that point. The two histories then grow independently, though they may still share a working directory. If both branches write files, give them separate output paths.

::folding{title="How a plugin handles a new message while a task is running"}
The dsh [inbox](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/subsystems/core.zh.md) distinguishes three kinds of input. Suppose the reporting system sends a late update saying, “Today’s figures only cover the period up to noon.” Use `inject` to add it as background context to the next model request. This won’t wake an idle agent.

If the user wants to change the counting rules right away, `steer` passes the request to the next step that can accept input. Use `followup` to queue work for the next turn if it should wait until the current task ends. Additional messages don’t undo actions already taken.
::

## From a query tool to scheduled weekly reports

The plugin we built is enough for questions about the library. To have it send a report automatically every week, you’ll probably reach for a few more dsh plugins. The `sdk-minimal` profile doesn’t load all the features below by default. The `sdk` profile or the web workspace configuration is a good place to start picking what you need.

### When does a plugin make sense?

Write the sections to include in the weekly report and the rules for labeling the calculation time in a [Skill](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/subsystems/skills.zh.md) so the whole team can reuse the same instructions. If your library already offers a statistics tool with the right access controls through [MCP (Model Context Protocol)](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/subsystems/mcp.zh.md), you can connect to that service directly. A Cordis plugin comes in handy when you need to register an existing function as a native tool, as we did here, or add a check before publication.

If your reports often require ad hoc combinations of query results, consider [PTC (programmatic tool calling)](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/core/tool-registry-ptc/README.zh.md). The model submits a program through `run_code`. The program calls tools, groups and sorts the results, and sends only the summary back to the model. For a fixed task like counting files, it’s simpler to do the work on the server. Filter sensitive data before the tool returns it. You can’t rely on a program written by the model to keep that data private.

### Schedules, background jobs, and long-term goals

To generate a report every Monday at 9 a.m., use [Schedule](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/user/guide/schedule.zh.md) to deliver instructions to the session at that time. The admin panel may say “Delivered” before work on the report has even started. If aggregation takes twenty minutes, a [Job](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/jobs/jobs-local/README.zh.md) can run the long command in the background and let the agent fetch its output later. The default local Job depends on the current dsh process, so you’ll need to keep that process alive beyond each `ask` call, unlike in the example.

A goal like “Organize the library until every category has a description” may take more than one conversation. Use [Plan mode](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/subsystems/plan.zh.md) to discuss the approach and a to-do list to track progress. With automatic continuation enabled, [Goal](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/goal/goal-round-driver/README.zh.md) can keep working across turns until it finishes, hits a blocker, or runs out of turns.

### Divide the work among agents

If a weekly report needs both a breakdown of the current collection and a count of this week’s additions, you can delegate the two queries to [subagents](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/subsystems/subagent.zh.md). The main agent collects the results and writes the summary. Our counting plugin only sees the directory as it stands. To find out how many files were added this week, it also needs access to a query endpoint that can filter by time.

![The main agent delegates tasks and combines the results. Subagents work on their own assignments. Team mode adds a shared task board.](/figures/deepseek-harness/team.webp)

Ordinary delegation works well when the two queries are independent. If one person needs to settle the counting rules before the others can start, enable [Team](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/packages/team/agent-team/README.zh.md) to track task owners, status, and dependencies. This version leaves Team off by default in new sessions. In the web app, turn on “Use agent team” in the main session’s model menu. When you reassign a task, remember to notify the member taking it on. Updating the board alone won’t start an idle agent.

If each week follows the same sequence of parallel queries, a summary, and human review, use [Workflow](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.2/docs/subsystems/workflow.zh.md) to program the order in which to launch and wait for subagents. Your application still records which version the reviewer saw and whether they approved it for publication.

When the user from the beginning asks, “What formats are the rest?” the assistant can look back at the previous result and say, “One CSV file and one Python file.” Even after the move from a directory to a database, the tool is still called `count_extensions` and still returns formats and counts. Only the data source has changed. The chat interface and both language clients can keep working as before.
