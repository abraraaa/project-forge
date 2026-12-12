// @vitest-environment jsdom
// ─────────────────────────────────────────────────────────────────────────────
// TrainerView (/trainer) against a fake set of trainer routes.
//
// Locks in:
//   - 401 shows sign-in; the ceremony is quiet and its token is exchanged
//     at POST /api/trainer/session for the named profile;
//   - 403 notTrainer for the admin shows the upgrade panel, and the upgrade
//     reuses that ceremony (one Face ID) with 18+ and the current Trainer
//     Terms (everyone else applies: tests/components/TrainerApply.test.jsx);
//   - 403 needsTerms (never accepted) is the Terms gate; 503 says not open yet;
//   - a trainer on an older Terms version is simply live: the roster, with
//     no notice, nothing to tap and no upgrade call;
//   - roster rows render every signal variant;
//   - the invite sheet shows the code, polls, flips to "is in" and reloads
//     the roster; cancel and share link; the QR of the share link shows
//     only while the code works;
//   - opening a client keeps the URL and puts only an index in history; a
//     404 reads "Not shared with you now."; a late reply for an earlier
//     client never fills the pane; remove names and posts the same client,
//     and a failed remove says so; Forward after a reorder opens nothing;
//     sign out posts what it should;
//   - a final invite status (used, cancelled) stops polling for good;
//   - an invite reply after the sheet closed, or behind a newer issue, is
//     dropped; a 403 needsTerms while a client opens leaves no pane behind;
//   - the upgrade panel names the trainer by the server's name once known;
//   - your own training is the roster's pinned first row; it opens with
//     ref "me" and a self history entry, in a pane titled You;
//   - the QR plate sits inside the sheet padding; a final invite status
//     leads in ink and the dead code fades;
//   - a client's plan: the pane's change calls post to /api/trainer/change
//     with the grant and today's date; a 403 needsFaceId runs the quiet
//     sign-in again for the signed-in name and the check runs again; a send
//     reloads the pane in place (no "One moment"); a 401 there signs out;
//     your own pane gets no change wiring, even when its view has a plan;
//   - running a session with a client: the trainer's name goes to the coach
//     page in memory, and /trainer/coach opens with the ref and the letter
//     in the fragment only, never a query; nothing is posted on the way;
//   - the house buttons: roster rows are hairlines, the open one marked by
//     a 3 px ink bar, never a fill; the page's quiet buttons press (Add a
//     client, Try again, Back to clients); its sheets carry no press visuals.
// ─────────────────────────────────────────────────────────────────────────────

import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup, act, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { projectForTrainer } from "../../lib/trainer-plan.js";
import { todayLocalIso, addDaysIso } from "../../lib/dates.js";
import { TRAINER_TERMS_VERSION } from "../../lib/trainer-terms.js";
import { encodeQr, qrToSvgPath } from "../../lib/qr.js";
import { T } from "../../lib/tokens.js";

const { server, auth, panes, nav } = vi.hoisted(() => ({
  server: { calls: [], routes: {} },
  auth: { result: { verified: true, authToken: "tok-1" } },
  panes: { props: [] },
  nav: { back: () => {}, replace: () => {}, push: () => {} },
}));

vi.mock("next/navigation", () => ({ useRouter: () => nav }));
// The real transitions, with how deep inside one the page is, so a push can say if it rode one.
const nt = vi.hoisted(() => ({ depth: 0, types: /** @type {any[]} */ ([]) }));
vi.mock("@/lib/nav-transitions", async (importOriginal) => {
  const real = /** @type {any} */ (await importOriginal());
  return { ...real, withNavTransition: (fn, type) => { nt.types.push(type); nt.depth++; try { real.withNavTransition(fn, type); } finally { nt.depth--; } } };
});

// The real pane, with the props TrainerView hands it kept for a look.
vi.mock("@/components/TrainerClientView", async (importOriginal) => {
  const real = /** @type {any} */ (await importOriginal());
  const { createElement } = await import("react");
  return { ...real, default: (props) => { panes.props.push(props); return createElement(real.default, props); } };
});

vi.mock("@/lib/webauthn", () => ({
  authenticatePasskey: vi.fn(async () => auth.result),
  registerPasskey: vi.fn(async () => ({ ok: true })),
}));
// Each route answers from server.routes[path] (a function of the body, which
// may return a promise, or a fixed reply).
vi.mock("@/lib/net", () => ({
  fetchWithTimeout: vi.fn(async (url, opts = {}) => {
    const body = opts.body ? JSON.parse(opts.body) : undefined;
    server.calls.push({ url, method: opts.method || "GET", body });
    const route = server.routes[`${opts.method || "GET"} ${url}`];
    const reply = typeof route === "function" ? await route(body) : route || { status: 500, body: {} };
    return { ok: reply.status < 400, status: reply.status, json: async () => reply.body };
  }),
}));

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const today = todayLocalIso();
const flush = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });

/** Stop seeing a client: the Sharing row opens the sheet, whose first step offers it. */
const stopSeeing = (name) => {
  fireEvent.click(screen.getByRole("button", { name: /^Sharing/ }));
  fireEvent.click(within(screen.getByRole("dialog")).getByText(`Stop seeing ${name}'s training`));
};
const posts = (url) => server.calls.filter((c) => c.url === url && c.method === "POST");
const gets = (url) => server.calls.filter((c) => c.url === url && c.method === "GET");
/** The controls in `el` with a press visual: a sheet's take none (app/globals.css). */
const pressIn = (el) => [...el.querySelectorAll(".forge-press, .forge-tint, .forge-lift")].map((b) => b.textContent);
/** Height, size, weight and ink: what tells the house buttons apart. */
const size = (b) => [b.style.height, b.style.fontSize, b.style.fontWeight, b.style.color];
const QUIET = ["46px", "14px", "500", "var(--ink)"];

const SIGNALS = [
  { ref: "hwg_a", name: "Alex", since: new Date(2026, 8, 1).getTime(), lastLooked: null,
    signal: { lastTrainedDaysAgo: 2, weekDone: 2, weekPlanned: 3, rhythmPct: 86, paused: false } },
  { ref: "hwg_b", name: "Bea", since: new Date(2026, 8, 1).getTime(), lastLooked: null,
    signal: { lastTrainedDaysAgo: 0, weekDone: 1, weekPlanned: 3, rhythmPct: 100, paused: false } },
  { ref: "hwg_c", name: "Cal", since: new Date(2026, 8, 1).getTime(), lastLooked: null,
    signal: { lastTrainedDaysAgo: 1, weekDone: 1, weekPlanned: 3, rhythmPct: 50, paused: false } },
  { ref: "hwg_d", name: "Dee", since: new Date(2026, 8, 1).getTime(), lastLooked: null,
    signal: { lastTrainedDaysAgo: 9, weekDone: 0, weekPlanned: 0, rhythmPct: null, paused: true } },
  { ref: "hwg_e", name: "Eve", since: new Date(2026, 8, 1).getTime(), lastLooked: null,
    signal: { lastTrainedDaysAgo: null, weekDone: 0, weekPlanned: 3, rhythmPct: 0, paused: false } },
  { ref: "hwg_f", name: "Fin", since: new Date(2026, 8, 1).getTime(), lastLooked: null,
    signal: { lastTrainedDaysAgo: 4, weekDone: 1, weekPlanned: 2, rhythmPct: null, paused: false } },
  { ref: "hwg_g", name: "Gus", since: new Date(2026, 9, 3, 12).getTime(), lastLooked: null, signal: null },
  { ref: "hwg_h", name: null, since: new Date(2026, 8, 1).getTime(), lastLooked: null,
    signal: { lastTrainedDaysAgo: 3, weekDone: 2, weekPlanned: 3, rhythmPct: 75, paused: false } },
];

function clientView() {
  const date = addDaysIso(today, -2);
  const history = [{ id: `${date}T07:00:00.000Z`, date, readiness: "fresh", session: "strength A", scheduledLetter: "A",
    blocks: [{ type: "main", exercises: [{ name: "Barbell Back Squat", loadType: "barbell", sets: [{ weight: 100, reps: 5, rpe: 8 }] }] }] }];
  return projectForTrainer({ meta: {}, history }, { todayIso: today });
}

function signedIn(clients = SIGNALS) {
  server.routes["POST /api/trainer/clients"] = (b) => (b && "remove" in b ? { status: 200, body: { ok: true } }
    : { status: 200, body: { me: { name: "Coach Kim" }, clients } });
  server.routes["POST /api/trainer/client"] = (b) => (b.ref === "hwg_gone"
    ? { status: 404, body: { error: "Not shared with you now." } }
    : b.ref === "me"
    ? { status: 200, body: { client: { name: "Coach Kim" }, view: clientView(), self: true } }
    : { status: 200, body: { client: { name: "Alex", since: new Date(2026, 8, 1).getTime() }, view: clientView() } });
}

async function mount() {
  const { default: TrainerView } = await import("../../components/TrainerView.jsx");
  const r = render(<TrainerView/>);
  await flush();
  return r;
}

beforeEach(() => {
  server.calls = [];
  server.routes = {};
  panes.props = [];
  auth.result = { verified: true, authToken: "tok-1" };
  window.history.replaceState(null, "", "/trainer");
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });

const typeName = (v) => {
  const input = screen.getByLabelText("Your Heatwayve name");
  fireEvent.change(input, { target: { value: v } });
};

