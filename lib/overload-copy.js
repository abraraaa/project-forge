// @ts-check
// lib/overload-copy.js
// The words of /progressive-overload, once. The page renders them and
// /llms-full.txt prints them, so the two cannot disagree. Links are written
// [text](/path); the page turns them into anchors, llms-full keeps them as
// markdown. Volume numbers come from VOLUME_TARGETS; the progression lines
// describe lib/progression.js and must change with it.

import { VOLUME_TARGETS, VOLUME_SOURCES } from "./volume-audit.js";

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];
/** @param {number} n */
const inWords = (n) => WORDS[n] ?? String(n);

// First commit of app/progressive-overload/page.jsx. Fixed.
export const OVERLOAD_PUBLISHED = "2026-12-01";

export const OVERLOAD_TITLE = "Progressive overload vs training to failure: what actually grows muscle";
export const OVERLOAD_DESCRIPTION =
  "You grow by adding to work you can repeat, not by emptying every set. When to stop 1-3 reps short of failure, and when a last hard set is worth the fatigue.";
export const OVERLOAD_SOCIAL_TITLE = "Progressive overload vs training to failure";
export const OVERLOAD_SOCIAL_DESCRIPTION =
  "Sets taken close to failure grow muscle. Sets taken all the way there usually do not grow more, and they cost more than they earn.";

export const OVERLOAD_EYEBROW = "Progressive overload";
// The house writer. Named on the page and as the Article author.
export const OVERLOAD_AUTHOR = "Maya D.";
export const OVERLOAD_H1 = "You don’t have to go to failure";

export const OVERLOAD_INTRO = [
  "Almost every programme has a view on how hard a set should feel. Very few tell you the part that actually decides whether you grow: whether you can add to that set next week.",
  "Training to failure has a clean story. If the last rep is a grind, the set must have worked. Progressive overload has a quieter one. The muscle grows when the work gets a little harder over time, and you can only add to a set you can still repeat.",
  "The evidence sides with the quieter story. Sets taken close to failure grow muscle. Sets taken all the way there usually do not grow more, and they cost more than they earn.",
];

const glutes = VOLUME_TARGETS.Glutes;

/**
 * A section is a heading and blocks. A block is a paragraph (string), a
 * labelled list ({ lead, items }), or the comparison table ({ table: true }).
 * @typedef {string | { lead?: string, items: string[] } | { table: true }} Block
 * @type {{ id: string, heading: string, blocks: Block[] }[]}
 */
