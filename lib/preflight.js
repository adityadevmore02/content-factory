/**
 * The owner's make preflight (node run.js --make, with --check and before every real make on a copy with
 * FACTORY_OWNER_KEY): everything the best run needs, each missing piece one line that stops it (lib/make.js
 * problemsOf). A run that starts past it has no excuse: a degraded path inside it stops it too (lib/events.js degraded).
 * Every probe and network call is a dependency the tests replace.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync, execFile } = require("child_process");
const config = require("../config");

// The doctor's WARNs that are no part of a make: posting, the studio's start at login, a bench (the run waits for it),
// the newest reels' outcome, the owner's count of gold films never heard (a count to work down, never a stop), the product's feeds
// (the commission lane's; a make is given its own release), and the logins of the sites a make reads only as a visitor would.
const NOT_A_MAKE = (r) => ["posting", "start at login", "benchmark", "last reels", "gold sound"].includes(r.name) || /channel\.product\.feeds$/.test(r.name) || / login$/.test(r.name);
// What one make's voice spends on OpenRouter at most: its takes and the hook's audition (about $3).
const OPENROUTER_FLOOR_USD = 3;
const ARCHIVE_SEARCH = "https://www.movingimagearchive.com/api/search";

/**
 * Whether the claude CLI is signed in: `claude auth status` read for `loggedIn` alone. Its other fields (the account's
 * e-mail among them) are never kept, logged or returned. "" when signed in, else the problem.
 */
function claudeLogin({ run = (bin, args) => spawnSync(bin, args, { encoding: "utf8", timeout: 30000, windowsHide: true }) } = {}) {
  const r = run(require("./opus").resolveBin(config.machine.claudeBin), ["auth", "status"]);
  let signed = false;
  try { signed = JSON.parse(String(r?.stdout || "")).loggedIn === true; } catch { /* not JSON: not signed in, as far as the run can tell */ }
  return signed ? "" : "the claude CLI is not signed in (claude auth status): run claude once and sign in with your plan";
}

/** The OpenRouter key's daily cap left in dollars (Infinity with no cap), or a problem string; NaN never passes. */
async function openrouterLeft({ fetchFn = fetch, key = config.keys.openrouter } = {}) {
  const res = await fetchFn("https://openrouter.ai/api/v1/key", { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) return `OpenRouter answered HTTP ${res.status} for the key`;
  const d = (await res.json())?.data || {};
  return d.limit === null || d.limit === undefined ? Infinity : Number(d.limit_remaining);
}

/** The vault's command, run as a session runs it (lib/vault.js command), searching once: its output ("" when it failed). */
function vaultCommand({ timeoutMs = 60000 } = {}) {
  const { TOOL } = require("./vault");
  return new Promise((resolve) => {
    execFile(process.execPath, [TOOL, "search", "whoosh", "--n", "1"], { timeout: timeoutMs, windowsHide: true, encoding: "utf8" }, (e, out) => resolve(e ? "" : String(out || "")));
  });
}

/** The gold reels with a study and no breakdown (a breakdown that says why it cannot be measured counts as one). */
function unmeasuredGold(videos = path.join(require("./util/paths").LIBRARY_DIR, "videos")) {
  let dirs = [];
  try { dirs = fs.readdirSync(videos).filter((d) => d.startsWith("gold-")); } catch { return ["library/videos cannot be read"]; }
  return dirs.filter((d) => fs.existsSync(path.join(videos, d, "study.md")) && !fs.existsSync(path.join(videos, d, "breakdown.json")));
}

/** The music and sfx catalogues' rows missing their tags (music: its tags, mood and tempo; sfx: its label and tonal flag). */
function untagged(lib = require("./util/paths").LIBRARY_DIR) {
  const read = (f) => { try { return JSON.parse(fs.readFileSync(path.join(lib, f), "utf8")); } catch { return null; } };
  const music = read("music/catalog.json"), sfx = read("sfx/catalog.json");
  const tracks = Array.isArray(music) ? music : Object.values(music?.tracks || music || {});
  const out = [];
  if (!tracks.length) out.push("library/music/catalog.json holds no track");
  const bare = tracks.filter((t) => !(t.tags || []).length || !t.mood || !(t.bpm > 0)).map((t) => t.id);
  if (bare.length) out.push(`${bare.length} music track(s) without their tags, mood or tempo (${bare.slice(0, 4).join(", ")})`);
  const rows = Object.entries(sfx || {});
  if (!rows.length) out.push("library/sfx/catalog.json holds no sound");
  const unlabelled = rows.filter(([, s]) => !s.label || !("tonal" in s)).map(([f]) => f);
  if (unlabelled.length) out.push(`${unlabelled.length} sfx without their label or tonal flag (${unlabelled.slice(0, 4).join(", ")})`);
  return out;
}

/** The capture of the product's app now (headless, no steps): "" when its screen is the app, else why not. */
async function appProblem(app, { capture = (url, out) => require("./appCapture").captureApp(url, out) } = {}) {
  const was = config.channel.product;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "factory-app-"));
  // (the capture reads the app's address from the channel: the make's, for this one look)
  config.channel.product = { ...was, app };
  try {
    await capture(app, path.join(dir, "check"));
    return "";
  } catch (e) {
    return `the app at ${app} cannot be captured: ${String(e.message).slice(0, 240)}`;
  } finally {
    config.channel.product = was;
    require("./cleanup").removeTree(dir);
  }
}

