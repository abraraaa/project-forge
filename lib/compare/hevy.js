// @ts-check
// lib/compare/hevy.js
// Heatwayve vs Hevy. Competitor facts are as checked on the date in
// `checked`; change them only against the sources listed, and move the date.

/** @type {import("./index.js").Comparison} */
export const HEVY = {
  slug: "hevy",
  competitor: "Hevy",
  published: "2026-12-01",
  checked: "2026-12-01",
  checkedFrom: "Hevy’s help centre and the UK and US App Stores",
  title: "Heatwayve vs Hevy: programming and volume landmarks, without a Pro gate",
  description: "Hevy is a polished free-and-Pro gym logger with a social feed, web and watch apps, and Hevy Trainer on Pro. Heatwayve is a free programme that progresses from effort and audits weekly sets per muscle.",
  socialTitle: "Heatwayve vs Hevy",
  socialDescription: "Hevy is a social workout log, with guided programming behind Pro. Heatwayve is a free programme that holds weekly volume against published landmarks.",
  eyebrow: "Heatwayve vs Hevy",
  h1: "A social log, or a programme that audits the week",
  intro: [
    "Hevy is one of the most complete workout logs you can use for free. It is polished, it runs on phones, the web and watches, and it has a feed of other lifters if that is how you like to train. The deeper tools, including a guided programme called Hevy Trainer, sit behind Hevy Pro.",
    "Heatwayve does not try to be that log. It is a free programme: it tells you what to do, moves the load from how hard the work felt, and then counts the week per muscle against published volume landmarks. No Pro gate, and also no social layer, no watch app, and no native store listing.",
  ],
  table: {
    rows: [
      ["What it is", "A free strength programme that progresses from effort and audits weekly sets per muscle", "A free-and-Pro workout log with a social feed, and an optional guided programme on Pro"],
      ["Price", "Free. No subscription.", "Free to use, with limits. Hevy Pro, on the US App Store, is listed at $2.99 a month, $23.99 a year, or $74.99 once. On the UK App Store: £2.99 a month, £23.49 a year, or £74.99 once. A second monthly price ($3.99 / £3.99) also appears on both listings."],
      ["Platform", "A progressive web app at heatwayve.app. No App Store or Play listing, no watch app.", "iPhone, iPad, Android, the web, Apple Watch and Wear OS."],
      ["Programme", "A default three-day A/B/C week you can edit, with accessory rotation and approved main-lift swaps.", "A library of premade routines you can follow or copy, plus custom routines you build yourself. Hevy Trainer, on Pro, builds a programme around your goal, equipment and preferences."],
      ["How it progresses", "The next load or rep target is prescribed from the effort you logged. Failure is not required.", "The log shows last session’s numbers, personal records and graphs. Progressive overload recommendations are part of Hevy Trainer, which is a Pro feature."],
      ["Volume", "Weekly weighted sets per muscle, held against published MEV, MAV and MRV figures, including each deltoid head on its own.", "Muscle-group graphs on the free plan. Set count per muscle group is a Pro feature. There is no published MEV, MAV or MRV audit."],
      ["Free limits", "The programme, the progression and the volume audit are all included.", "Up to four routines, seven custom exercises, and three months of history. No ads."],
      ["Social and extras", "No feed. You can share with a trainer you already work with, if you choose to.", "A feed, follows, comments, Strava sync, and Health app export on iPhone."],
    ],
  },
  sections: [
    {
      id: "what-hevy-does-well",
      heading: "What Hevy does well",
      blocks: [
        "It is a very good log, and the free plan is genuinely useful. You can record sets, reps, weight and RPE, mark warm-ups, drop sets, failure sets and supersets, and see last session’s numbers on the next card. There is a large exercise library with videos, a calendar, and a community if you want to follow other lifters or copy a friend’s routine. The app also runs on Apple Watch and Wear OS, and there is a web client, so you are not stuck on one device.",
        "The limits on the free plan are real, and they are clearly stated. Four routines, seven custom exercises, and three months of history. Hevy Pro lifts those caps, keeps all-time statistics, adds set count per muscle group, a warm-up calculator, and Hevy Trainer.",
        "Hevy Trainer is the part that starts to look like a programme rather than a log. It can build a plan from your experience, goal, equipment and preferences, then suggest weights and reps and report on how the block is going. That is a Pro feature. If guided programming is why you would open Hevy, you should budget for Pro.",
        "What the free log will not do is hold this week’s hard sets against a published landmark for each muscle, or prescribe the next load from effort as a default, unpaid behaviour.",
      ],
    },
    {
      id: "what-heatwayve-does-instead",
      heading: "What Heatwayve does instead",
      blocks: [
        "Heatwayve starts you on a three-day week and then earns the next load from the effort you logged, usually around two reps in reserve. The set should land, and you should still be able to add to it. That is the argument in [progressive overload versus training to failure](/progressive-overload). If you hit the target with enough left, the weight goes up. If you only just made it, or went to failure, the weight holds.",
        "Then the week is counted properly. Every set is split across the muscles that did the work, not filed under a single label, and held against three landmarks: the least we plan for steady growth, the productive window, and the ceiling. [Glutes](/anatomy/glutes), for example, are planned at four or more weighted sets a week, with most growth in the window up toward twelve. Those figures live on the [volume landmarks](/volume-landmarks) page, and they are the same numbers the app audits against. You can read the split for any movement in the [exercise library](/library).",
        "It is all included. There is no Pro plan to unlock history, muscle-set counts or the prescription. It runs in the browser, including on a phone saved to the home screen. There is no native store app, no watch app, no social feed, and no Strava or Health sync. The [privacy notice](/privacy) is the other half of that choice: a name, never an email or phone number, and the training can stay on the device unless you add a passkey to sync it.",
      ],
    },
    {
      id: "choose",
      heading: "Which to choose",
      blocks: [
        {
          lead: "Choose Hevy if",
          items: [
            "You want a polished workout log first, with last session’s numbers, graphs and a calendar, and you are happy to bring or copy the programme yourself.",
            "You want a social feed, or you like following friends and other athletes and copying their routines.",
            "You want Apple Watch or Wear OS logging, or a native app from the App Store or Google Play, or Hevy’s web client.",
            "Four routines and three months of history are enough, or you are happy to pay Pro for unlimited routines, all-time stats and Hevy Trainer.",
            "You want Strava or Apple Health connected to the same log.",
          ],
        },
        {
          lead: "Choose Heatwayve if",
          items: [
            "You want a programme, not only a log: what to do today, and what the load should be next time, prescribed from effort.",
            "You want weekly sets counted per muscle and judged against published MEV, MAV and MRV figures, without paying to see the set counts.",
            "You want that for free, in the browser, without an email account.",
            "You do not need a social feed, a watch app, or a native store listing.",
            "A focused three-day week, with rotation and approved swaps, is enough structure.",
          ],
        },
        "The two are not enemies. Hevy is an excellent place to keep a log and a social habit. Heatwayve is for the week itself: the work, the effort, and whether each muscle actually got enough. If you only want one, decide whether you need a community and a watch, or a programme that audits the landmarks.",
      ],
    },
  ],
  faqs: [
    {
      q: "Is Heatwayve a free Hevy alternative?",
      a: "It depends what you use Hevy for. If you want a social workout log, watch apps and a feed, no. If you wanted guided programming and a per-muscle set count, Heatwayve does both of those without a Pro subscription, in a different way: a fixed-but-editable programme, effort-based progression, and published volume landmarks rather than Hevy Trainer.",
    },
    {
      q: "How much does Hevy Pro cost?",
      a: "On 1 December 2026, the US App Store listed Hevy Pro at $2.99 a month, $23.99 a year, or $74.99 as a lifetime purchase. The UK App Store listed £2.99 a month, £23.49 a year, or £74.99 lifetime. Both listings also show a second monthly price of $3.99 or £3.99. Check the price the app or hevy.com/pricing shows you before you pay.",
    },
    {
      q: "What does the free version of Hevy include?",
      a: "Workout logging with no ads, last session’s numbers, muscle-group graphs, the social features, and watch support. Hevy’s own 2026 features guide limits the free plan to four routines, seven custom exercises, and three months of history. Set count per muscle group, all-time statistics, the warm-up calculator and Hevy Trainer are Pro.",
    },
    {
      q: "Does Heatwayve have a social feed or a watch app?",
      a: "No. It is a progressive web app. There is no feed, no Apple Watch or Wear OS app, and no App Store or Play listing. You can optionally share your training with a trainer you already work with.",
    },
    {
      q: "Does Heatwayve cost anything?",
      a: "No. There is no subscription and no paid tier to unlock the programme, the progression or the volume audit.",
    },
  ],
  sources: [
    {
      name: "Hevy help centre: 2026 features guide and Hevy Pro",
      url: "https://help.hevyapp.com",
      note: "Free and Pro limits, Hevy Trainer and the platform list. Checked 1 December 2026.",
    },
    {
      name: "Hevy, UK App Store",
      url: "https://apps.apple.com/gb/app/hevy-workout-tracker-gym-log/id1458862350",
      note: "UK prices. Checked 1 December 2026.",
    },
    {
      name: "Hevy, US App Store",
      url: "https://apps.apple.com/us/app/hevy-workout-tracker-gym-log/id1458862350",
      note: "US prices, Strava sync and Apple Health export. Checked 1 December 2026. Hevy also sells plans at hevy.com/pricing.",
    },
    {
      name: "Heatwayve’s own pages",
      url: null,
      note: "Heatwayve’s price, platform, programme, effort progression, landmarks and privacy stance are taken from the live app and its public pages, including [volume landmarks](/volume-landmarks), [progressive overload versus training to failure](/progressive-overload) and [privacy](/privacy).",
    },
  ],
  closing: "Heatwayve is free, progresses from the effort you actually logged, and keeps the week’s volume honest.",
};