describe("TrainerView: signing in", () => {
  it("401 shows sign-in; a quiet ceremony is exchanged for the trainer session", async () => {
    let session = false;
    server.routes["POST /api/trainer/clients"] = () => (session
      ? { status: 200, body: { me: { name: "Coach Kim" }, clients: [] } }
      : { status: 401, body: { error: "Sign in to see your clients", requiresAuth: true } });
    server.routes["POST /api/trainer/session"] = () => { session = true; return { status: 200, body: { ok: true, name: "Coach Kim" } }; };
    await mount();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Your clients");
    expect(screen.getByText("Sign in to see training your clients share with you.")).toBeTruthy();
    expect(screen.getByLabelText("Your Heatwayve name").getAttribute("autocomplete")).toBe("username");
    typeName(" coachkim ");
    fireEvent.click(screen.getByText("Sign in with Face ID"));
    await flush();
    const { authenticatePasskey } = await import("@/lib/webauthn");
    expect(authenticatePasskey).toHaveBeenCalledWith("coachkim", { quiet: true });
    expect(posts("/api/trainer/session").map((c) => c.body)).toEqual([{ authToken: "tok-1", profile: "coachkim" }]);
    expect(screen.getByText("Add a client")).toBeTruthy();
    expect(posts("/api/trainer/clients")[1].body).toEqual({ today });
  });

  it("a cancelled ceremony returns to idle and posts nothing", async () => {
    server.routes["POST /api/trainer/clients"] = { status: 401, body: {} };
    auth.result = null;
    await mount();
    typeName("coachkim");
    fireEvent.click(screen.getByText("Sign in with Face ID"));
    await flush();
    expect(posts("/api/trainer/session")).toHaveLength(0);
    expect(screen.getByText("Sign in with Face ID")).toBeTruthy();
  });

  it("an empty name asks for it", async () => {
    server.routes["POST /api/trainer/clients"] = { status: 401, body: {} };
    await mount();
    fireEvent.click(screen.getByText("Sign in with Face ID"));
    await flush();
    expect(screen.getByText("Type your Heatwayve name first.")).toBeTruthy();
  });

  it("403 notTrainer for the admin shows the upgrade panel; the upgrade reuses the ceremony", async () => {
    let trainer = false;
    server.routes["POST /api/trainer/clients"] = () => (trainer
      ? { status: 200, body: { me: { name: "coachkim" }, clients: [] } } : { status: 401, body: {} });
    server.routes["POST /api/trainer/session"] = { status: 403, body: { notTrainer: true, admin: true } };
    server.routes["POST /api/trainer/upgrade"] = () => { trainer = true; return { status: 200, body: { ok: true, name: "coachkim" } }; };
    await mount();
    typeName("coachkim");
    fireEvent.click(screen.getByText("Sign in with Face ID"));
    await flush();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Heatwayve for trainers");
    for (const line of [
      "See your clients' training, never their photos, bodyweight, sleep or why they're on a breather, and change their plan when they allow it. They approve you with Face ID, can stop any time, and see you as coachkim.",
      "You're 18 or over.",
      "Free.",
    ]) expect(screen.getByText(line)).toBeTruthy();
    const commit = screen.getByText("Set me up as a trainer");
    const terms = document.getElementById(commit.getAttribute("aria-describedby"));
    expect(terms.textContent).toBe("I'm 18 or over, and I accept the Trainer Terms.");
    expect(terms.querySelector("a").getAttribute("href")).toBe("/trainer/terms");
    fireEvent.click(commit);
    await flush();
    const { authenticatePasskey } = await import("@/lib/webauthn");
    expect(authenticatePasskey).toHaveBeenCalledTimes(1);
    expect(posts("/api/trainer/upgrade").map((c) => c.body)).toEqual([
      { authToken: "tok-1", profile: "coachkim", terms: { version: TRAINER_TERMS_VERSION }, adult: true },
    ]);
    expect(screen.getByText("Add a client")).toBeTruthy();
  });

  it("an upgrade that is not open yet says so", async () => {
    server.routes["POST /api/trainer/clients"] = { status: 401, body: {} };
    server.routes["POST /api/trainer/session"] = { status: 403, body: { notTrainer: true, admin: true } };
    server.routes["POST /api/trainer/upgrade"] = { status: 503, body: { error: "Not open yet." } };
    await mount();
    typeName("coachkim");
    fireEvent.click(screen.getByText("Sign in with Face ID"));
    await flush();
    fireEvent.click(screen.getByText("Set me up as a trainer"));
    await flush();
    expect(screen.getByRole("status").textContent).toBe("Not open yet.");
  });

  it("403 needsTerms on load (never accepted) is the Terms gate: the name and a fresh Face ID", async () => {
    let agreed = false;
    server.routes["POST /api/trainer/clients"] = () => (agreed
      ? { status: 200, body: { me: { name: "coachkim" }, clients: [] } } : { status: 403, body: { needsTerms: true } });
    server.routes["POST /api/trainer/upgrade"] = () => { agreed = true; return { status: 200, body: { ok: true } }; };
    await mount();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("The Trainer Terms");
    typeName("coachkim");
    fireEvent.click(screen.getByText("Agree with Face ID"));
    await flush();
    const { authenticatePasskey } = await import("@/lib/webauthn");
    expect(authenticatePasskey).toHaveBeenCalledWith("coachkim", { quiet: true });
    expect(posts("/api/trainer/upgrade")[0].body).toMatchObject({ profile: "coachkim", adult: true, terms: { version: TRAINER_TERMS_VERSION } });
    expect(screen.getByText("Add a client")).toBeTruthy();
  });

  it("a legacy passkey is asked to update first; 503 at sign-in says not open yet", async () => {
    server.routes["POST /api/trainer/clients"] = { status: 401, body: {} };
    server.routes["POST /api/trainer/session"] = { status: 409, body: { needsNativePasskey: true } };
    await mount();
    typeName("coachkim");
    fireEvent.click(screen.getByText("Sign in with Face ID"));
    await flush();
    expect(screen.getByText(/This needs a passkey for heatwayve\.app\. Update it in the Heatwayve app/)).toBeTruthy();
    expect(screen.queryByText("Update passkey")).toBeNull(); // no upgrade modal on /trainer: it would mint lifter cookies here
    server.routes["POST /api/trainer/session"] = { status: 503, body: { error: "Not open yet." } };
    fireEvent.click(screen.getByText("Sign in with Face ID"));
    await flush();
    expect(screen.getByRole("status").textContent).toBe("Not open yet.");
  });
});

