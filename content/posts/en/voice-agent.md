---
title: Voice Agent Architecture in Practice
seoTitle: Designing Voice Agents with Visual Workflows, Prompts, and End-to-End Speech Models
description: How our outbound calling platform takes a voice agent from configuration and release to a live call, and how we handle turn detection, interruptions, tool calls, and conversation history.
date: 2026-12-27
category: 技术
tags: [AI 外呼, 语音 Agent, LLM, Prompt, 系统架构]
cover: /images/posts/voice-agent/cover-c07937e8.jpg
coverPosition: top
coverFilter: brightness(0.82) saturate(1.05)
type: tech
locale: en
translationKey: voice-agent
references:
  - title: LiveKit · Turns overview
    link: https://docs.livekit.io/agents/logic/turns/
  - title: SIP · RFC 3261
    link: https://www.rfc-editor.org/rfc/rfc3261
  - title: RTP · RFC 3550
    link: https://www.rfc-editor.org/rfc/rfc3550
---

I spent a good part of 2026 working on voice agents. In this post, I’ll use our AI outbound calling platform to walk through some of the trade-offs we made in designing the system.

## How the pieces of a voice agent fit together

Three services work together on an outbound call. The outbound calling platform stores agent configurations and published versions. It exposes APIs for running visual workflows and generating responses from prompts. The scheduler selects contacts for each campaign, requests a caller ID and gateway from the number pool, initiates calls, and handles retries. The real-time voice service maintains a session for each call, handles telephone signaling, sends and receives audio, and controls playback.

![Most calls use a cascaded pipeline. Canvas and Prompt share the same telephony and speech processing components. In direct audio mode, the phone service exchanges audio with a third-party real-time speech API.](/figures/voice-agent/en/architecture.svg)

**Most of our outbound calls today use a cascaded architecture.** The voice service transcribes the person’s speech. The platform uses a workflow or a prompt to decide what to do and say next, and the voice service synthesizes and plays the reply. When we use a third-party end-to-end speech model, the telephony service can exchange audio directly with the model API.

### Two ways to orchestrate a conversation and three voice engine settings

The platform offers two ways to define an agent’s behavior, Canvas and Prompt. Canvas runs a visual workflow on the cascaded pipeline. The Prompt editor has a separate voice engine setting. The default, “Real-time voice call,” also uses the cascaded pipeline. The other two options connect to the real-time speech APIs from Alibaba Cloud and Doubao.

On each turn the agent decides what to say next, whether to call a tool, and whether to end the call. I’ll use “response generation” to cover all three decisions.

| Platform setting | How the agent decides what to do | What we have integrated so far |
| --- | --- | --- |
| Canvas | The workflow engine follows nodes and edges | Speech recognition → workflow execution → speech synthesis |
| Prompt + real-time voice call | The model chooses between replying and calling a tool | Speech recognition → prompt-based response generation → speech synthesis |
| Prompt + Doubao real-time speech | A third-party real-time model drives the conversation | Two-way audio, interruptions, and hang-up events are wired up |
| Prompt + Alibaba Cloud real-time speech | We configure the third-party model’s system prompt | I’ve verified the settings and test call entry point. The audio path still needs checking |

Throughout this post, I’ll use a fictional home repair appointment. The agent calls to confirm a Saturday morning visit, and the customer asks, “How about Saturday afternoon?” In Canvas, the rescheduling branch can lead to a node that checks the schedule. In Prompt, the model can use the previous question to pick the availability tool. Checking for openings and submitting a change are separate operations. In this example, the customer must confirm before we submit a change. Both the workflow and the API need to enforce that rule.

For this sort of outbound call, I’d keep the cascaded design. If an appointment change goes wrong, we can check the transcript, the branch taken, the request parameters, and the API response in turn. A direct audio connection is useful for evaluating how natural the conversation feels and how well the agent handles interruptions. To reschedule appointments that way, we still need to integrate business tools and authorization checks into the model session.

### One outbound task, one phone call, and one conversation turn

| Object | State it holds | Typical operations |
| --- | --- | --- |
| Outbound task | Contact variables, dialing conditions, retry count, final outcome | Schedule when due, validate, retry, notify the business system |
| Phone call | Call ID, answer status, media channels, recording | Connect, play audio, transfer to a person, hang up |
| Conversation turn | User input, current node or context, generated response | Pick a branch, call a tool, start synthesis, stop an earlier reply |

If the first attempt goes unanswered and the customer picks up on the second, one contact record produces two call records. Once connected, it may take several turns to confirm the original appointment, check availability, and choose a new slot. If the customer interrupts, the voice service can stop playback and discard pending responses and control commands from the previous turn. We still have to check the outcome of any business requests that have already gone out.

## Configuring, publishing, and calling an agent

### From the editor to a runnable version

Saving a draft and publishing a version are separate operations. You can edit a workflow as often as you like. The platform checks the settings needed to run it at publication time.

For Canvas, the platform checks the intent recognition model, the model that writes the agent’s lines, and the voice. For cascaded Prompt calls, it checks the system prompt, conversation model, and voice. It only checks the extra model configuration for silence prompts if you’ve enabled LLM-generated responses to silence. Both direct audio options require a system prompt. For these options the platform skips the checks for its own text conversation model and standalone synthesis voice.

Consider the Prompt version of our rescheduling assistant. The greeting references the date and time of the visit, and the prompt references the availability tool. When we publish, the platform extracts variable definitions, validates tool references, and saves the enabled HTTP tool configurations and knowledge base bindings. It can catch a prompt that still references a disabled tool at this stage. Saving a knowledge base binding pins the reference. Documents in the knowledge base can still change.

A regular release first produces a test version. Once it passes verification, we can promote **that same version** to production from the version history or switch back to an earlier one. We don’t have to copy the workflow and prompts by hand when we move from testing to production.

### What each of the three test modes covers

Both Canvas and the platform’s own Prompt engine offer text tests, voice tests in a browser, and test phone calls. For the two direct audio options, the outbound calling UI only offers test calls.

A text test can tell us whether “How about Saturday afternoon?” takes the schedule lookup branch. Browser voice tests cover microphone input, recognition, and playback. In the Canvas browser test, though, you have to wait for the agent to finish speaking. To reproduce someone cutting in just as the agent says “Okay,” we need a test phone call.

**Test calls and batch calls enter the system through different paths.** The editor calls the dialing API directly, uses the test version, and assembles parameters for the selected engine. For regular contact lists, the scheduler sends the agent ID, production channel, and voice parameters. Seeing an engine in the editor’s dropdown tells us little about whether a batch job will automatically switch to that audio path.

### From scheduling a contact list to answering the phone

When creating a campaign, we select a configured agent and set the permitted calling hours, number of concurrent channels, and retry rules. Contacts arrive by file, API, or message queue. Each record carries the variables for that call. The appointment date and original time slot come from this record, so we can use one published agent for all customers.

For first attempts, the scheduler subtracts the number of contacts marked “calling” from the campaign’s concurrency limit and selects as many pending contacts as the remaining capacity allows. A separate job scans for retries and currently skips this capacity check. Some campaigns also revalidate contacts with the business system before the first call to avoid calling about an outdated appointment.

The telephony service generates a call ID, saves an initial call detail record, and places the call through the gateway. Once the dialing API returns the ID, the scheduler can use it to correlate subsequent call detail records. The API returning and the gateway responding are independent events. The diagram shows one common ordering.

![One possible sequence for a cascaded outbound call. The dialing API returns a call ID. The telephony service starts the conversation based on the answer signal and the media session state.](/figures/voice-agent/en/call.svg)

