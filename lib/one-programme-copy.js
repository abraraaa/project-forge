// @ts-check
// lib/one-programme-copy.js
// The words of /why-one-programme, once. The page renders them and
// /llms-full.txt prints them, so the two cannot disagree. Links are written
// [text](/path) and emphasis **text**; the page turns them into elements,
// llms-full keeps them as markdown. The "Steady doesn't mean rigid" list
// describes the engine (lib/progression.js, lib/programme-resolve.js, the
// readiness picker in components/SessionScreen.jsx) and must change with it.

// First commit of app/why-one-programme/page.jsx. Fixed.
export const ONE_PROGRAMME_PUBLISHED = "2026-12-07";

export const ONE_PROGRAMME_TITLE = "Why one programme beats fifty: the few variables that build strength and muscle";
export const ONE_PROGRAMME_DESCRIPTION =
  "Muscle and strength come from a few variables done well: hard weekly sets, effort close to failure, and steady progression. Why Heatwayve keeps one programme and tunes it to you.";
export const ONE_PROGRAMME_SOCIAL_TITLE = "Why Heatwayve doesn’t sell you 50 programmes";
export const ONE_PROGRAMME_SOCIAL_DESCRIPTION =
  "You don’t need more choice. You need the same lifts long enough to watch them climb.";

export const ONE_PROGRAMME_EYEBROW = "How Heatwayve programmes";
export const ONE_PROGRAMME_AUTHOR = "Maya D.";
export const ONE_PROGRAMME_H1 = "You don’t need fifty programmes. You need one that moves.";

export const ONE_PROGRAMME_INTRO = [
  "New programmes feel good. A new split, new lifts, a new plan for the first Monday of the month. Then, three weeks in, the next one shows up.",
  "We could have built a library of fifty. We built one, and made it adjust to you.",
  "That’s not a shortcut. Muscle and strength come from a handful of variables done well, not from variety. So we keep the setup steady and tune those variables to you.",
];

/**
 * A section is a heading and blocks. A block is a paragraph (string) or a
 * list ({ items }).
 * @typedef {string | { items: string[] }} Block
 * @type {{ id: string, heading: string, blocks: Block[] }[]}
 */
