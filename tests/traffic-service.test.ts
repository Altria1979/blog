import assert from "node:assert/strict";
import test from "node:test";
import { handleTrafficRequest } from "../lib/traffic-service.ts";

const configuration = { url: "https://project.supabase.co", secretKey: "sb_secret_test_private_key" };
const existingId = "120e8400-e29b-41d4-a716-446655440000";
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function handle(request: Request, fetcher: typeof fetch, config: Parameters<typeof handleTrafficRequest>[2] = configuration) {
  return handleTrafficRequest(request, fetcher, config);
}

function visit(pathname: unknown = "/", headers: HeadersInit = {}, url = "https://altria.ink/api/traffic") {
  return new Request(url, {
    method: "POST",
    headers: { Origin: "https://altria.ink", "Content-Type": "application/json", ...headers },
    body: JSON.stringify({ pathname }),
  });
}

function counterResponse(payload: unknown = { pageViews: 123, visitors: 45 }) {
  return Response.json(payload);
}

function responseVisitor(response: Response) {
  const cookie = response.headers.get("set-cookie") ?? "";
  const match = cookie.match(/^altria_visitor_id=([^;]+); Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=31536000$/);
  assert.ok(match, cookie);
  assert.match(match[1], uuidPattern);
  return match[1];
}

function legacyKey(role: string) {
  return `${Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url")}.${Buffer.from(JSON.stringify({ role })).toString("base64url")}.signature`;
}

test("one authorized visit sends one uncached RPC using only server-owned headers and identity", async () => {
  let calls = 0;
  let recordedId = "";
  const response = await handle(visit("/en/posts/example", {
    "User-Agent": "private browser", Cookie: "unrelated=private", "X-Forwarded-For": "192.0.2.1", Authorization: "private browser token",
  }), async (input, init) => {
    calls += 1;
    assert.equal(String(input), "https://project.supabase.co/rest/v1/rpc/record_blog_page_view");
    assert.equal(init?.method, "POST");
    assert.equal(init?.cache, "no-store");
    assert.equal(init?.redirect, "error");
    assert.ok(init?.signal instanceof AbortSignal);
    assert.deepEqual(Object.fromEntries(new Headers(init?.headers)), {
      accept: "application/json", apikey: configuration.secretKey, "content-type": "application/json",
    });
    const payload = JSON.parse(String(init?.body));
    assert.deepEqual(Object.keys(payload), ["p_visitor_id", "p_ip_address", "p_country_code", "p_region_code", "p_country_limit"]);
    assert.equal(payload.p_ip_address, null);
    assert.equal(payload.p_country_code, null);
    assert.equal(payload.p_region_code, null);
    assert.equal(payload.p_country_limit, 10);
    assert.match(payload.p_visitor_id, uuidPattern);
    recordedId = payload.p_visitor_id;
    const upstream = counterResponse({ pageViews: 123, visitors: 45, privateValue: "ignored" });
    upstream.headers.set("Set-Cookie", "untrusted=private; Domain=supabase.co");
    return upstream;
  });
  assert.equal(calls, 1);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.match(response.headers.get("content-type") ?? "", /^application\/json/);
  assert.equal(responseVisitor(response), recordedId);
  assert.deepEqual(await response.json(), { pageViews: 123, visitors: 45 });
});

test("a valid existing UUID is reused and renewed without exposing it in response JSON", async () => {
  const response = await handle(visit("/", { Cookie: `secret=private; altria_visitor_id=${existingId.toUpperCase()}; another=hidden` }), async (_input, init) => {
    assert.deepEqual(JSON.parse(String(init?.body)), { p_visitor_id: existingId, p_ip_address: null, p_country_code: null, p_region_code: null, p_country_limit: 10 });
    assert.equal(new Headers(init?.headers).get("cookie"), null);
    return counterResponse();
  });
  assert.equal(responseVisitor(response), existingId);
  assert.deepEqual(await response.json(), { pageViews: 123, visitors: 45 });
});