export const OVERLOAD_SECTIONS = [
  {
    id: "what-progressive-overload-is",
    heading: "What progressive overload is",
    blocks: [
      "Progressive overload is the practice of making the training stimulus a little greater as you adapt to it. More load on the bar. Another rep at the same load. A cleaner rep at the same numbers. The point is not a hero session. The point is that last month’s hard set becomes this month’s starting point.",
      "If the work never increases, the muscle has no reason to keep changing. That is the whole idea, and it is older and better supported than any argument about the last rep.",
      "A set can feel brutal and still leave you nowhere next Thursday. Another can finish with a little left, then quietly become heavier for months. The second one is overload. It is also the one you can feel working without having to empty it.",
    ],
  },
  {
    id: "what-training-to-failure-is",
    heading: "What training to failure is",
    blocks: [
      "Training to failure means you cannot complete another full repetition with honest form. In the language of effort, that is zero reps in reserve, or RIR 0. One clean rep left is RIR 1. Two or three left is the band most evidence-based programmes live in.",
      "Failure describes how a set ends. It is not a programme on its own. You can take every set to a missed last rep and still stall, if the load, the reps or the weekly dose never move. You can stop with two reps left and keep growing for years, as long as the work creeps forward.",
      "RIR is simply a way to say how close you came. You do not need a spreadsheet to use it. At the end of the set, ask how many more honest reps you had. If the answer is two, you were at RIR 2. If the answer is none, you were at failure.",
      "That leftover is not a wasted opportunity. It is what lets you come back and add.",
    ],
  },
  {
    id: "what-the-evidence-says",
    heading: "What the evidence actually says",
    blocks: [
      "Two systematic reviews ask the same question in slightly different ways: does taking sets to failure grow more muscle than stopping short?",
      "Taken together, they do not show that momentary failure is better for hypertrophy. Grgic, Schoenfeld and colleagues compared failure and non-failure training and found no meaningful difference for muscle size or for strength. Failure, they concluded, is not required for either, and it is not clearly harmful either. Refalo, Helms and colleagues reached the same conclusion for hypertrophy, and went a step further: getting closer and closer to failure does not reliably produce more growth. The relationship looks non-linear. Past a point, the extra effort buys fatigue, not muscle.",
      "There is a small caveat worth being honest about. In one subgroup of resistance-trained lifters, Grgic’s analysis found a slight hypertrophic edge for training to failure. It was small. It is not a reason to grind every set of a squat. It is a reason to let some isolation work get very close, once the heavy compounds are done.",
      "Hypertrophy itself is not fussy about the exact rep count. When sets are taken near enough to failure, muscle can grow across a wide loading range, from fairly heavy work around six repetitions through lighter sets into the 20s and 30s. Strength still favours heavier loads. The useful question for growth is not “how many reps” so much as “did the set actually challenge the muscle, and can I do it again soon?”",
    ],
  },
  {
    id: "stimulus-and-fatigue",
    heading: "Stimulus and fatigue are not the same thing",
    blocks: [
      "Every hard set gives you two things at once: the stimulus the muscle can adapt to, and the fatigue you have to recover from. The ratio between them is what coaches call the stimulus-to-fatigue ratio. It is a practitioner idea, not a laboratory measurement, but it is the right way to think about failure.",
      "A set of leg extensions taken to a difficult last rep mostly tires the quads. A set of barbell back squats taken to failure tires the quads too, and also your midsection, your mid-back, your hips, and your appetite for the rest of the week. Same muscle getting the stimulus. A very different bill.",
      "That is why failure is a tool you spend carefully. On a machine or a single-joint movement, the fatigue stays local and the stimulus is honest. On a squat, a hinge or a heavy press, stopping with a rep or two in reserve usually keeps the stimulus and throws away a lot of the cost.",
      "The same logic applies to barbell hip thrusts for glutes, or a heavy row for the upper back: the movement can be taken seriously without being taken to a missed last rep. Save the true last rep for work that does not ask the whole body to underwrite it.",
    ],
  },
  {
    id: "side-by-side",
    heading: "Side by side",
    blocks: [
      { table: true },
      "Neither column is a moral position. One is the default. The other is a tool.",
    ],
  },
  {
    id: "when-failure-makes-sense",
    heading: "When a set to failure makes sense",
    blocks: [
      "Failure is not the enemy. Emptying every set is.",
      {
        lead: "Use it when:",
        items: [
          "It is the last set of an isolation, and the compounds are already done. A final set of lateral raises, curls or leg extensions can go to a true last rep without wrecking the week.",
          "You need a reality check. If “two reps in reserve” has started to feel comfortable for months, one honest set to failure tells you whether your ratings have drifted.",
          "The movement is stable and local. Machines and single-joint work keep the cost in one place.",
          "You are well inside the week’s volume, not already pressing against the ceiling.",
        ],
      },
      {
        lead: "Hold back when:",
        items: [
          "The lift is a heavy compound, especially early in the session.",
          "The bar has to move fast. Power work should stay sharp, not ground out.",
          "You already missed repetitions this session, or the week has already worn you down.",
          "That muscle is already at or past its maximum recoverable volume. Another set to failure at that point is mostly a recovery problem.",
        ],
      },
      "If a set was meant to stop at RIR 2 and you accidentally reach failure, you have not wasted it. Log it honestly, leave the load where it is, and make the next session one you can complete with a little left.",
    ],
  },
  {
    id: "weekly-volume",
    heading: "How this sits with weekly volume",
    blocks: [
      "Effort and volume are not two separate debates. A hard set only counts if you can recover from the week’s total.",
      "Heatwayve judges that total in weighted sets per muscle, against three landmarks: the least we plan for steady growth (MEV), the productive window (MAV), and the ceiling past which sets cost more than they earn (MRV). Those numbers, and how a set is split across the muscles that actually did the work, live on the [volume landmarks](/volume-landmarks) page.",
      "Two practical consequences follow.",
      `First, most people who stall are under their minimum effective volume on something, or they are training hard in a way they cannot repeat. Going to failure on a muscle that only received a handful of hard sets this week will not fix the shortfall. Glutes, for example, are planned at ${inWords(glutes.mev)} or more weighted sets a week, and most growth happens in the window up toward ${inWords(glutes.mav)}. Side delts are easy to under-count behind a week of pressing, which is why direct work like lateral raises exists.`,
      "Second, a week of sets taken one to three reps from failure, inside that productive window, almost always beats a week of fewer, ground-out sets that leave you too sore or too tired to train the muscle again. Failure used late, on the right movements, can polish a week that is already in range. It cannot replace the range.",
      "For growth, the week’s total is the dose, and how you spread it makes little difference. Spreading it over two or more sessions helps strength, and keeps any one session from having to carry the week.",
    ],
  },
  {
    id: "how-heatwayve-uses-this",
    heading: "How Heatwayve uses this",
    blocks: [
      "Heatwayve is built around the first column of that table. Train with purpose. Feel it work. You should feel the set land. You should not have to empty it to earn the next step.",
      {
        lead: "In practice:",
        items: [
          "Most work is prescribed so the top set lands around two reps in reserve. That is close enough to be effective, and far enough to let you add.",
          "The load goes up when you hit the prescribed repetitions with enough left in reserve. If you hit the target but the last repetitions were a grind, or you went to failure, the weight holds.",
          "After a session that went to failure, the weight holds, and it only goes up again once you finish with the usual two reps in reserve. Failure is logged, not rewarded.",
          "If the load stalls, the repetitions can climb a little, still inside the effective band, to break the stall. Then the load moves.",
          "Power movements are held to a higher standard: the bar has to move well, so the weight goes up only with three reps in reserve, and the reps never climb.",
          "Bodyweight work progresses by repetitions, or by taking assistance away, on the same effort logic.",
        ],
      },
      "Every logged set is then counted toward the week’s total for each muscle, using the same contribution table you can read in the [exercise library](/library). The arithmetic is the same one behind [how much is enough](/volume-landmarks).",
      "All of this needs lifts you come back to, which is [why Heatwayve keeps one programme](/why-one-programme) and tunes it, rather than offering fifty.",
    ],
  },
];