[SIP](https://www.rfc-editor.org/rfc/rfc3261) handles call setup and teardown. The telephony service sends an `INVITE` to the gateway and may first receive provisional responses indicating ringing or session progress. Once the customer answers, it receives `200 OK` and acknowledges it with an `ACK`. Both parties use [SDP](https://www.rfc-editor.org/rfc/rfc8866) to describe the addresses, ports, and audio codecs they use to exchange media.

[RTP](https://www.rfc-editor.org/rfc/rfc3550) carries the sound, sending small packets of audio with sequence numbers and timestamps.

If the ringing or session progress response already contains SDP, the telephony service can set up the RTP session early and reuse it once the call is answered. Otherwise, it sets up the session using SDP after the answer. **A successful session setup only tells us the local side is ready to send and receive.** To debug a connected call with no sound, we also check whether the agent generated a greeting, whether the first outbound frame went out, and whether we received any audio from the other end.

The cascaded Prompt pipeline already supports prefetching the greeting. When we configure a greeting, the voice service can asynchronously open an agent session and fetch the greeting and silence policy while it waits for the customer to speak first or for a configured delay to elapse. If both options are set, listening first takes priority. What we prepare early here is the configured greeting. Ordinary inference after the customer speaks still waits for a final transcript.

### The closing line and the hang-up command

The response service can return a closing line and a hang-up flag in the same response. The synthesizer may still be sending audio, and some of it may still be in the playback queue. Hanging up immediately would cut off the agent’s last sentence.

The real-time service keeps a session keyed by call ID. It manages the media channels, recognizer, player, recording, and timers. For a normal end-of-call command, it marks the hang-up as pending and releases the line once playback finishes. If the customer hangs up first, it can close the connection and clear the queues and timers right away.

## Streaming speech and latency to the first audio frame

In a cascaded pipeline, automatic speech recognition (ASR) continuously receives customer audio. A large language model (LLM) generates a reply from the conversation context, and text-to-speech (TTS) converts the reply to audio. If we call these three APIs in strict sequence, the longer the reply, the longer the customer waits to hear the first word.

The diagram below shows a pipeline that supports streaming generation and synthesis. Recognition starts while the customer is speaking. Once the transcript is final, the response service prepares the context and starts inference. **While the phone plays the first segment, TTS can synthesize the second and the model can keep writing the rest.** Our cascaded Prompt pipeline currently requires a particular streaming synthesizer. In Canvas, whether audio can play in segments also depends on the streaming setting, the response strategy, and synthesizer support.

![Timing of end-of-speech detection, recognition, context preparation, generation, text chunking, synthesis, and playback. The model can keep generating the second half of a sentence while the first half plays.](/figures/voice-agent/en/stream.svg)

### How gaps in audio affect end-of-speech detection

On one of our phone lines, we negotiate [G.711 A-law or μ-law encoding](https://www.rfc-editor.org/rfc/rfc3551#section-4.5.14). The media layer decodes everything to 8 kHz, mono, 16-bit PCM so downstream components can share the decoded audio.

At 20 ms per frame, we have 50 frames per second and 160 samples per frame. Each decoded sample takes two bytes, or 320 bytes per frame. If playback changes speed, cuts in and out, or gradually falls behind, a good first step is to check the volume of data entering the queue and the actual intervals between sends.

With noise reduction enabled, recording and recognition can share the processed audio. Listening to the recording then gives us a closer approximation of what ASR received at the time.

One detail of streaming recognition is easy to miss. A line that stops sending packets and a line that keeps sending silence sound the same to us. They can have very different effects on a recognizer. Some recognizers measure trailing silence using the audio they continue to receive. If packets stop arriving just after the last word, the final transcript can take a long time to come back.

For one of our recognizers, we fill brief gaps with a configurable, limited number of silent frames so it can keep checking for the end of the utterance. We handle connection keepalives separately.

### Deciding when to stop playback and when to start inference

Suppose the customer says, “Saturday afternoon after two.” The recognizer might return “Saturday,” then “Saturday afternoon,” then “Saturday afternoon after two.” The first partial result tells us the customer is speaking. Only the last few words give us the time constraint we need for the schedule lookup.

On lines that support immediate interruption, we use partial ASR results to decide when to stop playback. Even with the feature enabled, we check whether the current line can be interrupted, whether it’s still in a protected interval, and whether the speech matches a filler filter. The agent might keep talking through a brief “Mm-hmm.”

**Streaming ASR and generating an LLM reply in advance are separate capabilities.** In our cascaded pipeline, ordinary turns still wait for the final transcript. Filtering and continuation rules then determine what we submit to the response service. The tricky part is that a recognizer can mark an utterance as complete when the customer is just pausing.

For instance, the agent asks, “Would Saturday morning work for the visit?” The customer says, “Sure,” pauses, then adds, “but mornings don’t work for me.” If ASR finalizes the first part during the pause, Canvas may already have taken the branch that keeps the appointment. Along with stopping playback, the workflow has to combine both parts of the answer, rule out the morning, and ask whether Saturday afternoon would work.

### From the model’s first token to the first frame on the phone

A chunk of model output can end halfway through a word. Calling TTS for every chunk loses the phrasing and pauses that make a sentence sound natural. Waiting for the entire reply adds latency before the first audio frame.

The voice service buffers text between the model stream and TTS. We set separate minimum lengths for the first chunk and subsequent chunks. Once a chunk reaches its minimum and we encounter suitable punctuation, we send it for synthesis. If no punctuation appears, we split at the maximum length. When the stream ends, we flush the remaining text. We can keep the first chunk short and give later chunks more context.

Even with a streaming model API, some turns have to wait for the stream to end before playback can begin. A very short reply might only fill one chunk at the very end. Paths that need to parse a complete Speech Synthesis Markup Language (SSML) document also wait for all the content before synthesis.

When I investigate latency, I split a turn at four points in time. Our current logs only cover some of them. I still need the recording to verify when the customer stopped speaking.

1. The last meaningful syllable in the customer’s audio ends.
2. The recognizer returns the final transcript for the utterance.
3. The response service sends the first piece of text the agent can read aloud.
4. The telephony service sends the first frame of actual speech for this reply, excluding any leading silence.

The first interval mostly covers end-of-speech detection and recognition. The second includes context preparation, routing, and model generation. The third includes chunking, synthesis, and queuing. When the streaming synthesizer logs its first TTS packet, the audio may still be in the queue, so that timestamp can’t stand in for point four. Even after the actual send, the line and the customer’s device add a little more delay before the sound reaches their ears.

A model might return some tool arguments almost immediately, giving us a great time to first token while the customer hears silence. Conversely, the customer might hear the first half of a sentence while the model is still generating the rest. To measure the wait, I look at the interval from the end of the customer’s speech to **the first outgoing frame of the reply for that turn**. Adding the full durations of the individual components would count overlapping work twice.

I also track the first frame of a holding phrase separately from the first frame of the actual result. Playing “Let me check that for you” earlier shortens the silence before the customer hears a response. To get to “We have four o’clock on Saturday” sooner, we still have to speed up the lookup and the generation of the answer.

## Canvas workflows and runtime routing

Several steps in rescheduling have to happen in order. First find out what day the customer wants, then check availability, and only submit the change once the customer explicitly confirms. Canvas expresses those prerequisites through nodes and edges so the execution engine can enforce the order. We can leave it to the model to interpret the many ways someone might describe a time.

The diagram shows the part of the workflow from confirming the original appointment to looking up candidate slots. If the customer asks about cost, the agent can take a detour to explain the fees and then return to the question it was asking.

![The rescheduling workflow covers keeping the appointment, collecting new preferences, and answering a side question about fees. The availability lookup distinguishes open slots, no openings, and a failed request.](/figures/voice-agent/en/canvas.svg)

The example distinguishes three outcomes. If we find an opening, we ask the customer to confirm the slot. If the lookup succeeds with an empty list, we can ask whether Sunday would work. If the API times out, all we know is that we can’t confirm availability right now. Mapping a timeout to an empty array would lead the agent to tell the customer, “Saturday is fully booked.” We need to configure all three paths in Canvas.

### Workflow definitions and session state

The editor saves nodes, edges, and settings. At runtime the engine loads the workflow version for the release channel, parses it, and builds a node index. Multiple sessions can reuse the same workflow definition. Each call keeps its own current node, turn count, count of how many times it has stayed at a node, variables, and intermediate results.

Here’s a simplified view of the state while we’re waiting for the customer to confirm the original slot.

```json
{
  "currentNode": "confirm_visit",
  "turn": 2,
  "variables": {
    "originalDay": "Saturday",
    "originalPeriod": "morning",
    "requestedPeriod": null
  }
}
```

We need to store the original appointment, the customer’s requested time, and the candidate slots returned by the lookup separately. “Would the afternoon work?” only updates `requestedPeriod`. Finding an opening at four gives us one option. If the customer then says, “Actually, let’s stick with the original time,” we can still find the Saturday morning appointment. We update the time on record only after the rescheduling API explicitly reports success.

### Which destinations can the intent model choose?

The engine checks the hang-up rules and the turn limit for the whole call before it handles routing at the current node. Here’s how that works at a regular workflow node.

```text
Fixed successor                               → Go straight to that node
Exact keypad match under normal routing       → Follow the matching branch
Otherwise, at least one candidate             → Run intent recognition
Returned target belongs to the candidate set  → Jump or trigger a global response
Uncertain and allowed to ask again            → Stay here and clarify
```

“Press 1 to keep your appointment or 2 to change it” has a clear keypad mapping, so we can jump directly. For natural language, we have to assemble a set of eligible destinations at the current node.

A common mistake is labeling the two edges “Agree” and “Disagree.” The customer’s answer, “Sure, but mornings don’t work for me,” contains both a yes and a no. The edge conditions need to spell out what the customer is agreeing to.

| Destination | When it’s eligible |
| --- | --- |
| Keep the appointment | The customer explicitly accepts the original date and time |
| Reschedule | The customer rejects the original slot or asks for a different time |
| Explain fees | The customer asks about fees and hasn’t yet said whether the original appointment works |

Normal routing gives the model only the current node’s branches and any eligible global intents. If there are no candidates, the engine skips intent recognition. With the options above, even if the model returns the ID of the “Submit change” node directly, the server treats it as a miss. As long as the follow-up limit allows, the workflow stays on the current node to clarify the customer’s intent.

There’s an easy rule to overlook when designing the information we provide about candidates. **Editing the sample dialogue at a destination node should never change the conditions for entering it.**

Say we add a sample line to the “Reschedule” node, “I’ll hold on to your original slot for now.” If we feed the entire node configuration to the intent model, “Let’s keep it” now has a strong match in that node as well. The workflow designer has only changed what the agent says after it enters a node. Every edge is unchanged, yet the routing decision could shift.

For regular branches, the edge condition therefore takes precedence. Alongside the destination’s name we include one additional detail, chosen in priority order from the entry condition and the node’s purpose. Sample dialogue, API descriptions, and request settings stay out of this decision.

The platform also supports routing across the whole graph. If the customer opens with “Just check Sunday afternoon for me,” we can skip several intermediate questions. This mode can include other eligible nodes in the graph, with a preference for immediate successors. A destination matching a keypad entry also goes to the model as a preferred candidate.

A wider set of candidates can save us from asking the same question twice. The trade-off is that the edges alone no longer fully explain a jump. To trace it, we need the candidates and the selection for that turn. Several paths can lead to collecting a time preference. Before submitting a change, we should validate the time slot and the confirmation record at the point of execution, regardless of which nodes the call passed through.

### Returning to the main workflow after a side question

> Agent — “Would Saturday morning work for the visit?”
>
> Customer — “Is there an extra charge for a home visit?”
>
> Agent — “The fee depends on the service you choose. Let me just check, will you be home on Saturday morning?”
>
> Customer — “I will.”

Customers can ask about fees, who’s calling, or the reason for the call at any node. Connecting every node to “Explain fees” and back again would create lots of duplicate edges. Moving these questions into global nodes leaves us with a state problem. The last node to speak was “Explain fees,” yet “I will” answers the question about when the customer will be home.

In our implementation, **the node that speaks on this turn can differ from the one that resumes execution on the next turn.**

If the matching global node only provides an explanation, has no onward routing, and doesn’t require a hang-up, the engine can return “Explain fees” as the speaking node for this turn while preserving the current position in the main workflow. That way, “I will” still goes to “Confirm visit time.”

Now suppose the customer asks to reschedule. The global node asks, “What day would you like to move it to?” and has branches that depend on the answer. The main workflow needs to switch to the rescheduling node so it can handle what comes next.

The wording needs to help, too. After explaining the fees, the agent repeats the main question, “Will you be home on Saturday morning?” Restoring a node pointer in the program alone can’t ensure both parties are still talking about the same thing.

### Recovering the original question when the customer adds a few words

Let’s split confirmation of the day and the time into two nodes. A asks, “Can we come on Saturday?” B asks, “Would the morning work?” The customer says, “Sure,” and the engine moves from A to B. Before B’s question starts playing, the customer adds, “but mornings don’t work for me.”

![The call runtime detects a quick continuation, combines the two transcripts, and supplies node A from before the first utterance. Canvas reevaluates the answer against the original question.](/figures/voice-agent/en/repair.svg)

The recognizer has already marked “Sure” as a complete utterance, and the first inference request is underway. With speech aggregation enabled, the voice service saves the previous transcript, its end time, and the node ID available before the request. If the next utterance starts soon enough and the additional text reaches the configured minimum length, the service can join the two inputs and rerun inference.

Joining the text alone leaves a problem. The engine is at B, so by default it treats “Sure, but mornings don’t work for me” as an answer to “Would the morning work?” The only question the customer actually heard was A’s.

With a snapshot of the node before the first request, the voice service can send `preNodeId` along with the combined transcript. The Canvas engine validates the node and starts again from A. To interpret a short answer, it first looks for the most recent reply generated by A. Only if it can’t find one does it fall back to the agent’s most recent utterance. Without a valid node ID, the workflow continues from the current session position.

The same “Confirm day” node might ask “Would Saturday work?” one time and “How about Sunday?” the next. The node tells us where to resume. The exact wording in the history tells us which day “Sure” refers to. We still need evidence from the voice service to know how much of that wording actually played.

If the window for continuations is too short, even a slight pause splits the answer into two turns. Too long, and a perfectly ordinary answer to B gets merged with the answer to A. Currently each submission refreshes the node snapshot. With three continuations in a row, the text can accumulate while the node pointer drifts away from the original A. Restoring the node changes where we start evaluating the answer. History, variables already written, and external actions already taken all remain in place.

### Generating dialogue and using a dedicated LLM node

One way to use an LLM is to enable it on a regular dialogue node. The engine has already decided to enter “Confirm time slot.” We configure the purpose, sample phrasing, and constraints on what the node can say, then pass variables and conversation history to the model.

Suppose we find openings at two and four on Saturday, and earlier the customer said, “I won’t be home until three.” If we have that time constraint in structured form, the program can filter out two and use a template to confirm four. If the customer has mentioned other preferences and we need to explain our recommendation in light of the conversation, we can ask the model to phrase it.

Another option is a dedicated LLM node. Take “I won’t be home until three on Saturday, but I’m around all day Sunday. If neither works, try next week.” One sentence contains several time windows and a preference order. A dedicated node can store the model’s interpretation in a named variable for downstream nodes. To supply the date and time window as separate parameters to the scheduling API, we also need to configure extraction and validation.

| How a dedicated LLM node can finish | Example in the rescheduling workflow |
| --- | --- |
| Continue downstream in this turn | Extract availability, save the variables, and immediately look for openings |
| Reply to the customer in this turn | Clarify an ambiguous constraint and set the next node for the following turn |
| Stay on the current node | Spend a few turns clarifying constraints and wrap up at the execution limit |

These two uses of an LLM also have different streaming requirements. Regular dialogue meant for the customer can stream as the model generates it. A dedicated node may need to collect the complete result, save a variable, and decide what to do next before it can respond. Sending every word it generates to TTS could expose intermediate output.

### Executing several nodes and streaming the response

After “How about Saturday afternoon?” we might extract the customer’s requirements, look up openings, check the result, and generate a confirmation question in sequence. The turn ends when the workflow reaches a point where it needs to wait for the customer.

An API node can send a holding phrase before making its request. On success, the engine extracts response fields into variables and checks conditional branches first. If none match, it runs intent recognition as configured. If the request fails, the engine skips the regular condition checks. If there are intent branches, it includes the error in the intent classification request. Otherwise, it returns the node’s fallback line.

Here’s a simplified version of what the server sends for that turn using server-sent events (SSE).

```text
meta    The first node to speak is “Check availability”
delta   Let me check that for you.
delta   We still have two and four on Saturday afternoon.
delta   Which would work better for you?
done    Final node “Confirm time slot”, full reply, and control data for this turn
```

We send `meta` only once per turn. Since the lookup node speaks first with a holding phrase, that’s the node `meta` records. By the time `done` arrives, the workflow has reached “Confirm time slot.” The voice service synthesizes the incremental text in `delta` events. The full text in `done` is for finalizing the turn. Synthesizing it again would make the customer hear everything twice.

Two different states can leave the workflow at the same node repeatedly. When intent recognition fails, we cap consecutive follow-up questions according to policy. When the engine explicitly selects an edge that points back to the current node, we can temporarily exclude that self-loop after repeated matches to give the workflow a chance to take another exit. That lets us handle local loops before we hit the turn limit for the call.

## Prompt-based responses and tool calls

We can configure the same rescheduling assistant with a prompt. A customer might ask about fees first and then give us their availability for two days in a single sentence. Modeling every possible question order as a branch in Canvas would quickly produce duplicate nodes. Prompt mode leaves this flexibility to the model. The server assembles the context, restricts which tools are available, executes requests, and maintains the session.

A first draft of the prompt for our rescheduling example might run to just a few lines.

```text
Call the customer to confirm a home repair visit. If they want to reschedule,
look up available slots, confirm the new time, and change the appointment.
Keep the conversation natural and concise.
```

That describes the goal but leaves open which answers give us permission to change the original appointment. Three replies illustrate different kinds of ambiguity.

> “Any time in the afternoon is fine, just nothing too early.”
>
> “Four, I guess. Oh, hang on, did you mean this week or next?”
>
> “Never mind, then.”

“Never mind” could mean passing on the four o’clock slot, putting off the change for now, or even canceling the original repair visit. Each interpretation calls for a different business operation.

Canvas makes those branches explicit with edges. In Prompt mode, the conditions are scattered across the role description, procedure, tool definitions, and message history. Shortening the prompt leaves the model to make many decisions that used to fall to the workflow designer.

### Refining a prompt with paired examples

Take a version of the agent that can only look up availability. First we remove “change the appointment” from its objectives so its task stays within the permissions of its tools. Here are just the parts of the prompt relevant to the conversation.

```text
You’re a phone assistant for home repair appointments. Confirm the existing
appointment or help the customer find a new slot.

What you know
- The visit is booked for this Saturday morning. Checking availability leaves it unchanged.
- Use the time supplied this turn as the current date. If the week is unclear,
  ask which date the customer means.

Handling a request to reschedule
- Once you know the day and approximate time, call {{tool.find_visit_slots}}.
- Avoid asking for details the customer has already given. For a vague
  preference like “nothing too early,” offer options and let them choose.
- Only suggest slots from this lookup that meet the customer’s constraints.
- If no slots are open, discuss another day. If the lookup fails, say only
  that you can’t check right now.
- When the customer says “never mind,” first ask what they mean.
- You can only check availability. Once they choose a slot, explain that
  the original appointment still stands. Never promise a change has gone through.

On the phone
- Ask one question at a time. Say “two in the afternoon.” Avoid field names and IDs.
- When the customer changes their mind, address their latest question first.
```

One rule looks quite safe at first glance, “When the customer says ‘never mind,’ first ask what they mean.” Keep the reply constant and change only the preceding question, and the problem becomes clear.

> “Would you like me to keep checking for times on Sunday?”
>
> “Never mind.”

Here the agent can stop looking and let the customer know the original appointment still stands. Asking “What do you mean by ‘never mind’?” adds an unnecessary exchange.

> “Should we keep your original appointment for Saturday morning, then?”
>
> “Never mind.”

This time the customer may be asking us to cancel the original visit. We need to clarify what they mean. Even once we know their intent, this version of the agent lacks permission to cancel.

We can rewrite the rule as “Use the previous question to work out which action the customer is dropping. Ask for confirmation if canceling the original appointment is a possibility or the reference is unclear.” That saves a question when the customer simply wants to stop the lookup and keeps the confirmation step when a cancellation is at stake.

This version of the prompt references only the lookup tool. From the release snapshot pinned to the session, the server selects the HTTP tools the prompt actually references. If the model tries to issue a cancellation command, the executor rejects it. If we allow both lookup and cancellation, the tool list alone can’t tell us whether the customer just explicitly agreed to cancel. We still need a business rule to check that.

### What the model actually sees

A fixed greeting only needs variables from the call. If the customer’s answer matches a predefined ending rule, the platform returns the closing line and hang-up action directly. Both cases skip inference and tool calls. The platform assembles the messages below when it needs the model to decide what to do next.

![When the agent asked a question on the previous turn, earlier dialogue goes into background context. Keeping the last assistant and user messages together preserves the link between a short answer and the question.](/figures/voice-agent/en/context.svg)

The inference service resolves references such as `{{tool.find_visit_slots}}` from the published configuration, fills in call variables, and appends the conversation rules and output protocol. Time information that changes on each turn comes after the stable instructions. If the customer says “tomorrow afternoon” and you test the same prompt and input a day later, the date has already changed.

We also reorganize the message history. Earlier records provide background. If the latest entry was the agent speaking and we have a customer reply for this turn, we keep that `assistant` message separate and put the current `user` message immediately after it.

Consider two cases with different permissions.

| Previous question | Customer’s reply | What we can do next |
| --- | --- | --- |
| “Would you like me to check Saturday afternoon?” | Sure | Look up openings |
| “Do you confirm you’d like to move the visit to four this Saturday afternoon?” | Sure | Start the business checks required before submission |

Both short answers express agreement. We need the previous question to tell whether the customer agreed to a lookup or an appointment change.

We also have to be careful about removing prompts that follow silence. Suppose the agent asks, “Are you sure you’d like to move it to four?” and gets no reply. The system follows up with “Hello, can you hear me?” The customer answers, “Yes, I can.” Remove the silence prompt and the model sees “Are you sure you’d like to move it to four?” followed by “Yes, I can.” A customer confirming they can hear us could end up authorizing a change.

The platform distinguishes greetings, regular replies, silence prompts, and interrupted speech. The voice service can report a silence prompt as soon as it triggers, before it even submits the text for synthesis. That record alone can’t tell us whether the prompt played to the end.

### Knowledge retrieval and live lookups

“What services do you offer on weekends?” can be answered by searching the service documentation. “Can someone come at four this Saturday afternoon?” needs a live schedule lookup. The documents explain the rules. The schedule tells us which slots are currently available.

When several knowledge bases are configured, the server searches them in parallel, filters the passages, and adds relevant material to the context for this turn. If one search comes up empty, we can still use results from the others. Inference continues even if all searches draw a blank, so the prompt also needs to set limits on what the model can say to keep it from inventing service rules.

When a synchronous tool is involved, the platform includes the same retrieved material in two sets of messages. The first helps the model decide whether to reply directly or call a tool. The second helps it answer using the tool result.

For example, the service documentation might say a particular service can only be booked on weekdays, while the scheduling API only reports when staff are free. If the second generation step sees only the schedule, the model may suggest a Saturday opening.

### Streaming tool arguments and holding phrases

It takes time to check availability. Over the phone, we can play “Let me check that for you” first. In Canvas, we can set this line directly on the API node. In Prompt mode, we have to wait for the model to decide whether the turn calls for a tool. The holding phrase and the arguments may also arrive in the same stream.

Here’s an example of the model’s complete output.

```json
{
  "type": "tool_call",
  "name": "find_visit_slots",
  "arguments": {
    "day": "this Saturday",
    "period": "afternoon"
  },
  "speech": "Let me check Saturday afternoon for you."
}
```

If we wait for the whole object before calling `JSON.parse`, the holding phrase has to wait until generation finishes. Forward the raw stream and the agent might read out tool names and arguments. We use two separate decision points for when we can play the holding phrase and when we can execute the request.

We ask the model to output the tool name and arguments first, followed by the top-level `speech` field. That lets the program check the preceding information by the time it encounters the holding phrase. The field order is part of our streaming protocol. JSON objects in general have no such requirement.

**We send the holding phrase in increments as we can decode it.** Once the parser identifies the top-level `speech` field and the preliminary checks pass, it sends only the fully decodable prefix of the string. If it previously parsed “Let me” and now has “Let me check,” it only needs to send “ check.” Incomplete escape sequences stay in the buffer. A field also called `speech` inside the arguments never counts as spoken text.

**The executor handles the tool request only after the main model stream ends normally.** The server validates the entire object and tool name and rejects output that repeats a field after `speech` to overwrite the arguments. The executor fills in defaults, checks for required inputs, then converts types according to the parameter settings. If the schedule lookup requires a date, the model omits it, and the tool defines no default, the executor reports the missing parameter. A second inference pass can ask for the date. No request reaches the scheduling system.

The distinction matters especially when a model times out. Suppose we’ve already sent “Let me check Saturday afternoon for you,” and the model goes quiet. Even if the last `}` has arrived, an idle timeout on the main response stream means the server skips the schedule lookup. It also avoids switching models and repeating the holding phrase.

Early delivery of a holding phrase depends on field order, too. If the model emits `speech` before the tool name and arguments, the parser has to wait for the complete object. The final JSON is just as valid, but the customer hears a longer pause.

### The second inference pass for synchronous tools

![The response service parses the tool request and streams a holding phrase. After validating the complete request, it runs the lookup and gives the result to the model to compose the final answer.](/figures/voice-agent/en/tools.svg)

The first inference pass decides between replying directly and calling a tool. If the model picks the lookup, the server makes an HTTP request. Let’s say the response contains two openings on Saturday afternoon, at two and four.

The second pass gets the original conversation, the tool result, and the holding phrase we already sent. It generates “We can do two or four on Saturday afternoon. Which would work better for you?” Our current implementation collects this entire reply, strips control information, and sends it as one piece of spoken text. The holding phrase can play incrementally. The final answer still has to wait until the second generation finishes.

The main cost here is that we run an HTTP lookup in sequence between two model calls. We can play the holding phrase early, but the customer has to wait for the second pass to finish before hearing any available times.

Whether that second pass is worth it depends on how much work remains to reconcile the API result with the conversation. If the schedule only returns four and the program has already checked the time constraints, we could fill in a fixed line directly. Now suppose the customer said, “I finish work at three, and it takes at least an hour to get home on the bus. Give me a little breathing room.” Recommending four based on the schedule alone would probably be a poor fit. Here the agent needs to draw on the conversation to explain why we should look for another slot.

Some tools just record information. When we enable asynchronous execution, `speech` is the complete reply for this turn. After the main model stream ends normally and validation passes, the server starts the HTTP request and leaves the rest to a background operation. The turn can finish without waiting for a result or generating another answer. An asynchronous failure only produces a log entry. The agent won’t automatically follow up to report it.

| Action | Does the reply depend on the result? | What the agent can say |
| --- | --- | --- |
| Check availability | Yes | “Let me check.” Suggest times after getting the result |
| Add a note about a preference | We can design it to be independent | “Okay, let’s keep looking at afternoon times.” |
| Submit an appointment change | Yes, it requires an explicit business outcome | Say “That’s been changed” only after receiving confirmation of success |

Asynchronous tools run in the current service process. They can shorten the wait on this turn, but the setting alone won’t recover unfinished work after a process restart. If a customer says, “Please make sure to call me before you come over,” and we promise to pass that on, we also need to store the request reliably alongside the asynchronous notification.

### Follow-up latency and pinning a session to a release

On the first turn we load the current version, configuration, and available capabilities to establish the session. Reloading them on every turn adds delay before the first piece of text and risks switching rules halfway through a call.

Suppose the old version just asked, “Would you like me to look that up?” The new workflow asks, “Are you sure you want to move it to four?” If we switch versions just as the customer says “Sure,” permission to look something up could turn into confirmation of a change.

In Prompt mode, the response service pins the session to a release when it starts. It caches the configuration, available tools, knowledge base bindings, and recent dialogue. On a regular follow-up turn with a full cache hit, **the inference service can go from receiving input to sending the first piece of spoken text without querying the business database**. It still saves the messages for the turn after generation.

If the cache entry expires, the server recovers the original version from persisted inference records. Even if we publish a new version mid-call, the customer’s “Sure” still refers to the old version’s offer to check availability. If history exists but the server can’t establish which version it belongs to, or the release channel differs, it stops recovery and returns an error.

Canvas currently follows the pointer for the release channel to load the graph, then reuses the parsed workflow for that version. If a new version removes the node an existing session is running, the node ID alone can’t restore the old position in the new graph. That’s one place the two orchestration modes still differ in how they manage versions.

## Integrating a third-party end-to-end speech model

Of the two third-party engines, **Doubao is the one where I could trace the dialing parameters all the way through to two-way audio**. For Alibaba Cloud, I could verify the editor settings and dialing request across the three projects I looked at. I haven’t found the matching telephony audio adapter yet. I’ll use our WebSocket integration with Doubao to walk through what happens from the moment the customer picks up to the end of the model session.

![The cascaded pipeline processes text on our platform. Direct audio connects to a third-party real-time model API. Both share the telephony codecs, recording, and playback components.](/figures/voice-agent/en/audio.svg)

In the cascaded pipeline, the voice service sends PCM to a recognizer and asks the platform for a reply at the end of each utterance. The direct path bypasses our local recognizer, text dialogue processor, and speech synthesizer to exchange audio with the model service. “End-to-end” here describes how the application connects to the service. The protocol doesn’t tell us how the model processes audio internally.

### From pickup to a ready model session

Once the customer answers and the media session is ready, the voice service opens a WebSocket connection. After the handshake succeeds, it still has to wait for the model service to acknowledge the connection before requesting a session. The session parameters include the system role, voice, and model. When the session-ready event arrives, the service starts the playback thread and initiates a greeting. The current adapter sends a fixed greeting here. It doesn’t directly use the custom opening line saved in the editor.

It’s worth logging each of those timestamps separately. When a customer waits a long time to hear the greeting after picking up, we can tell how much time went into connecting, creating the session, and generating and playing the first reply.

### Resampling and framing audio in both directions

The telephony side decodes to 8 kHz mono PCM. The model expects 16 kHz input. We resample the audio on its way up, split it into chunks of the required size, and send them on. Upsampling from 8 to 16 kHz meets the API’s format requirements. The high-frequency detail lost on the phone line is gone for good.

Audio from the model arrives at 24 kHz and has to go back down to 8 kHz for the phone. Network packet boundaries don’t align with phone frame boundaries. Resampling each packet independently also loses context around the edges.

We keep a short tail from the previous chunk so the resampler has neighboring samples when it processes the next one, then trim the overlap after conversion. We carry any incomplete frame over to the next packet, avoiding the extra pauses we’d introduce by padding every packet with zeros. Complete frames enter a playback queue, and a separate thread sends them at the rate the line expects.

### Interrupting and ending a call in direct audio mode

The same connection delivers audio, voice activity detection (VAD) events, transcripts, and session control information. If a speech-start event arrives during playback, the voice service can clear the pending audio queue immediately, before the full transcript arrives.

When the model finishes sending audio for a reply, all we know is that it’s done synthesizing that reply. The service marks the call for hang-up only if the end event also carries an exit signal. It releases the line after the local queue finishes playing. The model can return many frames at once, so synthesis and playback finish at different times.

There’s still a case we need to handle. The agent starts to say goodbye, the model has already signaled an exit, and the customer suddenly says, “Wait a second.” Our current adapter clears the queued audio but leaves the pending hang-up in place. The customer may successfully interrupt the sound and still lose the call.

### How the two audio paths differ

| Stage | Cascaded pipeline | Our current direct audio path |
| --- | --- | --- |
| Detecting when the customer starts speaking | Combine partial transcripts with interruption settings | Receive voice activity events from the model service |
| Deciding what to do | The platform runs Canvas or assembles the prompt. We can inspect branches and tool arguments | The real-time model session drives the conversation outside our usual text routing |
| Controlling playback | Synthesize text in chunks and filter stale callbacks by turn and synthesis batch | The model returns audio directly. The telephony side frames it and manages the queue |
| Reviewing a call | Correlate transcripts with node or tool records. Some paths also support playback reports | The adapter receives transcripts and reply text. For now it logs them without the same fine-grained history corrections |

The platform can supply HTTP tool definitions to third-party engines. Our current Doubao adapter omits them when it creates the session and has no event handling for tool calls or returning their results. Even with the scheduling tool configured in the editor, this direct path won’t automatically run the lookup from the Prompt example.

## Interruptions, silence, and live transfers in the cascaded pipeline

Take our cascaded Prompt setup with immediate interruption enabled and support for turn tracking. When the customer cuts in, the first partial ASR result that meets the interruption rules stops playback and invalidates the previous turn’s streaming response. The voice service submits the new input once the final transcript arrives. If it has an interruption report for the previous message by then, it sends that along too.

![In a cascaded Prompt call with turn tracking, an eligible partial transcript stops playback. Inference starts when the transcript is final. The voice service also returns the message ID and the portion played if both are available and nonempty.](/figures/voice-agent/en/interrupt.svg)

### Keeping late synthesis callbacks out of the queue

Suppose the agent is saying, “Let me check Saturday morning for you,” and the customer cuts in with “Afternoon, afternoon.” Clearing the playback queue only removes audio we’ve already received. The previous synthesis request is still running. The word “morning” could arrive later and make it back into the queue.

We check for stale results in three places along this path.

- **Conversation turns.** Partial results for one utterance share a turn number. When a new turn begins, the voice service cancels the old streaming synthesis and checks the turn number again as asynchronous results arrive.
- **Synthesis batches.** The streaming synthesizer assigns an increasing number to each batch and increments it again on stop. Old callbacks now carry an invalid number, so we discard their audio.
- **Timers.** We cancel the previous silence timer and any scheduled follow-up speech. Callbacks that have already entered the execution queue still have to check whether they’ve expired before they run.

Back to our example. If “morning” is still in the previous turn’s text stream, the turn check blocks it, and the voice service keeps the stale reply out of its own context. If “morning” has already gone to the synthesizer, the batch check discards the late audio. We also block late hang-up commands from the previous turn. Clearing the queue won’t automatically undo a pending hang-up already recorded in the session, though.

This behavior depends on the recognizer supporting turn tracking. With some recognizers, a partial result stops playback without advancing the turn. Even after playback stops on the phone, tool requests already sent by the platform can keep running.

### The full draft and the part that actually played

Suppose the response service saves this complete reply.

> For the visit on Saturday, will you be home the whole time between two and four in the afternoon?

The customer starts speaking after hearing only “For the visit on Saturday.” If the model sees the complete reply on the next turn, it will assume it already asked whether the customer would be home from two to four. “I’ll be there” could easily be taken as a promise to be home for the entire window.

Our cascaded Prompt pipeline uses interruption reports to correct the history. The voice service measures the interval from arrival of the first TTS packet to the moment the customer starts speaking and estimates playback position at about 200 ms per character. If the first-packet timestamp is missing, it falls back to the start of synthesis. If the customer’s speech-start time is missing, it uses the callback time.

Both ends of this estimate can be off. Audio can wait in the queue after the first packet arrives. The recognition callback can lag behind the moment the customer actually starts speaking. Both can make us overestimate how much the agent said.

When the platform receives a report it can match to the previous message, it keeps the complete draft and stores the estimated portion played separately. The next prompt prioritizes that portion and marks the interruption. Without a report, the platform uses the complete draft. [LiveKit’s documentation on turn handling](https://docs.livekit.io/agents/logic/turns/) also discusses truncating history after an interruption.

There are two limitations here.

First, a character position calculated at a constant rate is only an approximation. “14:00” takes up just a few characters on screen but might be spoken as “two o’clock in the afternoon.” Pauses, speaking rate, and how numbers are read all introduce error. Even knowing the exact frame we sent wouldn’t prove the customer heard it clearly.

Second, **even a successful interruption can go unreported.** The Prompt response service assigns a `messageId` when inference starts, but `delta` carries only text. The voice service gets the ID with `done`. If the customer cuts in before then, we may be unable to identify the message. Canceling the old synthesis can also clear the playback record before we get to it.

The platform accepts an empty string to indicate that nothing had played when the interruption occurred. The current phone path only sends a report if both the message ID and the portion played are nonempty. Messages with no report can therefore include both replies that played all the way through and replies where the customer never heard a word.

### Detecting silence and playing holding phrases

A pause in a recording might come from waiting for the end of an utterance, running a tool, or waiting for a customer who hasn’t answered. Each needs a different starting point for its timer.

| What are we waiting for? | When does the timer start? | What should we do? |
| --- | --- | --- |
| The customer may still have more to say | After the last stretch of actual speech | Wait for end-of-speech detection and leave room for a continuation |
| The system is looking something up | When we enter the lookup or start waiting for a response | Say “Let me check” at a suitable node |
| The agent has finished and the customer hasn’t answered | Once playback actually ends | Follow up according to the settings and wrap up after reaching the turn limit |

Suppose we start timing the customer’s silence at the end of the model stream. With four seconds of audio still in the queue and a three-second silence threshold, the agent would prompt the customer again while it was still speaking.

On paths that support a playback-complete callback, the voice service first looks for the silence policy returned with this turn, then tries the fixed prompt in the agent settings if necessary. Once it has a valid policy, it starts the timer at the end of playback. The customer’s next utterance invalidates the old timer after it passes recognition and filtering.

A Canvas API node or a Prompt tool can explicitly supply a holding phrase during a lookup. The real-time service also has its own timer for filling a pause. Some streaming strategies cancel that timer when the request starts. To debug a repeated or missing holding phrase, we need to check both the response content and the timers on the voice side.

### Switching audio channels for a transfer to a person

With live agent routing configured, the platform’s cascaded Prompt path can place a second call to a human agent using another `INVITE` while keeping the original customer call connected. While it waits for pickup, the voice service pauses the bot’s dialogue processing so the model won’t receive things customers say to themselves while waiting. On other transfer paths that use `REFER`, the remote party handles the transfer request.

Once both calls are connected, the voice service relays audio between the customer and the human agent and stops the bot’s speech synthesis and background audio. If it can’t reach the human agent, it follows the configured failure announcement and wrap-up procedure.

## Model timeouts, retries, and request cancellation

In the cascaded Prompt pipeline, the response service can switch models when errors cross a configured threshold. Whether we still have that option depends both on the timeout and on whether the server has already sent text to the voice service.

For example, the primary model might say, “On Saturday afternoon, the earliest we could do would be…” and then time out. Given the original context, the fallback model might start over with “Hello, let me check that for you” or offer a different time. Even if the second request succeeds, the customer could hear two contradictory pieces of audio stitched together.

![After an idle or total timeout on the main Prompt response stream, the service checks whether it has already sent any speakable text before deciding whether it can switch models.](/figures/voice-agent/en/timeout.svg)

### When the main Prompt stream times out and when we can switch models

The main response stream handles three kinds of timeout separately.

- **Time to first meaningful token.** The model takes too long to return any nonempty content after we send the request. Tool arguments can count as the first meaningful output.
- **Idle time within the stream.** The first chunk arrives quickly and then output stalls. Heartbeats, whitespace, and usage statistics may still arrive. To measure idle time, we have to check whether generation is making progress.
- **Total time for one model call.** The model keeps sending just enough text to stay below the idle timeout, yet the request never finishes. We also need an overall deadline measured from the start of the call.

We use separate signals to decide whether the model is still generating and whether we can retry the turn. A nonempty chunk of tool arguments can show progress even when we haven’t sent a single word the agent can read aloud.

On a timeout waiting for the first meaningful token, the server tries the next model if we’ve reached the switching threshold and have another candidate. If we can’t switch, the inference API returns an error and the voice service follows its own failure policy.

The diagram covers the other two timeouts. After an idle or total timeout, we may still switch models even if we’ve received partial tool arguments, provided we haven’t sent any speakable text. If we can’t switch, the server closes the response with a recovery line. If we’ve already sent some dialogue, we stop the old stream, keep what we sent, and append a recovery line if needed. We skip that addition if the text already contains a complete hang-up marker.

Using the first outgoing text as the cutoff for switching is a conservative choice. When we’ve just sent a few words, TTS may still be waiting for punctuation, leaving time for a retry. But the inference service can’t tell for certain whether playback has started. Even if we query playback status, the first audio could go out between the status response and the start of regeneration. Giving up one chance to retry prevents the customer from hearing two answers.

Primary and fallback models each have their own circuit breaker. After a cooldown, we send a small number of requests to probe for recovery. On this main response stream, the entire generation has to complete normally for a probe to count as successful. A first-token check would miss a model that consistently starts fast and stalls afterward.

A synchronous tool lookup can introduce a second generation step in the same turn. Once we’ve sent a holding phrase, we’ve committed to a model for the turn and use that same model to present the results. This second pass doesn’t have the main stream’s idle and total timeout protections. With retrieval, HTTP requests, and phone playback in the mix, a turn can take much longer than the time limit for one main model call.

### Client cancellation and session persistence

When we added browser voice testing to Canvas, we initially put request cancellation in the shared workflow engine. If the browser disconnected, the server could stop generation early and save unnecessary model calls.

The problem was the gap between a successful business API call and saving the session. Suppose the customer has confirmed a move to four and the rescheduling API has returned success. The client disconnects at that point, and a cancellation exception interrupts the save. The cached node and turn still point to the state before submission. Restoring the session could submit the same change again.

We eventually kept cancellation in the browser voice adapter. Once the client leaves, the adapter stops forwarding text. The workflow engine can still finish inference for the turn and save the resulting node and turn number. The cost is that the server may keep consuming model resources after disconnection.

A similar boundary exists on the phone. Once the voice service interrupts the old reply and stops reading SSE, the platform’s Prompt API stops writing to the closed connection. In-flight tool requests and message persistence may still continue. That matters when the customer adds something to what they just said.

## Tool execution and context after merging speech

**Today we can merge the customer’s input. Any tool requests triggered by the previous version and any history we’ve already saved remain in place.** Canvas can pass back the original node and reevaluate the answer there. In Prompt mode, two inference requests end up sharing the same history.

Suppose we give our appointment assistant permission to cancel visits. The customer hears the whole question, “Are you sure you want to cancel Saturday’s appointment?” They answer, “Yes, cancel it,” pause, then add, “Actually, keep it.”

### How it works now and the risk of acting too soon

The platform defaults to a 2,500 ms aggregation window and a two-character minimum for the continuation. Without a valid configuration, the voice service doesn’t retain the previous input for merging.

**We can request inference as soon as ASR finalizes the first utterance, without waiting the full 2,500 ms.** When the second final transcript arrives, the voice service checks whether the gap between utterances was shorter than the threshold and whether the additional text meets the minimum length after trimming whitespace. If both checks pass, it joins the two original transcripts and requests inference again. Otherwise, it treats the second utterance as a separate input.

On one of our streaming recognition paths, we measure the gap from arrival of the previous final transcript to the moment the customer starts speaking again. Here’s a hypothetical timeline.

| Elapsed time | Voice service | Inference service |
| --- | --- | --- |
| 0 ms | Receives the final transcript “Yes, cancel it” | Starts inference |
| 500 ms | Still listening | The model finishes normally, the cancellation command passes validation, and the tool call starts |
| 2,400 ms | The customer starts saying “Actually, keep it” | Has yet to receive the additional text |
| 3,500 ms | Receives the second final transcript and uses the speech-start time to decide the inputs qualify for merging | Receives “Yes, cancel it. Actually, keep it” |

In the current Prompt pipeline, tool execution starts as soon as the command passes validation. **Both synchronous and asynchronous tools can run before the voice service confirms that aggregation has ended.** In this example, even if the second inference pass correctly interprets “Let’s keep it,” the first request may already have canceled the appointment.

A fixed 2,500 ms delay on the inference side also carries risk. When that timer expires, the customer has been speaking for 100 ms, but the extra text won’t reach the inference service for another 1,000 ms. The voice service can detect the customer speaking again earlier. Our current protocol gives the tool executor no way to distinguish “still listening on this turn” from “turn complete.”

### Where the extra exchange in the history comes from

The voice service and the platform each maintain their own records. The voice service can cache the complete reply as soon as it finishes feeding text into streaming synthesis, while the phone may still be playing audio. The platform saves a customer input and an agent reply for each inference request. Canvas can use `preNodeId` to reset the starting point for a decision. The Prompt API reads the current input and an optional playback report. It doesn’t use that node ID to overwrite the previous customer message.

Suppose the customer says, “Yes, cancel it,” and the model generates “OK, just to confirm, you want to cancel your Saturday visit?” Only “OK” plays before the customer adds, “Actually, keep it.”

![On the left, a missing interruption report can lead to duplicate history in the current system. On the right is a proposed way of rebuilding history by turn that we still need to validate.](/figures/voice-agent/en/merged-history.svg)

In the example on the left, the first version is already in the history and the interruption report never made it back. The model sees “Yes, cancel it” twice. The second copy immediately follows a question the customer never heard. Even if we restore the playback record, we still have duplicate customer input.

## What we’re planning for speech aggregation

The following three changes are still at the design stage. The voice service and inference service need a common way to identify revisions of the same turn so that we can replace history after a continuation and defer operations with side effects.

### Rebuilding history by turn

The right side of the diagram shows the approach we plan to test. During aggregation, we assign a stable `turnId` to the customer’s turn. We keep the history through the agent’s question about canceling Saturday’s appointment and **send the combined transcript just once as the current input**. We mark “OK” as audio that played before the customer continued. Putting it after the combined transcript would make it sound as if the agent had already agreed to “Let’s keep it.” Without a reliable playback record, we mark playback progress as unknown.

| Record | How we’d handle it |
| --- | --- |
| Customer input | Once aggregation ends, save only the final confirmed transcript for a given `turnId` in the history used by future turns. Keep intermediate versions in debug logs |
| Agent reply | Keep “OK” and the interruption marker, linked to the original message and playback batch. Exclude the unplayed follow-up question from the next turn’s context |
| Tool outcome | Revoke stale commands that haven’t gone out. Once we’ve sent a request, track its outcome separately and retain it even if we discard the old conversation revision |

If the follow-up question in the middle has already played in full, “Actually, keep it” may well answer that new question. In that case, it makes more sense to keep two exchanges. Our current merge criteria only consider the time gap and text length. We have yet to use playback progress between utterances to make this decision.

### Letting the voice service confirm the final input

We want to keep starting inference as soon as the first utterance ends. Ordinary replies and holding phrases like “Let me double-check” could still stream. For both synchronous and asynchronous tools, we would hold the proposed call until the voice service confirms the input for the turn and the server verifies authorization for the operation. The agent can say “Your appointment has been canceled” only after we get a successful result.

![The voice service confirms the final revision. A change of mind revokes the old command. Otherwise, the server checks authorization before submitting the cancellation request.](/figures/voice-agent/en/aggregation.svg)

We need to distinguish two turn identifiers. The voice service already has an internal counter to block stale replies. It can advance as soon as a new utterance begins. The proposed `turnId` coordinates aggregation between the voice and inference services. All continuations within a turn share it.

| Proposed field | Purpose |
| --- | --- |
| `turnId` | Identifies a single customer turn, including subsequent continuations |
| `revision` | Identifies the input version for this turn. Incrementing it when we submit a combined transcript invalidates old arguments and late results |
| `isFinal` | Indicates that the voice service has finished aggregating the turn, independently of the ASR Final event for one utterance |

The first request carries `revision: 1` and `isFinal: false`. If the customer starts speaking again inside the window, the voice service pauses the scheduled confirmation. Once it decides to merge, it sends the complete text as revision 2 under the same `turnId`. The inference service discards pending commands from revision 1. A late result from revision 1 can no longer trigger cancellation.

A one-character “不” (“no”) in Chinese falls short of the default minimum for aggregation but is enough to cast doubt on the authorization the customer just gave. For a write operation, we should pause submission and ask again.

Once aggregation ends, the voice service could send `turnId`, `revision`, and `isFinal: true` in a separate request. The confirmation and model result can arrive in either order. We execute only if they refer to the same valid revision and both tool arguments and business authorization pass validation. We can’t wait for `done` from the inference API to send this confirmation. A synchronous tool needs its result before it can generate the final answer, so the two sides would wait for each other indefinitely.

### Deduplicating tool calls and handling timeouts

The current Prompt response API selects at most one tool per request. When a continuation triggers a second request, both requests can still execute a tool once each. In the proposed aggregation protocol, we’d create a unique record keyed by `agentId + sessionId + turnId`, then validate the final revision and change the state from pending to executing in the same transaction. Only the request that successfully changes the state can call the tool. Including `revision` in the unique key would give both revisions a chance to execute. Canvas can pass through several API nodes in sequence, so we also need to distinguish the specific business operation there.

When a duplicate confirmation arrives, an in-flight request keeps waiting for the original result. For a completed operation, we return the original result directly. If confirmation times out or the customer hangs up, we clear any pending candidates and mark them canceled. A late confirmation can’t revive them. If the timeout happens after we’ve sent the request, the right state is “outcome unknown.” First check with the business system.

Our HTTP tools disable retries by default. When enabled, some server errors and network exceptions trigger a retry. Even a future unique constraint on every turn at the platform level wouldn’t prevent a second HTTP request inside the executor. The business system might already have canceled the appointment, only for the success response to get lost in transit. To give retries a single business effect, we also need to pass a stable `Idempotency-Key` downstream for writes and have the receiving service deduplicate them. If the downstream system lacks idempotency support and the platform can’t verify that the operation had no effect, we should disable automatic retries for writes. The [restrictions on automatic retries in RFC 9110](https://www.rfc-editor.org/rfc/rfc9110#section-9.2.2) apply here too.

Confirmation from the voice service means we’ve collected all the input for the turn. Canceling an appointment requires the customer’s explicit authorization. If all we heard was “Never mind,” even after the aggregation window closes, we should ask whether they want to drop the proposed change or cancel the original appointment.

## Call outcomes and troubleshooting

After a call ends, the platform needs to establish what happened on that attempt, whether the task should continue, and whether we handled the customer’s request. The call detail record tells us whether the customer answered. The business API result tells us whether the appointment changed. Playback records tell us whether the agent finished saying a critical line.

### Redialing and reporting results

The voice service can send back a call detail record when an interactive outbound call ends. The scheduler also has a catch-up job for eligible records created that day that still haven’t synced after 10 minutes. Both paths use the same logic to update answer status, duration, recording, and any available agent version and interaction records. The transfer flag the scheduler receives doesn’t fully describe how the two call legs connected. To verify whether a human agent picked up, we need the detailed transfer records from the voice service.

If a call goes unanswered and the campaign allows more attempts, the scheduler holds off on sending a final result to the business system. The retry job checks the interval since the last attempt, permitted calling hours, and retry count. Before creating another call record, it claims the retry with a conditional update to prevent multiple jobs from dialing the same person.

If the callback to the business system fails, the scheduler sends the existing result again. The customer won’t get another call because of a failed notification. Each notification gets up to three attempts. If they all fail, we leave the notification marked as unsuccessful.

We also distinguish a failure at the receiving end from a failure to update local state. Once the business system returns success, the scheduler ends this retry loop. Even if saving the callback status subsequently fails, we won’t resend the same result during this notification attempt.

### Answer rates and where calls end in a workflow

Take ten completed contact records, each with a different phone number. Six customers pick up on the first attempt. We redial each of the four remaining numbers once and reach two more people.

By contact, we ultimately reached eight people out of ten, an answer rate of 80%. By call record, eight of fourteen attempts connected, a rate of about 57.1%. The first measure tells us how many people we eventually reached. The second tells us how often an individual attempt connected.

The denominator matters just as much when looking at hang-ups by Canvas node. Suppose 40 out of 100 calls end during the greeting and ten end while confirming a time slot. If all 100 calls passed through the greeting but only twelve reached time confirmation, I’d listen to calls at that second node first.

The scheduler uses the node label on the last message in the session as the hang-up node. That last generated reply may still be waiting for playback. And calls also end after a perfectly normal confirmation. To work out whether a particular node is prompting customers to hang up, we need the last exchange, playback records, and audio recording.

### Tracing a recording back to an inference request

When someone reports, “I’d already said mornings don’t work, but the agent kept confirming a morning visit,” I start by finding the recording using the call ID. I locate the moment the customer says, “but mornings don’t work for me,” and work through the records from there.

| Records to examine | Questions to investigate |
| --- | --- |
| Customer audio and ASR results | Did the recognizer catch “don’t”? How long was the pause between the two parts? |
| Interruption, skip, and aggregation events | Did a filter drop the second part? What combined text reached the agent? |
| Node and model input | Did we return to the right question? Did a superseded answer stay in the history? |
| Tool request and result | Did we look up the morning or the afternoon? Did we mistake a failure for no availability? |
| Model text, synthesis, and playback | Did the new reply mention the morning again, or did old audio arrive late? |

If the response API only received “Sure,” editing the prompt can’t recover the missing half of the sentence. If the model already replied “afternoon” and the recording still says “morning,” I’d check stale synthesis callbacks and the playback queue.

### Which transcript does quality assurance use?

Once a call ends, the voice service can request analysis by session ID to extract intent, summarize the conversation, or check key steps. If there’s no session ID or we’ve established that no analysis task is configured, it can skip analysis and send back the call record directly. The platform’s analysis API can return multiple results. The voice service currently saves only the first and includes it with the call detail record.

The next response and the post-call analysis can use different versions of the same reply. For Prompt history, the platform prioritizes the portion played according to the interruption report. When it retrieves the session history for analysis, it still assembles the full generated text. This difference affects quality checks on reminders.

For example, the agent generates, “Before the visit, the technician will give you a call. Please keep an ear out for your phone.” The customer cuts in just after “Before the visit,” and the rest never plays. Show the quality assessment model only the full draft and ask, “Did the agent remind the customer to watch for a call?” and it will probably check “Yes.”

The full draft lets us check whether the model followed the prompt. To tell whether the reminder played to the end, we need a playback report or recording. To tell whether the customer understood it, we need to look at what they said afterward. When we lack the right evidence, the quality check should allow “Can’t tell.”

## Choosing a system and dividing work between foreground and background agents

When I evaluate options for outbound calling, I compare real-time speech models and voice agent platforms separately. For a model integration, I care mainly about how the model listens, speaks, and calls tools. For a calling platform, I also need to know how we can reuse workflows, which version is running, when to call back after a failure, and whether we can trace an outcome.

### Ways to integrate real-time speech models

The table summarizes capabilities vendors describe in their public APIs. An engine option on our platform doesn’t imply that we’ve integrated the vendor’s latest model. I also haven’t found a telephony adapter for native GPT real-time speech in these three projects.

| Real-time speech model | Capabilities relevant to phone calls |
| --- | --- |
| [GPT-Realtime-2.1](https://developers.openai.com/api/docs/models/gpt-realtime-2.1) | Voice conversations, adjustable reasoning effort, tool calls |
| [GPT-Realtime-2.1 mini](https://developers.openai.com/api/docs/models/gpt-realtime-2.1-mini) | Emphasis on response speed and cost for real-time interactions |
| [Gemini Live](https://aistudio.google.com/docs/live-api) | Multilingual conversations, multi-step tool calls, and a separate full-duplex model |
| [Doubao Real-Time Speech Model 3.0](https://docs.volcengine.com/docs/real-time-communication/mmt-end-to-end-real-time-voice-llm-integration?lang=zh) | Full duplex, function calling, MCP |
| [GPT-Live-1.2](https://developers.openai.com/api/docs/models/gpt-live-1.2) | Simultaneous listening and speaking, with the option to delegate work to the background |
| [Qwen-Audio-Live](https://help.aliyun.com/zh/model-studio/qwen-audio-live) | Ongoing foreground conversation while the application or a background model performs tasks |

For an actual selection, we need to break these capabilities down by model and integration mode. Gemini Live 1, for example, is a candidate for evaluating multilingual conversations and tool calls. Live Duplex 1 can process audio and video inputs while speaking. Doubao Real-Time Speech Model 3.0 (Seeduplex) can use tools directly or let an external language model orchestrate them. Where we declare the tools and receive their results depends on which approach we take.

For an outbound calling platform, the most revealing test is what happens when the customer changes their mind. Can the model keep listening during a lookup? Can we cancel a request we’ve already sent? If we can’t cancel it, who decides whether its result is still relevant?

### A foreground and background design we still need to test

Our platform’s asynchronous tools can already complete a request in the background. The next idea I’d like to test is keeping a foreground speech model in conversation with the customer while a background agent independently runs a workflow, retrieves knowledge, or queries a business API, then hands its result back to the foreground. [OpenAI’s guide to voice agent architectures](https://developers.openai.com/api/docs/guides/voice-agents) describes this kind of delegation.

There are two independent design questions here. **Full duplex** asks whether the model can listen and speak at the same time. **Task delegation** asks who keeps taking new requests from the customer while a lookup is underway. Even a model that can listen and speak simultaneously leaves the customer waiting if the application blocks the whole session on one synchronous request.

![A proposed design for foreground and background agents. While a Saturday lookup runs in the background, the customer switches to Sunday. The foreground updates the active request and only uses results that match the latest criteria.](/figures/voice-agent/en/delegation.svg)

In the diagram, the customer has asked about Saturday afternoon and the background agent has sent query A. Before the results arrive, the customer says, “Wait, make that Sunday.” The foreground agent can acknowledge the new date right away and start query B. Even if A comes back first, the agent has to keep the Saturday openings out of its reply.

With the asynchronous tool from our earlier example, the main workflow could move on without waiting for a note to be saved. Here we need the lookup result so the customer can choose a time. The background agent needs to return the task ID and the criteria it used alongside the result. The foreground checks that they still match the active request. For writes we’ve already submitted, we have to find out what happened to the original operation even if the customer changes their mind.

### Ideas worth borrowing from voice agent platforms

[Retell AI’s conversation flows](https://docs.retellai.com/build/conversation-flow/overview) let one node handle multiple turns and let us group nodes into [reusable components](https://docs.retellai.com/build/conversation-flow/components). For example, we could package collecting a time preference, checking availability, and confirming a slot into a shared workflow for both booking and rescheduling agents. Sharing also raises a release question. Editing a shared workflow directly can affect agents already in production. Where we need to reproduce past calls, I’d record the versions of all dependent workflows when publishing the parent.

Another feature ties directly to the distribution of hang-ups we discussed earlier. [Retell’s Insights](https://docs.retellai.com/build/conversation-flow/insights) shows traffic and hang-ups by node on the canvas, filtered by date and version. After editing an edge, we can compare how many calls reached it and where they left in each version, then listen to any unusual examples.

[ElevenAgents](https://elevenlabs.io/docs/eleven-agents/overview) offers configurable cascaded pipelines and real-time speech models on the same platform, along with voices, knowledge bases, and telephony. A lesson for editor design is to make it clear which settings carry over when switching engines and which stop working. Knowledge bases and tools deserve particular attention. A configuration that stays visible in the UI but never reaches the new engine at runtime is much harder to debug than a clear warning that it’s unsupported.

[ElevenAgents Campaigns](https://elevenlabs.io/docs/eleven-agents/phone-numbers/campaigns) manages retries after unanswered calls separately from callbacks arranged with the customer. It saves the dialing policy in effect when a task is created. If nobody answers on the first attempt, we can retry based on the configured interval and permitted calling window. If the customer picks up and says, “Call me back at four this afternoon,” we need to record the agreed time and reason. Either way we’ll dial again, but for very different reasons.

## Open questions and next steps

### Generating a reply while waiting for the end of a turn

How long should we wait before answering “Sure”? Shortening the end-of-speech delay gives us a faster reply, but it also makes it harder for the customer to finish saying “but mornings don’t work for me.” That’s why I want to **control when inference starts separately from when playback is allowed**.

Our cascaded calls already support streaming ASR, streaming responses, and synthesis in chunks. **For regular dialogue we still request the LLM only after a final transcript arrives. We haven’t yet started generating replies from partial ASR transcripts.** Prefetching the greeting, generating a silence prompt, and merging a continuation after the first utterance ends all happen at different points from the early generation I have in mind.

![Proposed architecture for preemptive LLM generation. Streaming ASR and local VAD process audio in parallel. A semantic turn detector helps trigger candidate generation. We validate the candidate once the end of the turn is confirmed.](/figures/voice-agent/en/preemptive-architecture.svg)

We plan to try preemptive generation first on Prompt conversations that use no tools. On the left of the diagram, we filter the final ASR transcript and merge any continuations to determine the actual inference input. Generating a candidate in the middle requires three things at once. The text must be stable, the meaning complete, and the silence long enough to reach the threshold. If the customer resumes speaking before we confirm the end of the turn, the VAD on the right tells the response service to cancel the candidate.

Once we confirm the end of speech, we run inference as usual if we haven’t requested a candidate yet. If we’ve already sent a request, **we can keep using it as soon as it passes validation, even while it’s still generating**.

Here’s a hypothetical estimate of the savings. Suppose it takes 500 ms from the moment the customer stops speaking to the arrival of the final transcript, 500 ms for the LLM to generate the first speakable text, and 150 ms for TTS to produce the first audio packet. Ignoring transport and queueing, the current sequence takes 1,150 ms to get that first packet. The 500 ms here is just for this calculation and is independent of the 2,500 ms continuation window we discussed earlier.

![An estimate under ideal conditions. Starting inference during end-of-speech detection could bring the first synthesized audio packet forward by 350 ms if the candidate is reusable.](/figures/voice-agent/en/preemptive.svg)

If we send the request at 150 ms, inference has already been running for 350 ms when we confirm the input at 500 ms. We can keep using the request even if the model hasn’t returned a single word yet. The first chunk of text arrives at 650 ms and the first audio packet at 800 ms.

**Our target is 800 ms to the first frame sent on the phone. We don’t have measurements to confirm it yet.** In the estimate above, we only get the first TTS packet at 800 ms, leaving no time for transport or the playback queue. If the partial transcript comes in late and we send the request at 200 ms, a reusable candidate still saves 300 ms, but the first packet arrives at 850 ms. In load tests we need to record when the request actually went out. Looking only at the configured silence threshold will overstate the benefit.

By default, [LiveKit](https://docs.livekit.io/agents/multimodality/audio/#preemptive-speech-generation) starts only the LLM request early and waits for the end of the turn before synthesizing speech. In our example, the end of speech is already confirmed when the first text arrives, so enabling early TTS wouldn’t shorten the wait any further. With eager end-of-turn detection enabled, [Deepgram](https://developers.deepgram.com/docs/flux/voice-agent-eager-eot) distinguishes three events in the recognition stream, an early end-of-turn prediction, speech resuming, and a confirmed end of turn. That makes it easier to cancel inference promptly when the customer continues.

### Which pauses justify starting inference?

Our main outbound calling workflow currently relies on the recognizer for the final transcript. For the next experiment, we plan to send the same PCM audio to ASR and a local VAD so we can measure pauses independently. A 150 ms gap between packets on the line doesn’t tell us the customer was silent for 150 ms.

We can start checking semantic completeness earlier. Each time ASR revises a partial transcript, we asynchronously send the turn’s full text so far to a turn detection model. For example, the Chinese fragment “周六下午两点以” is still missing the last character. When “后” arrives, we reevaluate “周六下午两点以后” (“after two on Saturday afternoon”). Each result belongs to one revision of the text. A late result for an older revision must never overwrite a newer one.

The table lists candidates for offline evaluation. We haven’t integrated any of them into this outbound calling pipeline yet. For the first pass, we plan to evaluate the Chinese version of Namo on a local CPU using ONNX Runtime and reuse the transcripts we already have. A text model can’t hear the customer’s intonation when they say “Sure,” so it’s worth running the same examples through an audio model for comparison. Smart Turn, for example, expects 16 kHz mono audio. On our 8 kHz phone line we’d also need to include the cost of resampling.

| Candidate model | Input | What we want to test on rescheduling calls |
| --- | --- | --- |
| [Namo Chinese](https://huggingface.co/videosdk-live/Namo-Turn-Detector-v1-Chinese) | Current transcript | Can it distinguish the incomplete “两点以” from “两点以后” (“after two”)? |
| [TurnSense](https://github.com/Bairong-Xdynamics/TurnSense) | Audio | Can it filter out background noise to reduce unnecessary inference? |
| [Smart Turn v3.2](https://github.com/pipecat-ai/smart-turn) | Up to the last eight seconds of audio from this turn | Can intonation help tell when someone saying “Sure” still has more to add? |
| [LiveKit multilingual text model](https://docs.livekit.io/agents/logic/turns/turn-detector/#text-turn-detector) | Transcript and conversation context | Does knowing the preceding question help tell whether “afternoon” is a complete answer? |

For the offline baseline, we’ll use VAD and transcript stability. We’ll start with 150 ms of silence and 100 ms without any change to the partial transcript, timing both in parallel. The experimental group will also require the turn detector to classify the current revision as complete. We’ll avoid duplicate requests for identical input and context and allow at most two preemptive generations per turn. If the final end-of-speech decision arrives first, we’ll take the usual path immediately without waiting for the turn detector.

### When can we reuse a candidate reply?

The first experiment also has to deal with the side effects of generating a candidate. Canvas already records the customer input and increments the turn count before routing. The Prompt response service also saves messages. Calling the production endpoint early could add an extra turn to the history even if we never play a single frame.

The proposed candidate generator would only read a snapshot of the session and cache its output separately. Once the final ASR result arrives and we confirm the end of the utterance, we’d apply the existing filters and continuation rules first. We’d then validate the candidate against **the text we’re actually going to send to the model**.

- We can ignore a trailing period when comparing two versions of “Two on Saturday afternoon.” We also need to check the turn, candidate revision, context, node, and business variables. Only if everything matches do we pass the cached text and subsequent output to the existing chunked synthesis pipeline.
- If “two” becomes “three,” or “I’m free” becomes “I’m not free,” we discard the candidate and run inference again on the final input. A single character can change an appointment constraint. For the first version, we’ll use strict local matching rules and save ourselves another model call.
- If the customer starts speaking again, we immediately cancel the candidate and discard late results by revision. If we’ve already finalized “Sure” and started playing the reply, “but mornings don’t work for me” still needs the interruption and continuation handling described earlier.

The two designs we want to test answer different questions. Candidate validation tells us whether we can keep using an early request once recognition ends for an utterance, without waiting out the continuation window. Aggregation confirmation tells us whether we can use this turn’s input as the basis for tool execution. A candidate match alone never authorizes a node transition, a variable update, or an appointment change.

### Pinning session versions consistently and replaying conversations

Canvas and Prompt still handle releases differently, and a knowledge base binding doesn’t freeze retrieved content. Reentering the customer’s words with today’s configuration makes it hard to reproduce the original decision.

Next I’d like to extend Prompt’s version pinning to Canvas so a regular release affects only new sessions and active calls keep their original version. We’d also link each turn to the actual node, context version, retrieved passages, and tool results it used. Replays would use de-identified inputs and the original return values, with a mock API handling writes to avoid actually changing an appointment a second time.

### Sharing playback progress between response generation and quality checks

We plan to send `messageId` before the first piece of text, moving it up from the end of the stream, and bind it to the synthesis and playback batches. On interruption, we’d record the old batch’s playback position before canceling synthesis. If a report arrives before we’ve persisted the message body, we’d hold it under the message ID and merge it once the text is saved. By recording generation complete, playback started, playback stopped, and playback complete as distinct events, response generation and quality checks can use the same playback record.

The direct audio path also needs to correlate events with turns. For the test where the customer interrupts the agent’s goodbye, we should check both whether late audio plays again and whether the old hang-up action is still in effect.

### Comparing architectures and latency on the same calls

I’d take the same set of de-identified calls, preserve the pauses, overlapping speech, and changes of mind, and test cascaded Canvas, cascaded Prompt, and third-party direct audio on the same line. I’d measure how long it takes from the end of the customer’s speech to the first frame of the reply, how long the old audio keeps playing once the customer starts talking, and whether the system retains the latest constraints after a correction. For latency, I’d look at both P50 and P95 to capture typical calls and those with longer waits.

Testing preemptive generation requires replaying the audio at its original pace and recording each partial transcript and the timing of its revisions. Testing with only the final transcript amounts to knowing in advance what the customer will say next. To evaluate a turn detector, I’d compare how many unnecessary requests it prevents per hundred turns with how many chances to reuse a candidate it misses. Even with a higher hit rate, a model that only gives the go-ahead just before the final end-of-speech decision may save less time in practice.

A small live trial needs to include turns where the candidate missed, too. At equal concurrency, we’d compare first-frame latency, turn detector latency, candidate reuse and discard rates, how often the agent talks over the customer, and extra token consumption. Then we’d gradually raise concurrency to see how queueing affects P95. The number of unintended tool executions triggered by candidates must be zero.

For paths with the same set of tools integrated, we’d also compare latency to the first frame of the lookup result, the rate of incorrect query criteria, and duplicate submissions. For tools with a fixed response structure, we can compare a template with a second pass through the model. First make sure the answer respects the customer’s time constraints, then measure how much waiting we can save by skipping a generation step.

My final acceptance test would be two instances of “Sure” on the same call. The first time, the customer says, “Sure… but mornings don’t work for me.” The agent needs to stop its old reply promptly and remember that mornings are out. It can then ask, “Shall I check Saturday afternoon for you?” When the customer says “Sure” this time, all the system should do is look for openings. Only when the customer explicitly confirms a new slot can we submit the change.
