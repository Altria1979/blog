---
title: A Year of Building Visual Editors with React Flow
seoTitle: Designing Workflow and Agent Strategy Editors with React Flow
description: In 2026 I built visual editors for multi-turn conversations and agent strategies. Now that AI can generate workflows and agents can use skills on demand, do we still need a canvas?
date: 2026-12-27
category: 技术
tags: [React Flow, TypeScript, 流程编排, AI Agent, Agent Skills, 年终总结]
type: tech
cover: /images/posts/ai-canvas-2026/wallhaven-je3jvp.png
coverPosition: center
locale: en
translationKey: ai-canvas-2026
---

I spent most of my working hours in 2026 building with React Flow. I started with a flow editor for conversations, outbound calls, and automated workflows. Later I built a second canvas for configuring agent strategies.

Early in the year I was still trying to save people a couple of drags when they edited a flow. In November I added [Skill](https://agentskills.io/home) cards to the canvas. Pick a skill, set its entry conditions, and you’re done. No edges to draw.

Once I had dozens of cards on the canvas, I spent more time figuring out how to debug them than how to draw edges. Given a conversation, I needed to explain why the system had picked a particular card and which requests a rule change would affect.

The product screenshots come from the respective official docs. I’ve simplified the diagrams and code for this post.

## 1. How the two editors evolved

### 1.1 The year at a glance

- **January–March.** I improved editing for multi-turn conversations and subflows.
- **April–May.** I integrated the flow editor into the outbound calling system and the workflow automation tool.
- **June–July.** I built the agent strategy canvas, with cards grouped by scenario and searchable across the canvas.
- **August–September.** I added rule diagnostics, shared nodes, and support for embedding the flow editor in Vue 3.
- **October–November.** I added custom agents, email templates, and skills, then moved the canvas source into the conversation editor.
- **December.** I added scenario version comparisons and lookup by scenario ID.

### 1.2 Six use cases

| Use case | What the user needs to do | Editor features |
| --- | --- | --- |
| Conversations | Choose the next step based on a reply | Dialogue nodes and branches |
| Agent coordination | Choose one of several ways to handle a request | Scenarios, strategy cards, and entry conditions |
| Workflow automation | Handle failed requests, branches, and joins | Output handles and edges |
| Real-time interaction | Manage interruptions, waits, and timeouts | Node settings and global responses |
| Standard operating procedures (SOPs) | Connect steps across turns and handle exceptions | Subflows and guided steps |
| Strategy diagnostics | Find out why a request matched a particular card | Test variables and a rule tree |

## 2. Choosing the stack

### 2.1 Ideas from other canvas editors

**The branch list in [Dify](https://docs.dify.ai/zh/cloud/use-dify/nodes/ifelse)**

In a long flow, following an edge to the next node can take several screens of panning. I borrowed Dify’s `NEXT STEP` idea and listed the destination of each branch in the settings panel.

![Dify’s documentation shows a decision node with three outputs. NEXT STEP at the bottom of the right panel lists their destinations.](/images/posts/ai-canvas-2026/dify-if-else.png)

**The plus button in [n8n](https://docs.n8n.io/build-your-first-workflow#id-4.-turn-the-weather-into-a-report)**

n8n puts a plus button next to an output. Pick a node and it connects automatically. I put the same control on edges so people could insert a node between two existing steps.

![In n8n’s getting started tutorial, the plus button to the right of the weather node opens the panel where the user selects Edit Fields.](/images/posts/ai-canvas-2026/n8n-add-node.png)

**[Coze](https://docs.coze.cn/guides_group_workflow) subworkflows**

Coze lets you group selected nodes into a [subworkflow](https://docs.coze.cn/guides_workflow_node). A single node takes their place in the main graph, keeping the incoming and outgoing edges intact. I used the same idea to fit an entire flow inside a strategy card.

![In this screenshot from Coze’s documentation, four nodes are selected on the upper branch.](/images/posts/ai-canvas-2026/coze-selection.webp)

![Coze’s documentation shows the subworkflow, outlined in red, connected to the main graph as a single node.](/images/posts/ai-canvas-2026/coze-subflow.webp)

### 2.2 What each library does

I chose [React Flow 12](https://reactflow.dev/learn/customization/custom-nodes) largely for its custom nodes. I could build the forms in React and give each branch its own [Handle](https://reactflow.dev/learn/customization/handles). React Flow handles dragging, zooming, and measuring nodes. Our application code decides how branches connect and where their destinations go when we save.

| Task | Tools | How I use them |
| --- | --- | --- |
| Nodes and forms | React 18, TypeScript, Ant Design | Share a single node type definition between each form and its canvas view |
| Graph layout | [Dagre](https://github.com/dagrejs/dagre/wiki){icon=false} | Assign ranks from node dimensions and edges, then adjust positions to respect branch order |
| Dialogue editing | [Tiptap](https://tiptap.dev/docs/editor/extensions/nodes/mention), Novel | Insert each variable as a single unit that displays its name and retains its ID |
| Code editing | [CodeMirror 6](https://codemirror.net/docs/guide/) | Switch between JavaScript and Python syntax support based on node settings |
| Scenario ordering | [dnd-kit Sortable](https://dndkit.com/legacy/presets/sortable/overview/) | Reorder items as the user drags them in the sidebar |
| Packaging | [Vite 7](https://v7.vite.dev/guide/build#library-mode), Rollup | Provide [two ways to embed the canvas](#3-3-one-flow-canvas-for-react-and-vue) in React and Vue projects |

One test helped me evaluate the stack. Drag the first row of a decision node to the bottom. Does its edge move with it? Save and reopen the flow. Does the edge still point to the same node? The first check tests the graph library. The second tests your data model.

## 3. Architecture

### 3.1 Two containers share the editing tools

For workflow automation, I reused the flow container from the conversation editor. Each of the 12 node types, including requests, retrieval, code, and iteration, had its own form. They all had to record where each output led when the user saved.

I considered adding a mode switch to the same container for agent strategies. But dragging a flow node changes its coordinates, while dragging a strategy card into another scenario changes which group owns it. Even reordering a card within its group can change which card the system picks next time.

![The flow container tracks transitions and the strategy container tracks card membership. Both use the same forms, subflow editor, and React Flow interactions.](/figures/ai-canvas-2026/en/layers.svg)

I ended up separating the two containers. The flow container manages nodes and edges. The strategy container manages scenarios and cards. Both use the same forms, variable picker, and subflow editor. The subflow editor simply hands back a graph. The caller decides whether to write it to a flow node or hold it in a card draft until the user confirms the edit.

### 3.2 The interface between the host and the canvas

I call the page that embeds the canvas the *host*. When the user switches documents, the host needs to reinitialize the canvas. When a variable list arrives a few seconds late, updating the dropdown options is enough. Reinitializing at that point would wipe out the user’s latest edits.

| Host action | Component interface |
| --- | --- |
| Open or switch documents | Initialize the canvas with `initialNodes`, `initialEdges`, or `initialBusinessGroups` |
| Refresh resources | Update the lists of variables, tools, models, and agents while preserving edits |
| Update or locate a node | Call `updateTargetNodeData()` or `navigateToNode()` |
| Save a document | Call `save()` through a `ref` to read the current graph. Use `onChange` for notifications only. |

### 3.3 One flow canvas for React and Vue

In September, a Vue 3 project needed our outbound call flow editor. A Vue rewrite would mean fixing every misrouted branch twice. I added an adapter around the existing `FlowContainer` so both frameworks could run the same implementation.

The React page renders `FlowContainer` directly. The Vue page supplies an empty `div` with an explicit height. The standalone package’s `mount()` creates a [React root](https://zh-hans.react.dev/reference/react-dom/client/createRoot) inside it. The host calls `updateProps()` to reuse that root when settings change and `unmount()` when leaving the page.

**Saving an old version of the graph**

I tried the same edit on both pages with a graph that had just two nodes, “Start → Appointment.” I renamed “Appointment” to “Confirm appointment,” then changed the background color of the canvas. Both pages saved the new name. In Vue, though, I got a different result when I held on to the first object passed to `onReady(api)` and saved through that object, `firstApi`.

| When | Method | Second node |
| --- | --- | --- |
| Immediately after mounting | `editor.save()` | Empty graph |
| After renaming | `firstApi.save()` | Appointment |
| After renaming | `editor.save()` | Confirm appointment |

Immediately after mounting, the internal API wasn’t ready, so I got an empty graph. The second result was harder to spot. The node count, edge count, and connections all checked out. Only the name was stale.

Every time a node or edge changes, the canvas creates a new API object. The closure in `firstApi.save` still points to the original nodes. React updates `ref.current`, and the standalone package updates its internal reference through `onReady`. **Enable Save when the editor first becomes ready. Read the graph from the instance when the user clicks the button.**

```ts wrap
function save() {
  if (!ready.value || !editor?.getApi()) return
  return editor.save()
}
```

**Two ways to package the editor**

The React component package reuses the host’s React, ReactDOM, and Ant Design. The standalone package for Vue bundles all three. In my local build, the standalone ES module came to about 752 KiB gzipped, plus the stylesheet.

There’s a less obvious dependency to check, too. A single `React.ReactNode` in the public `.d.ts` files means the Vue project still needs React’s type definitions. I wrote separate declarations for the nodes, edges, and editor instance in the standalone package. The build compares the property names and optional flags across both sets of declarations. Finally, I took a Vue 3 project with no React installation and tested compilation, saving, navigating away, and remounting.

**In November I moved the canvas source into the conversation editor.** The outbound calling app still uses the component package. In the conversation editor, a single feature often touched the page’s resource lists, the forms on the canvas, and the save logic. Bringing the source into the project let me test those changes on the page straight away, cutting out repeated builds and dependency updates.

Now, when I’m deciding whether a component deserves its own package, I look at the last ten feature requests and count how many required changing both the component and its host.

## 4. Building a custom canvas

### 4.1 From the node catalog to the form

For every new node type, I first list its defaults, the summary shown on the canvas, its outputs, and the field that stores each output’s destination. Those last two take the most thought. Removing a single row from a form can remove two outputs from a node.

An HTTP request node starts with a single `default` output when it has no response conditions. Adding the first condition creates a conditional branch and a “Request failed” output. The original `default` gets a new label, “No match,” and keeps its destination.

Remove the last condition and the UI goes back to showing one output. The save logic still looks up the failure branch by `failure`, though. If the editor leaves the old edge behind, `failureTargetNodeId` will still point to the old destination.

The host can change names, descriptions, and icons through `customNodeTypes`. When outputs come and go, the node renderer, settings form, and save logic all need to change together.

### 4.2 Preserving what an edge means

Take a decision node with two branches. “Signed in” leads to “Show home link,” and “Signed out” leads to “Prompt to sign in.” Now swap the two rows and leave both destination nodes where they are. The two edges that ran parallel should now cross.

![After the rows swap places, the blue edge follows “Signed in” to the second row and still leads to the home link.](/figures/ai-canvas-2026/en/branch-order.svg)

If we looked up the destination by row number, we’d ask people who were already signed in to sign in again. I use the branch ID as the handle ID so the edge follows the condition. “Signed in” has ID `P` and leads to B. “Signed out” has ID `Q` and leads to D.

```ts wrap
const edges = [
  { id: "e1", source: "A", sourceHandle: "P", target: "B" },
  { id: "e2", source: "A", sourceHandle: "Q", target: "D" },
]
```

`CASE 1` tells us which row comes first. `P` tells us which branch it is. Swapping rows only requires reordering the conditions. Both records in `edges` stay as they are. [Branch reordering tests](/examples/ai-canvas-2026/en/branch-identity.test.mjs)

The handles do change position on screen. After the list renders, I call [`updateNodeInternals(nodeId)`](https://reactflow.dev/api-reference/hooks/use-update-node-internals) to have React Flow measure the node again. Skip that step and the edges can still appear at their old heights even when the JSON is correct.

**Inserting a node on an existing edge**

![The plus sits halfway along the original curve. After insertion, P leads to decision node C. Its first branch R reconnects to B, and its second branch S stays open. The gray edge from Q is unchanged.](/figures/ai-canvas-2026/en/insert.svg)

When the user clicks the plus, I only store the edge ID. Closing the panel leaves the graph untouched. Once the user picks decision node C, I split the old edge in two. A → C keeps output P, and C → B starts at C’s first branch, R. If R doesn’t have an ID yet, I connect only the incoming edge.

I position the plus at the midpoint returned by [`getBezierPath`](https://reactflow.dev/api-reference/utils/get-bezier-path). A thin line makes a poor click target, so I draw a transparent 20-pixel-wide path along the curve to catch mouse events. When the pointer leaves the curve, I wait 120 milliseconds before hiding the plus to give the user time to reach the button.

### 4.3 Choosing a layout algorithm for each relationship

In the diagram below, people with complete information go straight to confirmation. Anyone with missing details needs to supply them first. The paths differ in length, so the layout needs to leave a column for the decision at X. If the user gives up, the flow can end early.

![In the upper graph, every path from X goes through B. The lower graph adds a branch to Y. B is still reachable from X, but users can now bypass it.](/figures/ai-canvas-2026/en/join.svg)

The standalone component uses Dagre to assign ranks, then adjusts downstream positions to respect the order of the outputs. After moving the canvas into the conversation editor, I added two calculations to the left-to-right layout.

**Assign columns using the longest path.** I traverse the acyclic part of the graph in topological order. For every edge `u → v`, I update `rank[v] = max(rank[v], rank[u] + 1)`. In the upper graph, A is in column 0. Looking at A → B alone, we could put B in column 1. The path A → X → B pushes B to column 2 to make room for X.

**Find joins using postdominance.** In the upper graph, every path from X must pass through B. The lower graph has another endpoint, Y, so it’s possible to reach B or bypass it. A reachability check alone would give us the same answer for both graphs.

I work backward from the exits to compute the set of nodes that every path from a given node must visit. I intersect the sets of all its successors and add the node itself. In the upper graph, X has just one successor, B, so B is in the intersection. In the lower graph, the path can end at Y, which takes B out of the intersection. I can draw X as a detour that rejoins the main path at B in the upper graph. The lower graph needs space for the route to Y as well.

The layout also has to check for other entry points into this subgraph. Output order determines which path gets the main row. Move “Missing” to the first row and A, X, and B can line up. For cycles, I center the affected part of the graph and keep the back edges.

I check the layout three ways. Shuffling the edge array should leave the main path intact. Running auto-layout twice should move nothing on the second pass. Giving X an independent exit should invalidate the previous join.

Strategy cards have no flow edges between them. I group them by scenario and lay them out in a grid using their dimensions and the space between cards.

## 5. Data structures and persistence

### 5.1 Three relationships, three representations

When I design a save format, I make a point of recording **what must stay unchanged** for each operation.

| Operation | May change | Must stay unchanged |
| --- | --- | --- |
| Reconnect a decision branch | The edge and destination of that output | Other outputs on the same node |
| Drag a card into another scenario | Its `businessGroupId`, position, and order | Its entry conditions and subflow |
| Move a guided step | The step’s coordinates | Its `stepCode` and destination |
| Change the test variables for a rule tree | Matches and the diagnostic path | Original conditions and flow edges |

A flow follows edges. A card belongs to a scenario through `businessGroupId`. A guided step refers to its successor by `stepCode`. The rule tree in the last row can be rebuilt from the conditions and inputs at any time, so the document doesn’t need to store a copy.

### 5.2 Saving branches in a flow graph

In section 4.2, the “Signed in” branch P leads to node B. We store that relationship twice. The canvas restores the line from `edges`. At runtime, the engine reads the next node directly from the branch’s `targetNodeId`.

```js wrap
// The connection in edges
const edge = { id: "e1", source: "A", sourceHandle: "P", target: "B" }

// The matching branch in node A’s data.dataContent.conditions
const branch = { id: "P", label: "Signed in", targetNodeId: "B" }
```

**At save time, the current edges are the source of truth.** I make one pass over `edges` to index destinations by source node and output ID. Then I fill in `targetNodeId` on each branch. Two nodes can each have an output called P and still find the right destination.

Here’s a simplified version for a single node. For the whole graph, build the index outside the loop over nodes.

```js wrap
function projectBranches(nodeId, branches, edges) {
  const targets = new Map()
  for (const edge of edges) {
    if (edge.source !== nodeId) continue
    if (targets.has(edge.sourceHandle)) {
      throw new Error("Multiple edges on a single-target output")
    }
    targets.set(edge.sourceHandle, edge.target)
  }
  return branches.map(branch => ({
    ...branch,
    targetNodeId: targets.get(branch.id) ?? null,
  }))
}
```

A disconnected branch needs an explicit `null`. Using `?? branch.targetNodeId` here would bring back a transition the user just deleted as soon as they saved.

Another trap is a single output with two outgoing edges. Our original implementation took the first edge, so changing the array order could change the destination. The example above throws on duplicate edges. Parallel branches allow multiple destinations, so this check doesn’t apply to them.

### 5.3 Saving scenarios and strategy cards

The strategy canvas always has an empty top-level `edges` array. Open a conditional flow card and you’ll find its steps and edges inside `data.subFlow`.

![Cards in the same scenario have no edges between them. The four nodes in “Reschedule” live inside the card.](/figures/ai-canvas-2026/en/agent-strategy.svg){#appointment-cards}

| Data | Storage location |
| --- | --- |
| Scenario entry condition | Each scenario’s `entryCase` in `businessGroups` |
| Scenario a card belongs to | The card’s `data.businessGroupId` in the top-level `nodes` array |
| Card entry conditions | `data.dataContent.entryCases` |
| Flow inside a card | `data.subFlow.nodes` and `data.subFlow.edges` |

When a card binds to a skill, it stores `skillId` and the `skillName` at the time of selection. After a rename, the editor displays the current name. If the skill becomes unavailable, the old name still tells the user which one they’ve lost. A scenario can have a skill binding of its own, independent of the cards inside it.

**The very same canvas can run a different version of a skill this week than it did last week.** The conversation service resolves the ID to the currently published version, pins it for that turn, and records the version ID and content hash in the run log. To reconstruct a past reply, you need both the canvas as it was then and the skill version that actually ran.

Responses shared by several cards live in the scenario’s `sharedGlobalNodes`. A card can opt out by listing the relevant IDs in its own `disabledSharedGlobalNodeIds`.

A shared node can’t jump to a step private to one card. If it points to “Choose a time slot” in the first card, the second card might not even have that step. The component clears outgoing edges from shared nodes when it normalizes them.

### 5.4 Editing, saving, and reopening

In the flow editor, `onChange` has a 300-millisecond debounce. That cuts down on updates during a drag. But if someone connects two nodes and immediately hits Save, the host’s copy of the graph may still be missing that edge.

![Suppose the user clicks Save 80 ms after connecting two nodes. The change notification is still pending, so Save reads the current graph through a ref. Times are illustrative.](/figures/ai-canvas-2026/en/timing.svg)

The Save button calls `ref.current.save()` to read the graph directly from the canvas and fill in the branch destinations. To test this, I deliberately increase the `onChange` delay. As soon as the canvas applies a connection, an immediate save must include that edge.

When I reopen an older document, I migrate fields with an unambiguous mapping, such as `sceneId` to `businessGroupId`. If it contains a retired node type, the flow container reports the incompatibility, skips `onReady`, and withholds the save API. Silently dropping nodes the editor can’t render could wipe out whole branches when the user simply changes a title and saves.

## 6. Engineering trade-offs

### 6.1 Keeping multidimensional rules manageable

One set of order cancellation rules depended on the status of the order and two related documents. The order had two possible confirmation states. One document had five possible states and the other had three. Spelling out every combination took `2 × 5 × 3 = 30` CASE branches. The change I dreaded most was to condition K, the one at the start of every branch. I’d have to check all 30.

I stored K separately in `expressions` and put the three dimensions, A, B, and C, in `combinationGroups`. A match requires at least one option from each of the three groups.

```text
K
AND (A1 OR A2)
AND (B1 OR B2 OR B3 OR B4 OR B5)
AND (C1 OR C2 OR C3)
```

If an option contains several expressions, they must all hold. If a group is empty or an option has no expressions, the entire rule fails to match. That keeps an incomplete configuration from accidentally broadening the rule.

**We now maintain one rule that still expands to all 30 combinations.** Counting the results alone would miss a duplicate that took the place of a missing combination. I wrote a separate set of three nested loops to enumerate the expected paths and compared the variables, operators, and values in each path with the expanded rules.

### 6.2 Explaining why one card wins when several match

When debugging card selection, I want to see which other cards matched. If two happen to be in the right order, everything looks fine until someone drags one of them to a different position.

Within a scenario, **cards with matching conditions come first, unconditional cards come second, and the ELSE fallback comes last.** If several cards tie for first place, the system picks the first in display order. The diagnostics panel lists the other matches at that priority and flags the conflict. [Card selection test cases](/examples/ai-canvas-2026/en/card-selection-cases.json)

| Test input | Configuration | Diagnostics |
| --- | --- | --- |
| `X = 1` | A requires `X = 1`. B has no conditions. | A wins on priority over B. |
| `X = 1` | A and B both require `X = 1`. A comes first. | A wins. The panel flags a tie. |
| `X = 2` | A requires `X = 1`. B has no conditions. C is the fallback. | B wins on priority over C. |
| `X = 2` | Remove B from the previous row and keep A and C. | The fallback card C wins. |

To draw the rule tree, I first record whether each card, CASE, and expression matched. If two cards both check whether the language is Chinese before checking the channel, they can share the first part of the tree.

I merge two checks only if they have the same parent, variable, normalized operator, and expected value. If I change one card to check the channel first, the two paths stay separate even if the outcome is identical. That way I can trace a path back to the original order of the fields in the form.

### 6.3 Canceling nested edits

Suppose I change a card’s title in the settings drawer, then open its subflow and add an edge. I click Apply in the subflow editor and Cancel back in the drawer. If the subflow editor writes directly to the main canvas, Cancel discards just the title change. The new edge survives.

When I open the subflow, I record where I opened it from and the card ID. By the time I click Apply, the drawer could already be showing a different card.

- If I opened the subflow from the drawer, Apply updates only the draft in that drawer. Confirm commits the changes to the canvas. Cancel discards both the title change and the new edge.
- If I opened it directly from the canvas, Apply updates the subflow by card ID.
- If the original draft has closed or the card ID has changed, I skip the write. Even if the new drawer also contains a flow card, it must never receive the previous card’s edits.

Undo and redo have their own history. The flow, subflow, and guided step editors each keep the last 50 snapshots and group consecutive edits with a 300-millisecond debounce. Snapshots cover nodes and edges. They leave out the subflow description and standalone global nodes, so a single undo can’t do the job of the outer Cancel button.

### 6.4 Rich text for editing, plain text for execution

I store two versions of the text for each guided prompt. The editor reads rich text from `content`, where Mention nodes retain the variable ID and name. The execution engine reads plain text from `text`, where variables are referenced by ID alone. A variable with ID `x` always exports as `{{var.x}}`, however often its display name changes.

Some older documents contain only plain text. When rebuilding rich text, I convert only placeholders like `{{var.x}}` back into Mention nodes. Literal occurrences of `x` and `var.x` stay as written.

### 6.5 Rendering and searching large canvases

Moving a card from the first slot to the third can change its position in the search results without changing a single word of its dialogue or any of its variables. If I used the entire serialized card as a cache key, even a coordinate change would invalidate the entry.

**Rendering.** I use `onlyRenderVisibleElements` to limit how many offscreen nodes we render. In the standalone component, the scenario overview shows just six cards per group by default. Search still covers every loaded card, including the hidden ones. After the move into the conversation editor, the local index covers only the loaded cards in the current scenario.

**Caching.** I look up entries by card ID, then compare the card type, the `data` object reference, and the resource version. Moving the card lets us reuse the text and variables we already extracted. Editing its dialogue requires a new `data` object. Mutating it in place leaves search stuck on old content.

**Rebuilding the index.** I use `requestIdleCallback` to spread the work across browser idle periods, with a timer as a fallback. Each batch gets 6 milliseconds and processes at least one card. A single large card can exceed that budget. If another indexing job arrives halfway through, I cancel the old one and wait for the new job to finish before updating the results.

One test I like is to give two nodes an output named `state` and have a different card reference each one. Seeing two entries for `state` in the search menu tells me the count is right. I still click through both to make sure each leads to the right card.

### 6.6 Preserving references while external resources reload

When I reopen an old document, a custom agent card may already have a component ID and parameter mappings while the list of available components is still loading. If the editor takes an empty list to mean that the component is gone, the next save could erase the binding.

The host passes the list and its loading status separately. While the list is loading, or if the request fails, the editor preserves the existing binding and lets users edit the title and entry conditions. Once the list loads, it checks availability by ID. If the host passes an empty array and omits `agentsStatus`, the component assumes the list is ready.

## 7. Will skills make the canvas obsolete?

After a year of building these editors, my biggest takeaway is that **a business process can be predictable even when the agent takes a different path each time.** Prescribe every step and the agent loses the freedom to adapt to context. Hand the whole process to the model and it’s hard to guarantee that it will never skip a critical step. I see the two approaches working best together. On the canvas, I’d define the stages every run must pass through and the conditions for moving on, with the execution engine enforcing those rules. Within each stage, I’d let the agent decide how to reach the goal and which skills to call along the way.