test("Vercel IPs and normalized country and region codes reach only the server RPC", async () => {
  for (const [ip, country, expectedCountry, region, expectedRegion] of [
    ["192.0.2.1", "US", "US", " ca ", "CA"],
    ["2001:db8::1234", " jp ", "JP", "01", "01"],
    ["::ffff:192.0.2.1", "cn", "CN", "GD", "GD"],
    ["192.0.2.2", "GB", "GB", "eng", "ENG"],
    ["192.0.2.3", "ES", "ES", "M", "M"],
  ]) {
    const response = await handle(visit("/", {
      Cookie: `altria_visitor_id=${existingId}`,
      "X-Vercel-Forwarded-For": ip,
      "X-Vercel-IP-Country": country,
      "X-Vercel-IP-Country-Region": region,
    }), async (_input, init) => {
      assert.deepEqual(JSON.parse(String(init?.body)), {
        p_visitor_id: existingId, p_ip_address: ip, p_country_code: expectedCountry, p_region_code: expectedRegion, p_country_limit: 10,
      });
      const headers = new Headers(init?.headers);
      assert.equal(headers.get("x-vercel-forwarded-for"), null);
      assert.equal(headers.get("x-vercel-ip-country"), null);
      assert.equal(headers.get("x-vercel-ip-country-region"), null);
      return counterResponse({ pageViews: 123, visitors: 45, ip, country, region, visitorId: existingId });
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { pageViews: 123, visitors: 45 });
  }
});

test("visitor identity remains cookie-based when the same browser changes IP and country", async () => {
  for (const [ip, country] of [["192.0.2.1", "US"], ["2001:db8::2", "JP"]]) {
    const response = await handle(visit("/posts/example", {
      Cookie: `altria_visitor_id=${existingId}`,
      "X-Vercel-Forwarded-For": ip,
      "X-Vercel-IP-Country": country,
    }), async (_input, init) => {
      assert.deepEqual(JSON.parse(String(init?.body)), {
        p_visitor_id: existingId, p_ip_address: ip, p_country_code: country, p_region_code: null, p_country_limit: 10,
      });
      return counterResponse();
    });
    assert.equal(responseVisitor(response), existingId);
  }
});

test("client body location fields and generic proxy headers cannot replace Vercel metadata", async () => {
  for (const trusted of [false, true]) {
    const headers = new Headers({
      Origin: "https://altria.ink", "Content-Type": "application/json",
      Cookie: `altria_visitor_id=${existingId}`,
      "X-Forwarded-For": "203.0.113.99", "X-Real-IP": "203.0.113.99",
      "CF-Connecting-IP": "203.0.113.99", "CF-IPCountry": "RU", "X-Region-Code": "MOW",
      Forwarded: "for=203.0.113.99",
    });
    if (trusted) {
      headers.set("X-Vercel-Forwarded-For", "192.0.2.1");
      headers.set("X-Vercel-IP-Country", "JP");
      headers.set("X-Vercel-IP-Country-Region", "13");
    }
    const request = new Request("https://altria.ink/api/traffic", {
      method: "POST", headers,
      body: JSON.stringify({
        pathname: "/", ip: "203.0.113.99", country: "RU",
        ip_address: "203.0.113.99", country_code: "RU", region_code: "MOW",
        p_ip_address: "203.0.113.99", p_country_code: "RU", p_region_code: "MOW", p_country_limit: 200,
      }),
    });
    const response = await handle(request, async (_input, init) => {
      assert.deepEqual(JSON.parse(String(init?.body)), {
        p_visitor_id: existingId,
        p_ip_address: trusted ? "192.0.2.1" : null,
        p_country_code: trusted ? "JP" : null,
        p_region_code: trusted ? "13" : null, p_country_limit: 10,
      });
      return counterResponse();
    });
    assert.equal(response.status, 200);
  }
});

test("missing or invalid location metadata is null without preventing a page view", async () => {
  const invalidIps = ["", "unknown", "192.0.2.999", "192.168.001.1", "192.0.2.1, 198.51.100.1", "192.0.2.1:443", "192.0.2.1/24", "[2001:db8::1]", "[2001:db8::1]:443", "2001:db8::1/64", "fe80::1%eth0", "fe80::1%25eth0"];
  const invalidCountries = ["", "US,JP", "USA", "U1", "1", "XX", "xx", "ZZ", "zz", "T1", "US-CA"];
  const invalidLocations: Record<string, string>[] = [
    {},
    ...invalidIps.map((ip) => ({ "X-Vercel-Forwarded-For": ip })),
    { "X-Vercel-IP-Country-Region": "CA" },
    ...invalidCountries.map((country) => ({ "X-Vercel-IP-Country": country, "X-Vercel-IP-Country-Region": "CA" })),
  ];
  for (const headers of invalidLocations) {
    const response = await handle(visit("/", { ...headers, Cookie: `altria_visitor_id=${existingId}` }), async (_input, init) => {
      assert.deepEqual(JSON.parse(String(init?.body)), {
        p_visitor_id: existingId, p_ip_address: null, p_country_code: null, p_region_code: null, p_country_limit: 10,
      });
      return counterResponse();
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { pageViews: 123, visitors: 45 });
  }
});

test("malformed region metadata does not remove a known country or prevent counting", async () => {
  for (const region of ["", "US-CA", "CA,TX", "N Y", "ABCD", "1!", "CA/"]) {
    const response = await handle(visit("/", {
      "X-Vercel-IP-Country": "US", "X-Vercel-IP-Country-Region": region,
    }), async (_input, init) => {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.p_country_code, "US");
      assert.equal(body.p_region_code, null);
      return counterResponse();
    });
    assert.equal(response.status, 200);
  }
});

test("valid country or IP is preserved when the other location field is unavailable", async () => {
  for (const [ip, country, expectedIp, expectedCountry] of [
    ["192.0.2.1", "ZZ", "192.0.2.1", null],
    ["192.0.2.1, 198.51.100.1", "US", null, "US"],
  ] as const) {
    const response = await handle(visit("/", {
      "X-Vercel-Forwarded-For": ip, "X-Vercel-IP-Country": country,
    }), async (_input, init) => {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.p_ip_address, expectedIp);
      assert.equal(body.p_country_code, expectedCountry);
      return counterResponse();
    });
    assert.equal(response.status, 200);
  }
});