/** The comparison table: two approaches, five rows. */
export const OVERLOAD_TABLE = {
  columns: ["Progressive overload, 1-3 RIR", "Training to failure, 0 RIR"],
  rows: [
    ["What it is", "The work gets a little harder over time, while you still complete the set with something left", "You cannot complete another full repetition with honest form"],
    ["What it does well", "Lets you add load or reps week after week, and accumulate enough hard sets to grow", "Makes sure a set was truly difficult. Useful as a check, or on the last set of an isolation"],
    ["What it costs", "Less systemic fatigue, provided the set still landed", "More fatigue, slower recovery, a higher chance the next session cannot progress"],
    ["Best used on", "Compounds and most of the week’s work, especially squats, hinges and presses", "Last sets of isolations, or an occasional check that your effort ratings are honest"],
    ["Risk if overused", "Stopping so far from failure that the set never really challenged the muscle", "Junk fatigue: hard sessions that do not leave you able to add"],
  ],
};

export const OVERLOAD_FAQS = [
  {
    q: "Do I need to train to failure to build muscle?",
    a: "No. Sets taken close to failure grow muscle. Taking them all the way to a missed last repetition is not required, and on most lifts it is not better. Leave one to three reps in reserve on the work that drives the week, and save true failure for the last set of an isolation when you want it.",
  },
  {
    q: "How close to failure should I train?",
    a: "For most sets, stop with about one to three reps in reserve. That is the band where the stimulus is real and the fatigue stays usable. If you could have done five more repetitions, the set probably did not land. If you could not have done another clean one, you were at failure.",
  },
  {
    q: "What is progressive overload, in practice?",
    a: "It is a plan for the next session, not a feeling in this one. If you hit all the prescribed repetitions with a little left, the load or the repetitions should rise next time. If you only just made it, or you went to failure, you hold and try again. If you clearly missed repetitions, the load comes down a little. The muscle grows because the work crept forward, not because Thursday’s set was theatrical.",
  },
  {
    q: "When should I take a set to failure?",
    a: "On the last set of a stable, single-joint movement, or as an occasional check that your effort ratings are still honest. Not on the first heavy squat of the day, and not when the week’s volume is already at the ceiling.",
  },
  {
    q: "Does going to failure burn more fat or “finish” the muscle?",
    a: "No. Failure is an effort condition, not a fat-loss method, and it does not add a special finishing quality that close, hard sets lack. What it does add is fatigue. If that fatigue costs you the next session, the week got worse.",
  },
  {
    q: "How does this fit with weekly sets per muscle?",
    a: "Judge the week, not the set. Get enough hard sets into the productive window for each muscle, in whatever spread suits your week, and let most of those sets stop just short of failure. The exact landmarks, including MEV, MAV and MRV for each muscle, are on the volume landmarks page.",
  },
];

