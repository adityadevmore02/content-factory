// No excuses on the owner's make: the preflight (lib/preflight.js) stops it on any missing piece of the best run, a
// degraded path inside the run (lib/events.js degraded) stops an owner's make at once and is only noted elsewhere, and
// every reel ends with its audit (lib/audit.js) listing what ran and every degraded path and warning.
const { withConfig } = require("./_env");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { tmp } = require("./_fixtures");
const config = require("../config");
const opus = require("../lib/opus");
const events = require("../lib/events");
const vault = require("../lib/vault");
const preflight = require("../lib/preflight");
const audit = require("../lib/audit");
const make = require("../lib/make");
const { logger } = require("../lib/util/log");

const withCampaign = async (c, fn) => {
  const was = process.env.FACTORY_CAMPAIGN;
  process.env.FACTORY_CAMPAIGN = JSON.stringify(c);
  try { return await fn(); } finally { if (was === undefined) delete process.env.FACTORY_CAMPAIGN; else process.env.FACTORY_CAMPAIGN = was; }
};
const lines = (f) => fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));

test("a degraded path: noted for the audit and warned; on an owner's make it stops the run at once, as a stop does", async () => {
  const dir = tmp("degraded-job");
  events.job(dir);
  try {
    // (a buyer's make, or the owner's ordinary run: noted, and the run goes on)
    await withConfig({ "keys.owner": "" }, () => withCampaign({ brief: "x", make: true }, () => events.degraded("film", "the vault is not there", "")));
    await withConfig({ "keys.owner": "k".repeat(40) }, () => withCampaign({ brief: "x" }, () => events.degraded("music", "no music track", "")));
    // (a measurement that failed to run, a judge with no verdict, is a note on every run, the owner's make too)
    await withConfig({ "keys.owner": "k".repeat(40) }, () => withCampaign({ brief: "x", make: true }, () => events.unmeasured("C3", "the film judge gave no verdict", "asked twice")));
    assert.equal(opus.isAborted(), false);
    assert.ok(lines(path.join(dir, "events.jsonl")).some((l) => l.degraded?.measure && l.degraded.what === "the film judge gave no verdict"));
    // (the owner's make: it stops, every session and render with it, as code ABORTED, the line saying what to do)
    await withConfig({ "keys.owner": "k".repeat(40) }, () => withCampaign({ brief: "x", make: true }, () => {
      assert.throws(() => events.degraded("mix", "the mix lost no music bed", "no track"), (e) => e.code === "ABORTED" && e.degraded.step === "mix" && /^STOPPED: mix: the mix lost no music bed \(no track\)\. Fix it and run the same make again/.test(e.message));
    }));
    assert.equal(opus.isAborted(), true);
    // (every warning while a job is open is in its log too, for the audit)
    logger.warn("Factory: a fallback nobody noted.");
  } finally {
    opus.resetAbort();
    events.job(null);
  }
  const log = lines(path.join(dir, events.EVENTS));
  assert.deepEqual(log.filter((l) => l.degraded).map((l) => [l.step, l.degraded.what]), [["film", "the vault is not there"], ["music", "no music track"], ["C3", "the film judge gave no verdict"], ["mix", "the mix lost no music bed"]]);
  assert.ok(log.some((l) => l.kind === "warn" && l.message === "Factory: a fallback nobody noted."));
});

/** The preflight with every probe passing, `over` replacing some. */
const allGood = (over = {}) => ({
  doctor: async () => [{ level: "PASS", name: "bun", detail: "1.3" }, { level: "WARN", name: "posting", detail: "off" }, { level: "WARN", name: "Instagram login", detail: "logged out" }, { level: "WARN", name: "start at login", detail: "no" }, { level: "WARN", name: "gold sound", detail: "2 of 97 gold films were never heard here" }, { level: "WARN", name: "channel.json channel.product.feeds", detail: "is empty" }],
  login: () => "",
  tier: () => ({ tier: "openrouter", why: "OPENROUTER_API_KEY is set" }),
  transcription: () => ({ tier: "scribe", why: "ElevenLabs Scribe" }),
  left: async () => 9,
  vault: { ready: async () => ({ total: 1 }), reason: () => "", search: async () => [{ id: "whoosh-1" }], cachedFile: async () => "thumb.jpg", localCount: () => ({ films: 2000, shots: 120000 }) },
  command: async () => "id | kind | pack | caption | tags | measures | type\nwhoosh-1 | sfx | p | whoosh |  |  | wav",
  archive: async () => 24,
  gold: () => [],
  tags: () => [],
  core: () => [],
  craft: () => true,
  settings: () => Object.fromEntries(require("../lib/checkpoints").QUALITY.map((k) => [k, true])),
  app: async () => "",
  hearing: async () => [],
  ...over,
});