test("malformed visitor IDs receive a new UUID, ignoring old cookies and client body IDs", async () => {
  const generated = new Set<string>();
  for (const value of ["", "bad=value", "bad%0D%0Ainjection", "quoted\"value", "a".repeat(129), "0123456789ABCDEF0123456789ABCDEF"]) {
    let recordedId = "";
    const request = new Request("https://altria.ink/api/traffic", {
      method: "POST",
      headers: { Origin: "https://altria.ink", "Content-Type": "application/json", Cookie: `altria_visitor_id=${value}; altria_busuanzi_id=old-counter-id` },
      body: JSON.stringify({ pathname: "/", p_visitor_id: existingId }),
    });
    const response = await handle(request, async (_input, init) => {
      recordedId = JSON.parse(String(init?.body)).p_visitor_id;
      assert.match(recordedId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      assert.notEqual(recordedId, existingId);
      return counterResponse();
    });
    assert.equal(response.status, 200);
    assert.equal(responseVisitor(response), recordedId);
    generated.add(recordedId);
  }
  assert.equal(generated.size, 6);
});

test("legacy service-role JWTs use both authentication headers while new secret keys take precedence", async () => {
  const serviceRoleKey = legacyKey("service_role");
  for (const secretKey of [undefined, configuration.secretKey]) {
    const response = await handle(visit(), async (_input, init) => {
      const headers = new Headers(init?.headers);
      assert.equal(headers.get("apikey"), secretKey ?? serviceRoleKey);
      assert.equal(headers.get("authorization"), secretKey ? null : `Bearer ${serviceRoleKey}`);
      return counterResponse();
    }, { url: configuration.url + "/", secretKey, serviceRoleKey });
    assert.equal(response.status, 200);
  }
});

test("missing or unsafe server configuration fails with 503 without contacting a service", async () => {
  let calls = 0;
  const upstream: typeof fetch = async () => { calls += 1; throw new Error("must not fetch"); };
  const invalid = [
    {}, { url: configuration.url }, { secretKey: configuration.secretKey },
    ...["sb_publishable_public", "anon", "sb_secret_", "sb_secret_key\ninvalid", legacyKey("anon")].map((secretKey) => ({ ...configuration, secretKey })),
    ...["sb_publishable_public", "sb_secret_wrong_variable", "not-a-jwt", legacyKey("anon"), legacyKey("authenticated")].map((serviceRoleKey) => ({ url: configuration.url, serviceRoleKey })),
    ...["", "not-a-url", "http://project.supabase.co", "https://user:password@project.supabase.co", "https://project.supabase.co/other", "https://project.supabase.co/?private=value", "https://project.supabase.co/#hash"].map((url) => ({ ...configuration, url })),
    { ...configuration, secretKey: "sb_publishable_public", serviceRoleKey: legacyKey("service_role") },
  ];
  for (const config of invalid) {
    const response = await handle(visit(), upstream, config);
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("set-cookie"), null);
    assert.deepEqual(await response.json(), { error: "Traffic statistics unavailable" });
  }
  assert.equal(calls, 0);
});