/**
 * The local hearing (lib/hearing.js) a make's sound study, its examples and its judges' sound strips use: Demucs under
 * Python and the CLAP model, both loaded now, which fetches their models the first time (CLAP into state/models), so no
 * make downloads them mid-run. One line per missing piece, with its fix and what a run without it hears ([] for none):
 * it stops a make (problems) or is a warning (lib/make.js problemsOf).
 */
async function hearing({ demucs = () => require("./hearing").demucsProblem(), clap = () => require("./hearing").clapProblem() } = {}) {
  const out = [];
  const d = demucs();
  if (d) out.push(`local hearing: Demucs: ${d}; without it sounds are heard in the whole mix, never split into stems`);
  const c = await clap();
  if (c) out.push(`local hearing: the CLAP model did not load into state/models (${c}; fix: connect to the internet and run --check again); without it sounds are heard unnamed`);
  return out;
}

/**
 * What a reel made on this machine would be made without, one { what, why } for each tier below the best a make has: the
 * voice below ElevenLabs, the transcription below Scribe and the local hearing's missing pieces (hearing(): a make warns
 * of the same), in the words events.degraded writes on the run itself. The New reel form lists them before Start.
 */
async function tiers({ tier = () => require("./voice").voiceTier(), heard = () => require("./transcribe").tier(), hear = () => hearing() } = {}) {
  const out = [];
  const v = tier();
  if (!["elevenlabs", "openrouter"].includes(v.tier)) out.push({ what: `the voice is ${v.tier === "none" ? "off" : "the local one"}`, why: v.why });
  const t = heard();
  if (t.tier !== "scribe") out.push({ what: `the words are timed by ${t.tier === "local" ? "Whisper on this computer" : "nothing"}`, why: t.why });
  for (const h of await hear()) out.push({ what: h.replace(/^local hearing: /, ""), why: "" });
  return out;
}

/**
 * Every missing piece of the best run, one line each ([] for none), for the make `made` (its channel) and request `r`.
 * `deps` replaces each probe (the tests).
 */
