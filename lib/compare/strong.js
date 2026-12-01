// @ts-check
// lib/compare/strong.js
// Heatwayve vs Strong. Competitor facts are as checked on the date in
// `checked`; change them only against the sources listed, and move the date.

/** @type {import("./index.js").Comparison} */
export const STRONG = {
  slug: "strong",
  competitor: "Strong",
  published: "2026-12-01",
  checked: "2026-12-01",
  checkedFrom: "Strong’s help centre and the UK and US App Stores",
  title: "Heatwayve vs Strong: a programme, not just a workout log",
  description: "Strong is a simple gym logger with a generous free tier and an excellent Apple Watch app. Heatwayve is a free programme that progresses from effort and audits weekly volume per muscle.",
  socialTitle: "Heatwayve vs Strong",
  socialDescription: "Strong is for logging the plan you already have. Heatwayve is the plan: effort-based progression and weekly sets held against published landmarks.",
  eyebrow: "Heatwayve vs Strong",
  h1: "A log, or a programme",
  intro: [
    "Strong has earned its reputation by staying out of the way. You bring a routine, you log the set, you leave. For a lot of lifters, especially on iPhone and Apple Watch, that is exactly what they want.",
    "Heatwayve is a different job. It starts with a programme, moves the load from how hard the work felt, and then counts the week per muscle against published volume landmarks. If you already have a plan and just need somewhere honest to put the numbers, Strong is still the more natural tool. If you wanted the plan as well, that is the gap Heatwayve is in.",
  ],
  table: {
    rows: [
      ["What it is", "A free strength programme that tells you what to do next, then audits the week", "A simple workout log for the routine you already have"],
      ["Price", "Free. No subscription.", "Free to log unlimited workouts, with a limit of three custom routines. Strong PRO, as quoted on the US listing, is $4.99 a month or $29.99 a year, with a Forever option at $99.99. On the UK listing the monthly price is £4.99, yearly options appear at £27.49 and £29.49, and Forever at £99.99. Other older or promotional prices also appear. Prices vary by region."],
      ["Platform", "A progressive web app at heatwayve.app. No App Store or Play listing, no Apple Watch app.", "iPhone, Android and a full Apple Watch app that can log a session with or without the phone."],
      ["Programme", "A default three-day A/B/C week you can edit, with accessory rotation and approved main-lift swaps.", "You bring the plan. Strong is often used for routines such as Starting Strength or StrongLifts 5x5, and it will log any routine you set up."],
      ["How it progresses", "The next load or rep target is prescribed from the effort you logged. Failure is not required.", "You decide when to add. The app shows personal records, estimated 1RM and volume graphs so you can see whether the work is moving."],
      ["Volume", "Weekly weighted sets per muscle, held against published MEV, MAV and MRV figures.", "Volume and 1RM charts per exercise. Not a per-muscle landmark audit."],
      ["Account", "A name, never an email or phone number. Training can live only on your device.", "Cloud sync is built in. The free log is never locked away if you do not buy PRO."],
      ["Extras", "Private progress photos in the Locker Room, if you want them.", "Rest timer, supersets, RPE, plate and warm-up calculators (PRO), CSV export, Apple Health on iPhone."],
    ],
  },
  sections: [
    {
      id: "what-strong-does-well",
      heading: "What Strong does well",
      blocks: [
        "It is fast, quiet and good at being a log. The free version already saves as many workouts as you want. The only hard limit is three custom routines, which is enough if you run a simple split and do not collect templates.",
        "The Apple Watch app is a genuine reason to pick it. You can log a session from your wrist, with or without the phone, which is something a browser app cannot honestly match. Personal records, estimated one-rep maxes, rest timers, supersets, and tags for warm-up, drop sets and failure are all part of the logging texture. If you want to take the data with you, you can export it as CSV.",
        "Strong PRO unlocks unlimited templates, the rest of the charts, body-part measurements, and the plate and warm-up calculators. Strong’s own help centre is clear that your workout data stays available if you never pay. That is a fair free tier, and it should be said plainly.",
        "What it will not do is write the next session for you, or tell you whether your glutes actually got enough hard sets this week.",
      ],
    },
    {
      id: "what-heatwayve-does-instead",
      heading: "What Heatwayve does instead",
      blocks: [
        "Heatwayve starts you on a three-day week and then earns the next load from the effort you logged, usually around two reps in reserve. The idea is the one in [progressive overload versus training to failure](/progressive-overload): the set should land, and you should still be able to add to it. If you hit the target with enough left, the weight goes up. If you ground it out, or went to failure, the weight holds.",
        "After the session, the week is counted properly. A set is not “one for the back.” It is split across the muscles that did the work, then held against the three weekly landmarks: the least we plan for steady growth, the productive window, and the ceiling. Those numbers are public on the [volume landmarks](/volume-landmarks) page, and they are the same numbers the Performance Lab uses. You can see the split for any movement in the [exercise library](/library).",
        "It runs in the browser. You can save it to the home screen. There is no native App Store or Play app, and no watch app. It is not a blank log for an arbitrary routine you typed in from a book, and it does not export a CSV of your history. The [privacy notice](/privacy) is the other half of the bet: a name, never an email, and the training can stay on the device unless you add a passkey to sync it.",
      ],
    },
    {
      id: "choose",
      heading: "Which to choose",
      blocks: [
        {
          lead: "Choose Strong if",
          items: [
            "You already have a programme, and you just want to log it quickly.",
            "You train with an Apple Watch, or you want a native iPhone or Android app from the store.",
            "Three custom routines are enough, or you are happy to pay PRO for unlimited templates and the extra calculators and charts.",
            "You care about personal records, estimated 1RM graphs, and taking your data out as CSV.",
            "You want a rest timer, supersets and set tags in an interface that stays out of the way.",
          ],
        },
        {
          lead: "Choose Heatwayve if",
          items: [
            "You want a programme, not only a log: what to do today, and what the load should be next time.",
            "You want weekly sets counted per muscle and judged against published MEV, MAV and MRV figures.",
            "You want that progression to come from effort, without having to take every set to failure.",
            "You want it free, in the browser, without an email account.",
            "You do not need a watch app, a social layer, or a blank template library.",
          ],
        },
        "Some people will keep Strong as the log and use Heatwayve when they want the programme and the landmarks. That is a reasonable way to use both. If you only want one, the question is whether you need a plan written for you, or a beautiful place to put the one you already have.",
      ],
    },
  ],
  faqs: [
    {
      q: "Is Heatwayve a free Strong alternative?",
      a: "Only if what you wanted from Strong was “an app for the gym.” The jobs are different. Strong is a logger. Heatwayve is a programme that also logs what you did, then uses that to set the next load and audit the week. If you love Strong for Apple Watch logging and a clean history, Heatwayve will not replace it.",
    },
    {
      q: "How much does Strong PRO cost?",
      a: "On 1 December 2026, the US App Store description quoted $4.99 a month or $29.99 a year, and listed Strong PRO Forever at $99.99. The UK listing showed £4.99 a month, yearly options at £27.49 and £29.49, and Forever at £99.99. Both listings also show other older or promotional prices. Strong says prices vary by region. Check the price the app shows you before you pay.",
    },
    {
      q: "What do you get for free in Strong?",
      a: "Unlimited workout logging, with a limit of three custom routines. Strong’s help centre says your workout data stays available if you never upgrade, and that you will not be locked out of the free log.",
    },
    {
      q: "Does Heatwayve run on Apple Watch?",
      a: "No. Heatwayve is a progressive web app in the browser. There is no watch app, and no App Store or Play listing.",
    },
    {
      q: "Does Heatwayve cost anything?",
      a: "No. There is no subscription and no paid tier to unlock the programme, the progression or the volume audit.",
    },
  ],
  sources: [
    {
      name: "What is Strong PRO?, Strong help centre",
      url: "https://help.strongapp.io",
      note: "Free-tier limits and the Strong PRO feature list. Checked 1 December 2026.",
    },
    {
      name: "Strong, UK App Store",
      url: "https://apps.apple.com/gb/app/strong-workout-tracker-gym-log/id464254577",
      note: "UK prices. Checked 1 December 2026.",
    },
    {
      name: "Strong, US App Store",
      url: "https://apps.apple.com/us/app/strong-workout-tracker-gym-log/id464254577",
      note: "US prices, the free-tier limit, the Apple Watch app and CSV export. Checked 1 December 2026.",
    },
    {
      name: "Heatwayve’s own pages",
      url: null,
      note: "Heatwayve’s price, platform, programme, effort progression, landmarks and privacy stance are taken from the live app and its public pages, including [volume landmarks](/volume-landmarks), [progressive overload versus training to failure](/progressive-overload) and [privacy](/privacy).",
    },
  ],
  closing: "Heatwayve is free, progresses from the effort you actually logged, and keeps the week’s volume honest.",
};