test("legitimate zero totals and international paths remain valid", async () => {
  const response = await handle(visit("/ja/posts/%E6%97%85"), async () => counterResponse({ pageViews: 0, visitors: 0 }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { pageViews: 0, visitors: 0 });
});

test("untrusted origins, hosts, content types and methods do not contact the database", async () => {
  let calls = 0;
  const upstream: typeof fetch = async () => { calls += 1; throw new Error("must not fetch"); };
  const requests = [
    new Request("https://altria.ink/api/traffic"),
    visit("/", { Origin: "https://evil.example" }),
    visit("/", { Origin: "null" }),
    visit("/", { Origin: "https://altria.ink.evil.example" }),
    visit("/", { Origin: "https://altria.ink:8443" }),
    visit("/", { Host: "preview.vercel.app" }),
    visit("/", {}, "https://preview.vercel.app/api/traffic"),
    visit("/", {}, "http://altria.ink/api/traffic"),
    visit("/", {}, "https://altria.ink:8443/api/traffic"),
    visit("/", { "Content-Type": "text/plain" }),
    new Request("https://altria.ink/api/traffic", { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"pathname":"/"}' }),
  ];
  for (const request of requests) {
    const response = await handle(request, upstream);
    assert.ok([403, 405, 415].includes(response.status));
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("set-cookie"), null);
  }
  assert.equal(calls, 0);
});

test("invalid pathnames and malformed JSON are rejected before any database side effect", async () => {
  let calls = 0;
  const upstream: typeof fetch = async () => { calls += 1; throw new Error("must not fetch"); };
  const invalid = [null, 42, {}, [], "", "posts/a", "%2Fposts", "https://evil.example", "//evil.example", "/%2Fevil.example", "/a?b=1", "/a#anchor", "/a\\b", "/a%5Cb", "/a\nb", "/a%0Ab", "/a\u007Fb", "/a%", "/" + "a".repeat(2_048)];
  for (const pathname of invalid) {
    const response = await handle(visit(pathname), upstream);
    assert.equal(response.status, 400, JSON.stringify(pathname));
  }
  for (const body of ["bad json", "null", "[]", "{}", '"/"']) {
    const response = await handle(new Request("https://altria.ink/api/traffic", {
      method: "POST", headers: { Origin: "https://altria.ink", "Content-Type": "application/json" }, body,
    }), upstream);
    assert.equal(response.status, 400);
  }
  assert.equal(calls, 0);
});

test("only one JSON object containing safe numeric counters is accepted", async (t) => {
  t.mock.method(console, "warn", () => {});
  for (const body of ["<html>unavailable</html>", "not json", "try{callback({});}catch(e){}", '{"pageViews":1,"visitors":1};attack()']) {
    const response = await handle(visit(), async () => new Response(body));
    assert.equal(response.status, 502, body);
    assert.equal(response.headers.get("cache-control"), "no-store");
    responseVisitor(response);
    assert.deepEqual(await response.json(), { error: "Traffic statistics unavailable" });
  }
  const badPayloads = [null, [], [{ pageViews: 1, visitors: 1 }], 1, "stats", {}, { pageViews: 1 }, ...[-1, 0.5, null, "1", true, Number.MAX_SAFE_INTEGER + 1].flatMap((value) => [
    { pageViews: value, visitors: 1 }, { pageViews: 1, visitors: value },
  ])];
  for (const payload of badPayloads) assert.equal((await handle(visit(), async () => counterResponse(payload))).status, 502);
  const response = await handle(visit(), async () => counterResponse({ pageViews: Number.MAX_SAFE_INTEGER, visitors: Number.MAX_SAFE_INTEGER }));
  assert.equal(response.status, 200);
});

test("database failures retain the submitted identity without retrying or substituting zeros", async (t) => {
  t.mock.method(console, "warn", () => {});
  for (const kind of ["http", "fetch", "body", "parse"]) {
    for (const cookie of ["", `altria_visitor_id=${existingId}`]) {
      let calls = 0;
      let recordedId = "";
      const response = await handle(visit("/", { Cookie: cookie }), async (_input, init) => {
        calls += 1;
        recordedId = JSON.parse(String(init?.body)).p_visitor_id;
        if (kind === "fetch") throw new Error("connection failed");
        if (kind === "http") return new Response("failed", { status: 503 });
        if (kind === "parse") return new Response("broken response");
        const upstream = counterResponse();
        upstream.text = async () => { throw new Error("body failed"); };
        return upstream;
      });
      assert.equal(calls, 1);
      assert.equal(response.status, 502);
      assert.equal(responseVisitor(response), recordedId);
      if (cookie) assert.equal(recordedId, existingId);
      assert.deepEqual(await response.json(), { error: "Traffic statistics unavailable" });
    }
  }
});

test("the ten-second deadline covers headers and body while preserving visitor identity", async (t) => {
  t.mock.method(console, "warn", () => {});
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const phase of ["headers", "body"]) {
    let calls = 0;
    let recordedId = "";
    let signal: AbortSignal | null | undefined;
    let notifyStarted: () => void = () => {};
    const started = new Promise<void>((resolve) => { notifyStarted = resolve; });
    const waitForAbort = () => new Promise<never>((_resolve, reject) => {
      signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
      notifyStarted();
    });
    const pending = handle(visit(), async (_input, init) => {
      calls += 1;
      recordedId = JSON.parse(String(init?.body)).p_visitor_id;
      signal = init?.signal;
      if (phase === "headers") return waitForAbort();
      const upstream = counterResponse();
      upstream.text = waitForAbort;
      return upstream;
    });
    await started;
    t.mock.timers.tick(9_999);
    assert.equal(signal?.aborted, false);
    t.mock.timers.tick(1);
    const response = await pending;
    assert.equal(signal?.aborted, true);
    assert.equal(response.status, 504);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(responseVisitor(response), recordedId);
    assert.deepEqual(await response.json(), { error: "Traffic statistics unavailable" });
    assert.equal(calls, 1);
  }
});