async function problems(made, r = {}, deps = {}) {
  const d = {
    doctor: () => require("./doctor").runDoctor({ config: { ...config, channel: made.channel || config.channel, topics: made.topics || config.topics } }),
    login: () => claudeLogin(),
    tier: () => require("./voice").voiceTier(),
    transcription: () => require("./transcribe").tier(),
    left: () => openrouterLeft(),
    vault: require("./vault"),
    command: () => vaultCommand(),
    archive: (fetchFn = fetch) => fetchFn(ARCHIVE_SEARCH, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query: "cash register", color: "all", aspectRatio: "all", offset: 0 }), signal: AbortSignal.timeout(30000) }).then(async (res) => (res.ok ? (await res.json())?.clips?.length || 0 : 0), () => 0),
    gold: () => unmeasuredGold(),
    tags: () => untagged(),
    core: () => require("./store").coreMissing(),
    craft: () => { try { return fs.readdirSync(path.join(require("./util/paths").LIBRARY_DIR, "craft")).length > 0; } catch { return false; } },
    settings: () => require("./checkpoints").settings(),
    app: (app) => appProblem(app),
    hearing: () => hearing(),
    ...deps,
  };
  const out = [];
  const say = (line) => out.push(line);
  // (the doctor: every FAIL, and every WARN but those that are no part of a make; a make that sets its own channel up
  // first is no copy's missing channel.json)
  for (const x of await d.doctor()) if ((x.level === "FAIL" || (x.level === "WARN" && !NOT_A_MAKE(x))) && !(x.name === "channel" && !made.channel)) say(`${x.name}: ${x.detail}${x.fix ? ` (fix: ${x.fix})` : ""}`);
  const login = d.login();
  if (login) say(login);
  const tier = d.tier();
  if (!["elevenlabs", "openrouter"].includes(tier.tier)) say(`the voice: ${tier.why} (the owner's make narrates with ElevenLabs: set ELEVENLABS_API_KEY or OPENROUTER_API_KEY in .env)`);
  const heard = d.transcription();
  if (heard.tier !== "scribe") say(`the transcription: ${heard.why} (the owner's make times its words with ElevenLabs Scribe)`);
  // (the voice through OpenRouter: its key's daily cap must cover the make's takes)
  if (tier.tier === "openrouter") {
    const left = await Promise.resolve(d.left()).catch((e) => `the OpenRouter key was not read (${String(e.message).slice(0, 120)})`);
    if (typeof left === "string") say(left);
    else if (!(left >= OPENROUTER_FLOOR_USD)) say(`the OpenRouter key has $${Number(left).toFixed(2)} of its daily cap left; a make's voice spends up to $${OPENROUTER_FLOOR_USD} (raise the cap, or wait for it to reset)`);
  }
  for (const h of await d.hearing()) say(h);
  const core = d.core();
  if (core.length) say(`the library's core pack is not all here (${core.length} file${core.length === 1 ? "" : "s"}: ${core.slice(0, 3).join(", ")}): a make waits for it before it builds; node run.js --sync-library has it now`);
  if (!d.craft()) say("the craft pack (library/craft) is not on this copy: node run.js --sync-library");
  for (const t of d.tags()) say(`the sound library: ${t}`);
  // (the vault: there, answering a search and a thumbnail, and its command answering a search as a session runs it)
  const v = d.vault;
  if (!(await v.ready({ force: true }))) say(`the asset vault is not there: ${v.reason() || "no answer"}`);
  else {
    try {
      const rows = await v.search("whoosh", { n: 1 });
      if (!rows.length) say("the asset vault answered no row to a search");
      else await v.cachedFile(rows[0].id, { thumb: true });
    } catch (e) { say(`the asset vault's search or thumbnail failed: ${String(e.message).slice(0, 160)}`); }
    if (!/\|/.test(await d.command())) say("the vault's command (lib/vaultTool.js), run as a session runs it, answered no row to a search");
  }
  const local = v.localCount();
  if (!local) say("the Moving Image Archive's index (state/vault/mia.jsonl) is not on this copy: its 122k public-domain clips are not searchable");
  if (!(await d.archive())) say("the Moving Image Archive's search did not answer: its clips cannot be ranked");
  const gold = d.gold();
  if (gold.length) say(`${gold.length} gold reel(s) have a study but no breakdown.json: ${gold.slice(0, 6).join(", ")} (node run.js --shelf-sheets --only <slug>)`);
  const app = made.channel?.product?.app || r.app;
  if (app) {
    const why = await d.app(app);
    if (why) say(why);
  }
  // (the switches: every reel-quality one on but posting, and every stage a make runs)
  const s = d.settings();
  const off = require("./checkpoints").QUALITY.filter((k) => s[k] === false);
  if (off.length) say(`reel quality switches off: ${off.join(", ")} (the studio's Machine page, Reel quality)`);
  return out;
}

module.exports = { problems, tiers, hearing, claudeLogin, vaultCommand, unmeasuredGold, untagged };
