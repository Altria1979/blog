---
title: Our Voice Agent Kept Stalling, So I Dug into SGLang
seoTitle: A Full-Stack Developer’s Look at Voice Agent Stalls, Self-Hosted SGLang, and KV Cache Tuning
description: I followed the logs from our response service all the way into the SGLang scheduler. I ended up wondering where to put the order date in our prompt.
date: 2026-12-27
category: 技术
tags: [语音 Agent, SGLang, DeepSeek, LLM, KV Cache]
type: tech
cover: /images/posts/sglang-voice-agent/wallhaven-jxeymq.jpg
coverPosition: top
coverFilter: brightness(0.78) saturate(1.05)
locale: en
translationKey: sglang-voice-agent
references:
  - title: DeepSeek-V4-Flash model card
    link: https://huggingface.co/deepseek-ai/DeepSeek-V4-Flash
  - title: SGLang v1.0.0 · Inference scheduler
    link: https://github.com/sgl-project/sglang/blob/v1.0.0/python/sglang/srt/managers/scheduler.py#L1489-L1506
  - title: SGLang paper · RadixAttention and prefix reuse
    link: https://arxiv.org/abs/2312.07104
---

Two phone calls stuck with me after a recent investigation into why our voice agent’s response stream kept stalling.

On the first call, the model returned two characters. Then nothing for a full 3 seconds. Our response service timed out and switched to the fallback model. On the second call, the stream paused for 2.8 seconds, picked up again, and finished successfully.

Search the logs for “timeout” and you’ll only find the first one. But if someone on the other end of the line stopped mid-sentence and left me hanging for two or three seconds, I’d probably ask, “Hello? Are you still there?”

We use SGLang to run DeepSeek-V4-Flash on our own GPU servers. The model decides what the agent should say next.

When the person we’ve called finishes speaking, our speech recognition service transcribes what they said. We send the transcript to the model along with our business rules, the customer’s details, and the last few turns of the conversation. As the model generates its reply, we pass whatever text we can read aloud to our text-to-speech (TTS) service. That way, the customer starts hearing a reply sooner.

As the number of concurrent outbound calls grew, we noticed something else alongside those mid-sentence stalls. Some streams were taking much longer to finish. The first character would come back quickly enough, but by the time we had the whole sentence, several seconds had gone by.

## Can you read the first token aloud?

That day we picked 22 calls that had connected within a few seconds of each other and looked at the longest pause on each call. Five hit the 3-second idle timeout. Another five paused for 1 to 3 seconds and still finished normally. Here are the two model requests I mentioned at the start.

| Response service logs | Timed out | Completed |
| --- | ---: | ---: |
| Time to first token | 739 ms | 897 ms |
| Characters received | 2 | 79 |
| Longest wait | 3,001 ms | 2,833 ms |
| Total request time | 3,742 ms | 4,338 ms |

I started with the one on the left. We’d received the first token in 739 milliseconds. How had we made it all the way to the timeout without sending a single sentence to TTS?

In a chat UI, the frontend can append each character to the conversation as it arrives. Our setup is a little trickier. The model returns JSON containing both the words to say to the customer and instructions for the program. The log for the timed-out request recorded just one content fragment, two characters long. We happened to have a complete response to an identical request. Its first two characters were `{"`.

We could hardly have the bot open with “left curly brace, double quote.”

We replayed that complete response offline, feeding the messages from the stream into our response service’s parser one at a time. **It took until the 11th SSE message for the parser to extract the first bit of text we could send to TTS.**

That distinction matters when you’re deciding whether to switch models after a timeout. In the case on the left, we hadn’t sent any dialogue downstream or run any tools. We could start over with another model. If the customer had already heard half a sentence, it would sound pretty awkward for the fallback model to come in with a fresh “Hello.”

On the right, the next bit of content arrived 167 milliseconds before the timeout. Had we already synthesized enough audio to cover those 2.8 seconds? The model logs alone couldn’t tell me. I used to start with time to first token (TTFT) whenever I looked at a streaming API. On a phone call I’m much more interested in when we can start playing the first sentence after the customer finishes speaking, and whether the next sentence will be ready when the first one ends.