describe("TrainerView: the roster", () => {
  it("renders each signal variant, numbers in the measured face; the rhythm moves to the card's mark", async () => {
    signedIn();
    await mount();
    const rows = [...screen.getByRole("list", { name: "Clients" }).querySelectorAll("li")].map((li) => li.textContent);
    expect(rows).toEqual([
      "AlexTrained 2 days ago · 2 of 3 this weekrhythm 86%",
      "BeaTrained today · 1 of 3 this weekrhythm 100%",
      "CalTrained yesterday · 1 of 3 this weekrhythm 50%",
      "DeePaused · trained 9 days ago",
      "EveNo sessions in the last yearrhythm 0%",
      "FinTrained 4 days ago · 1 of 2 this week",
      "GusSharing since 3 Oct",
      "Your clientTrained 3 days ago · 2 of 3 this weekrhythm 75%",
    ]);
    const line = screen.getByTitle("Trained 2 days ago · 2 of 3 this week");
    expect(line.className).toBe("forge-wide-signal");
    expect([...line.querySelectorAll("span")].map((s) => s.textContent)).toEqual(["2", "2", "3"]);
    expect(screen.getByText("Signed in as Coach Kim")).toBeTruthy();
  });

  it("each client is a ruled row: the name at 17/500, a 24 px rhythm mark in ink density with its number printed in the measured face", async () => {
    signedIn();
    await mount();
    const card = (name) => screen.getByText(name, { selector: "span" }).closest("li");
    const name = screen.getByText("Alex", { selector: "span" });
    expect([name.style.fontSize, name.style.fontWeight]).toEqual(["17px", "500"]);
    const rowBox = card("Alex").firstElementChild;
    expect(rowBox.style.background).toBe("");
    expect(rowBox.style.boxShadow).toBe("");
    expect(rowBox.style.borderBottom).toBe("1px solid var(--rule)");
    const markOf = (n) => card(n).querySelector("[data-rhythm-mark]");
    const bar = (n) => markOf(n).firstElementChild;
    const printed = (n) => markOf(n).lastElementChild;
    for (const [n, pct, height, heat] of [["Alex", "86", "8px", 2], ["Bea", "100", "11px", 3], ["Cal", "50", "8px", 2]]) {
      expect(bar(n).style.width, n).toBe("24px");
      expect(bar(n).style.height, n).toBe(height);
      expect(bar(n).style.background, n).toBe(`var(--tint-${heat})`);
      expect(bar(n).getAttribute("aria-hidden"), n).toBe("true");
      // Never colour alone: the number prints in the measured face, the unit beside it.
      expect(printed(n).style.fontFamily, n).toBe(T.measured);
      expect(printed(n).textContent, n).toBe(`rhythm ${pct}%`);
    }
    // Nothing logged: an outline with 0 printed. Paused, no plan, or no signal: no mark.
    expect([bar("Eve").style.height, bar("Eve").style.background, printed("Eve").textContent]).toEqual(["3px", "transparent", "rhythm 0%"]);
    for (const n of ["Dee", "Fin", "Gus"]) expect(markOf(n), n).toBeNull();
  });

  it("pins your own training first, a hairline apart from the clients", async () => {
    signedIn();
    const { container } = await mount();
    const roster = container.querySelector(".forge-wide-roster");
    const you = roster.querySelector("[data-self-row]");
    const list = screen.getByRole("list", { name: "Clients" });
    expect(you).toBeTruthy();
    expect(you.textContent).toBe("Your trainingAs you'd share it, read only");
    expect(you.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The first row button in the roster is yours; clients follow.
    const rows = [...roster.querySelectorAll("button[aria-current], [data-self-row] button, ul button")];
    expect(rows[0].textContent).toBe("Your trainingAs you'd share it, read only");
    expect(rows[1].textContent).toMatch(/^Alex/);
    expect(you.style.borderBottom).toMatch(/^1px solid/);
    // It is not a client: the list holds clients only.
    expect(within(list).queryByText("Your training")).toBeNull();
  });

  it("an empty roster still shows your own training", async () => {
    signedIn([]);
    await mount();
    expect(screen.getByText("Your training")).toBeTruthy();
  });

  it("an empty roster says how clients add you", async () => {
    signedIn([]);
    await mount();
    const empty = "No clients yet. Show them a code; they add you under Profile.";
    expect(screen.getAllByText(empty).length).toBeGreaterThan(0);
  });

  it("sits in the wide shell with no inline width cap, roster then pane", async () => {
    signedIn();
    const { container } = await mount();
    const shell = container.firstChild;
    expect(shell.className).toBe("forge-wide");
    expect(shell.style.maxWidth).toBe("");
    expect(shell.getAttribute("data-view")).toBe("roster");
    expect([...shell.children].map((c) => c.className)).toEqual(["forge-wide-back", "forge-wide-roster", "forge-wide-main"]);
    expect(screen.getByText("Pick a client to see their training.")).toBeTruthy();
    const src = readFileSync(resolve(root, "components/TrainerView.jsx"), "utf8");
    expect(src).not.toMatch(/position:\s*["']?(?:sticky|fixed)/);
    expect(src).not.toMatch(/maxWidth/);
    expect(src).not.toMatch(/lib\/storage|getActive\(|localStorage|sessionStorage|indexedDB|dangerouslySetInnerHTML/);
  });

  it("your row and the clients are hairline rows; none has a resting fill, the open one carries aria-current and a 3 px ink bar", async () => {
    signedIn();
    await mount();
    const row = (name) => screen.getAllByText(name, { selector: "span" })[0].closest("button");
    const mark = (btn) => [...btn.children].find((c) => c.style.width === "3px") ?? null;
    expect(row("Your training").style.borderRadius).toBe("");
    for (const name of ["Alex", "Bea"]) expect(row(name).style.borderRadius, name).toBe("");
    for (const name of ["Your training", "Alex", "Bea"]) {
      const btn = row(name);
      expect(btn.style.background, name).toBe("none");
      expect(btn.className, name).toBe("forge-press forge-tint");
      expect(btn.getAttribute("aria-current"), name).toBeNull();
      expect(mark(btn), name).toBeNull();
    }
    fireEvent.click(screen.getByText("Alex"));
    await flush();
    const alex = row("Alex");
    expect(alex.getAttribute("aria-current")).toBe("true");
    // Open is a bar, not a fill: --press is the press itself.
    expect(alex.style.background).toBe("none");
    expect(alex.style.position).toBe("relative");
    const bar = mark(alex);
    expect(bar.getAttribute("aria-hidden")).toBe("true");
    expect([bar.style.position, bar.style.background]).toEqual(["absolute", "var(--ink)"]);
    expect([bar.style.left, bar.style.top, bar.style.bottom].map(parseFloat)).toEqual([0, 0, 0]);
    expect(mark(row("Bea"))).toBeNull();
    expect(mark(row("Your training"))).toBeNull();
  });

  it("a card's line by priority: paused, then what is waiting on them, then the signal", async () => {
    const week = { lastTrainedDaysAgo: 2, weekDone: 2, weekPlanned: 3, rhythmPct: 86, paused: false };
    const paused = { lastTrainedDaysAgo: 9, weekDone: 0, weekPlanned: 0, rhythmPct: null, paused: true };
    signedIn([
      { ref: "hwg_p", name: "Pat", since: new Date(2026, 8, 1).getTime(), lastLooked: null, signal: paused, waiting: { changes: 2, sessions: 1 } },
      { ref: "hwg_q", name: "Quin", since: new Date(2026, 8, 1).getTime(), lastLooked: null, signal: week, waiting: { changes: 0, sessions: 1 } },
      { ref: "hwg_r", name: "Ros", since: new Date(2026, 8, 1).getTime(), lastLooked: null, signal: week, waiting: { changes: 1, sessions: 0 } },
      { ref: "hwg_s", name: "Sol", since: new Date(2026, 8, 1).getTime(), lastLooked: null, signal: week, waiting: { changes: 3, sessions: 2 } },
      { ref: "hwg_t", name: "Tam", since: new Date(2026, 8, 1).getTime(), lastLooked: null, signal: week, waiting: { changes: 0, sessions: 0 } },
      { ref: "hwg_u", name: "Una", since: new Date(2026, 8, 1).getTime(), lastLooked: null, signal: week, waiting: null },
    ]);
    await mount();
    const lineOf = (n) => screen.getByText(n, { selector: "span" }).closest("button").querySelector(".forge-wide-signal").textContent;
    expect(lineOf("Pat")).toBe("Paused · trained 9 days ago");
    // Two parts at most: the week count drops while anything is waiting.
    // Short enough for one line beside the rhythm mark at 390.
    expect(lineOf("Quin")).toBe("1 session waiting");
    expect(lineOf("Ros")).toBe("1 change waiting");
    expect(lineOf("Sol")).toBe("2 sessions waiting · 3 changes waiting");
    expect(lineOf("Tam")).toBe("Trained 2 days ago · 2 of 3 this week");
    expect(lineOf("Una")).toBe("Trained 2 days ago · 2 of 3 this week");
  });

  it("the day a client keeps a session, the card says so in place of the sessions waiting; another day, it doesn't", async () => {
    const week = { lastTrainedDaysAgo: 0, weekDone: 2, weekPlanned: 3, rhythmPct: 86, paused: false };
    const now = Date.now();
    const yesterday = Date.parse(`${addDaysIso(today, -1)}T12:00:00`);
    signedIn([
      { ref: "hwg_k", name: "Kai", since: now, lastLooked: null, signal: week, waiting: { changes: 0, sessions: 1 }, kept: { letter: "A", at: now } },
      { ref: "hwg_l", name: "Lou", since: now, lastLooked: null, signal: week, waiting: { changes: 2, sessions: 0 }, kept: { letter: "B", at: now } },
      { ref: "hwg_m", name: "Mo", since: now, lastLooked: null, signal: week, waiting: { changes: 0, sessions: 1 }, kept: { letter: "C", at: yesterday } },
      { ref: "hwg_n", name: null, since: now, lastLooked: null, signal: week, waiting: { changes: 0, sessions: 0 }, kept: { letter: "A", at: now } },
    ]);
    await mount();
    const lines = [...document.querySelectorAll(".forge-wide-signal")].map((n) => n.textContent);
    expect(lines).toEqual([
      "Kept Strength A today",
      "Kept Strength B · 2 changes waiting",
      "1 session waiting",
      "Kept Strength A today",
    ]);
    // Stated, never marked: no colour, the line's own ink2.
    expect([...document.querySelectorAll(".forge-wide-signal")].every((n) => /** @type {HTMLElement} */ (n).style.color === "var(--ink-2)")).toBe(true);
  });

  it("its buttons are the house set: commits 56 at 17/500, quiet 46 at 14/500 in ink, links 13 in ink2", async () => {
    server.routes["POST /api/trainer/clients"] = { status: 401, body: {} };
    await mount();
    const signIn = screen.getByRole("button", { name: "Sign in with Face ID" });
    expect(size(signIn)).toEqual(["56px", "17px", "500", "var(--commit-ink)"]);
    expect(signIn.className).toBe("forge-press forge-lift");
    cleanup();
    signedIn();
    await mount();
    const out = screen.getByRole("button", { name: "Sign out" });
    expect([out.style.fontSize, out.style.color, out.style.textDecoration]).toEqual(["13px", "var(--ink-2)", ""]);
  });

  it("Add a client is a quiet text row under the cards, words in ink2 with a plus in ink3", async () => {
    signedIn();
    await mount();
    const add = screen.getByRole("button", { name: "Add a client" });
    const list = screen.getByRole("list", { name: "Clients" });
    expect(list.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 }).nextElementSibling?.contains(add)).toBe(false);
    expect([add.className, add.style.fontSize, add.style.color, add.style.borderStyle]).toEqual(["", "14px", "var(--ink-2)", "none"]);
    expect(add.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("the page's quiet buttons press: Try again and Back to clients", async () => {
    const PRESS = "forge-press forge-tint";
    await mount(); // no roster route: it can't load
    const again = screen.getByRole("button", { name: "Try again" });
    expect([again.className, ...size(again)]).toEqual([PRESS, ...QUIET]);
    cleanup();
    signedIn([{ ...SIGNALS[0], ref: "hwg_gone" }]);
    await mount();
    fireEvent.click(screen.getByText("Alex"));
    await flush();
    const back = screen.getByRole("button", { name: "Back to clients" });
    expect([back.className, ...size(back)]).toEqual([PRESS, ...QUIET]);
  });
});

describe("TrainerView: a client", () => {
  it("hands the pane an export handler that POSTs { ref, today } to /api/trainer/export; no ref in a URL", async () => {
    signedIn();
    server.routes["POST /api/trainer/export"] = { status: 200, body: {} };
    await mount();
    fireEvent.click(screen.getByText("Alex"));
    await flush();
    const pane = panes.props.at(-1);
    expect(typeof pane.onExport).toBe("function");
    const res = await pane.onExport({ ref: "hwg_a", today });
    expect(res.status).toBe(200);
    expect(posts("/api/trainer/export").map((c) => c.body)).toEqual([{ ref: "hwg_a", today }]);
    expect(server.calls.some((c) => c.url.includes("hwg_"))).toBe(false);
  });

  it("an open becomes the last look: reopening before the roster reloads hands the pane that open's time", async () => {
    signedIn();
    await mount();
    fireEvent.click(screen.getByText("Alex"));
    await flush();
    expect(panes.props.at(-1).lastLooked).toBeNull();
    const before = Date.now();
    fireEvent.click(screen.getAllByText("Bea")[0]);
    await flush();
    fireEvent.click(screen.getAllByText("Alex")[0]);
    await flush();
    expect(panes.props.at(-1).lastLooked).toBeGreaterThanOrEqual(before - 5000);
  });

  it("opens in the pane; history holds an index, the URL stays /trainer; Back clears it", async () => {
    signedIn();
    const { container } = await mount();
    const push = vi.spyOn(window.history, "pushState");
    fireEvent.click(screen.getByText("Alex"));
    await flush();
    expect(push).toHaveBeenCalledWith({ view: "client", i: 0 }, "");
    expect(window.location.pathname).toBe("/trainer");
    expect(posts("/api/trainer/client").map((c) => c.body)).toEqual([{ ref: "hwg_a", today }]);
    expect(container.firstChild.getAttribute("data-view")).toBe("client");
    expect(screen.getByText("Alex", { selector: "h1" })).toBeTruthy();
    expect(screen.getByText("Alex", { selector: "span" }).closest("button").getAttribute("aria-current")).toBe("true");
    // Switching clients replaces the entry rather than stacking another.
    const replace = vi.spyOn(window.history, "replaceState");
    fireEvent.click(screen.getAllByText("Bea")[0]);
    await flush();
    expect(replace).toHaveBeenCalledWith({ view: "client", i: 1 }, "");
    expect(push).toHaveBeenCalledTimes(1);
    await act(async () => { window.dispatchEvent(new PopStateEvent("popstate", { state: null })); });
    expect(container.firstChild.getAttribute("data-view")).toBe("roster");
    expect(screen.getByText("Pick a client to see their training.")).toBeTruthy();
    push.mockRestore(); replace.mockRestore();
  });

  it("on a desk your own training opens by default: no client is posted (no look logged), no history entry", async () => {
    const mm = vi.spyOn(window, "matchMedia").mockImplementation((q) => ({ matches: q === "(min-width: 1024px)", media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    signedIn();
    const push = vi.spyOn(window.history, "pushState");
    const { container } = await mount();
    expect(posts("/api/trainer/client").map((c) => c.body)).toEqual([{ ref: "me", today }]);
    expect(push).not.toHaveBeenCalled();
    expect(container.firstChild.getAttribute("data-view")).toBe("client");
    expect(screen.getByText("You", { selector: "h1" })).toBeTruthy();
    mm.mockRestore();
  });

  it("review without the roster: Next opens the following client; on a desk J and K step, never while typing or with a sheet open", async () => {
    const mm = vi.spyOn(window, "matchMedia").mockImplementation((q) => ({ matches: q === "(min-width: 1024px)", media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    signedIn();
    await mount();
    const opened = () => posts("/api/trainer/client").map((c) => c.body.ref);
    // Your own training opens by default; its Next is the first client, and J goes there.
    expect(screen.getByRole("button", { name: /^Next: Alex/ })).toBeTruthy();
    await act(async () => { fireEvent.keyDown(window, { key: "j" }); });
    await flush();
    expect(opened().at(-1)).toBe("hwg_a");
    fireEvent.click(screen.getByRole("button", { name: /^Next: Bea/ }));
    await flush();
    expect(opened().at(-1)).toBe("hwg_b");
    // K steps back; from the first client it opens your own training.
    await act(async () => { fireEvent.keyDown(window, { key: "k" }); });
    await flush();
    expect(opened().at(-1)).toBe("hwg_a");
    await act(async () => { fireEvent.keyDown(window, { key: "k" }); });
    await flush();
    expect(opened().at(-1)).toBe("me");
    // A held modifier, or a key typed into a field, opens nobody.
    const before = opened().length;
    await act(async () => { fireEvent.keyDown(window, { key: "j", metaKey: true }); });
    const field = document.createElement("input");
    document.body.appendChild(field);
    await act(async () => { fireEvent.keyDown(field, { key: "j" }); });
    field.remove();
    await flush();
    expect(opened().length).toBe(before);
    mm.mockRestore();
  });

  it("on a desk, signed out posts no pane; signing in opens your own training", async () => {
    const mm = vi.spyOn(window, "matchMedia").mockImplementation((q) => ({ matches: q === "(min-width: 1024px)", media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    let session = false;
    server.routes["POST /api/trainer/clients"] = () => (session
      ? { status: 200, body: { me: { name: "Coach Kim" }, clients: SIGNALS } }
      : { status: 401, body: { error: "Sign in to see your clients", requiresAuth: true } });
    server.routes["POST /api/trainer/session"] = () => { session = true; return { status: 200, body: { ok: true, name: "Coach Kim" } }; };
    server.routes["POST /api/trainer/client"] = () => ({ status: 200, body: { client: { name: "Coach Kim" }, view: clientView(), self: true } });
    await mount();
    expect(posts("/api/trainer/client")).toEqual([]);
    typeName("coachkim");
    fireEvent.click(screen.getByText("Sign in with Face ID"));
    await flush();
    expect(posts("/api/trainer/client").map((c) => c.body)).toEqual([{ ref: "me", today }]);
    expect(screen.getByText("You", { selector: "h1" })).toBeTruthy();
    mm.mockRestore();
  });

  it("below a desk nothing opens by default", async () => {
    const mm = vi.spyOn(window, "matchMedia").mockImplementation((q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
    signedIn();
    await mount();
    expect(posts("/api/trainer/client")).toEqual([]);
    mm.mockRestore();
  });

  it("narrow at load, widened to a desk later: your own training opens then, once", async () => {
    let wide = false; const listeners = new Set();
    const mm = vi.spyOn(window, "matchMedia").mockImplementation((q) => ({ get matches() { return wide && q === "(min-width: 1024px)"; }, media: q,
      addEventListener(_, f) { listeners.add(f); }, removeEventListener(_, f) { listeners.delete(f); }, addListener() {}, removeListener() {} }));
    signedIn();
    await mount();
    expect(posts("/api/trainer/client")).toEqual([]);
    wide = true;
    await act(async () => { listeners.forEach((f) => f()); });
    await flush();
    expect(posts("/api/trainer/client").map((c) => c.body)).toEqual([{ ref: "me", today }]);
    wide = false; await act(async () => { listeners.forEach((f) => f()); });
    wide = true; await act(async () => { listeners.forEach((f) => f()); });
    await flush();
    expect(posts("/api/trainer/client")).toHaveLength(1);
    mm.mockRestore();
  });

  it("your own row opens your training: ref me, a self history entry, a pane titled You with nothing to stop", async () => {
    signedIn();
    const { container } = await mount();
    const push = vi.spyOn(window.history, "pushState");
    fireEvent.click(screen.getByText("Your training"));
    await flush();
    expect(posts("/api/trainer/client").map((c) => c.body)).toEqual([{ ref: "me", today }]);
    expect(push).toHaveBeenCalledWith({ view: "client", self: true }, "");
    expect(window.location.pathname).toBe("/trainer");
    expect(container.firstChild.getAttribute("data-view")).toBe("client");
    expect(screen.getByText("You", { selector: "h1" })).toBeTruthy();
    expect(screen.getByText("Your training", { selector: "span" }).closest("button").getAttribute("aria-current")).toBe("true");
    const main = container.querySelector(".forge-wide-main");
    expect(main.textContent).not.toMatch(/Sharing since|You last looked|Stop seeing/);
    // Switching to a client replaces the entry; Back clears; Forward reopens yours.
    const replace = vi.spyOn(window.history, "replaceState");
    fireEvent.click(screen.getAllByText("Alex")[0]);
    await flush();
    expect(replace).toHaveBeenCalledWith({ view: "client", i: 0 }, "");
    fireEvent.click(screen.getByText("Your training"));
    await flush();
    expect(replace).toHaveBeenLastCalledWith({ view: "client", self: true }, "");
    await act(async () => { window.dispatchEvent(new PopStateEvent("popstate", { state: null })); });
    expect(container.firstChild.getAttribute("data-view")).toBe("roster");
    await act(async () => { window.dispatchEvent(new PopStateEvent("popstate", { state: { view: "client", self: true } })); });
    await flush();
    expect(screen.getByText("You", { selector: "h1" })).toBeTruthy();
    expect(posts("/api/trainer/client").map((c) => c.body.ref)).toEqual(["me", "hwg_a", "me", "me"]);
    push.mockRestore(); replace.mockRestore();
  });

  it("a 404 reads 'Not shared with you now.' with a way back", async () => {
    signedIn([{ ...SIGNALS[0], ref: "hwg_gone" }]);
    await mount();
    fireEvent.click(screen.getByText("Alex"));
    await flush();
    expect(screen.getByText("Not shared with you now.")).toBeTruthy();
    expect(screen.getByText("Back to clients")).toBeTruthy();
    // Not shared is not a failure: nothing to try again.
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("a client that couldn't open offers Try again, which opens the same client", async () => {
    signedIn();
    const base = server.routes["POST /api/trainer/client"];
    let fail = true;
    server.routes["POST /api/trainer/client"] = (b) => (fail ? { status: 500, body: { error: "SENTINEL" } } : base(b));
    await mount();
    fireEvent.click(screen.getByText("Bea"));
    await flush();
    expect(screen.getByText("Couldn't open that just now.")).toBeTruthy();
    expect(document.body.textContent).not.toContain("SENTINEL");
    const again = screen.getByRole("button", { name: "Try again" });
    expect([again.className, ...size(again)]).toEqual(["forge-press forge-tint", ...QUIET]);
    expect(screen.getByRole("button", { name: "Back to clients" })).toBeTruthy();
    fail = false;
    await act(async () => { fireEvent.click(again); });
    await flush();
    expect(posts("/api/trainer/client").map((c) => c.body.ref)).toEqual(["hwg_b", "hwg_b"]);
    expect(screen.getByText("Alex", { selector: "h1" })).toBeTruthy();
    expect(screen.queryByText("Couldn't open that just now.")).toBeNull();
    // Your own training tries again as itself.
    fail = true;
    fireEvent.click(screen.getByText("Your training"));
    await flush();
    fail = false;
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Try again" })); });
    await flush();
    expect(posts("/api/trainer/client").map((c) => c.body.ref).slice(-2)).toEqual(["me", "me"]);
    expect(screen.getByText("You", { selector: "h1" })).toBeTruthy();
  });

  it("remove posts the ref, then reloads the roster", async () => {
    signedIn();
    await mount();
    fireEvent.click(screen.getByText("Alex"));
    await flush();
    stopSeeing("Alex");
    await act(async () => { fireEvent.click(within(screen.getByRole("dialog")).getByText("Stop")); });
    await flush();
    expect(posts("/api/trainer/clients").filter((c) => "remove" in c.body).map((c) => c.body)).toEqual([{ remove: "hwg_a" }]);
    expect(posts("/api/trainer/clients").filter((c) => "today" in c.body)).toHaveLength(2);
  });

  it("a late reply for an earlier client never fills the pane; remove matches the name shown", async () => {
    signedIn();
    let releaseAlex;
    const base = server.routes["POST /api/trainer/client"];
    server.routes["POST /api/trainer/client"] = (b) => (b.ref === "hwg_a"
      ? new Promise((done) => { releaseAlex = () => done({ status: 200, body: { client: { name: "Alex", since: 0 }, view: clientView() } }); })
      : { status: 200, body: { client: { name: "Bea", since: 0 }, view: clientView() } });
    await mount();
    fireEvent.click(screen.getByText("Alex"));
    await flush();
    fireEvent.click(screen.getByText("Bea"));
    await flush();
    expect(screen.getByText("Bea", { selector: "h1" })).toBeTruthy();
    await act(async () => { releaseAlex(); });
    await flush();
    expect(screen.getByText("Bea", { selector: "h1" })).toBeTruthy();
    expect(screen.queryByText("Alex", { selector: "h1" })).toBeNull();
    expect(screen.getByText("Bea", { selector: "span" }).closest("button").getAttribute("aria-current")).toBe("true");
    stopSeeing("Bea");
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Stop seeing Bea's training?")).toBeTruthy();
    await act(async () => { fireEvent.click(within(dialog).getByText("Stop")); });
    await flush();
    expect(posts("/api/trainer/clients").filter((c) => "remove" in c.body).map((c) => c.body)).toEqual([{ remove: "hwg_b" }]);
    server.routes["POST /api/trainer/client"] = base;
  });

  it("a failed remove keeps the sheet open and says so; a 404 counts as ended", async () => {
    signedIn();
    let reply = { status: 503, body: { error: "Not open yet." } };
    const roster = server.routes["POST /api/trainer/clients"];
    server.routes["POST /api/trainer/clients"] = (b) => ("remove" in b ? reply : roster(b));
    await mount();
    fireEvent.click(screen.getByText("Alex"));
    await flush();
    stopSeeing("Alex");
    await act(async () => { fireEvent.click(within(screen.getByRole("dialog")).getByText("Stop")); });
    await flush();
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("status").textContent).toBe("Couldn't stop that just now. Try again.");
    expect(screen.getByText("Alex", { selector: "h1" })).toBeTruthy();
    expect(posts("/api/trainer/clients").filter((c) => "today" in c.body)).toHaveLength(1);
    reply = { status: 404, body: { error: "Not shared with you now." } };
    await act(async () => { fireEvent.click(within(dialog).getByText("Stop")); });
    await flush();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(posts("/api/trainer/clients").filter((c) => "today" in c.body)).toHaveLength(2);
  });

  it("Forward after the roster reorders opens nothing rather than another client", async () => {
    signedIn();
    await mount();
    fireEvent.click(screen.getByText("Alex"));
    await flush();
    // Alex is removed; the reloaded roster puts Bea at index 0.
    const rest = SIGNALS.slice(1);
    server.routes["POST /api/trainer/clients"] = (b) => ("remove" in b ? { status: 200, body: { ok: true } }
      : { status: 200, body: { me: { name: "Coach Kim" }, clients: rest } });
    stopSeeing("Alex");
    await act(async () => { fireEvent.click(within(screen.getByRole("dialog")).getByText("Stop")); });
    await flush();
    await act(async () => { window.dispatchEvent(new PopStateEvent("popstate", { state: null })); });
    const before = posts("/api/trainer/client").length;
    await act(async () => { window.dispatchEvent(new PopStateEvent("popstate", { state: { view: "client", i: 0 } })); });
    await flush();
    expect(posts("/api/trainer/client")).toHaveLength(before);
    expect(screen.getByText("Pick a client to see their training.")).toBeTruthy();
  });

  it("sign out opens a sheet; Everywhere ends the session on every device", async () => {
    signedIn();
    server.routes["POST /api/trainer/session/end"] = { status: 200, body: { ok: true } };
    await mount();
    expect(screen.queryByText("Everywhere")).toBeNull(); // one Sign out, the choice lives in the sheet
    fireEvent.click(screen.getByText("Sign out"));
    const sheet = screen.getByRole("dialog", { name: "Sign out" });
    expect(within(sheet).getByText("This device")).toBeTruthy();
    fireEvent.click(within(sheet).getByText("Everywhere"));
    await flush();
    expect(posts("/api/trainer/session/end").map((c) => c.body)).toEqual([{ everywhere: true }]);
    expect(screen.getByText("Sign in with Face ID")).toBeTruthy();
    expect(screen.queryByText("Alex")).toBeNull();
  });
});

describe("TrainerView: the invite sheet", () => {
  const CODE = "ABCD0EFGH1JK";
  const issuedAt = new Date(2026, 9, 3, 13, 0).getTime();

  function inviteRoutes(status = { status: "pending", expiresAt: issuedAt + 3_600_000 }) {
    server.routes["POST /api/trainer/invite"] = (b) => (b.action === "issue"
      ? { status: 200, body: { code: CODE, expiresAt: issuedAt + 3_600_000 } }
      : { status: 200, body: { ok: true } });
    server.routes["GET /api/trainer/invite"] = () => ({ status: 200, body: status });
  }

  it("shows the code, polls every 3 s, flips to 'is in' and reloads the roster", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(issuedAt);
    signedIn();
    const reply = { status: "pending", expiresAt: issuedAt + 3_600_000 };
    inviteRoutes(reply);
    await mount();
    await act(async () => { fireEvent.click(screen.getByText("Add a client")); });
    await flush();
    expect(posts("/api/trainer/invite").map((c) => c.body)).toEqual([{ action: "issue" }]);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Show them this")).toBeTruthy();
    expect(dialog.querySelector("[data-code]").textContent).toBe("ABCD 0EFG H1JK");
    expect(dialog.textContent).toContain("In Heatwayve, they go to Profile → Add a trainer and type this code. Works once, until");
    expect(dialog.textContent).toContain("60 min left");
    expect(within(dialog).getByRole("status").textContent).toBe("Waiting for them…");

    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(gets("/api/trainer/invite")).toHaveLength(1);
    expect(within(dialog).getByRole("status").textContent).toBe("Waiting for them…");

    signedIn([...SIGNALS, { ref: "hwg_sam", name: "Sam", since: issuedAt, lastLooked: null, signal: null }]);
    Object.assign(reply, { status: "used", usedBy: "Sam" });
    const before = posts("/api/trainer/clients").length;
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    await flush();
    expect(within(dialog).getByRole("status").textContent).toBe("Sam is in.");
    expect(posts("/api/trainer/clients").length).toBe(before + 1);
    // The new card enters once with the house fade; the cards already there stay still.
    const arrived = [...document.querySelectorAll("[data-arrived]")];
    expect(arrived.map((li) => li.textContent?.slice(0, 3))).toEqual(["Sam"]);
    expect(/** @type {HTMLElement} */ (arrived[0].firstElementChild).style.transition).toContain("opacity 260ms");
    expect(document.querySelectorAll('ul[aria-label="Clients"] > li').length).toBe(SIGNALS.length + 1);
    expect(within(dialog).getByText("New code")).toBeTruthy();
    // Polling stopped with the final status, and coming back to the tab
    // does not start it again.
    await act(async () => { await vi.advanceTimersByTimeAsync(9000); });
    expect(gets("/api/trainer/invite")).toHaveLength(2);
    const rosterLoads = posts("/api/trainer/clients").length;
    const vis = vi.spyOn(document, "visibilityState", "get");
    for (let i = 0; i < 3; i++) {
      vis.mockReturnValue("hidden");
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
      vis.mockReturnValue("visible");
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await vi.advanceTimersByTimeAsync(3000); });
    }
    await flush();
    expect(gets("/api/trainer/invite")).toHaveLength(2);
    expect(posts("/api/trainer/clients")).toHaveLength(rosterLoads);
    vis.mockRestore();
  });

  it("pauses while hidden and resumes when visible again", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(issuedAt);
    signedIn();
    inviteRoutes();
    await mount();
    await act(async () => { fireEvent.click(screen.getByText("Add a client")); });
    await flush();
    const vis = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await vi.advanceTimersByTimeAsync(9000); });
    expect(gets("/api/trainer/invite")).toHaveLength(0);
    vis.mockReturnValue("visible");
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await flush();
    expect(gets("/api/trainer/invite")).toHaveLength(1);
    vis.mockRestore();
  });

  it("stops polling after 20 minutes", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(issuedAt);
    signedIn();
    inviteRoutes();
    await mount();
    await act(async () => { fireEvent.click(screen.getByText("Add a client")); });
    await flush();
    await act(async () => { await vi.advanceTimersByTimeAsync(20 * 60_000); });
    const n = gets("/api/trainer/invite").length;
    expect(n).toBe(400);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(gets("/api/trainer/invite")).toHaveLength(n);
  });

  it("cancel ends the code and its poll; share link falls back to the clipboard", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(issuedAt);
    signedIn();
    // After a cancel the server reports the code as expired.
    inviteRoutes({ status: "expired", expiresAt: issuedAt });
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await mount();
    await act(async () => { fireEvent.click(screen.getByText("Add a client")); });
    await flush();
    const dialog = screen.getByRole("dialog");
    await act(async () => { fireEvent.click(within(dialog).getByText("Share link")); });
    expect(writeText).toHaveBeenCalledWith(`https://heatwayve.app/share#${CODE}`);
    expect(within(dialog).getByText("Copied")).toBeTruthy();
    await act(async () => { fireEvent.click(within(dialog).getByText("Cancel code")); });
    await flush();
    expect(posts("/api/trainer/invite").map((c) => c.body)).toEqual([{ action: "issue" }, { action: "cancel" }]);
    expect(within(dialog).getByRole("status").textContent).toBe("Cancelled. This code no longer works.");
    await act(async () => { await vi.advanceTimersByTimeAsync(9000); });
    expect(gets("/api/trainer/invite")).toHaveLength(0);
    expect(within(dialog).getByRole("status").textContent).toBe("Cancelled. This code no longer works.");
    expect(within(dialog).getByText("New code")).toBeTruthy();
    fireEvent.click(within(dialog).getByText("Done"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows the share link as a QR above the code while it works, and drops it on cancel", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(issuedAt);
    signedIn();
    inviteRoutes();
    await mount();
    await act(async () => { fireEvent.click(screen.getByText("Add a client")); });
    await flush();
    const dialog = screen.getByRole("dialog");
    const qr = within(dialog).getByRole("img", { name: "QR code for the share link" });
    const { size, modules } = encodeQr(`https://heatwayve.app/share#${CODE}`);
    expect(qr.querySelector("path").getAttribute("d")).toBe(qrToSvgPath(modules, size));
    expect([qr.getAttribute("width"), qr.getAttribute("height")]).toEqual(["185", "185"]);
    // The code sits beneath it.
    const code = dialog.querySelector("[data-code]");
    expect(qr.compareDocumentPosition(code) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(dialog).getByText("Share link")).toBeTruthy();
    await act(async () => { fireEvent.click(within(dialog).getByText("Cancel code")); });
    await flush();
    expect(within(dialog).getByRole("status").textContent).toBe("Cancelled. This code no longer works.");
    expect(within(dialog).queryByRole("img", { name: "QR code for the share link" })).toBeNull();
    expect(dialog.querySelector("[data-qr]")).toBeNull();
    expect(dialog.querySelector("[data-code]").textContent).toBe("ABCD 0EFG H1JK");
  });

  it("the QR plate sits inside the sheet's padding, its left edge on the text's", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(issuedAt);
    signedIn();
    inviteRoutes();
    await mount();
    await act(async () => { fireEvent.click(screen.getByText("Add a client")); });
    await flush();
    const plate = screen.getByRole("dialog").querySelector("[data-qr]");
    for (const side of ["marginLeft", "marginRight", "marginTop"]) {
      expect(plate.style[side] === "" || parseFloat(plate.style[side]) >= 0, side).toBe(true);
    }
    expect(plate.style.width).toBe("185px");
  });

  it("no control in its sheets carries a press class; their buttons are the house quiet button, and the code has no letter-spacing", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(issuedAt);
    signedIn();
    inviteRoutes();
    await mount();
    await act(async () => { fireEvent.click(screen.getByText("Add a client")); });
    await flush();
    const invite = screen.getByRole("dialog", { name: "Show them this" });
    expect(invite.classList.contains("forge-sheet-ground")).toBe(true);
    for (const name of ["Share link", "Cancel code"]) expect(size(within(invite).getByRole("button", { name })), name).toEqual(QUIET);
    expect(pressIn(invite)).toEqual([]);
    const code = invite.querySelector("[data-code]");
    expect(code.style.letterSpacing).toBe("");
    expect(code.style.fontFamily).toContain("--font-spline");
    await act(async () => { fireEvent.click(within(invite).getByText("Cancel code")); });
    await flush();
    expect(size(within(invite).getByRole("button", { name: "New code" }))).toEqual(QUIET);
    expect(pressIn(invite)).toEqual([]);
    fireEvent.click(within(invite).getByRole("button", { name: "Done" }));

    fireEvent.click(screen.getByText("Sign out"));
    const out = screen.getByRole("dialog", { name: "Sign out" });
    expect(out.classList.contains("forge-sheet-ground")).toBe(true);
    for (const name of ["This device", "Everywhere"]) expect(size(within(out).getByRole("button", { name })), name).toEqual(QUIET);
    expect(pressIn(out)).toEqual([]);
  });

  it("once the code is cancelled, used or run out, the status leads in ink and the dead code fades", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(issuedAt);
    signedIn();
    const reply = { status: "pending", expiresAt: issuedAt + 3_600_000 };
    inviteRoutes(reply);
    await mount();
    await act(async () => { fireEvent.click(screen.getByText("Add a client")); });
    await flush();
    const dialog = screen.getByRole("dialog");
    const status = within(dialog).getByRole("status");
    const code = dialog.querySelector("[data-code]");
    // Live: the code in ink; the status (first in the DOM, one live region) sits after the how-to by order.
    expect(code.style.opacity).toBe("1");
    expect(status.style.order).toBe("3");
    expect(status.compareDocumentPosition(code) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(status.style.fontSize).toBe("14px");
    expect(status.hasAttribute("data-final")).toBe(false);

    await act(async () => { fireEvent.click(within(dialog).getByText("Cancel code")); });
    await flush();
    const after = within(dialog).getByRole("status");
    expect(after).toBe(status); // one live region throughout, so it is announced
    expect(after.textContent).toBe("Cancelled. This code no longer works.");
    expect(after.hasAttribute("data-final")).toBe(true);
    expect(after.style.order).toBe(""); // first in the DOM and on screen
    expect(within(dialog).queryByText(/Works once, until/)).toBeNull(); // the how-to goes with the dead code
    expect(after.parentElement.style.display).toBe("flex");
    expect(after.parentElement.style.flexDirection).toBe("column");
    expect(after.style.fontSize).toBe("15px");
    expect(after.style.fontWeight).toBe("500");
    expect(after.style.color).toBe("var(--ink)");
    expect(code.style.opacity).toBe("0.3");
    expect(code.style.color).toBe("var(--ink-3)");

    // Used reads the same way, on a fresh code.
    server.routes["POST /api/trainer/invite"] = () => ({ status: 200, body: { code: "MNPQ2RSTV3WX", expiresAt: issuedAt + 3_600_000 } });
    await act(async () => { fireEvent.click(within(dialog).getByText("New code")); });
    await flush();
    expect(within(dialog).getByRole("status").hasAttribute("data-final")).toBe(false);
    Object.assign(reply, { status: "used", usedBy: "Sam" });
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    await flush();
    const used = within(dialog).getByRole("status");
    expect(used.textContent).toBe("Sam is in.");
    expect(used.style.order).toBe("");
    expect(dialog.querySelector("[data-code]").style.opacity).toBe("0.3");
  });

  it("an issue that is not open yet says so", async () => {
    signedIn();
    server.routes["POST /api/trainer/invite"] = { status: 503, body: { error: "Not open yet." } };
    await mount();
    await act(async () => { fireEvent.click(screen.getByText("Add a client")); });
    await flush();
    expect(within(screen.getByRole("dialog")).getByText("Not open yet.")).toBeTruthy();
    // It stays so until launch: nothing to try again.
    expect(within(screen.getByRole("dialog")).queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("an issue that failed offers Try again, which issues a code", async () => {
    signedIn();
    let reply = { status: 500, body: { error: "SENTINEL" } };
    server.routes["POST /api/trainer/invite"] = () => reply;
    server.routes["GET /api/trainer/invite"] = { status: 200, body: { status: "pending", expiresAt: Date.now() + 3_600_000 } };
    await mount();
    await act(async () => { fireEvent.click(screen.getByText("Add a client")); });
    await flush();
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("status").textContent).toBe("Couldn't do that just now. Try again.");
    expect(dialog.textContent).not.toContain("SENTINEL");
    const again = within(dialog).getByRole("button", { name: "Try again" });
    expect(size(again)).toEqual(QUIET);
    expect(pressIn(dialog)).toEqual([]);
    reply = { status: 200, body: { code: CODE, expiresAt: Date.now() + 3_600_000 } };
    await act(async () => { fireEvent.click(again); });
    await flush();
    expect(posts("/api/trainer/invite").map((c) => c.body)).toEqual([{ action: "issue" }, { action: "issue" }]);
    expect(dialog.querySelector("[data-code]").textContent).toBe("ABCD 0EFG H1JK");
    expect(within(dialog).queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("a cancel that didn't go through says so, and the code still works", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(issuedAt);
    signedIn();
    inviteRoutes();
    const issueRoute = server.routes["POST /api/trainer/invite"];
    let cancel = { status: 0, body: {} };
    server.routes["POST /api/trainer/invite"] = (b) => (b.action === "cancel" ? cancel : issueRoute(b));
    await mount();
    await act(async () => { fireEvent.click(screen.getByText("Add a client")); });
    await flush();
    const dialog = screen.getByRole("dialog");
    await act(async () => { fireEvent.click(within(dialog).getByText("Cancel code")); });
    await flush();
    expect(within(dialog).getByText("Couldn't cancel that just now. Try again.")).toBeTruthy();
    expect(within(dialog).getByText("Waiting for them…")).toBeTruthy();
    expect(within(dialog).getByText("Cancel code")).toBeTruthy();
    cancel = { status: 200, body: { ok: true } };
    await act(async () => { fireEvent.click(within(dialog).getByText("Cancel code")); });
    await flush();
    expect(within(dialog).queryByText("Couldn't cancel that just now. Try again.")).toBeNull();
    expect(within(dialog).getByText("Cancelled. This code no longer works.")).toBeTruthy();
  });
});

describe("TrainerView: needsTerms under an open session", () => {
  it("a 403 needsTerms on a client leaves no half-open pane: after agreeing, the roster comes back clean", async () => {
    signedIn();
    server.routes["POST /api/trainer/client"] = { status: 403, body: { needsTerms: true } };
    server.routes["POST /api/trainer/upgrade"] = { status: 200, body: { ok: true, name: "Coach Kim" } };
    const { container } = await mount();
    fireEvent.click(screen.getByText("Alex"));
    await flush();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("The Trainer Terms");
    expect(window.history.state?.view).not.toBe("client");
    typeName("coachkim");
    fireEvent.click(screen.getByText("Agree with Face ID"));
    await flush();
    expect(screen.getByText("Add a client")).toBeTruthy();
    expect(container.firstChild.getAttribute("data-view")).toBe("roster");
    expect(screen.queryByText("One moment")).toBeNull();
    expect(screen.getByText("Pick a client to see their training.")).toBeTruthy();
    expect(screen.getByText("Alex", { selector: "span" }).closest("button").getAttribute("aria-current")).toBeNull();
    // The same client opens again from the roster.
    server.routes["POST /api/trainer/client"] = { status: 200, body: { client: { name: "Alex", since: 0 }, view: clientView() } };
    fireEvent.click(screen.getByText("Alex"));
    await flush();
    expect(screen.getByText("Alex", { selector: "h1" })).toBeTruthy();
  });

  it("names the trainer as clients see them: the server's name, not what was typed", async () => {
    let session = false;
    server.routes["POST /api/trainer/clients"] = () => (session
      ? { status: 200, body: { me: { name: "Coach Kim" }, clients: SIGNALS } }
      : { status: 401, body: {} });
    server.routes["POST /api/trainer/session"] = () => { session = true; return { status: 200, body: { ok: true, name: "Coach Kim" } }; };
    server.routes["POST /api/trainer/client"] = { status: 403, body: { needsTerms: true } };
    await mount();
    typeName("  COACHKIM ");
    fireEvent.click(screen.getByText("Sign in with Face ID"));
    await flush();
    fireEvent.click(screen.getByText("Alex"));
    await flush();
    expect(screen.getByText(/see you as Coach Kim\.$/)).toBeTruthy();
    expect(screen.queryByText(/see you as COACHKIM/)).toBeNull();
  });
});

describe("TrainerView: invite replies in order", () => {
  // Each issue waits until the test answers it.
  function heldIssues() {
    const held = [];
    server.routes["POST /api/trainer/invite"] = (b) => (b.action === "issue"
      ? new Promise((done) => held.push(done)) : { status: 200, body: { ok: true } });
    server.routes["GET /api/trainer/invite"] = { status: 200, body: { status: "pending", expiresAt: Date.now() + 3_600_000 } };
    const code = (c) => ({ status: 200, body: { code: c, expiresAt: Date.now() + 3_600_000 } });
    return { held, code };
  }

  it("a reply that lands after Done never reopens the sheet", async () => {
    signedIn();
    const { held, code } = heldIssues();
    await mount();
    await act(async () => { fireEvent.click(screen.getByText("Add a client")); });
    expect(within(screen.getByRole("dialog")).getByText("One moment")).toBeTruthy();
    fireEvent.click(within(screen.getByRole("dialog")).getByText("Done"));
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => { held[0](code("ABCD0EFGH1JK")); });
    await flush();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("a reply that lands after the scrim closes it never reopens the sheet, nor an error", async () => {
    signedIn();
    const { held } = heldIssues();
    await mount();
    await act(async () => { fireEvent.click(screen.getByText("Add a client")); });
    fireEvent.click(document.querySelector(".forge-scrim"));
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => { held[0]({ status: 503, body: { error: "Not open yet." } }); });
    await flush();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("of two issues in flight, only the later one fills the sheet", async () => {
    signedIn();
    const { held, code } = heldIssues();
    await mount();
    await act(async () => { fireEvent.click(screen.getByText("Add a client")); });
    await act(async () => { fireEvent.click(screen.getByText("Add a client")); });
    expect(held).toHaveLength(2);
    await act(async () => { held[1](code("ZZZZ0EFGH1JK")); });
    await flush();
    expect(screen.getByRole("dialog").querySelector("[data-code]").textContent).toBe("ZZZZ 0EFG H1JK");
    await act(async () => { held[0](code("ABCD0EFGH1JK")); });
    await flush();
    expect(screen.getByRole("dialog").querySelector("[data-code]").textContent).toBe("ZZZZ 0EFG H1JK");
  });
});

describe("TrainerView: changing a client's plan", () => {
  // Alex has changes on: the view carries a plan (squat last at 100, W 102.5).
  function planView() {
    const history = [0, 1, 2].map((i) => {
      const date = addDaysIso(today, -(7 - i * 3));
      return { id: `${date}T07:00:00.000Z`, date, readiness: "normal", session: "strength A", scheduledLetter: "A",
        blocks: [{ type: "main", exercises: [{ name: "Barbell Back Squat", loadType: "barbell", sets: [5, 5, 5].map((r) => ({ weight: 100, reps: r, rpe: 8, loadType: "barbell" })) }] }] };
    });
    return projectForTrainer({ meta: { weights: { "Barbell Back Squat": 102.5 } }, history }, { todayIso: today, edits: { rows: [], used: 2, freeAt: null } });
  }
  const preview = { ops: [{ i: 0, kind: "weight", target: "Barbell Back Squat", from: null, before: 102.5, after: 103.75, warnings: [] }], warnings: [] };

  async function openAlex() {
    server.routes["POST /api/trainer/clients"] = { status: 200, body: { me: { name: "Coach Kim" }, clients: SIGNALS.slice(0, 1) } };
    server.routes["POST /api/trainer/client"] = (b) => (b.ref === "me"
      ? { status: 200, body: { client: { name: "Coach Kim" }, view: clientView(), self: true } }
      : { status: 200, body: { client: { name: "Alex", since: new Date(2026, 8, 1).getTime() }, view: planView() } });
    await mount();
    fireEvent.click(screen.getByText("Alex"));
    await flush();
  }
  async function draftAndReview() {
    fireEvent.click(document.querySelector('[data-plan-lift="Barbell Back Squat"]'));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "More weight" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Add to changes" }));
    await act(async () => { fireEvent.click(within(document.querySelector("[data-tray]")).getByRole("button", { name: /Review/ })); });
    await flush();
  }

  it("posts with the grant and today; a stale Face ID runs the sign-in again, then checks again; a send reloads the pane in place", async () => {
    let fresh = false;
    server.routes["POST /api/trainer/change"] = (b) => (!fresh ? { status: 403, body: { needsFaceId: true } }
      : b.dryRun ? { status: 200, body: { preview, budget: { used: 2, of: 10 } } }
      : { status: 200, body: { sent: { set: b.set.id, ids: [`${b.set.id}.0`] }, budget: { used: 3, of: 10 } } });
    server.routes["POST /api/trainer/session"] = () => { fresh = true; return { status: 200, body: { ok: true, name: "Coach Kim" } }; };
    await openAlex();
    await draftAndReview();
    const [first] = posts("/api/trainer/change");
    expect(first.body).toMatchObject({ ref: "hwg_a", today, dryRun: true, set: { ops: [{ kind: "weight", lift: "Barbell Back Squat", kg: 103.75, from: null }] } });
    expect(within(screen.getByRole("dialog")).getByRole("status").textContent).toBe("Confirm it's you to check changes.");

    await act(async () => { fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Confirm it's you" })); });
    await flush();
    const { authenticatePasskey } = await import("@/lib/webauthn");
    expect(authenticatePasskey).toHaveBeenCalledWith("Coach Kim", { quiet: true });
    expect(posts("/api/trainer/session").map((c) => c.body)).toEqual([{ authToken: "tok-1", profile: "Coach Kim" }]);
    expect(posts("/api/trainer/change")).toHaveLength(2);
    expect(posts("/api/trainer/change")[1].body.set.id).toBe(first.body.set.id);

    const loads = posts("/api/trainer/client").length;
    await act(async () => { fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Send to Alex" })); });
    await flush();
    const sent = posts("/api/trainer/change")[2].body;
    expect("dryRun" in sent).toBe(false);
    expect(sent).toMatchObject({ ref: "hwg_a", today, set: first.body.set });
    // Reloaded in place: the pane stays, with its line, and never says One moment.
    expect(posts("/api/trainer/client")).toHaveLength(loads + 1);
    expect(posts("/api/trainer/client").at(-1).body).toEqual({ ref: "hwg_a", today });
    expect(screen.queryByText("One moment")).toBeNull();
    expect(document.querySelector('[data-section="plan"]').textContent).toContain("Sent to Alex.");
  });

  it("a cancelled Face ID posts no session and says so; a 401 from the change route signs out", async () => {
    server.routes["POST /api/trainer/change"] = { status: 403, body: { needsFaceId: true } };
    auth.result = null;
    await openAlex();
    await draftAndReview();
    await act(async () => { fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Confirm it's you" })); });
    await flush();
    expect(posts("/api/trainer/session")).toHaveLength(0);
    expect(within(screen.getByRole("dialog")).getByRole("status").textContent).toBe("Face ID didn't go through. Try again.");
    cleanup();

    server.calls = [];
    server.routes["POST /api/trainer/change"] = { status: 401, body: { error: "Sign in to see your clients", requiresAuth: true } };
    await openAlex();
    await draftAndReview();
    expect(screen.getByLabelText("Your Heatwayve name")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Refresh after a stale check says when the reload didn't land, and keeps the pane", async () => {
    server.routes["POST /api/trainer/change"] = { status: 409, body: { stale: true, error: "x" } };
    await openAlex();
    await draftAndReview();
    server.routes["POST /api/trainer/client"] = { status: 500, body: {} };
    await act(async () => { fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Refresh" })); });
    await flush();
    expect(document.querySelector('[data-section="plan"] > [role="status"]').textContent).toBe("Couldn't get their latest just now. Try again.");
    server.routes["POST /api/trainer/client"] = { status: 200, body: { client: { name: "Alex", since: new Date(2026, 8, 1).getTime() }, view: planView() } };
    await act(async () => { fireEvent.click(within(document.querySelector("[data-tray]")).getByRole("button", { name: /Review/ })); });
    await flush();
    await act(async () => { fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Refresh" })); });
    await flush();
    expect(document.querySelector('[data-section="plan"] > [role="status"]').textContent).toBe("Showing their latest.");
  });

  it("Run a session moves as Home to a session: the push rides an untyped (forward) nav transition", async () => {
    const pushedInside = [];
    const push = vi.spyOn(nav, "push").mockImplementation(() => { pushedInside.push(nt.depth > 0); });
    await openAlex();
    nt.types = [];
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Run Strength B with Alex" })); });
    await vi.waitFor(() => expect(push).toHaveBeenCalledTimes(1));
    expect(pushedInside).toEqual([true]);
    expect(nt.types).toEqual([undefined]);
    push.mockRestore();
    // The way back is the next test's; spend it so it doesn't reach another.
    cleanup();
    await mount();
  });

  it("Run a session: the signed-in name for the coach page, then /trainer/coach with the ref in the fragment only", async () => {
    const { coachTrainer } = await import("../../lib/session-source.js");
    coachTrainer.set(null);
    const push = vi.spyOn(nav, "push");
    await openAlex();
    const before = server.calls.length;
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Different session" })); });
    await act(async () => { fireEvent.click(within(screen.getByRole("dialog")).getByRole("radio", { name: "Strength C" })); });
    await act(async () => { fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Run Strength C with Alex" })); });
    await vi.waitFor(() => expect(push).toHaveBeenCalledTimes(1));
    const [to] = push.mock.calls[0];
    expect(to).toBe("/trainer/coach#ref=hwg_a&letter=C");
    expect(to).not.toContain("?");
    // The name the roster gave (no name was typed this visit), in memory for Face ID on Send.
    expect(coachTrainer.get()).toBe("Coach Kim");
    // Nothing posted on the way.
    expect(server.calls.length).toBe(before);
    coachTrainer.set(null);
    // The way back is the next test's; spend it so it doesn't reach another.
    cleanup();
    await mount();
  });

  it("a session with this client run on this device and not sent: listed first, and Continue opens it as it is", async () => {
    const { CD } = await import("../../lib/session-source.js");
    const { newDraftLog, logSet } = await import("../../lib/storage.js");
    const draft = newDraftLog({ profileName: null, session: "strength-c", blockNumber: 1, readiness: "normal" });
    logSet(draft, { blockId: "c1", blockType: "main", exerciseName: "Barbell Back Squat", muscle: "Quads", swapped: false, fromPool: null,
      loadType: "barbell", bodyweight: null, weight: 100, reps: 5, rpe: 8, prescribed: { reps: 5, weight: 100, sets: 3 } });
    CD.save("hwg_a", { letter: "C", name: "Alex", plan: null, draft, swaps: {}, sessionWeights: {}, sessionReps: {}, addedLoads: {}, readiness: "normal", readinessReason: null });
    // Another client's draft stays theirs.
    CD.save("hwg_other", { letter: "A", name: "Bo", plan: null, draft, swaps: {}, sessionWeights: {}, sessionReps: {}, addedLoads: {}, readiness: "normal", readinessReason: null });
    const stored = localStorage.getItem(CD.key);
    const push = vi.spyOn(nav, "push");
    try {
      await openAlex();
      await vi.waitFor(() => expect(document.querySelector("[data-unsent]")).toBeTruthy());
      expect(document.querySelector("[data-unsent]").textContent).toBe("Strength C, today · 1 setNot sent yet · on this device");
      expect(panes.props.at(-1).unsent).toEqual({ letter: "C", date: today, sets: 1 });
      expect(screen.queryByRole("radiogroup", { name: "Session to run" })).toBeNull();
      const before = server.calls.length;
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Continue" })); });
      await vi.waitFor(() => expect(push).toHaveBeenCalledTimes(1));
      expect(push.mock.calls[0][0]).toBe("/trainer/coach#ref=hwg_a&letter=C");
      expect(server.calls.length).toBe(before);
      // Read only: the device's drafts are as they were.
      expect(localStorage.getItem(CD.key)).toBe(stored);
    } finally {
      localStorage.clear();
      cleanup();
      await mount();
    }
  });

  it("back from the coach page (Send, or its back row), /trainer opens that client's pane again, once", async () => {
    const push = vi.spyOn(nav, "push");
    await openAlex();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Run Strength [ABC] with Alex$/ })); });
    await vi.waitFor(() => expect(push).toHaveBeenCalledTimes(1));
    // The coach page replaces itself with /trainer: a fresh mount.
    cleanup();
    panes.props = [];
    server.calls = [];
    await mount();
    expect(posts("/api/trainer/client").map((c) => c.body)).toEqual([{ ref: "hwg_a", today }]);
    expect(panes.props.at(-1)?.client?.name).toBe("Alex");
    expect(document.querySelector('[data-section="coach"]')).toBeTruthy();
    // Opened as a tap would: Back returns to the list. The ref stays out of history.
    expect(window.history.state?.view).toBe("client");
    expect(JSON.stringify(window.history.state)).not.toContain("hwg_a");
    // Once: the next visit opens on the list.
    cleanup();
    server.calls = [];
    await mount();
    expect(posts("/api/trainer/client")).toEqual([]);
  });

  it("your own pane gets no plan and no change wiring, even with a plan on its view", async () => {
    await openAlex();
    const alex = panes.props.at(-1);
    expect([typeof alex.onChange, typeof alex.onFaceId, typeof alex.onChanged]).toEqual(["function", "function", "function"]);
    server.routes["POST /api/trainer/client"] = (b) => (b.ref === "me"
      ? { status: 200, body: { client: { name: "Coach Kim" }, view: planView(), self: true } }
      : { status: 200, body: { client: { name: "Alex", since: new Date(2026, 8, 1).getTime() }, view: planView() } });
    fireEvent.click(screen.getByText("Your training"));
    await flush();
    const mine = panes.props.at(-1);
    expect(mine.self).toBe(true);
    expect(mine.view.plan).toBeTruthy();
    expect([mine.onChange, mine.onFaceId, mine.onChanged, mine.onRemove, mine.onRunSession]).toEqual([undefined, undefined, undefined, undefined, undefined]);
    expect(typeof alex.onRunSession).toBe("function");
    expect(document.querySelector('[data-section="plan"]')).toBeNull();
    expect(posts("/api/trainer/change")).toHaveLength(0);
  });
});

// ── Ways back ───────────────────────────────────────────────────────────────

describe("TrainerView: one way back at each level", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  /** The house row: a plain button, ink3 glyph, ink2 label. */
  const expectHouseRow = (btn, label) => {
    expect(btn.tagName).toBe("BUTTON");
    expect(btn.textContent.trim()).toBe(label);
    expect(btn.style.color).toBe("var(--ink-2)");
    expect(btn.style.fontSize).toBe("13px");
    expect(btn.querySelector("svg path").getAttribute("stroke")).toBe("var(--ink-3)");
  };
  /** History as deep as `n`, for the Back-or-replace choice. */
  const depth = (n) => vi.spyOn(window.history, "length", "get").mockReturnValue(n);

  it("sign-in: Profile first on the page; Back when there's history, else Profile replaces", async () => {
    server.routes["POST /api/trainer/clients"] = { status: 401, body: {} };
    const back = vi.spyOn(nav, "back"); const replace = vi.spyOn(nav, "replace");
    const { container } = await mount();
    const row = screen.getByRole("button", { name: "Profile" });
    expect(container.querySelector(".forge-wide-solo").firstElementChild).toBe(row);
    expectHouseRow(row, "Profile");
    expect(row.style.marginBottom).toBe("32px");
    const len = depth(3);
    fireEvent.click(row);
    expect(back).toHaveBeenCalledTimes(1);
    expect(replace).not.toHaveBeenCalled();
    len.mockReturnValue(1);
    fireEvent.click(row);
    expect(replace).toHaveBeenCalledWith("/profile");
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("sign-in opened cold, as the page the browser loaded: the row is the public pages' Heatwayve, to /", async () => {
    server.routes["POST /api/trainer/clients"] = { status: 401, body: {} };
    const push = vi.spyOn(nav, "push"); const back = vi.spyOn(nav, "back"); const replace = vi.spyOn(nav, "replace");
    // The document load was this very page, not a route reached inside the app.
    vi.spyOn(performance, "getEntriesByType").mockImplementation((type) => (type === "navigation" ? [{ name: window.location.href }] : []));
    const { container } = await mount();
    expect(screen.queryByRole("button", { name: "Profile" })).toBeNull();
    const row = screen.getByRole("button", { name: "Heatwayve" });
    expect(container.querySelector(".forge-wide-solo").firstElementChild).toBe(row);
    expectHouseRow(row, "Heatwayve");
    expect(row.style.marginBottom).toBe("32px");
    fireEvent.click(row);
    expect(push).toHaveBeenCalledWith("/");
    expect(back).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    // Signed in, opened just as cold: the roster's row is still Profile.
    cleanup();
    signedIn();
    const again = await mount();
    expect(within(again.container.querySelector(".forge-wide-back")).getByRole("button", { name: "Profile" })).toBeTruthy();
  });

  it("the applicant's landing and the Terms panel keep the same row", async () => {
    server.routes["POST /api/trainer/clients"] = { status: 401, body: {} };
    server.routes["POST /api/trainer/session"] = { status: 403, body: { notTrainer: true, name: "coachkim" } };
    const { container } = await mount();
    typeName("coachkim");
    fireEvent.click(screen.getByText("Sign in with Face ID"));
    await flush();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Heatwayve for trainers");
    expect(container.querySelector(".forge-wide-solo").firstElementChild).toBe(screen.getByRole("button", { name: "Profile" }));
    cleanup();
    server.routes["POST /api/trainer/clients"] = { status: 403, body: { needsTerms: true } };
    const again = await mount();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("The Trainer Terms");
    expect(again.container.querySelector(".forge-wide-solo").firstElementChild).toBe(screen.getByRole("button", { name: "Profile" }));
  });

  it("roster: the row spans the shell above both columns; with a client open it steps past the client's entry", async () => {
    signedIn();
    const back = vi.spyOn(nav, "back");
    const { container } = await mount();
    const top = container.querySelector(".forge-wide-back");
    expect(container.firstChild.firstElementChild).toBe(top);
    const row = within(top).getByRole("button", { name: "Profile" });
    expectHouseRow(row, "Profile");
    depth(5);
    fireEvent.click(row);
    expect(back).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText("Alex"));
    await flush();
    const go = vi.spyOn(window.history, "go").mockImplementation(() => {});
    fireEvent.click(row);
    expect(go).toHaveBeenCalledWith(-2);
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("client pane: Clients in the house row goes Back, and that Back closes the pane", async () => {
    signedIn();
    const { container } = await mount();
    fireEvent.click(screen.getByText("Alex"));
    await flush();
    const row = screen.getByRole("button", { name: "Clients" });
    expectHouseRow(row, "Clients");
    expect(row.parentElement.className).toBe("forge-wide-n-only");
    const hb = vi.spyOn(window.history, "back").mockImplementation(() => {});
    fireEvent.click(row);
    expect(hb).toHaveBeenCalledTimes(1);
    await act(async () => { window.dispatchEvent(new PopStateEvent("popstate", { state: null })); });
    expect(container.firstChild.getAttribute("data-view")).toBe("roster");
    expect(screen.queryByRole("button", { name: "Clients" })).toBeNull();
  });

  it("client pane: from 640 the pane's own Close goes the same way, keyboard reachable", async () => {
    signedIn();
    const { container } = await mount();
    fireEvent.click(screen.getByText("Alex"));
    await flush();
    const close = screen.getByRole("button", { name: "Close" });
    expect(close.tagName).toBe("BUTTON");
    expect(close.parentElement.className).toBe("forge-wide-mw-only");
    expect(close.getAttribute("tabindex")).toBeNull();
    const hb = vi.spyOn(window.history, "back").mockImplementation(() => {});
    fireEvent.click(close);
    expect(hb).toHaveBeenCalledTimes(1);
    await act(async () => { window.dispatchEvent(new PopStateEvent("popstate", { state: null })); });
    expect(container.firstChild.getAttribute("data-view")).toBe("roster");
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  });

  it("the open client's roster signal reaches the pane's kicker; your own training has none", async () => {
    signedIn();
    await mount();
    fireEvent.click(screen.getByText("Alex"));
    await flush();
    expect(panes.props.at(-1).signal).toEqual(SIGNALS[0].signal);
    expect(document.querySelector("[data-kicker]").textContent).toBe("2 of 3 this week · last trained 2 days ago");
    fireEvent.click(screen.getByText("Your training"));
    await flush();
    expect(panes.props.at(-1).signal).toBeNull();
    expect(document.querySelector("[data-kicker]").textContent).toBe("Your training");
  });

  it("the invite sheet closes from Done, Escape and the scrim", async () => {
    signedIn();
    server.routes["POST /api/trainer/invite"] = { status: 500, body: {} };
    await mount();
    for (const close of [
      (d) => fireEvent.click(within(d).getByRole("button", { name: "Done" })),
      (d) => fireEvent.keyDown(d, { key: "Escape" }),
      (d) => fireEvent.click(d.parentElement),
    ]) {
      await act(async () => { fireEvent.click(screen.getByText("Add a client")); });
      await flush();
      const d = screen.getByRole("dialog", { name: "Show them this" });
      close(d);
      expect(screen.queryByRole("dialog")).toBeNull();
    }
  });

  it("the sign-out sheet closes from Cancel, Escape and the scrim, and signs nothing out", async () => {
    signedIn();
    await mount();
    for (const close of [
      (d) => fireEvent.click(within(d).getByRole("button", { name: "Cancel" })),
      (d) => fireEvent.keyDown(d, { key: "Escape" }),
      (d) => fireEvent.click(d.parentElement),
    ]) {
      fireEvent.click(screen.getByText("Sign out"));
      close(screen.getByRole("dialog", { name: "Sign out" }));
      expect(screen.queryByRole("dialog")).toBeNull();
    }
    expect(posts("/api/trainer/session/end")).toHaveLength(0);
  });
});

describe("TrainerView: a trainer on an older Terms version", () => {
  it("signs in and sees the roster, with no notice and nothing to tap", async () => {
    // The routes answer an older-version trainer exactly as a current one.
    let session = false;
    server.routes["POST /api/trainer/clients"] = () => (session
      ? { status: 200, body: { me: { name: "Coach Kim" }, clients: SIGNALS } } : { status: 401, body: {} });
    server.routes["POST /api/trainer/session"] = () => { session = true; return { status: 200, body: { ok: true, name: "Coach Kim" } }; };
    const { container } = await mount();
    typeName("coachkim");
    fireEvent.click(screen.getByText("Sign in with Face ID"));
    await flush();
    expect(screen.getByText("Add a client")).toBeTruthy();
    expect(screen.getByText("Alex")).toBeTruthy();
    expect(container.querySelector(".forge-wide-roster").firstElementChild.textContent).toBe("For trainers");
    expect(screen.queryByText(/Trainer Terms/)).toBeNull();
    expect(server.calls.map((c) => c.url).filter((u) => /terms|upgrade/.test(u))).toEqual([]);
  });
});