test("diagnostics identify failures without exposing database keys, URLs, visitor IDs, IPs or bodies", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const sensitive = "PRIVATE_VISITOR_COOKIE_BODY_AND_UA";
  for (const stage of ["fetch", "status", "body", "parse"]) {
    const response = await handle(visit(`/posts/${sensitive}`, {
      Cookie: `altria_visitor_id=${existingId}`, "User-Agent": sensitive,
      "X-Vercel-Forwarded-For": "192.0.2.123", "X-Vercel-IP-Country": "JP",
    }), async () => {
      if (stage === "fetch") throw new TypeError(`fetch failed for ${configuration.url} ${configuration.secretKey} ${existingId}`, { cause: { code: sensitive } });
      const upstream = stage === "status" ? new Response(sensitive, { status: 503 }) : counterResponse(stage === "parse" ? { privateValue: sensitive } : undefined);
      if (stage === "body") upstream.text = async () => { throw new Error(`body failed: ${sensitive}`); };
      return upstream;
    });
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { error: "Traffic statistics unavailable" });
    const [message, diagnostic] = warn.mock.calls.at(-1)!.arguments as [string, Record<string, unknown>];
    assert.equal(message, "[traffic] upstream failure");
    assert.deepEqual(Object.keys(diagnostic).sort(), ["elapsedMs", "errorName", "stage", "upstreamStatus"].sort());
    assert.equal(diagnostic.stage, stage);
    assert.equal(diagnostic.upstreamStatus, stage === "fetch" ? null : stage === "status" ? 503 : 200);
    assert.equal(diagnostic.errorName, stage === "fetch" ? "TypeError" : stage === "body" ? "Error" : null);
    assert.equal(typeof diagnostic.elapsedMs, "number");
    assert.ok(Number(diagnostic.elapsedMs) >= 0);
  }
  assert.equal(warn.mock.callCount(), 4);
  const logs = JSON.stringify(warn.mock.calls.map((call) => call.arguments));
  for (const privateValue of [sensitive, configuration.url, configuration.secretKey, existingId, "192.0.2.123"]) assert.ok(!logs.includes(privateValue));
});