export const ONE_PROGRAMME_SECTIONS = [
  {
    id: "the-variables-that-matter",
    heading: "The variables that matter",
    blocks: [
      "In April 2026 the American College of Sports Medicine published its updated position stand on resistance training. It pulled together 137 systematic reviews, covering more than 30,000 people. It found that few training variables changed the main results. That’s the useful part. A lot of what lifters argue about didn’t show up as a consistent difference.",
      "For muscle size, the variables that did matter were higher weekly volume and eccentric overload. For strength, they were heavier loads, a full range of motion, two to three sets, putting the lift early in the session, and training at least twice a week.",
      "Things that didn’t consistently change results included training to failure, the type of equipment, exercise complexity, set structure, time under tension and periodisation. Varying your exercise selection didn’t make it onto either list. There wasn’t enough evidence to call it either way.",
      "The authors’ headline advice is simple: train with high effort, at least twice a week, and hit all the major muscle groups.",
      "Put that together and you get three variables for most people:",
      {
        items: [
          "**How many hard sets each muscle gets in a week.**",
          "**How close to failure those sets go.**",
          "**Whether the load or the reps keep creeping up.**",
        ],
      },
      "Novelty isn’t on the list.",
    ],
  },
  {
    id: "volume-is-a-range",
    heading: "Volume is a range, not a magic number",
    blocks: [
      "There’s no single perfect set count. There’s a range where most of the growth lives.",
      "The ACSM review found that hypertrophy was enhanced by 10 or more sets per muscle group per week. It also cites a 2025 meta-regression showing diminishing returns beyond about 18 to 20 weekly sets for hypertrophy. That meta-regression, by Pelland and colleagues, found that more volume kept adding size, but each extra set added less. For strength, the returns faded much sooner.",
      "So for most people, roughly 10 to 20 hard sets per muscle per week is a sensible place to be. Fewer still works. It just builds more slowly. Past the top of the range, each extra set adds less, and it still has to be recovered from.",
      // MEV wording follows VOLUME_TERMS (lib/site.js): the least we plan for
      // steady growth, not the least that grows. Less still counts.
      "Heatwayve counts that week for you, muscle by muscle. A set is credited to every muscle that did the work, not just the one in the exercise name. Pelland’s team found that counting indirect work as a fraction of a set predicted results best. Each muscle’s total is then held against its own landmarks: the least we plan for steady growth, the productive window, and the ceiling. Some muscles, like glutes, have lower starting landmarks than others. The numbers are on the [volume landmarks](/volume-landmarks) page.",
    ],
  },
  {
    id: "effort-beats-choreography",
    heading: "Effort beats choreography",
    blocks: [
      "A set only works if it’s hard enough. Pretty sequencing doesn’t save an easy set.",
      "The ACSM authors say sufficient effort can come from taking sets near failure, or from aiming for two to three reps in reserve. They also say there isn’t yet enough evidence to set exact targets. Going all the way to failure doesn’t add strength, size or power, so it isn’t necessary.",
      "Two reviews back that up. Grgic and colleagues found no meaningful difference between failure and non-failure training for strength or size. Refalo and colleagues found no evidence that going to failure grows more muscle than stopping just short.",
      "Distance still matters, though. A 2024 analysis by Robinson and colleagues found that muscle size improved as sets ended closer to failure, while strength gains were similar across a wide range. So don’t stop miles short. Stop with a rep or a few in the tank, and make them honest.",
      "That’s why Heatwayve asks one question after every set: how hard was that? You slide it on an effort scale (RPE), and it shows you the reps you had left. Your next session is set from that answer. If you want the long version, it’s in [progressive overload vs training to failure](/progressive-overload).",
    ],
  },
  {
    id: "consistency-compounds",
    heading: "Consistency compounds",
    blocks: [
      "You can only see progress on lifts you repeat.",
      "Progressive overload means asking a little more of the muscle as it adapts. The ACSM authors describe raising the stimulus in some way as likely needed for anyone who wants to keep progressing over the longer term. That could mean load, volume, frequency or exercise selection, even if only slightly. Rep progression counts too. In a trial of trained lifters by Plotkin and colleagues, adding reps at a fixed load and adding load at fixed reps both worked over eight weeks.",
      "All of that needs a lift you come back to. Change the plan every few weeks and you reset the scoreboard. Your squat never builds a line long enough to read.",
      "Variation isn’t bad. A systematic review by Kassiano and colleagues found that some systematic variation can help with regional growth and strength. But excessive, random rotation may hold gains back. The studies it pooled were small and all in young men, so take it as a direction, not a law.",
      "So Heatwayve splits the difference. Your main lifts stay put, so you can watch them climb. Accessories rotate through vetted alternatives for coverage and interest, without you having to plan it.",
    ],
  },
  {
    id: "one-recipe",
    heading: "Strength, size and looking good mostly share one recipe",
    blocks: [
      "You don’t need a strength programme, a size programme and a “toned” programme. For most goals it’s the same recipe. The emphasis shifts.",
      {
        items: [
          "**For strength,** heavier loads matter. The ACSM review found strength was enhanced by loads at or above 80% of your one-rep max. Schoenfeld and colleagues found that maximal strength favoured heavy loads.",
          "**For size,** the load range is wide. The same Schoenfeld review found similar growth from light and heavy loads when sets were taken to failure. The ACSM review found no effect on hypertrophy across loads from 30% to 100% of one-rep max. What matters more is enough hard weekly sets.",
          "**For looking good,** in the gym sense, you mostly mean more muscle in the places you care about. That’s the size recipe.",
        ],
      },
      "Same lifts. Same effort logic. Heavier and fewer reps when strength is the priority, more weekly sets when size is.",
    ],
  },
  {
    id: "steady-not-rigid",
    heading: "Steady doesn’t mean rigid",
    blocks: [
      "One programme isn’t a cage. Here’s what moves inside it:",
      {
        items: [
          "**Loads progress.** The next load or rep target comes from the effort you logged. Hit your reps with something left and it goes up. Grind or fail and it holds.",
          "**Reps climb when the load stalls.** A stalled lift earns a rep first, then weight.",
          "**Lifts can be swapped.** Main lifts can be swapped for approved equivalents, and the default three-day week can be edited.",
          "**Sets can be skipped.** A bad day is a bad day. Skip the set and log what you did. What you actually did is recorded, and the prescription stays separate.",
          "**Cooked days adapt.** Before a session, you tell it how you feel. Pick “cooked” and the session stays the same with lighter weights. Nothing from that day moves your numbers.",
          "**Volume flexes.** When fatigue signals stack up, Heatwayve can offer a lighter deload stretch with fewer sets.",
        ],
      },
      "The setup stays steady, so the signal stays clean. The numbers keep moving because you do.",
    ],
  },
  {
    id: "what-we-are-not",
    heading: "What we’re deliberately not",
    blocks: [
      "We’re not a catalogue.",
      "A catalogue asks you to choose. Every choice is a chance to second-guess, restart, and start again from zero. Fewer choices mean more training.",
      "The ACSM authors put adherence at the centre: it plays a critical role in any resistance training programme. They also say that individualising a programme to get people training matters more than conforming to set prescription criteria. That’s the bet we’ve made. One programme, yours, tuned as you go.",
      "Train with purpose. Feel it work.",
    ],
  },
];