// Sources already cited on /volume-landmarks reuse that citation; the notes
// say what each one supports on this page.
export const OVERLOAD_SOURCES = [
  {
    cite: "Grgic J, Schoenfeld BJ, Orazem J, Sabol F. Effects of resistance training performed to repetition failure or non-failure on muscular strength and hypertrophy: a systematic review and meta-analysis. J Sport Health Sci. 2022;11(2):202-211.",
    url: "https://doi.org/10.1016/j.jshs.2021.01.007",
    note: "Training to failure is not required for gains in strength or muscle size, and it is not clearly detrimental either. Overall differences between failure and non-failure were not meaningful. A small hypertrophic edge for failure appeared only in a trained-lifter subgroup, which is why this page treats failure as a tool for some isolation work, not a default.",
  },
  {
    cite: "Refalo MC, Helms ER, Trexler ET, Hamilton DL, Fyfe JJ. Influence of resistance training proximity-to-failure on skeletal muscle hypertrophy: a systematic review with meta-analysis. Sports Med. 2023;53(3):649-665.",
    url: "https://doi.org/10.1007/s40279-022-01784-y",
    note: "No evidence that momentary muscular failure is superior to non-failure training for hypertrophy. Closer proximities to failure do not always produce more growth, which is the basis for describing the relationship as non-linear.",
  },
  {
    cite: "Schoenfeld BJ, Grgic J, Ogborn D, Krieger JW. Strength and hypertrophy adaptations between low- vs. high-load resistance training: a systematic review and meta-analysis. J Strength Cond Res. 2017;31(12):3508-3523.",
    url: "https://doi.org/10.1519/JSC.0000000000002200",
    note: "When sets are taken near failure, hypertrophy is similar across a wide loading range. Maximal strength still favours heavier loads. This is the support for treating a choice inside a broad effective rep band as a preference, not an error.",
  },
  {
    cite: VOLUME_SOURCES.schoenfeld2017.cite,
    url: VOLUME_SOURCES.schoenfeld2017.url,
    note: "Establishes the graded relationship between weekly sets and hypertrophy, which is why this page treats effort and weekly volume as one problem, not two. The per-muscle numbers themselves are on the volume landmarks page.",
  },
  {
    cite: VOLUME_SOURCES.schoenfeld2016freq.cite,
    url: VOLUME_SOURCES.schoenfeld2016freq.url,
    note: VOLUME_SOURCES.schoenfeld2016freq.note,
  },
  {
    cite: VOLUME_SOURCES.acsm2026.cite,
    url: VOLUME_SOURCES.acsm2026.url,
    note: VOLUME_SOURCES.acsm2026.note,
  },
  {
    cite: VOLUME_SOURCES.israetel.cite,
    url: VOLUME_SOURCES.israetel.url,
    note: "The MEV, MAV and MRV vocabulary, the per-muscle starting landmarks, and the stimulus-to-fatigue framing. Practitioner-derived, not a controlled trial. Treated here as a well-reasoned starting point, not a measurement.",
  },
];

export const OVERLOAD_CLOSING =
  "Heatwayve progresses your lifts from the effort you actually logged, and keeps the week’s volume honest, so the work can keep landing.";

/**
 * Splits "[text](/path)" markers into text and link parts.
 * @param {string} s
 * @returns {({ text: string } | { text: string, href: string })[]}
 */
export function linkParts(s) {
  const out = [];
  const re = /\[([^\]]+)\]\((\/[^)]*)\)/g;
  let last = 0;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    if (m.index > last) out.push({ text: s.slice(last, m.index) });
    out.push({ text: m[1], href: m[2] });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ text: s.slice(last) });
  return out;
}

/** The page as plain text with markdown links, for /llms-full.txt. */
export function overloadMarkdown(origin) {
  const abs = (s) => s.replace(/\]\((\/[^)]*)\)/g, (_, p) => `](${origin}${p})`);
  const lines = [`# ${OVERLOAD_H1}`, "", ...OVERLOAD_INTRO.flatMap((p) => [p, ""])];
  for (const sec of OVERLOAD_SECTIONS) {
    lines.push(`### ${sec.heading}`, "");
    for (const b of sec.blocks) {
      if (typeof b === "string") lines.push(abs(b), "");
      else if ("table" in b) {
        lines.push(`| | ${OVERLOAD_TABLE.columns.join(" | ")} |`, "|---|---|---|");
        for (const r of OVERLOAD_TABLE.rows) lines.push(`| ${r.join(" | ")} |`);
        lines.push("");
      } else {
        if (b.lead) lines.push(b.lead, "");
        for (const i of b.items) lines.push(`- ${abs(i)}`);
        lines.push("");
      }
    }
  }
  lines.push("### Questions", "");
  for (const f of OVERLOAD_FAQS) lines.push(`#### ${f.q}`, "", f.a, "");
  lines.push("### Where this comes from", "");
  for (const s of OVERLOAD_SOURCES) {
    lines.push(`- ${s.cite}${s.url ? ` (${s.url})` : ""}`, `  ${s.note}`);
  }
  lines.push("", OVERLOAD_CLOSING, "");
  return lines;
}