test("diagnostics reject arbitrary error names and stay silent for successful or rejected input", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const error = new Error("cookie=private", { cause: { code: "PRIVATE_SECRET" } });
  error.name = "PRIVATESECRET";
  const failed = await handle(visit(), async () => { throw error; });
  assert.equal(failed.status, 502);
  assert.equal((warn.mock.calls[0].arguments[1] as Record<string, unknown>).errorName, null);
  const successful = await handle(visit(), async () => counterResponse());
  const rejected = await handle(visit("//evil.example"), async () => { throw new Error("must not fetch"); });
  const unconfigured = await handle(visit(), async () => { throw new Error("must not fetch"); }, {});
  assert.equal(successful.status, 200);
  assert.equal(rejected.status, 400);
  assert.equal(unconfigured.status, 503);
  assert.equal(warn.mock.callCount(), 1);
  assert.ok(!JSON.stringify(warn.mock.calls.map((call) => call.arguments)).includes("PRIVATE"));
});

test("one counting response exposes at most ten countries and five regions per country", async () => {
  for (const topCountries of [[], [{ countryCode: "US", pageViews: 20 }], [
    { countryCode: "CN", pageViews: 30, topRegions: ["GD", "ZJ", "BJ", "SH", "JS"].map((regionCode) => ({ regionCode, pageViews: 6 })) },
    { countryCode: "JP", pageViews: 20, topRegions: [{ regionCode: "01", pageViews: 15 }] },
    { countryCode: "US", pageViews: 10, topRegions: [] },
    { countryCode: "DE", pageViews: 5 }, { countryCode: "GB", pageViews: 1 },
    ...["IT", "KR", "MY", "NZ", "SG"].map((countryCode) => ({
      countryCode, pageViews: 1, topRegions: [{ regionCode: "01", pageViews: 1 }],
    })),
  ]]) {
    let calls = 0;
    const privateData = { ip_address: "192.0.2.1", visitor_id: existingId };
    const response = await handle(visit(), async () => {
      calls++;
      return counterResponse({ pageViews: 123, visitors: 45,
        topCountries: topCountries.map((country) => ({
          ...country, ...privateData,
          topRegions: country.topRegions?.map((region) => ({ ...region, ...privateData })),
        })),
      });
    });
    assert.equal(calls, 1);
    assert.deepEqual(await response.json(), { pageViews: 123, visitors: 45, topCountries });
  }
});

test("unavailable or invalid country rankings cannot hide valid site totals", async () => {
  const country = { countryCode: "US", pageViews: 10 };
  for (const topCountries of [undefined, null, {}, "bad", [null], [country, country],
    ["US", "CN", "JP", "GB", "FR", "DE", "IT", "KR", "MY", "NZ", "SG"].map((countryCode) => ({ countryCode, pageViews: 1 })),
    ...["", "us", "USA", "XX", "ZZ", "<script>"].map((countryCode) => [{ ...country, countryCode }]),
    ...[0, -1, 1.5, "10", null, Number.MAX_SAFE_INTEGER + 1].map((pageViews) => [{ ...country, pageViews }]),
  ]) {
    const response = await handle(visit(), async () => counterResponse({ pageViews: 123, visitors: 45, topCountries }));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { pageViews: 123, visitors: 45 });
  }
});

test("malformed regional rankings only drop that country's breakdown", async () => {
  const country = { countryCode: "US", pageViews: 10 };
  const region = { regionCode: "CA", pageViews: 4 };
  const other = { countryCode: "JP", pageViews: 8, topRegions: [{ regionCode: "13", pageViews: 2 }] };
  for (const topRegions of [null, {}, "bad", [null], [region, region],
    ["CA", "NY", "TX", "VA", "AZ", "IL"].map((regionCode) => ({ regionCode, pageViews: 1 })),
    ...["", "ca", "ABCD", "US-CA", "<x>", " CA", "1!", 1, null].map((regionCode) => [{ ...region, regionCode }]),
    ...[0, -1, 1.5, "4", null, Number.MAX_SAFE_INTEGER + 1].map((pageViews) => [{ ...region, pageViews }]),
  ]) {
    const response = await handle(visit(), async () => counterResponse({
      pageViews: 123, visitors: 45, topCountries: [{ ...country, topRegions }, other],
    }));
    assert.deepEqual(await response.json(), { pageViews: 123, visitors: 45, topCountries: [country, other] });
  }
});
