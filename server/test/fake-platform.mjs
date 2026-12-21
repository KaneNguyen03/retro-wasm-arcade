const DEFAULTS = {
  open: { answer: "ok" },
  seats: { answer: "ok" },
  result: { answer: "ok", banked: {} },
  revoked: { answer: "ok", revoked: false },
};

let calls = [];
let queued = {};

export async function fakePlatform(request) {
  const call = new URL(request.url).pathname.slice(1);
  const body = await request.json();
  calls.push({ call, body, at: Date.now() });
  const scope = `${call}:${body.room ?? body.key}`;
  const next = queued[scope]?.length ? queued[scope].shift() : DEFAULTS[call];
  if (next === "fail") return new Response("down", { status: 500 });
  if (next?.wait) await new Promise((done) => setTimeout(done, next.wait));
  return Response.json(next?.wait ? DEFAULTS[call] : (next ?? { answer: "bad_request" }));
}

export async function fakeControl(request) {
  const url = new URL(request.url);
  if (url.pathname === "/calls") return Response.json(calls);
  if (url.pathname === "/reset") {
    calls = [];
    queued = {};
    return Response.json({});
  }
  const { call, scope, answers } = await request.json();
  queued[`${call}:${scope}`] = [...(queued[`${call}:${scope}`] ?? []), ...answers];
  return Response.json({});
}