test("the preflight: every piece of the best run there passes; each one missing is one line that stops the make", async () => {
  const made = { channel: { ...config.channel, product: { ...config.channel.product, app: "http://localhost:5173" } }, topics: config.topics };
  await withConfig({ "keys.owner": "k".repeat(40), "keys.openrouter": "or-key" }, async () => {
    assert.deepEqual(await preflight.problems(made, {}, allGood()), [], "posting, start at login, the gold films' unheard count, the product's feeds and a site's login are no part of a make");
    const cases = [
      [{ doctor: async () => [{ level: "WARN", name: "render GPU", detail: "SwiftShader: software", fix: "install the driver" }] }, /render GPU: SwiftShader/],
      [{ login: () => preflight.claudeLogin({ run: () => ({ stdout: JSON.stringify({ loggedIn: false }) }) }) }, /not signed in/],
      [{ tier: () => ({ tier: "local", why: "no narration key: Kokoro-82M" }) }, /the voice: no narration key/],
      [{ transcription: () => ({ tier: "local", why: "no ElevenLabs key: local Whisper" }) }, /the transcription: no ElevenLabs key: local Whisper/],
      [{ left: async () => 1.2 }, /\$1\.20 of its daily cap left; a make's voice spends up to \$3/],
      [{ vault: { ...allGood().vault, ready: async () => null, reason: () => "the vault answered HTTP 403: this key was not sold" } }, /the asset vault is not there: the vault answered HTTP 403/],
      [{ command: async () => "" }, /the vault's command \(lib\/vaultTool\.js\), run as a session runs it, answered no row to a search/],
      [{ command: async () => "id kind pack caption tags measures type\nwhoosh-1 sfx p whoosh wav" }, /the vault's command \(lib\/vaultTool\.js\), run as a session runs it, answered no row to a search/],
      [{ vault: { ...allGood().vault, localCount: () => null } }, /Moving Image Archive's index \(state\/vault\/mia\.jsonl\) is not on this copy/],
      [{ archive: async () => 0 }, /Moving Image Archive's search did not answer/],
      [{ gold: () => ["gold-past-glory-empty-cabs"] }, /1 gold reel\(s\) have a study but no breakdown\.json: gold-past-glory-empty-cabs/],
      [{ tags: () => ["3 sfx without their label or tonal flag (a.wav)"] }, /the sound library: 3 sfx/],
      [{ core: () => ["sfx/whoosh.mp3"] }, /core pack is not all here \(1 file: sfx\/whoosh\.mp3\): a make waits for it/],
      [{ app: async () => "the app at http://localhost:5173 cannot be captured: the app shows its sign-in page" }, /sign-in page/],
      [{ settings: () => ({ ...allGood().settings(), downloadFilms: false }) }, /reel quality switches off: downloadFilms/],
      [{ hearing: () => preflight.hearing({ demucs: () => "demucs is not installed (fix: python -m pip install demucs)", clap: async () => "" }) }, /^local hearing: Demucs: demucs is not installed \(fix: python -m pip install demucs\); without it sounds are heard in the whole mix/],
      [{ hearing: () => preflight.hearing({ demucs: () => "", clap: async () => "fetch failed" }) }, /^local hearing: the CLAP model did not load into state\/models \(fetch failed; fix: .*--check again\); without it sounds are heard unnamed/],
    ];
    for (const [over, want] of cases) {
      const got = await preflight.problems(made, {}, allGood(over));
      assert.equal(got.length, 1, `${want}: ${got.join(" | ")}`);
      assert.match(got[0], want);
    }
  });
  // (a buyer's copy keeps the make's own few checks: its local voice and local Whisper are tiers of their own; a video
  // given with no transcription at all stops it on any copy)
  await withConfig({ "keys.owner": "" }, async () => {
    let asked = false;
    // (its local hearing checked, its models fetched, and what it lacks a warning, never a stop)
    const warned = [];
    const warn = logger.warn.bind(logger);
    logger.warn = (m) => { warned.push(m); };
    try {
      assert.ok(!(await make.problemsOf({ channel: null }, {}, { preflight: async () => { asked = true; return []; }, hearing: async () => ["local hearing: Demucs: Python is not installed"], prune: async () => {}, engine: () => "" })).some((l) => /hearing/.test(l)));
    } finally { logger.warn = warn; }
    assert.equal(asked, false);
    assert.deepEqual(warned, ["Factory make: local hearing: Demucs: Python is not installed"]);
    const clip = path.join(tmp("own-footage"), "talk.mp4");
    fs.writeFileSync(clip, Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(8)]));
    const heard = (tier) => () => ({ tier, why: `${tier} why` });
    const cut = (tier) => make.problemsOf({ channel: null }, { footage: [clip] }, { heard: heard(tier), hearing: async () => [], prune: async () => {}, engine: () => "" }).then((l) => l.filter((x) => /footage/.test(x)));
    assert.deepEqual(await cut("local"), []);
    assert.deepEqual(await cut("none"), ["the footage given cannot be cut on its words: none why"]);
  });
  await withConfig({ "keys.owner": "k".repeat(40) }, async () => {
    let heard = false;
    assert.ok((await make.problemsOf({ channel: null }, {}, { preflight: async () => ["the voice: local"], hearing: async () => { heard = true; return []; }, prune: async () => {}, engine: () => "" })).includes("the voice: local"), "the owner's copy adds the whole preflight");
    assert.equal(heard, false, "the owner's hearing is the preflight's, a stop");
  });
});

test("the tiers below the best a make has are listed for New reel's form, in the words events.degraded writes on the run", async () => {
  const best = { tier: () => ({ tier: "elevenlabs", why: "" }), heard: () => ({ tier: "scribe", why: "" }), hear: () => [] };
  assert.deepEqual(await preflight.tiers(best), [], "the best of everything: nothing is left out");
  assert.deepEqual(await preflight.tiers({
    tier: () => ({ tier: "local", why: "no ElevenLabs key" }),
    heard: () => ({ tier: "local", why: "no Scribe key" }),
    hear: () => ["local hearing: Demucs is missing (no stems)"],
  }), [
    { what: "the voice is the local one", why: "no ElevenLabs key" },
    { what: "the words are timed by Whisper on this computer", why: "no Scribe key" },
    { what: "Demucs is missing (no stems)", why: "" },
  ]);
  assert.equal((await preflight.tiers({ ...best, tier: () => ({ tier: "none", why: "no voice at all" }) }))[0].what, "the voice is off");
});

test("the Claude login is read for loggedIn alone: its e-mail never reaches a line, a log or the result", () => {
  const email = "someone@example.org";
  const said = [];
  const write = logger.write.bind(logger);
  logger.write = (info) => { said.push(JSON.stringify(info)); return write(info); };
  try {
    const out = [preflight.claudeLogin({ run: () => ({ stdout: JSON.stringify({ loggedIn: true, email, orgName: "Org" }) }) }), preflight.claudeLogin({ run: () => ({ stdout: JSON.stringify({ loggedIn: false, email }) }) }), preflight.claudeLogin({ run: () => ({ stdout: `not json ${email}` }) })];
    assert.equal(out[0], "");
    for (const l of [...out, ...said]) assert.ok(!l.includes(email), l);
  } finally {
    logger.write = write;
  }
});

test("the vault's command runs as a program a session's Bash starts: a command line it can't read gets its usage, a search with no vault answers nothing", async () => {
  const r = require("child_process").spawnSync(process.execPath, [vault.TOOL, "nope"], { encoding: "utf8", windowsHide: true });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /vaultTool\.js \[--log <file>\] \[--dir <folder>\] search/);
  assert.equal(await preflight.vaultCommand({ timeoutMs: 30000 }), "");
});

test("gold with a study and no breakdown, and catalogues missing their tags, are named", () => {
  const videos = tmp("videos");
  for (const [d, files] of [["gold-a", ["study.md", "breakdown.json"]], ["gold-b", ["study.md"]], ["gold-c", []], ["pm-d", ["study.md"]]]) {
    fs.mkdirSync(path.join(videos, d));
    for (const f of files) fs.writeFileSync(path.join(videos, d, f), "{}");
  }
  assert.deepEqual(preflight.unmeasuredGold(videos), ["gold-b"]);
  const lib = tmp("lib");
  fs.mkdirSync(path.join(lib, "music"));
  fs.mkdirSync(path.join(lib, "sfx"));
  fs.writeFileSync(path.join(lib, "music", "catalog.json"), JSON.stringify({ note: "", tracks: { a: { id: "a", tags: ["calm"], mood: "calm", bpm: 90 }, b: { id: "b", tags: [], mood: "calm", bpm: 90 } } }));
  fs.writeFileSync(path.join(lib, "sfx", "catalog.json"), JSON.stringify({ "pop.wav": { label: "a pop", tonal: false }, "ding.wav": { label: "" } }));
  assert.deepEqual(preflight.untagged(lib), ["1 music track(s) without their tags, mood or tempo (b)", "1 sfx without their label or tonal flag (ding.wav)"]);
  assert.deepEqual(preflight.untagged(path.join(FACTORY_ROOT(), "library")), [], "this copy's own catalogues are tagged");
});
const FACTORY_ROOT = () => require("../lib/util/paths").FACTORY_ROOT;

test("the audit: from a job's own files, every stage, judge, session check, sound, degraded path and warning", () => {
  const dir = tmp("audit-job");
  const ev = [
    { step: "intake", kind: "start" }, { step: "intake", kind: "note", title: "t", pages: [{ url: "u" }], reference: [], verdict: "make", why: "it teaches" }, { step: "intake", kind: "done", ms: 60000 },
    { step: "film", kind: "start" },
    { step: "film", kind: "note", degraded: { what: "the stills judge gave no verdict (round 1)", why: "asked twice" } },
    { step: "film", kind: "warn", message: "Factory: film: the stills judge gave no verdict (round 1) (asked twice)." },
    { step: "film", kind: "note", judge: "first", verdict: "fix", score: 6, level: "below" },
    { step: "film", kind: "warn", message: "Factory: the full-quality render failed quietly." },
    { step: "film", kind: "done", ms: 120000 },
  ];
  fs.writeFileSync(path.join(dir, "events.jsonl"), ev.map((l) => JSON.stringify(l)).join("\n"));
  const tool = (name, input) => JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", name, input }] } });
  fs.writeFileSync(path.join(dir, "director.jsonl"), [tool("Bash", { command: "node run.js check out/reel.mp4" }), tool("Bash", { command: "node run.js grab https://x.example public/media/x.png" }), tool("Bash", { command: "node C:/f/run.js vault search whoosh --kind sfx" }), tool("Read", { file_path: "C:/w/refs/gold-a-sheet16.jpg" })].join("\n"));
  fs.writeFileSync(path.join(dir, "vault-calls.jsonl"), JSON.stringify({ tool: "vault_search", q: "cash register", kind: "footage", answered: 6 }));
  fs.writeFileSync(path.join(dir, "steal.json"), JSON.stringify({ handed: ["a", "b"], opened: ["a"], unopened: ["b"], missingLines: [3] }));
  fs.writeFileSync(path.join(dir, "voice.json"), JSON.stringify({ provider: "openrouter", model: "elevenlabs/eleven-v4", approximate: true }));
  fs.writeFileSync(path.join(dir, "sound.json"), JSON.stringify({ sfx: [{ t: 1.5, kind: "whoosh", played: "nope.wav" }], degraded: ["one-pass loudness"] }));
  const md = audit.auditOf(dir, { status: "rejected", heldBy: "send-judge", send: { final: { verdict: "fix", score: 7, level: "below" } } });
  for (const want of [
    /- intake: done \(1\.0 min\)/, /value brief: make \(it teaches\)/, /the send judge, first: fix 6\/10 \(below\)/,
    /handed 2, opened 1, never opened 1/, /lines with no gold moment watched: 3/,
    /director: 1 self-review check\(s\) \(node run\.js check\), 0 watch\(es\), 1 gold\/reference file\(s\) read, 1 grab\(s\), 1 vault call\(s\)/,
    /vault_search: cash register \[footage\] -> 6 row\(s\)/, /word timings ESTIMATED/, /music: NONE/, /sfx 1\.50 s whoosh: nope\.wav/, /the mix gave up: one-pass loudness/,
    /final judge: fix 7\/10 \(below\)/, /## Degraded paths\n\n- film: the stills judge gave no verdict \(round 1\) \(asked twice\)/, /warning \(film\): Factory: the full-quality render failed quietly\./,
  ]) assert.match(md, want);
  assert.doesNotMatch(md, /warning \(film\): Factory: film: the stills judge/, "a degraded path's warning is listed once");
  assert.doesNotMatch(md, /NO in-session self-review/, "the build ran its check");
  fs.writeFileSync(path.join(dir, "director.jsonl"), tool("Bash", { command: "ls" }));
  assert.match(audit.auditOf(dir), /NO in-session self-review check ran in the session or its agents/);
  assert.equal(audit.write(path.join(dir, "gone")), null, "never throws");
  assert.ok(fs.existsSync(audit.write(dir)));
});