export const ONE_PROGRAMME_FAQ_HEADING = "Frequently asked questions";

export const ONE_PROGRAMME_FAQS = [
  {
    q: "Do I need to change my programme to keep progressing?",
    a: "For most people, no. What drives progress is asking a little more over time, through load, reps or sets, on lifts you repeat. Changing the whole plan every few weeks makes that harder to see and harder to do.",
  },
  {
    q: "How many sets per muscle per week should I do?",
    a: "A range, not a number. For most people, roughly 10 to 20 hard sets per muscle per week is a sensible window. Fewer still builds muscle, just more slowly, and past about 20 each extra set adds less. Heatwayve holds each muscle against its own landmarks on the [volume landmarks](/volume-landmarks) page.",
  },
  {
    q: "Do I need to train to failure?",
    a: "No. Sets that end close to failure do the work. The 2026 ACSM position stand found that going all the way there doesn’t add strength, size or power. Leave a rep or a few in reserve, and keep them honest.",
  },
  {
    q: "Is the same programme good for strength and for size?",
    a: "Mostly, yes. The lifts and the effort logic are the same. Strength leans on heavier loads. Size leans on enough weekly hard sets across a wide range of loads.",
  },
  {
    q: "Won’t I get bored doing the same lifts?",
    a: "Maybe a little. That’s why accessories rotate and main lifts can be swapped for approved equivalents. What stays steady is the part you want to measure.",
  },
  {
    q: "What if I’m wrecked on the day?",
    a: "Tell the app you’re cooked. You get the same session with lighter weights, and nothing from that day changes your next prescription. You can also skip a set and log what you actually did.",
  },
];

/** @type {{ cite: string, url: string, also?: { label: string, url: string }, note: string }[]} */
export const ONE_PROGRAMME_SOURCES = [
  {
    cite: "Currier BS, D'Souza AC, Fiatarone Singh MA, Lowisz CV, Rawson ES, Schoenfeld BJ, Smith-Ryan AE, Steen JP, Thomas GA, Triplett NT, Washington TA, Werner TJ, Phillips SM. American College of Sports Medicine Position Stand. Resistance training prescription for muscle function, hypertrophy, and physical performance in healthy adults: an overview of reviews. Med Sci Sports Exerc. 2026;58(4):851-872.",
    url: "https://doi.org/10.1249/MSS.0000000000003897",
    also: { label: "journal site", url: "https://journals.lww.com/acsm-msse/fulltext/2026/04000/american_college_of_sports_medicine_position.21.aspx" },
    note: "An overview of 137 systematic reviews (more than 30,000 participants). It found that few prescription variables affected the main adaptations. Hypertrophy was enhanced by 10 or more sets per muscle group per week. Strength was enhanced by loads at or above 80% of one-rep max, full range of motion, two to three sets, lifting early in the session, and two or more sessions a week. Training to failure, equipment type, set structure, time under tension and periodisation did not consistently change outcomes. There wasn’t enough data to judge varied exercise selection. Sufficient effort can come from near-failure sets or a target of two to three reps in reserve. Adherence is described as critical. Read in full.",
  },
  {
    cite: "Pelland JC, Remmert JF, Robinson ZP, Hinson SR, Zourdos MC. The resistance training dose response: meta-regressions exploring the effects of weekly volume and frequency on muscle hypertrophy and strength gains. Sports Med. 2026;56(2):481-505.",
    url: "https://doi.org/10.1007/s40279-025-02344-w",
    note: "Muscle size and strength both increased as weekly volume rose, with diminishing returns. Those returns were much more pronounced for strength. Counting indirect sets as fractions gave the best predictions. The ACSM stand cites this paper for diminishing hypertrophy returns beyond about 18 to 20 weekly sets.",
  },
  {
    cite: "Robinson ZP, Pelland JC, Remmert JF, Refalo MC, Jukic I, Steele J, Zourdos MC. Exploring the dose-response relationship between estimated resistance training proximity to failure, strength gain, and muscle hypertrophy: a series of meta-regressions. Sports Med. 2024;54(9):2209-2231.",
    url: "https://doi.org/10.1007/s40279-024-02069-2",
    note: "Muscle size improved as sets ended closer to failure. Strength gains were similar across a wide range of reps in reserve. The authors call the analysis exploratory.",
  },
  {
    cite: "Refalo MC, Helms ER, Trexler ET, Hamilton DL, Fyfe JJ. Influence of resistance training proximity-to-failure on skeletal muscle hypertrophy: a systematic review with meta-analysis. Sports Med. 2023;53(3):649-665.",
    url: "https://doi.org/10.1007/s40279-022-01784-y",
    note: "There was no evidence that training to momentary failure grows more muscle than stopping short of it.",
  },
  {
    cite: "Grgic J, Schoenfeld BJ, Orazem J, Sabol F. Effects of resistance training performed to repetition failure or non-failure on muscular strength and hypertrophy: a systematic review and meta-analysis. J Sport Health Sci. 2022;11(2):202-211.",
    url: "https://doi.org/10.1016/j.jshs.2021.01.007",
    note: "Training to failure was not required for gains in strength or size, and was not clearly harmful.",
  },
  {
    cite: "Schoenfeld BJ, Grgic J, Ogborn D, Krieger JW. Strength and hypertrophy adaptations between low- vs. high-load resistance training: a systematic review and meta-analysis. J Strength Cond Res. 2017;31(12):3508-3523.",
    url: "https://doi.org/10.1519/JSC.0000000000002200",
    note: "Maximal strength favoured heavy loads. Muscle growth was similar across a spectrum of loads, with all sets taken to failure.",
  },
  {
    cite: "Plotkin D, Coleman M, Van Every D, Maldonado J, Oberlin D, Israetel M, Feather J, Alto A, Vigotsky AD, Schoenfeld BJ. Progressive overload without progressing load? The effects of load or repetition progression on muscular adaptations. PeerJ. 2022;10:e14142.",
    url: "https://doi.org/10.7717/peerj.14142",
    note: "In 43 trained lifters over eight weeks, progressing reps and progressing load both worked, with no meaningful difference between them.",
  },
  {
    cite: "Kassiano W, Nunes JP, Costa B, Ribeiro AS, Schoenfeld BJ, Cyrino ES. Does varying resistance exercises promote superior muscle hypertrophy and strength gains? A systematic review. J Strength Cond Res. 2022;36(6):1753-1762.",
    url: "https://doi.org/10.1519/JSC.0000000000004258",
    note: "Some systematic exercise variation may help regional growth and strength, but excessive, random rotation may hold gains back. Eight studies, 241 participants, all young men.",
  },
];