## Three log entries within 2 milliseconds

A little further down I found three more timeouts that looked odd. The requests had received 45, 52, and 50 characters respectively, across two instances of our application. All three had a 3-second idle timeout, so of course they’d waited about the same amount of time.

But I went back and checked **when each one had last received any content**. The earliest and latest timestamps were just 2 milliseconds apart. These people were all having their own conversations. How had the streams managed to stop almost simultaneously, right in the middle of each one?

I wanted to use the saved SSE messages to see when each fragment had gone out. The `created` field had the same value from start to finish. When I read [SGLang’s streaming response code](https://github.com/sgl-project/sglang/blob/v1.0.0/python/sglang/srt/entrypoints/openai/serving_chat.py#L2405-L2416), I saw that it took the timestamp once before entering the loop and reused it for every message that followed.

The machines’ clocks could have been slightly out of sync. We didn’t have per-fragment forwarding timestamps from the gateway or the corresponding GPU batch records either. Those 2 milliseconds couldn’t tell me which layer had stalled. They did get me wondering, though. All these calls had passed through the same gateway. Once they reached the inference service, did they have to wait for one another there too?

## When another call connects

I’m a full-stack developer. Looking back at my [2025 year in review](/en/posts/2025-year-in-review), I was already playing with WeClone then, trying to figure out how to fine-tune small models and run them locally. When I worked with LLMs on the job, I spent most of my time writing prompts, calling APIs, and orchestrating agents. It took several calls stalling together to get me interested in how SGLang queues up those requests.

In our first round of tuning, we changed the SGLang version we deployed and adjusted the launch flags. I saw `--max-running-requests 32` in the startup command and instinctively reached for that number to work out how many simultaneous phone calls one server could handle.

A moment later I realized why that wouldn’t work. The 32 caps the number of inference requests a single instance can run at once. The line stays open while the customer talks or the bot plays audio, even if the model finished its work for that turn a while ago. On the other hand, a batch of calls might connect at almost the same time. The opening lines are all about the same length, everyone answers “Uh-huh,” and suddenly we have a pile of requests arriving together.

We also have four H20 GPUs per server. With `--tp 4` at startup, all four run a single copy of the model together. When those requests reach the same instance, SGLang batches them together, drops the ones that finish, and adds new ones as they come in.

Say I’m on the phone rescheduling an appointment, and the bot has just said, “The earliest we can do on Saturday afternoon is…” Another call connects. All the customer says is “Hello,” or two characters in Chinese. Along with those two characters come several thousand tokens of business rules and customer details.

On my call, the model is generating one token after another. That’s *decode*. On the other call, the model first has to process that big block of incoming text. That’s *prefill*. The two calls share the same GPUs, so while they’re processing the new input, I might have to wait a little longer to hear “two o’clock.”

![Splitting the second call’s input into two chunks gives the first call a chance to keep generating in between.](/figures/sglang-voice-agent/en/prefill.svg)

If the GPUs were too busy to produce even one more character, how were the newer requests still getting their first character?

When I learned that prefill itself can produce the first token, one possible explanation clicked. As new calls kept coming in, the scheduler could be so busy processing new inputs that the earlier calls waiting for decode never got a turn. That would explain how **new requests could keep getting their first token while older streams all stalled together**.

I went through SGLang’s release history and found that the maintainers had wrestled with the same trade-off. [Version 0.5.19 added a scheduling option](https://github.com/sgl-project/sglang/releases/tag/v0.5.19) to reserve a few rounds of decode for ongoing requests between batches of new inputs. The catch was that even if just one person was talking, a newly connected caller would still have to wait several rounds to get in. In [v0.5.23](https://github.com/sgl-project/sglang/releases/tag/v0.5.23), the maintainers [added a threshold](https://github.com/sgl-project/sglang/pull/44001). The scheduler would start reserving those rounds once it had enough requests running.

I went back to our startup command, thinking I’d try reserving a few decode rounds. To my surprise, the deployment record I had for `v1.0.0-cu130` already included `--prefill-decode-interval 4`. Right next to it was `--prefill-decode-interval-min-bs 2`.

That record was from three days after the incident, so I couldn’t reconstruct the configuration we’d used that day from it alone. While writing this post, I pulled out [the two bits of scheduling logic in v1.0.0](https://github.com/sgl-project/sglang/blob/v1.0.0/python/sglang/srt/managers/scheduler.py#L1489-L1534) and simulated my two hypothetical calls locally.

Suppose A is still waiting for “two o’clock” when B arrives with 3,380 new tokens. With `--chunked-prefill-size 4096`, as in the deployment record, all of B’s input fits in one chunk. Even if A gets all 4 rounds afterward, it still has to wait for that whole chunk to finish.

What if I lowered the chunk size from 4,096 to 2,048, as in the diagram? After the first chunk, B still had 1,332 tokens to process. I thought it would be A’s turn. **The scheduler let B go straight on to the next chunk.**

The clue was that 2 in the minimum batch size. Two calls were connected, but B was still processing its input. Only A was generating, so we hadn’t reached the threshold. I left the chunk size alone, lowered the threshold to 1, and ran it again. This time the scheduler deferred B’s next chunk for 4 rounds in a row. A finally got the chance to generate in between, as shown in the diagram.

The chunk size determines when the scheduler gets to make another decision. The threshold determines whether it reserves time for A when it does. This little experiment ran just the scheduling logic, with no GPU involved. How many milliseconds sooner A would hear “two o’clock” over those 4 rounds, and how much longer B would have to wait, still depends on the actual workload.

As I kept turning the scheduling problem over in my head, something else occurred to me. We use the same prompt for every outbound call in a campaign. Even the opening lines are almost identical. **Do we really have to redo all that computation every time another call connects?**

## Why could we reuse only one more page?

The 3,380 in the diagram came from the complete response I mentioned earlier. At the end of the stream, the usage report showed 3,636 input tokens and just 256 `cached_tokens`. That left 3,380 tokens to process.

Some of our prompts run to over ten thousand Chinese characters, most of them fixed. Between orders, we might change a date, a destination, an amount, and little else. How could we be getting so few cache hits?

As a backend developer, when I heard “cache” I’d usually start thinking about how to build a Redis key and which result I could return directly on a hit. Here the model saves the keys and values it uses for attention as it reads the text. It can reuse them with each new token it generates. That’s the KV cache. SGLang’s [RadixAttention](https://arxiv.org/abs/2312.07104) lets the next call reuse some of the work done for the previous one, too.

One detail makes a big difference to how I write prompts. **The part two inputs can reuse is the unbroken stretch of matching tokens starting at the very first token.**

Suppose one prompt says “Saturday morning” and the other says “Sunday morning,” both followed by exactly the same rescheduling rules. In Chinese that’s a single character’s difference. By the time the model reaches the rules, though, it’s already seen a different date. It has to recompute that whole block of rules too.

Our original prompt put the customer’s details right after the description of the agent’s role. Easy enough, I thought. Just move that section to the end.

To see how much work that would save, I took the original request and mocked up a second order. I ran both inputs through the DeepSeek-V4-Flash tokenizer and compared the token sequences locally from the beginning. Before the move, the first 394 tokens matched. Afterward, 534.

All that for 140 more tokens?

I searched the rendered prompt for the order date again. There it was in the opening line. Further down, it showed up in several examples of what the model could say. When I wrote the template, I’d dropped in variables to give the model something to imitate. By the time we sent the request, the application had already filled in every one of those spots with the details of that particular order.

So I tried another version. I left the field names in the examples, put all the actual values at the end, and added a few lines explaining what each field meant. The prompt grew from 3,636 tokens to 3,715. This time the first 2,437 tokens matched.

In this version of SGLang, DeepSeek-V4’s KV cache holds [256 tokens per page](https://github.com/sgl-project/sglang/blob/v1.0.0/python/sglang/srt/arg_groups/model_overrides/deepseek_v4.py), and reuse works in [whole pages](https://github.com/sgl-project/sglang/blob/v1.0.0/python/sglang/srt/mem_cache/radix_cache.py#L179-L221). The original prompts could share 1 page. Moving the customer details gave us 2. Rewriting the examples took us straight to 9. If the previous order’s data was still in this instance’s cache, we could reuse 2,304 tokens for the new order, leaving just 1,411 to process.

**Adding 79 tokens to the prompt could save us from recomputing 1,969.**

If someone had asked me to trim that prompt a while back, those few lines of field descriptions would probably have been the first to go.

## Back to the request that succeeded

We ended up moving fixed rules, tool descriptions, and sample dialogue as close to the start as we could, pushing the details that change from call to call toward the end. When I checked our monitoring later, there was a stretch when the KV cache hit rate was over 70% and the request cache hit rate was only a few percent.

Those two numbers together make a lot of sense for outbound calls. Two people might both ask, “What about the afternoon?” One means Saturday, the other Sunday. We can share the first few thousand tokens of rules. We still need to give each person their own answer about what time is available.

As for whether anyone was still hearing those pauses, I pulled up some request logs from after the changes.

![Eight successful requests. Blue shows the wait for the first token. Green shows the time from the first token to the end of the stream.](/figures/sglang-voice-agent/en/requests.svg)

The first token arrived in about 300 milliseconds each time. Even the slowest stream finished in about 1 second. Look at B and C, though. C got its first token a little earlier, yet the whole stream took over half a second longer than B’s. Did C have a few more sentences to say, or did it stall halfway through? I still can’t tell from this chart.

We didn’t match these everyday requests to the calls we picked during the incident for either concurrency or reply length. I can’t use them to calculate how much faster the version change or any individual flag made things.

There’s one log entry I wish I could add to that “successful” request at the start. The instant the model stalled, how many milliseconds of audio were left in the playback queue? With 3 seconds of audio queued up and the next chunk synthesized in time, you might never hear that 2.8-second pause. With just 300 milliseconds left and no new audio coming in, the person on the other end would be sitting in silence for over two seconds.

This is one of the things I enjoy about full-stack work. I went looking for the reason a phone call stalled, spent a good while reading about how requests get scheduled on GPUs, and wound up changing the same few lines of string concatenation I write every day.

I used to jump straight to the first line marked in red in a diff. Now, whenever I change a prompt, I render it for two different orders and put the results side by side in my editor. I want to see how much of the text matches before I get to that first bit of red.

## A postscript for anyone wondering what SGLang does

When I was looking into running models locally last year, I had a very specific question. Once I’ve downloaded the model weights to my server, what goes between that pile of files and the `/v1/chat/completions` endpoint my backend calls?

We use [SGLang](https://docs.sglang.io/) to connect the two. It’s an LLM inference framework that loads the model weights, manages GPU memory, schedules requests, and can expose an OpenAI-compatible HTTP API.

DeepSeek-V4-Flash generates the reply to “What about Saturday afternoon?” When two calls ask at the same time, the SGLang Runtime (SRT) decides which request to process first, what work has already been done, and which connection should get each result.

### Which components handle a single reply?

I’d pictured something pretty simple. The endpoint receives a prompt, calls the model, and writes the results back in a loop. Reading the [Engine source](https://github.com/sgl-project/sglang/blob/v1.0.0/python/sglang/srt/entrypoints/engine.py#L270-L280), I learned that accepting requests, scheduling batches, and turning tokens back into text can each happen in a separate process.

![Follow “What about Saturday afternoon?” down the left side, then follow the right side to see how the reply gets back to that call.](/figures/sglang-voice-agent/en/architecture.svg)

When “What about Saturday afternoon?” reaches the HTTP endpoint, it comes with the previous turn, “Your original appointment was for Saturday morning.” The service assembles the messages using the model’s chat template. `TokenizerManager` tokenizes the input and sends a sequence of token IDs to the scheduler along with the request ID.

My call first meets the others at the `Scheduler`. It checks how much KV data each request can reuse and chooses which requests to run together this round. Someone might just ask, “What time?” The model answers “Two o’clock” and that request is done. Meanwhile someone else is still in the middle of a long discussion about rescheduling rules. A new request can take the open slot right away without waiting for that explanation to finish. That’s continuous batching.

Once the batch is ready, `ModelRunner` runs the model on the GPUs. In our configuration, `--tp 4` distributes the matrix operations for one model across four GPUs. We also enabled [context parallelism for prefill](https://github.com/sgl-project/sglang/blob/v1.0.0/python/sglang/srt/arg_groups/fields/parallel.py#L157-L166), using `interleave` to assign input positions to the four GPUs in turn.

At first I kept mixing up distributing work across four GPUs and splitting the input into chunks. Think back to those 2,048 tokens. All four GPUs can work on that chunk simultaneously. Once they finish, the scheduler gets to decide whether to read the remaining 1,332 tokens first or let another call keep talking.

On the way back, `DetokenizerManager` turns the output token IDs back into text and hands it to `TokenizerManager`. The request IDs route the replies that just shared a batch back to their respective connections. The HTTP layer sends the incremental updates back as SSE messages. Only then can our response service start doing what I described at the beginning of this post, extracting the words we can read aloud from the JSON.

### Try the endpoint with a small model

If you’re curious like me and want to see exactly what comes back from a request, try Qwen2.5-0.5B-Instruct from the [official SGLang example](https://docs.sglang.io/docs/basic_usage/send_request). Using a small model saves you the trouble of rounding up four H20s just to inspect a stream.

On a machine with a suitable GPU and [SGLang installed](https://docs.sglang.io/docs/get-started/install), the following command starts the service locally on port 30000. Clients use `voice-demo` as the model name.

```bash wrap
sglang serve --model-path Qwen/Qwen2.5-0.5B-Instruct \
  --served-model-name voice-demo \
  --host 127.0.0.1 --port 30000 \
  --enable-cache-report
```

Once the model has loaded, open another terminal on the same machine and send that follow-up question, “What about Saturday afternoon?”

```bash wrap
curl -sS -N http://127.0.0.1:30000/v1/chat/completions \
  -H 'Content-Type: application/json' \
  -d '{
    "model": "voice-demo",
    "messages": [
      {"role": "system", "content": "You are an appointment assistant. Ask what time the customer would like us to visit. Do not promise availability. Return only JSON with one sentence in the reply field that can be read aloud as written."},
      {"role": "assistant", "content": "Your original appointment was for Saturday morning. Does that still work for you?"},
      {"role": "user", "content": "What about Saturday afternoon?"}
    ],
    "response_format": {"type": "json_object"},
    "stream": true,
    "stream_options": {"include_usage": true},
    "max_tokens": 64
  }'
```

`-N` tells curl to write data to the terminal as it arrives. Say the model’s complete response is `{"reply":"What time would you like us to come by that afternoon?"}`. You might see several `data:` lines in the terminal. The first few might only spell out the field name. “What time” comes later. To get the complete JSON, concatenate `choices[0].delta.content` in order from the messages that carry content.

With `include_usage` in the request, you get an extra [usage report](https://github.com/sgl-project/sglang/blob/v1.0.0/python/sglang/srt/entrypoints/openai/serving_chat.py#L2763-L2801) at the end of the stream. Its `choices` array is empty. If you start by checking for `choices[0]` the way you would when extracting content, you’ll skip that very message. The 256 cached tokens I found earlier came from `usage.prompt_tokens_details.cached_tokens` in this message. The `--enable-cache-report` flag at startup tells the server to report that number.

To find out how much work this script can save, I’d send the exact same request twice. Then I’d change “Saturday morning” to “Sunday morning” and send it a third time. Even the customer details are identical on the first two runs. The third is where we switch customers. With all the calls we make in a day, what I really care about is how much work we can still save on that third run.
