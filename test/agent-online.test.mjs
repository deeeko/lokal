// "Agent online / offline" on the pay pages (site/assets/ntag-ui.js): the pure decision from GET /api/status?agent=1,
// the wording, and that anything unreadable shows nothing (no false alarms). The pages warn, never block.
import test from "node:test";
import assert from "node:assert/strict";
import { AGENT_OFFLINE_MS, agentAgeText, agentOfflineText, agentOnline, readAgentOnline } from "../site/assets/ntag-ui.js";

const answer = (agent) => ({ ok: true, source: "agent", agent });
const NOW = Date.parse("2026-11-25T12:00:00Z");

test("offline means the last heartbeat is older than 2½ hours", () => {
  assert.equal(AGENT_OFFLINE_MS, 150 * 60_000);
  assert.deepEqual(agentOnline(answer({ lastSeen: "2026-11-25T11:58:00Z", ageSec: 120 }), NOW), { online: true, ageSec: 120 });
  assert.deepEqual(agentOnline(answer({ ageSec: 121 * 60 }), NOW), { online: true, ageSec: 121 * 60 }); // a normal gap between stored heartbeats
  assert.deepEqual(agentOnline(answer({ ageSec: 9000 }), NOW), { online: true, ageSec: 9000 }); // exactly 150 min: still online
  assert.deepEqual(agentOnline(answer({ ageSec: 9001 }), NOW), { online: false, ageSec: 9001 });
  assert.deepEqual(agentOnline(answer({ ageSec: 14400 }), NOW), { online: false, ageSec: 14400 });
});

test("the server stores a heartbeat often enough that a running agent never looks offline", async () => {
  const { AGENT_WRITE_MS } = await import("../api/status.js");
  const { STALE_SEC } = await import("../scripts/agent-watchdog.mjs");
  assert.ok(AGENT_WRITE_MS + 2 * 60_000 < AGENT_OFFLINE_MS, "site cutoff leaves room for the write gap");
  assert.ok(AGENT_WRITE_MS + 2 * 60_000 < STALE_SEC * 1000, "watchdog cutoff leaves room for the write gap");
  // heartbeats alone (24/7) stay at or under 400 storage writes a month
  assert.ok((30 * 24 * 60 * 60_000) / AGENT_WRITE_MS <= 400, "heartbeat writes stay light");
});

test("without ageSec, lastSeen and the page's clock decide; a negative age counts as zero", () => {
  assert.deepEqual(agentOnline(answer({ lastSeen: "2026-11-25T09:00:00Z" }), NOW), { online: false, ageSec: 10800 });
  assert.deepEqual(agentOnline(answer({ lastSeen: "2026-11-25T11:55:00Z" }), NOW), { online: true, ageSec: 300 });
  assert.deepEqual(agentOnline(answer({ ageSec: -5 }), NOW), { online: true, ageSec: 0 });
});

test("anything unreadable is unknown (null): no notice at all", () => {
  for (const bad of [null, undefined, "x", {}, { ok: false }, { ok: true, source: "chain", agent: { ageSec: 9999 } },
    answer(null), answer("x"), answer({}), answer({ lastSeen: "not a date" }), answer({ ageSec: "9999" }), answer({ ageSec: Infinity })]) {
    assert.equal(agentOnline(bad, NOW), null, JSON.stringify(bad));
  }
  assert.equal(agentOfflineText(null), null);
});

test("the wording: quiet when online, one calm sentence when offline", () => {
  assert.equal(agentOfflineText({ online: true, ageSec: 60 }), null);
  assert.equal(agentOfflineText({ online: false, ageSec: 23 * 60 }),
    "The agent is offline right now (last seen 23 min ago). Your payment is safe and will be paid when it's back, or it can be refunded.");
  assert.equal(agentAgeText(10), "1 min ago");
  assert.equal(agentAgeText(119 * 60), "119 min ago");
  assert.equal(agentAgeText(3 * 3600), "3 h ago");
  assert.equal(agentAgeText(3 * 86400), "3 days ago");
});

test("readAgentOnline asks ?agent=1 and gives up quietly on any error", async () => {
  let asked = null;
  const ok = async (url) => { asked = url; return { status: 200, json: async () => answer({ lastSeen: "x", ageSec: 10800 }) }; };
  assert.deepEqual(await readAgentOnline({ fetchImpl: ok, force: true }), { online: false, ageSec: 10800 });
  assert.equal(asked, "/api/status?agent=1");
  assert.equal(await readAgentOnline({ fetchImpl: async () => ({ status: 503, json: async () => ({}) }), force: true }), null);
  assert.equal(await readAgentOnline({ fetchImpl: async () => { throw new Error("offline"); }, force: true }), null);
  assert.equal(await readAgentOnline({ fetchImpl: async () => ({ status: 200, json: async () => { throw new SyntaxError("bad"); } }), force: true }), null);
  assert.equal(await readAgentOnline({ fetchImpl: ok }), null); // not on the Vercel site (no /api): never asks
});