export const ONE_PROGRAMME_PROVENANCE =
  "Heatwayve’s programme, effort logging, progression rules, swaps, readiness check and volume landmarks are taken from the live app and its public pages, including [volume landmarks](/volume-landmarks) and [progressive overload versus training to failure](/progressive-overload).";

export const ONE_PROGRAMME_CLOSING =
  "Heatwayve keeps one programme steady and moves the numbers from the effort you actually logged.";

/**
 * Splits "[text](/path)" and "**text**" into parts.
 * @param {string} s
 * @returns {({ text: string } | { text: string, href: string } | { text: string, strong: true })[]}
 */
export function richParts(s) {
  /** @type {({ text: string } | { text: string, href: string } | { text: string, strong: true })[]} */
  const out = [];
  const re = /\[([^\]]+)\]\((\/[^)]*)\)|\*\*([^*]+)\*\*/g;
  let last = 0;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    if (m.index > last) out.push({ text: s.slice(last, m.index) });
    out.push(m[1] !== undefined ? { text: m[1], href: m[2] } : { text: m[3], strong: true });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ text: s.slice(last) });
  return out;
}

/** Plain text: links keep their words, emphasis drops its marks. For JSON-LD. */
export function plainText(s) {
  return richParts(s).map((p) => p.text).join("");
}

/** The page as plain text with markdown links, for /llms-full.txt. */
export function oneProgrammeMarkdown(origin) {
  const abs = (s) => s.replace(/\]\((\/[^)]*)\)/g, (_, p) => `](${origin}${p})`);
  const lines = [`# ${ONE_PROGRAMME_H1}`, "", `${ONE_PROGRAMME_EYEBROW} · ${ONE_PROGRAMME_AUTHOR}`, "", ...ONE_PROGRAMME_INTRO.flatMap((p) => [p, ""])];
  for (const sec of ONE_PROGRAMME_SECTIONS) {
    lines.push(`### ${sec.heading}`, "");
    for (const b of sec.blocks) {
      if (typeof b === "string") lines.push(abs(b), "");
      else {
        for (const i of b.items) lines.push(`- ${abs(i)}`);
        lines.push("");
      }
    }
  }
  lines.push(`### ${ONE_PROGRAMME_FAQ_HEADING}`, "");
  for (const f of ONE_PROGRAMME_FAQS) lines.push(`#### ${f.q}`, "", abs(f.a), "");
  lines.push("### Where this comes from", "");
  for (const s of ONE_PROGRAMME_SOURCES) {
    lines.push(`- ${s.cite} (${s.url})`, `  ${s.note}`);
  }
  lines.push("", abs(ONE_PROGRAMME_PROVENANCE), "", ONE_PROGRAMME_CLOSING, "");
  return lines;
}
