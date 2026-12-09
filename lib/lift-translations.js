// @ts-check
// lib/lift-translations.js
// ─────────────────────────────────────────────────────────────────────────────
// Cold-start lift translations. When a user does an exercise for the first time,
// we look up its profile here to produce a sensible starting weight derived from
// their existing strength on related lifts: the muscle's anchor, derived from
// history on read (deriveMuscleAnchors) from the muscle's reference lifts only
// (REFERENCE_LIFTS).
//
// Approach: every exercise gets a "lift profile" that captures:
//  - primaryMuscle: the muscle whose anchor the lift starts from
//  - category: progression category (drives step size, miss tolerance, ADD threshold)
//  - factor: multiplier from the anchor's e1RM to this lift's working weight;
//    a reference lift's own e1RM / factor puts it on the muscle's scale
//  - progressesByLoad: false for accessories where reps progress, not weight
//  - machine: true on an accessory_isolation lift on a machine stack; its
//    cold start takes the machine_isolation ceiling, not accessory_isolation's
//  - templateStart: true when no single factor fits the lift; a never-logged
//    one starts from its slot template, never from the muscle anchor
//
// Profiles are keyed by canonical exercise name. For exercises not explicitly
// listed, getLiftProfile() falls back to pattern matching on name + a sensible
// default category.
//
// Translation factors are pattern-matched from coaching norms (Israetel, Nuckols,
// Helms). They're approximations — Rail 1 (user dials in via the picker after
// session 1) ensures they self-correct quickly.
// ─────────────────────────────────────────────────────────────────────────────

// ─── Categories ──────────────────────────────────────────────────────────────
// Step sizes per category (kg added per session when ADD signal fires):
//   lower_compound   — 2.5kg   (squat, deadlift, hip thrust)
//   upper_push       — 1.25kg  (bench, OHP, press variants)
//   upper_pull       — 1.25kg  (rows, weighted pull-ups)
//   power            — 2.5kg   (cleans — same step but higher ADD threshold)
//   accessory_compound — 1kg   (Bulgarian split squat, reverse lunge, etc.)
//   accessory_arm    — 0.5kg   (curls, tricep work)
//   accessory_isolation — 0.5kg (lateral raises, rear delt, calf)
//   bw_progression   — 0kg    (progress reps, not weight — push-ups, planks, dead bug)
//
// Miss tolerance is also category-dependent: power lifts are less forgiving on
// missed reps than accessories.
export const STEP_SIZES = {
  lower_compound:      2.5,
  upper_push:          1.25,
  upper_pull:          1.25,
  power:               2.5,
  accessory_compound:  1.0,
  accessory_arm:       0.5,
  accessory_isolation: 0.5,
  bw_progression:      0,    // weight-immutable, progress by adding reps
};

// ADD threshold per category — minimum RIR on the top set to qualify for adding
// weight. Higher = more conservative.
//   2 means "must have 2+ reps in reserve" — typical
//   3 means "must have 3+ reps in reserve" — extra cautious for power/heavy
export const ADD_THRESHOLD_RIR = {
  lower_compound:      2,
  upper_push:          2,
  upper_pull:          2,
  power:               3,    // power lifts need to be moved fast — never grind
  accessory_compound:  2,
  accessory_arm:       2,
  accessory_isolation: 2,
  bw_progression:      2,
};

// The effort a slot is planned at: the target Home's preview and the session's
// effort panel print. Each target is the effort at which the engine adds
// weight (RIR at its category's ADD threshold): RPE 8 for main lifts,
// accessories and finishers, and RPE 7 for a power lift, which adds only at
// RIR 3 and is never ground out.
const PLANNED_RPE = { main: 8, superset: 8, finisher: 8, single: 8 };
/** @param {string|undefined|null} blockType @param {string|undefined|null} [name] */
export function plannedRpe(blockType, name) {
  if (name && getLiftProfile(name).category === "power") return 10 - ADD_THRESHOLD_RIR.power;
  return PLANNED_RPE[/** @type {keyof typeof PLANNED_RPE} */ (blockType)] ?? 8;
}

// ─── Lift profiles ────────────────────────────────────────────────────────────
// Explicit profiles for the canonical and most-used lifts. Pattern matching
// fills in the rest at lookup time.
//
// Each profile: { primaryMuscle, category, factor (relative to the anchor),
//                 progressesByLoad, templateStart?, machine?, repProgressionTarget? }
const PROFILES = {
  // ─── Lower-body knee-dominant (Quadriceps anchor: Barbell Back Squat) ───
  "Barbell Back Squat":      { primaryMuscle: "Quadriceps", category: "lower_compound",     factor: 1.00, progressesByLoad: true },
  "Front Squat":             { primaryMuscle: "Quadriceps", category: "lower_compound",     factor: 0.85, progressesByLoad: true },
  "Goblet Squat":            { primaryMuscle: "Quadriceps", category: "accessory_compound", factor: 0.35, progressesByLoad: true },
  "Bulgarian Split Squat":   { primaryMuscle: "Quadriceps", category: "accessory_compound", factor: 0.25, progressesByLoad: true },
  "DB Sumo Squat":           { primaryMuscle: "Quadriceps", category: "accessory_compound", factor: 0.35, progressesByLoad: true },
  "Hack Squat":              { primaryMuscle: "Quadriceps", category: "lower_compound",     factor: 0.85, progressesByLoad: true },
  "Leg Press":               { primaryMuscle: "Quadriceps", category: "lower_compound",     factor: 2.00, progressesByLoad: true },
  "Leg Extension":           { primaryMuscle: "Quadriceps", category: "accessory_isolation", factor: 0.30, progressesByLoad: true, machine: true },
  "Wall Sit":                { primaryMuscle: "Quadriceps", category: "bw_progression",     factor: 0,    progressesByLoad: false },

  // ─── Lower-body hip-dominant ────────────────────────────────────────────
  "Hex Bar Deadlift":        { primaryMuscle: "Posterior",  category: "lower_compound",     factor: 1.00, progressesByLoad: true },
  "Conventional Deadlift":   { primaryMuscle: "Posterior",  category: "lower_compound",     factor: 0.95, progressesByLoad: true },
  "Sumo Deadlift":           { primaryMuscle: "Posterior",  category: "lower_compound",     factor: 0.95, progressesByLoad: true },
  "Romanian Deadlift":       { primaryMuscle: "Hamstrings", category: "lower_compound",     factor: 0.75, progressesByLoad: true },
  "Dumbbell Deadlift":       { primaryMuscle: "Posterior",  category: "accessory_compound", factor: 0.40, progressesByLoad: true },
  "Dumbbell RDL":            { primaryMuscle: "Hamstrings", category: "accessory_compound", factor: 0.30, progressesByLoad: true },
  "Good Morning":            { primaryMuscle: "Hamstrings", category: "accessory_compound", factor: 0.40, progressesByLoad: true },
  "Nordic Curl":             { primaryMuscle: "Hamstrings", category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Dumbbell Leg Curl":       { primaryMuscle: "Hamstrings", category: "accessory_isolation", factor: 0.20, progressesByLoad: true },
  "Machine Hamstring Curl":  { primaryMuscle: "Hamstrings", category: "accessory_isolation", factor: 0.30, progressesByLoad: true, templateStart: true, machine: true }, // machine carries more load than DB
  "Swiss Ball Leg Curl":     { primaryMuscle: "Hamstrings", category: "bw_progression",     factor: 0,    progressesByLoad: false },

  // Glutes — anchor is Hip Thrust, factors vs THAT anchor
  "Barbell Hip Thrust":      { primaryMuscle: "Glutes",     category: "lower_compound",     factor: 1.00, progressesByLoad: true },
  "Banded Hip Thrust":       { primaryMuscle: "Glutes",     category: "bw_progression",     factor: 0,    progressesByLoad: false }, // band kg is nominal — progress reps
  "Single-Leg Hip Thrust":   { primaryMuscle: "Glutes",     category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Glute Bridge":            { primaryMuscle: "Glutes",     category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "45-Degree Hip Extension": { primaryMuscle: "Glutes",     category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Cable Pull-Through":      { primaryMuscle: "Glutes",     category: "accessory_compound", factor: 0.40, progressesByLoad: true },
  "Cable Kickback":          { primaryMuscle: "Glutes",     category: "accessory_isolation", factor: 0.20, progressesByLoad: true },
  // A hip extension, not a triceps lift: without this entry the name's
  // "extension" sent it to the Triceps anchor.
  "Reverse Hyperextension":  { primaryMuscle: "Glutes",     category: "accessory_compound", factor: 0.25, progressesByLoad: true },
  // Pure bodyweight lifts progress by reps. A load-progression profile here
  // gave them an anchor-derived kg at cold start, which was then logged as
  // added load (2026-09-28). Added weight on these is the user's choice.
  "Sissy Squat":             { primaryMuscle: "Quadriceps",     category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Reverse Lunge":           { primaryMuscle: "Quadriceps",     category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Donkey Kick":             { primaryMuscle: "Glutes",     category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Lateral Band Walk":       { primaryMuscle: "Glutes",     category: "bw_progression",     factor: 0,    progressesByLoad: false }, // band-resisted abductor work — progress reps

  // ─── Lunge family — Quads & Glutes mix, smaller step ────────────────────
  "Barbell Reverse Lunge":   { primaryMuscle: "Quadriceps", category: "accessory_compound", factor: 0.50, progressesByLoad: true },
  "DB Reverse Lunge":        { primaryMuscle: "Quadriceps", category: "accessory_compound", factor: 0.20, progressesByLoad: true },
  "Barbell Walking Lunge":   { primaryMuscle: "Quadriceps", category: "accessory_compound", factor: 0.50, progressesByLoad: true },
  "DB Walking Lunge":        { primaryMuscle: "Quadriceps", category: "accessory_compound", factor: 0.20, progressesByLoad: true },
  "Barbell Step-Up":         { primaryMuscle: "Quadriceps", category: "accessory_compound", factor: 0.40, progressesByLoad: true },
  "DB Step-Up":              { primaryMuscle: "Quadriceps", category: "accessory_compound", factor: 0.18, progressesByLoad: true },
  "Step-Up":                 { primaryMuscle: "Quadriceps", category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Split Squat":             { primaryMuscle: "Quadriceps", category: "bw_progression",     factor: 0,    progressesByLoad: false },

  // ─── Upper-body horizontal push (Chest anchor: Barbell Bench Press) ─────
  "Barbell Bench Press":     { primaryMuscle: "Chest",      category: "upper_push",         factor: 1.00, progressesByLoad: true },
  "Dumbbell Bench Press":    { primaryMuscle: "Chest",      category: "upper_push",         factor: 0.45, progressesByLoad: true }, // per DB
  "Incline DB Press":        { primaryMuscle: "Chest",      category: "upper_push",         factor: 0.40, progressesByLoad: true },
  "Incline BB Press":        { primaryMuscle: "Chest",      category: "upper_push",         factor: 0.80, progressesByLoad: true }, // one bar, not per DB
  // Against effective load (bodyweight plus belt), as Weighted Pull-Up is
  // against the pull-up's: the logged kg is the added load only.
  "Weighted Dips":           { primaryMuscle: "Chest",      category: "upper_push",         factor: 1.00, progressesByLoad: true },
  "Incline Landmine Press":  { primaryMuscle: "Chest",      category: "accessory_compound", factor: 0.45, progressesByLoad: true }, // upper-chest biased landmine
  "Single-Arm Landmine Press": { primaryMuscle: "Chest",    category: "accessory_compound", factor: 0.25, progressesByLoad: true }, // unilateral landmine
  "Pec Deck":                { primaryMuscle: "Chest",      category: "accessory_isolation", factor: 0.25, progressesByLoad: true, machine: true }, // machine isolation, slightly more load than DB fly
  "DB Chest Fly":            { primaryMuscle: "Chest",      category: "accessory_isolation", factor: 0.20, progressesByLoad: true },
  "Cable Chest Fly":         { primaryMuscle: "Chest",      category: "accessory_isolation", factor: 0.30, progressesByLoad: true },
  "Low-to-High Cable Fly":   { primaryMuscle: "Chest",      category: "accessory_isolation", factor: 0.20, progressesByLoad: true }, // upper-chest variant of cable fly
  "Low-to-High Cable Crossover": { primaryMuscle: "Chest",  category: "accessory_isolation", factor: 0.20, progressesByLoad: true },
  "Push-Up":                 { primaryMuscle: "Chest",      category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Incline Push-Up":         { primaryMuscle: "Chest",      category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Close-Grip Push-Up":      { primaryMuscle: "Triceps",    category: "bw_progression",     factor: 0,    progressesByLoad: false },

  // ─── Upper-body vertical push (Shoulders anchor: Barbell OHP) ───────────
  "Barbell Overhead Press":  { primaryMuscle: "Shoulders",  category: "upper_push",         factor: 1.00, progressesByLoad: true },
  "Dumbbell Shoulder Press": { primaryMuscle: "Shoulders",  category: "upper_push",         factor: 0.40, progressesByLoad: true },
  "Arnold Press":            { primaryMuscle: "Shoulders",  category: "upper_push",         factor: 0.40, progressesByLoad: true },
  "Landmine Press":          { primaryMuscle: "Shoulders",  category: "accessory_compound", factor: 0.50, progressesByLoad: true },
  "Push Press":              { primaryMuscle: "Shoulders",  category: "upper_push",         factor: 1.20, progressesByLoad: true }, // leg drive moves more than a strict press
  "Pike Push-Up":            { primaryMuscle: "Shoulders",  category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Lateral Raise":           { primaryMuscle: "Shoulders",  category: "accessory_isolation", factor: 0.10, progressesByLoad: true, templateStart: true },
  "Seated Lateral Raise":    { primaryMuscle: "Shoulders",  category: "accessory_isolation", factor: 0.10, progressesByLoad: true, templateStart: true }, // seated removes momentum cheat
  "Cable Lateral Raise":     { primaryMuscle: "Shoulders",  category: "accessory_isolation", factor: 0.12, progressesByLoad: true, templateStart: true },
  "Rear Delt Fly":           { primaryMuscle: "Shoulders",  category: "accessory_isolation", factor: 0.25, progressesByLoad: true },
  "Face Pull":               { primaryMuscle: "Shoulders",  category: "accessory_isolation", factor: 0.50, progressesByLoad: true },
  "Band Face Pull":          { primaryMuscle: "Shoulders",  category: "bw_progression",     factor: 0,    progressesByLoad: false }, // band kg is nominal — progress reps
  "Resistance Band Face Pull": { primaryMuscle: "Shoulders", category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Resistance Band Lateral": { primaryMuscle: "Shoulders",  category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Resistance Band Crossover": { primaryMuscle: "Chest",    category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Y-T-W Raise":             { primaryMuscle: "Shoulders",  category: "bw_progression",     factor: 0,    progressesByLoad: false },

  // ─── Upper-body pull (Back anchor: Pull-Up loaded) ──────────────────────
  // Pull-Up's "weight" is the added load; effectiveLoad in the engine is BW+weight.
  // Translation factors here are relative to the user's pull-up effectiveLoad.
  "Pull-Up":                 { primaryMuscle: "Back",       category: "upper_pull",         factor: 1.00, progressesByLoad: true },
  "Weighted Pull-Up":        { primaryMuscle: "Back",       category: "upper_pull",         factor: 1.00, progressesByLoad: true }, // alias — user logs added load, engine reads effectiveLoad
  "Neutral-Grip Pull-Up":    { primaryMuscle: "Back",       category: "upper_pull",         factor: 1.00, progressesByLoad: true },
  "Wide-Grip Pull-Up":       { primaryMuscle: "Back",       category: "upper_pull",         factor: 0.95, progressesByLoad: true },
  "Chin-Up":                 { primaryMuscle: "Back",       category: "upper_pull",         factor: 1.05, progressesByLoad: true },
  "Lat Pulldown":            { primaryMuscle: "Back",       category: "upper_pull",         factor: 0.85, progressesByLoad: true }, // vs effectiveLoad
  "Neutral-Grip Lat Pulldown": { primaryMuscle: "Back",     category: "upper_pull",         factor: 0.85, progressesByLoad: true }, // as Lat Pulldown, the way Neutral-Grip Pull-Up matches Pull-Up
  "Cable Row":               { primaryMuscle: "Back",       category: "upper_pull",         factor: 0.70, progressesByLoad: true },
  "Seated Cable Row":        { primaryMuscle: "Back",       category: "upper_pull",         factor: 0.70, progressesByLoad: true },
  "Single-Arm Cable Row":    { primaryMuscle: "Back",       category: "upper_pull",         factor: 0.35, progressesByLoad: true }, // half of bilateral cable row
  "Dumbbell Bent-Over Row":  { primaryMuscle: "Back",       category: "upper_pull",         factor: 0.35, progressesByLoad: true },
  "Single-Arm DB Row":       { primaryMuscle: "Back",       category: "upper_pull",         factor: 0.40, progressesByLoad: true }, // unilateral allows slightly heavier per-DB
  "Chest-Supported DB Row":  { primaryMuscle: "Back",       category: "upper_pull",         factor: 0.35, progressesByLoad: true },
  "TRX Row":                 { primaryMuscle: "Back",       category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Cable Straight-Arm Pulldown": { primaryMuscle: "Back",   category: "accessory_isolation", factor: 0.30, progressesByLoad: true },
  "Resistance Band Pull-Down":   { primaryMuscle: "Back",   category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Resistance Band Row":     { primaryMuscle: "Back",       category: "bw_progression",     factor: 0,    progressesByLoad: false },

  // ─── Power lifts ────────────────────────────────────────────────────────
  "Power Clean":             { primaryMuscle: "Power",      category: "power",              factor: 1.00, progressesByLoad: true },
  "Hang Power Clean":        { primaryMuscle: "Power",      category: "power",              factor: 0.90, progressesByLoad: true }, // shorter pull from the hang
  "Hang Clean":              { primaryMuscle: "Power",      category: "power",              factor: 0.90, progressesByLoad: true },
  "Dumbbell Hang Clean":     { primaryMuscle: "Power",      category: "accessory_compound", factor: 0.35, progressesByLoad: true },
  "Kettlebell Swing":        { primaryMuscle: "Power",      category: "accessory_compound", factor: 0.30, progressesByLoad: true },
  "Jump Squat":              { primaryMuscle: "Power",      category: "bw_progression",     factor: 0,    progressesByLoad: false },

  // ─── Biceps ─────────────────────────────────────────────────────────────
  "Barbell Curl":            { primaryMuscle: "Biceps",     category: "accessory_arm",      factor: 1.00, progressesByLoad: true },
  "EZ Bar Curl":             { primaryMuscle: "Biceps",     category: "accessory_arm",      factor: 0.95, progressesByLoad: true },
  "DB Curl":                 { primaryMuscle: "Biceps",     category: "accessory_arm",      factor: 0.40, progressesByLoad: true },
  "Incline DB Curl":         { primaryMuscle: "Biceps",     category: "accessory_arm",      factor: 0.35, progressesByLoad: true }, // incline stretch position = slightly less load per DB
  "Hammer Curl":             { primaryMuscle: "Biceps",     category: "accessory_arm",      factor: 0.45, progressesByLoad: true },
  "Resistance Band Curl":    { primaryMuscle: "Biceps",     category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Supinated Dumbbell Curl": { primaryMuscle: "Biceps",     category: "accessory_arm",      factor: 0.40, progressesByLoad: true },

  // ─── Triceps (anchor: Tricep Pushdown) ──────────────────────────────────
  // Only the lifts whose factor the templates and logged sets both confirm
  // read the anchor; the rest start from their slot template.
  "Tricep Dips":             { primaryMuscle: "Triceps",    category: "upper_push",         factor: 1.00, progressesByLoad: true, templateStart: true }, // loaded BW
  "Overhead Tricep Extension": { primaryMuscle: "Triceps",  category: "accessory_arm",      factor: 0.30, progressesByLoad: true, templateStart: true },
  "Skullcrusher":            { primaryMuscle: "Triceps",    category: "accessory_arm",      factor: 0.50, progressesByLoad: true },
  "Tricep Pushdown":         { primaryMuscle: "Triceps",    category: "accessory_arm",      factor: 0.50, progressesByLoad: true },
  "Cable Overhead Extension": { primaryMuscle: "Triceps",   category: "accessory_arm",      factor: 0.40, progressesByLoad: true },
  "DB Overhead Extension":   { primaryMuscle: "Triceps",    category: "accessory_arm",      factor: 0.40, progressesByLoad: true, templateStart: true },
  "Rope Tricep Pushdown":    { primaryMuscle: "Triceps",    category: "accessory_arm",      factor: 0.40, progressesByLoad: true, templateStart: true },
  "Single-Arm Pushdown":     { primaryMuscle: "Triceps",    category: "accessory_arm",      factor: 0.40, progressesByLoad: true, templateStart: true },
  "Reverse-Grip Pushdown":   { primaryMuscle: "Triceps",    category: "accessory_arm",      factor: 0.40, progressesByLoad: true, templateStart: true },
  "Resistance Band Pushdown": { primaryMuscle: "Triceps",   category: "bw_progression",     factor: 0,    progressesByLoad: false },

  // ─── Core (mostly bw_progression) ───────────────────────────────────────
  "Hanging Leg Raise":       { primaryMuscle: "Core",       category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Lying Leg Raise":         { primaryMuscle: "Core",       category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Captain's Chair Raise":   { primaryMuscle: "Core",       category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Toes-to-Bar":             { primaryMuscle: "Core",       category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Reverse Crunch":          { primaryMuscle: "Core",       category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Dead Bug":                { primaryMuscle: "Core",       category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Bird Dog":                { primaryMuscle: "Core",       category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Plank":                   { primaryMuscle: "Core",       category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Side Plank":              { primaryMuscle: "Core",       category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Hollow Body Hold":        { primaryMuscle: "Core",       category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Copenhagen Plank":        { primaryMuscle: "Core",       category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Bar Hang":                { primaryMuscle: "Back",       category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Pallof Press":            { primaryMuscle: "Core",       category: "accessory_isolation", factor: 0.10, progressesByLoad: true },
  "Ab Wheel":                { primaryMuscle: "Core",       category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Swiss Ball Curl":         { primaryMuscle: "Hamstrings", category: "bw_progression",     factor: 0,    progressesByLoad: false },

  // ─── Calves ─────────────────────────────────────────────────────────────────
  "Standing Calf Raise":     { primaryMuscle: "Calves",     category: "accessory_isolation", factor: 0,    progressesByLoad: true, machine: true },
  "Seated Calf Raise":       { primaryMuscle: "Calves",     category: "accessory_isolation", factor: 0,    progressesByLoad: true, machine: true },
  "Single-Leg Calf Raise":   { primaryMuscle: "Calves",     category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Donkey Calf Raise":       { primaryMuscle: "Calves",     category: "bw_progression",     factor: 0,    progressesByLoad: false },
  // Listed so name inference never sees it: "press" in the name read it as an
  // upper_push at factor 0.95.
  "Leg Press Calf Raise":    { primaryMuscle: "Calves",     category: "accessory_isolation", factor: 0,    progressesByLoad: true, machine: true },
  "Smith Calf Raise":        { primaryMuscle: "Calves",     category: "accessory_isolation", factor: 0,    progressesByLoad: true, machine: true },

  // ─── New exercises (library expansion) ──────────────────────────────────────
  // Day A additions
  "Barbell Front Rack Lunge":  { primaryMuscle: "Quadriceps", category: "accessory_compound", factor: 0.45, progressesByLoad: true },
  "Deficit Reverse Lunge":     { primaryMuscle: "Quadriceps", category: "accessory_compound", factor: 0.45, progressesByLoad: true },
  "Meadows Row":               { primaryMuscle: "Back",       category: "upper_pull",         factor: 0.35, progressesByLoad: true },
  "Incline DB Row":            { primaryMuscle: "Back",       category: "upper_pull",         factor: 0.32, progressesByLoad: true },
  "Seal Row":                  { primaryMuscle: "Back",       category: "upper_pull",         factor: 0.30, progressesByLoad: true },
  "Barbell Glute Bridge":      { primaryMuscle: "Glutes",     category: "lower_compound",     factor: 0.80, progressesByLoad: true },
  "B-Stance Hip Thrust":       { primaryMuscle: "Glutes",     category: "accessory_compound", factor: 0.70, progressesByLoad: true },
  "Frog Pump":                 { primaryMuscle: "Glutes",     category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Landmine Squeeze Press":    { primaryMuscle: "Shoulders",  category: "accessory_compound", factor: 0.45, progressesByLoad: true },
  "Kneeling Landmine Press":   { primaryMuscle: "Shoulders",  category: "accessory_compound", factor: 0.45, progressesByLoad: true },
  "Floor Press":               { primaryMuscle: "Chest",      category: "upper_push",         factor: 0.85, progressesByLoad: true },
  "Hanging Knee Raise":        { primaryMuscle: "Core",       category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "L-Sit Hold":                { primaryMuscle: "Core",       category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Windshield Wiper":          { primaryMuscle: "Core",       category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Stir the Pot":              { primaryMuscle: "Core",       category: "bw_progression",     factor: 0,    progressesByLoad: false },

  // Day B additions
  "Pendulum Squat":            { primaryMuscle: "Quadriceps", category: "lower_compound",     factor: 0.70, progressesByLoad: true },
  "V-Squat":                   { primaryMuscle: "Quadriceps", category: "lower_compound",     factor: 0.75, progressesByLoad: true },
  "Belt Squat":                { primaryMuscle: "Quadriceps", category: "lower_compound",     factor: 0.70, progressesByLoad: true },
  // Progresses by taking assistance away (its kg is help, not load). Factor
  // stays 0: band kg is nominal, so the lift never sets or reads an anchor.
  "Assisted Pull-Up":          { primaryMuscle: "Back",       category: "upper_pull",         factor: 0,    progressesByLoad: true },
  "DB Front Squat":            { primaryMuscle: "Quadriceps", category: "accessory_compound", factor: 0.20, progressesByLoad: true },
  "DB Split Squat":            { primaryMuscle: "Quadriceps", category: "accessory_compound", factor: 0.25, progressesByLoad: true },
  "Seated Leg Curl":           { primaryMuscle: "Hamstrings", category: "accessory_isolation", factor: 0.25, progressesByLoad: true, templateStart: true, machine: true },
  "Slider Leg Curl":           { primaryMuscle: "Hamstrings", category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Single-Leg Curl":           { primaryMuscle: "Hamstrings", category: "accessory_isolation", factor: 0.15, progressesByLoad: true },
  "Cossack Squat":             { primaryMuscle: "Quadriceps", category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Adductor Stretch Lunge":    { primaryMuscle: "Core",       category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Side-Lying Adduction":      { primaryMuscle: "Core",       category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Leaning Lateral Raise":     { primaryMuscle: "Shoulders",  category: "accessory_isolation", factor: 0.12, progressesByLoad: true, templateStart: true },
  "DB Lu Raise":               { primaryMuscle: "Shoulders",  category: "accessory_isolation", factor: 0.10, progressesByLoad: true },
  "Band Lateral Raise":        { primaryMuscle: "Shoulders",  category: "bw_progression",     factor: 0,    progressesByLoad: false },

  // Day C additions
  "DB Lateral Lunge":          { primaryMuscle: "Quadriceps", category: "accessory_compound", factor: 0.20, progressesByLoad: true },
  "Curtsy Lunge":              { primaryMuscle: "Quadriceps", category: "accessory_compound", factor: 0.18, progressesByLoad: true },
  "Cable Hip Abduction":       { primaryMuscle: "Glutes",     category: "accessory_isolation", factor: 0.18, progressesByLoad: true },
  "Hip Adduction":             { primaryMuscle: null,         category: "accessory_isolation", factor: 0,    progressesByLoad: true, machine: true },
  "Standing Cable Hip Extension": { primaryMuscle: "Glutes", category: "accessory_compound", factor: 0.25, progressesByLoad: true },
  "Banded Glute Bridge":       { primaryMuscle: "Glutes",     category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "DB Floor Press":            { primaryMuscle: "Chest",      category: "upper_push",         factor: 0.40, progressesByLoad: true },
  "Neutral-Grip DB Press":     { primaryMuscle: "Chest",      category: "upper_push",         factor: 0.42, progressesByLoad: true },
  "Decline Push-Up":           { primaryMuscle: "Chest",      category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Wide-Grip Cable Row":       { primaryMuscle: "Back",       category: "upper_pull",         factor: 0.65, progressesByLoad: true },
  // retired 2026-10-11: not a real exercise; kept so stored sets and weights still resolve
  "Face-Away Cable Row":       { primaryMuscle: "Back",       category: "upper_pull",         factor: 0.55, progressesByLoad: true },
  "Half-Kneeling Cable Row":   { primaryMuscle: "Back",       category: "upper_pull",         factor: 0.45, progressesByLoad: true },
  // One arm on the stack, as Single-Arm Cable Row, and not lowered for the
  // high angle. The lower 18 kg template applies only before any Back anchor
  // exists; with one, this lift starts where Single-Arm Cable Row does.
  "Single-Arm High Cable Row": { primaryMuscle: "Back",       category: "upper_pull",         factor: 0.35, progressesByLoad: true },
  "Concentration Curl":        { primaryMuscle: "Biceps",     category: "accessory_arm",      factor: 0.35, progressesByLoad: true },
  "Preacher Curl":             { primaryMuscle: "Biceps",     category: "accessory_arm",      factor: 0.55, progressesByLoad: true },
  "Zottman Curl":              { primaryMuscle: "Biceps",     category: "accessory_arm",      factor: 0.30, progressesByLoad: true },
  // Factor below Incline DB Curl's 0.35: the cable keeps peak tension at
  // full shoulder extension, the curl's weakest point. Its 10 kg template is
  // the stack for one arm, so it reads above Incline DB Curl's 8 kg dumbbell.
  "Bayesian Cable Curl":       { primaryMuscle: "Biceps",     category: "accessory_arm",      factor: 0.30, progressesByLoad: true },
  "Diamond Push-Up":           { primaryMuscle: "Triceps",    category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Bench Dips":                { primaryMuscle: "Triceps",    category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "DB Kickback":               { primaryMuscle: "Triceps",    category: "accessory_arm",      factor: 0.20, progressesByLoad: true, templateStart: true },
  "Cable Rear Delt Fly":       { primaryMuscle: "Shoulders",  category: "accessory_isolation", factor: 0.30, progressesByLoad: true },
  // Rear-delt additions (2026-11-03): factors put the template lifter (OHP
  // 30x5) at about their templates; the isolation caps hold stronger lifters.
  "Reverse Pec Deck":          { primaryMuscle: "Shoulders",  category: "accessory_isolation", factor: 0.60, progressesByLoad: true, machine: true },
  "Rear Delt Row":             { primaryMuscle: "Shoulders",  category: "accessory_isolation", factor: 0.25, progressesByLoad: true },
  "Prone Y Raise":             { primaryMuscle: "Shoulders",  category: "accessory_isolation", factor: 0.08, progressesByLoad: true },
  "Band Pull-Apart":           { primaryMuscle: "Shoulders",  category: "bw_progression",     factor: 0,    progressesByLoad: false },
  "Cable Crossover":           { primaryMuscle: "Chest",      category: "accessory_isolation", factor: 0.18, progressesByLoad: true },
  "Single-Arm Cable Fly":      { primaryMuscle: "Chest",      category: "accessory_isolation", factor: 0.12, progressesByLoad: true },
  "Svend Press":               { primaryMuscle: "Chest",      category: "accessory_isolation", factor: 0.12, progressesByLoad: true },
};

// ─── Pattern-matched fallback ─────────────────────────────────────────────────
// Exercises not explicitly listed get classified by name pattern. Keeps the
// engine working when the programme adds new exercises without us updating
// PROFILES — auto-classification is conservative (assumes accessory if unsure).
function inferProfileFromName(name) {
  if (!name) return null;
  const n = name.toLowerCase();

  // Bodyweight / hold patterns
  if (/(plank|hold|dead\s*bug|bird\s*dog|hollow|wall\s*sit|jump|pike\s*push)/.test(n)) {
    return { primaryMuscle: "Core", category: "bw_progression", factor: 0, progressesByLoad: false };
  }
  if (/push-?up/.test(n))                  return { primaryMuscle: "Chest",     category: "bw_progression", factor: 0, progressesByLoad: false };
  if (/(crunch|leg\s*raise|toes-?to-?bar)/.test(n)) {
    return { primaryMuscle: "Core", category: "bw_progression", factor: 0, progressesByLoad: false };
  }

  // Curl variants
  if (/curl/.test(n)) {
    if (/leg/.test(n))   return { primaryMuscle: "Hamstrings", category: "accessory_isolation", factor: 0.20, progressesByLoad: true };
    if (/db|dumbbell/.test(n))  return { primaryMuscle: "Biceps", category: "accessory_arm", factor: 0.40, progressesByLoad: true };
    return { primaryMuscle: "Biceps", category: "accessory_arm", factor: 0.95, progressesByLoad: true };
  }

  // Pull-Up / Chin-Up variants
  if (/(pull-?up|chin-?up|muscle-?up)/.test(n)) {
    return { primaryMuscle: "Back", category: "upper_pull", factor: 0.95, progressesByLoad: true };
  }

  // Squat variants
  if (/squat/.test(n)) {
    if (/db|dumbbell|goblet|sumo/.test(n)) return { primaryMuscle: "Quadriceps", category: "accessory_compound", factor: 0.35, progressesByLoad: true };
    if (/split|bulgarian/.test(n))         return { primaryMuscle: "Quadriceps", category: "accessory_compound", factor: 0.30, progressesByLoad: true };
    return { primaryMuscle: "Quadriceps", category: "lower_compound", factor: 0.85, progressesByLoad: true };
  }

  // Deadlift variants
  if (/deadlift/.test(n)) {
    if (/db|dumbbell/.test(n)) return { primaryMuscle: "Posterior", category: "accessory_compound", factor: 0.40, progressesByLoad: true };
    return { primaryMuscle: "Posterior", category: "lower_compound", factor: 0.95, progressesByLoad: true };
  }

  // Press variants — chest unless OHP/Shoulder
  if (/press/.test(n)) {
    if (/(overhead|shoulder|landmine)/.test(n)) {
      if (/(db|dumbbell|arnold)/.test(n))  return { primaryMuscle: "Shoulders", category: "upper_push", factor: 0.40, progressesByLoad: true };
      return { primaryMuscle: "Shoulders", category: "upper_push", factor: 0.95, progressesByLoad: true };
    }
    // A barbell incline is one bar, not a dumbbell each hand.
    if (/incline/.test(n) && /\b(bb|barbell)\b/.test(n)) return { primaryMuscle: "Chest", category: "upper_push", factor: 0.80, progressesByLoad: true };
    if (/(db|dumbbell|floor|incline)/.test(n)) return { primaryMuscle: "Chest", category: "upper_push", factor: 0.40, progressesByLoad: true };
    return { primaryMuscle: "Chest", category: "upper_push", factor: 0.95, progressesByLoad: true };
  }

  // Row variants
  if (/row/.test(n)) {
    if (/cable/.test(n))       return { primaryMuscle: "Back", category: "upper_pull", factor: 0.70, progressesByLoad: true };
    if (/db|dumbbell/.test(n)) return { primaryMuscle: "Back", category: "upper_pull", factor: 0.35, progressesByLoad: true };
    return { primaryMuscle: "Back", category: "upper_pull", factor: 0.50, progressesByLoad: true };
  }

  // Lunge / Step-up
  if (/(lunge|step-?up)/.test(n)) {
    if (/db|dumbbell/.test(n)) return { primaryMuscle: "Quadriceps", category: "accessory_compound", factor: 0.20, progressesByLoad: true };
    return { primaryMuscle: "Quadriceps", category: "accessory_compound", factor: 0.45, progressesByLoad: true };
  }

  // Hip thrust / Bridge
  if (/(hip\s*thrust|bridge|kickback|pull-?through)/.test(n)) {
    return { primaryMuscle: "Glutes", category: "accessory_compound", factor: 0.50, progressesByLoad: true };
  }

  // Lateral / Rear / Y-T-W (shoulder isolation)
  if (/(lateral|rear|y-?t-?w|reverse\s*fly)/.test(n)) {
    return { primaryMuscle: "Shoulders", category: "accessory_isolation", factor: 0.12, progressesByLoad: true };
  }

  // Tricep work: an unlisted one starts from its template, not the anchor
  if (/(tricep|skull|pushdown|extension|kickback)/.test(n)) {
    return { primaryMuscle: "Triceps", category: "accessory_arm", factor: 0.40, progressesByLoad: true, templateStart: true };
  }

  // Fly variants
  if (/fly/.test(n)) {
    return { primaryMuscle: "Chest", category: "accessory_isolation", factor: 0.20, progressesByLoad: true };
  }

  // Default — unknown lift, treat as conservative accessory with no anchor
  return { primaryMuscle: null, category: "accessory_isolation", factor: 0, progressesByLoad: true };
}

// ─── Public API ───────────────────────────────────────────────────────────────
// Lookup an exercise's lift profile. Falls back to inference if not explicitly
// in the table. Always returns a non-null object — at worst, a conservative
// "unknown accessory" profile with no anchor.
export function getLiftProfile(name) {
  if (!name) {
    return { primaryMuscle: null, category: "accessory_isolation", factor: 0, progressesByLoad: true };
  }
  return PROFILES[name] || inferProfileFromName(name) || {
    primaryMuscle: null, category: "accessory_isolation", factor: 0, progressesByLoad: true
  };
}

// Sanity caps on cold-start output. Per-category upper bounds for what a
// freshly-prescribed working weight should ever be. Defensive ceiling: if the
// anchor's bestE1RM gets inflated by a bug or a corrupted record (real-world
// example: user saw 110kg recommended for Leaning Lateral Raise), the cap
// kicks in and returns a sane number. These are generous upper bounds — well
// above what most lifters use day-to-day, but below "obviously absurd".
// They bound a first suggestion only: an earned working weight is never capped.
// machine_isolation is not a progression category: it is the ceiling for an
// accessory_isolation profile marked machine, which still progresses as
// accessory_isolation (coldStartCapKg).
export const CATEGORY_COLD_START_MAX_KG = {
  lower_compound:      250,
  upper_push:          120,
  upper_pull:          120,
  power:               150,
  accessory_compound:   80,
  accessory_arm:        40,
  accessory_isolation:  25,
  machine_isolation:   120,
  bw_progression:        0,
};

/**
 * The cold-start ceiling for a profile: its category's, or machine_isolation's
 * for an isolation lift on a machine stack.
 * @param {{ category: string, machine?: boolean }} profile
 * @returns {number | undefined}
 */
export function coldStartCapKg(profile) {
  const key = profile.machine === true && profile.category === "accessory_isolation" ? "machine_isolation" : profile.category;
  return Object.hasOwn(CATEGORY_COLD_START_MAX_KG, key) ? CATEGORY_COLD_START_MAX_KG[key] : undefined;
}

// Compute a cold-start prescription for a lift the user has never logged before,
// from its primary muscle's anchor: the best e1RM the muscle's reference lifts
// have reached, on the muscle's scale (deriveMuscleAnchors, below).
//
// Returns: kg suggestion, or null if no anchor data is available (caller should
// fall back to programme.js's hardcoded default).
export function coldStartFromAnchor(targetLiftName, muscleAnchor) {
  const profile = getLiftProfile(targetLiftName);
  if (!profile.progressesByLoad)        return null;  // BW progression — no weight prescription
  if (!profile.primaryMuscle)           return null;  // Unknown lift — caller fallback
  if (!(profile.factor > 0))            return null;  // No translation (assisted): nothing to derive
  if (profile.templateStart)            return null;  // No single factor fits: the template starts it
  if (!muscleAnchor || !muscleAnchor.bestE1RM) return null;  // No history yet

  // The anchor's e1RM gives us an upper bound. Working weights are typically
  // 70-85% of e1RM at moderate rep ranges. We want a conservative starting
  // working weight, so we use ~75% of e1RM × translation factor.
  const workingFraction = 0.75;
  const suggested = muscleAnchor.bestE1RM * workingFraction * profile.factor;

  // Sanity cap — see CATEGORY_COLD_START_MAX_KG above. Protects against
  // anchor inflation (a single big e1RM in a related lift translating to an
  // absurd recommendation for a small isolation movement).
  const cap = coldStartCapKg(profile);
  const capped = cap !== undefined ? Math.min(suggested, cap) : suggested;

  // Round to plate increment (2.5kg for compounds, 0.5kg for isolation/arms)
  const roundTo = profile.category === "lower_compound" || profile.category === "upper_push" || profile.category === "upper_pull" || profile.category === "power"
    ? 2.5
    : 0.5;

  return Math.max(0, Math.round(capped / roundTo) * roundTo);
}

// ─── Muscle anchors: derived from reference lifts ────────────────────────────
// A muscle's anchor is the best e1RM its reference lifts have reached, each
// put on the muscle's scale by its own profile factor (e1RM / factor), so one
// factor table serves the anchor and the cold start. Only reference lifts set
// it: an isolation lift's e1RM over its small factor overstates the muscle
// (16 kg x 15 on Rear Delt Fly, at 0.25, reads as a 96 kg overhead press).
//
// Core and Calves have no reference lift. Their lifts take the rungs
// below the anchor, as any lift does while its muscle has none.
/** @type {Readonly<Record<string, readonly string[]>>} */
export const REFERENCE_LIFTS = Object.freeze({
  Quadriceps: Object.freeze(["Barbell Back Squat", "Front Squat", "Hack Squat"]),
  Chest:      Object.freeze(["Barbell Bench Press", "Incline BB Press", "Dumbbell Bench Press", "DB Floor Press"]),
  Shoulders:  Object.freeze(["Barbell Overhead Press", "Push Press", "Dumbbell Shoulder Press", "Arnold Press"]),
  Back:       Object.freeze(["Lat Pulldown", "Neutral-Grip Lat Pulldown", "Pull-Up", "Weighted Pull-Up", "Neutral-Grip Pull-Up", "Wide-Grip Pull-Up", "Chin-Up"]),
  Hamstrings: Object.freeze(["Romanian Deadlift"]),
  Glutes:     Object.freeze(["Barbell Hip Thrust", "Barbell Glute Bridge"]),
  Posterior:  Object.freeze(["Hex Bar Deadlift", "Sumo Deadlift"]),
  Power:      Object.freeze(["Power Clean", "Hang Power Clean"]),
  Biceps:     Object.freeze(["EZ Bar Curl"]),
  Triceps:    Object.freeze(["Tricep Pushdown"]),
});

/**
 * Name -> muscle for declared reference lifts. A name counts only as its own
 * PROFILES entry (never name inference), on the muscle it is declared under,
 * progressing by load at a factor above zero, not a template start, and not
 * already mapped. A name that fails is left out, and
 * tests/muscle-anchors.test.js fails on it.
 * @param {Readonly<Record<string, readonly string[]>>} lifts
 * @returns {Map<string, string>}
 */
function referenceMuscleOf(lifts) {
  /** @type {Map<string, string>} */
  const out = new Map();
  for (const [muscle, names] of Object.entries(lifts)) {
    for (const name of names) {
      const p = Object.hasOwn(PROFILES, name) ? PROFILES[name] : null;
      if (p && p.primaryMuscle === muscle && p.progressesByLoad === true && p.factor > 0 && !("templateStart" in p && p.templateStart === true) && !out.has(name)) out.set(name, muscle);
    }
  }
  return out;
}

/** The guard, built once at load: a set anchors only through this map. */
const REFERENCE_MUSCLE_OF = referenceMuscleOf(REFERENCE_LIFTS);

// Sets that never anchor: the body alone, and assisted sets (their kg is help).
const NON_ANCHOR_LOADS = new Set(["bodyweight", "assisted_bodyweight"]);
// The pull-up family: the fallback bucket is decided by the lift, and one of
// its sets counts only with the body in its load (loaded bodyweight). A set the migration typed external, from a pre-v2 record logged
// without a bodyweight, carries the belt alone and is skipped, never a reference.
const BODY_INCLUSIVE_REFERENCE_LIFTS = new Set(["Pull-Up", "Weighted Pull-Up", "Neutral-Grip Pull-Up", "Wide-Grip Pull-Up", "Chin-Up"]);
// Only loaded_bodyweight: computeEffectiveLoad (lib/storage.js) adds the body for
// no other spelling, so a "loaded_bw" set's e1RM would be the belt alone.
const BODY_INCLUSIVE_LOADS = new Set(["loaded_bodyweight"]);

/**
 * A set's e1RM: its cached est1rm, which already sits on the effective load
 * (body plus belt, for loaded bodyweight). A null one stays null: nothing was
 * computable when it was logged (an unknown bodyweight, say). A set with none
 * at all is from a pre-v2 record as the server reads it (lib/db.js returns
 * stored records unmigrated), so it is computed exactly as migrateV1ToV2
 * (lib/storage.js) computes it on the device. That function's steps are
 * mirrored here: this module imports nothing.
 * @param {any} set
 * @param {string | undefined} loadType  the set's own, else the exercise's
 * @returns {number | null}  finite and above zero, else null
 */
function setE1RM(set, loadType) {
  let e1rm = set.est1rm;
  if (e1rm === undefined) {
    const load = set.effectiveLoad !== undefined
      ? set.effectiveLoad
      : effectiveLoadOf(loadType || "external", set.weight, set.bodyweightUsed ?? null);
    const reps = leadingReps(set.reps);
    // _epley1RM: one rep is the load itself.
    e1rm = !load || !reps ? null : reps === 1 ? load : Math.round(load * (1 + reps / 30) * 10) / 10;
  }
  return typeof e1rm === "number" && Number.isFinite(e1rm) && e1rm > 0 ? e1rm : null;
}

/**
 * computeEffectiveLoad (lib/storage.js), for the load types that reach it:
 * bodyweight and assisted sets never anchor. Only a type with the body in it
 * needs the bodyweight; every other type is its weight.
 * @param {string} loadType
 * @param {any} weight
 * @param {any} bodyweight  null when unknown
 */
const NEEDS_BODYWEIGHT = new Set(["bodyweight", "loaded_bodyweight", "assisted_bodyweight"]);
function effectiveLoadOf(loadType, weight, bodyweight) {
  if (!NEEDS_BODYWEIGHT.has(loadType)) return weight ?? null;
  if (bodyweight === null) return null;
  if (loadType === "loaded_bodyweight") return bodyweight + (weight || 0);
  return weight ?? null;
}

/**
 * _parseReps: a number as it is, else a string's leading whole number
 * ("8/leg" is 8), else 0.
 * @param {any} reps
 * @returns {number}
 */
function leadingReps(reps) {
  if (typeof reps === "number") return reps;
  const m = typeof reps === "string" ? reps.match(/^(\d+)/) : null;
  return m ? Number.parseInt(m[1], 10) : 0;
}

/**
 * A muscle's anchor: the fields the cold start (coldStartFromAnchor) and the
 * engine's anchor_lift rationale read.
 * @typedef {{ bestE1RM: number, bestE1RMLift: string, bestE1RMDate: string | null }} MuscleAnchor
 */

/** @type {Readonly<Record<string, Readonly<MuscleAnchor>>>} */
const NO_ANCHORS = Object.freeze({});

// Memoised by the history array's identity, never by its length and last id:
// a sync pull can replace a record under the same id. History arrays are never
// mutated in place in this codebase, so a changed history is a new array and
// derives afresh.
/** @type {WeakMap<object, Readonly<Record<string, Readonly<MuscleAnchor>>>>} */
const anchorsByHistory = new WeakMap();

/**
 * Each muscle's anchor, derived from history: the best anchor-equivalent
 * (e1RM / the lift's factor, rounded to 0.1) among its reference lifts' sets,
 * the first seen winning a tie. Travel and cooked records decide nothing and
 * are skipped, as are records without blocks, sets of the body alone or
 * assisted, and sets without a usable e1RM. A muscle with no qualifying set
 * is absent.
 *
 * Fallback rule: the pull-up family's sets count only when the muscle has no
 * qualifying set from another reference lift, and only with the body in their
 * load. A bodyweight-inclusive anchor tracks the scale, so an external-load
 * reference wins whenever one has been logged.
 * @param {unknown} history  session records
 * @returns {Readonly<Record<string, Readonly<MuscleAnchor>>>}  frozen; {} for a non-array
 */
export function deriveMuscleAnchors(history) {
  if (!Array.isArray(history)) return NO_ANCHORS;
  const memo = anchorsByHistory.get(history);
  if (memo) return memo;
  // Two buckets per muscle while scanning: external-load lifts, the pull-up family.
  /** @type {Record<string, MuscleAnchor>} */
  const external = {};
  /** @type {Record<string, MuscleAnchor>} */
  const bodyInclusive = {};
  for (const rec of history) {
    if (!rec || typeof rec !== "object" || rec.travel === true || rec.readiness === "cooked" || !Array.isArray(rec.blocks)) continue;
    const date = typeof rec.date === "string" ? rec.date : null;
    for (const block of rec.blocks) {
      if (!block || !Array.isArray(block.exercises)) continue;
      for (const ex of block.exercises) {
        const muscle = REFERENCE_MUSCLE_OF.get(ex?.name);
        if (!muscle || !Array.isArray(ex.sets)) continue;
        const factor = PROFILES[ex.name].factor;
        const bodyInclusiveLift = BODY_INCLUSIVE_REFERENCE_LIFTS.has(ex.name);
        const bucket = bodyInclusiveLift ? bodyInclusive : external;
        for (const set of ex.sets) {
          if (!set || typeof set !== "object") continue;
          const loadType = set.loadType || ex.loadType;
          if (NON_ANCHOR_LOADS.has(loadType)) continue;
          if (bodyInclusiveLift && !BODY_INCLUSIVE_LOADS.has(loadType)) continue;
          const e1rm = setE1RM(set, loadType);
          if (e1rm === null) continue;
          const bestE1RM = Math.round((e1rm / factor) * 10) / 10;
          if (!bucket[muscle] || bestE1RM > bucket[muscle].bestE1RM) {
            bucket[muscle] = { bestE1RM, bestE1RMLift: ex.name, bestE1RMDate: date };
          }
        }
      }
    }
  }
  /** @type {Record<string, Readonly<MuscleAnchor>>} */
  const out = {};
  for (const muscle of Object.keys(REFERENCE_LIFTS)) {
    const anchor = external[muscle] || bodyInclusive[muscle];
    if (anchor) out[muscle] = Object.freeze(anchor);
  }
  const anchors = Object.freeze(out);
  anchorsByHistory.set(history, anchors);
  return anchors;
}

/** The heaviest working weight the app stores, any lift. Over it is corrupt. */
export const WORKING_WEIGHT_MAX_KG = 400;

/** The added-load drum's top on a pure bodyweight lift: vest or plate range. */
export const ADDED_LOAD_MAX_KG = 100;

/**
 * A stored working weight that cannot be real: a number that is not finite,
 * over WORKING_WEIGHT_MAX_KG, or below 0. Exactly 0 is real (an assisted,
 * belted or unloaded set).
 * @param {unknown} kg
 * @returns {boolean}
 */
export function isCorruptWorkingWeight(kg) {
  return typeof kg === "number" && !(Number.isFinite(kg) && kg >= 0 && kg <= WORKING_WEIGHT_MAX_KG);
}

// The working weights map as readers see it: a corrupt entry reads as absent,
// so the ordinary cold start applies. Read-side only: callers never persist
// the result; the stored value is replaced when that lift is next logged.
// Non-number entries are left alone. Returns the input reference when
// nothing is corrupt.
/**
 * @template {Record<string, any> | null | undefined} M
 * @param {M} weights
 * @returns {M}
 */
export function sanitiseWorkingWeights(weights) {
  if (!weights || typeof weights !== "object") return weights;
  const entries = Object.entries(weights);
  const kept = entries.filter(([, kg]) => !isCorruptWorkingWeight(kg));
  return kept.length === entries.length ? weights : /** @type {M} */ (Object.fromEntries(kept));
}

/**
 * The weight a plan shows for a lift: the one order every surface resolves
 * by (session card, retro sheet, swap seed, the MCP programme). First of:
 *   1. the lifter's working weight for the lift;
 *   2. the cold start from the lift's muscle anchor (lifts that progress by
 *      load; not for bodyweight movements, whose kg is optional added load or
 *      assistance), snapped to the implement's grid like the engine's. The
 *      anchors are deriveMuscleAnchors over the lifter's history: reference
 *      lifts only;
 *   3. the bodyweight-derived start (`bodyweightStart`, which storage.js
 *      supplies: this module imports nothing);
 *   4. the template weight;
 *   5. null.
 * A pure bodyweight lift resolves to null: its W is not the lifter's.
 * @param {{ name?: string, weight?: number | null, loadType?: string } | null | undefined} ex
 * @param {{
 *   working?: Record<string, any> | null,
 *   bodyweight?: number | null,
 *   anchors?: Record<string, any> | null,
 *   template?: number | null,
 *   bodyweightStart?: ((name: string, bodyweight: number | null | undefined, template: number | null | undefined) => number | null) | null,
 * }} [opts]  template defaults to ex.weight
 * @returns {number | null}
 */
export function startWeightFor(ex, opts = {}) {
  const name = ex?.name;
  if (!name) return null;
  const { working = null, bodyweight = null, anchors = null, bodyweightStart = null } = opts;
  const template = opts.template === undefined ? (ex?.weight ?? null) : opts.template;
  const loadType = getLoadType(ex);
  if (loadType === "bodyweight") return null;
  const own = (obj, k) => (obj && typeof obj === "object" && Object.hasOwn(obj, k) ? obj[k] : undefined);
  const w = own(working, name);
  if (typeof w === "number" && !isCorruptWorkingWeight(w)) return w;
  const profile = getLiftProfile(name);
  if (profile.progressesByLoad && profile.primaryMuscle && !isBodyweightMovement(loadType)) {
    const kg = snapToImplement(coldStartFromAnchor(name, own(anchors, profile.primaryMuscle) || null), loadType);
    if (typeof kg === "number" && kg > 0) return kg;
  }
  const start = bodyweightStart ? bodyweightStart(name, bodyweight, template) : null;
  if (start != null) return start;
  return template ?? null;
}

// For testing — expose internal classifier
export const __test__ = { PROFILES, inferProfileFromName, REFERENCE_MUSCLE_OF, referenceMuscleOf, BODY_INCLUSIVE_REFERENCE_LIFTS };

// Infer the load type for an exercise from its name. Used when programme.js
// definitions don't carry an explicit `loadType` field — keeps that file clean
// and consolidates the rule here where it's auditable. (Moved from
// lib/storage.js, which re-exports it, so this module has no imports.)
//
// "loaded_bodyweight" is reserved for movements where adding weight is normal
// practice (pull-ups, dips, chin-ups, muscle-ups). The session UI shows a
// "+ kg" picker for these even though they default to bodyweight only.
//
// Accepts the exercise name; falls back to "external" for anything not matched.
export function inferLoadType(name) {
  if (!name) return "external";
  const n = name.toLowerCase();

  // Loaded bodyweight — add weight via belt/dip-belt/dumbbell-between-feet
  if (/(pull-?up|chin-?up|dip|muscle-?up)/.test(n)) {
    return "loaded_bodyweight";
  }

  // Pure bodyweight — adding weight is unusual or impractical
  // "leg curl" is deliberately NOT a blanket match (audit #58): machine/
  // seated/single-leg curls move external plates — only the ball/slider
  // family is genuinely bodyweight (nordic + copenhagen match separately).
  // Wall sit and bar/dead hang are isometric holds: the body is the load.
  if (/(plank|hold|wall\s*sit|(bar|dead)\s*hang|dead\s*bug|bird\s*dog|hollow|push-?up|crunch|(leg|knee)\s*raise|toes-?to-?bar|y-?t-?w|captain'?s\s*chair|row\s*\(trx|trx|nordic|copenhagen|glute\s*bridge|side\s*plank|(swiss\s*ball|stability\s*ball|slider)\s*leg\s*curl)/.test(n)) {
    // Some of these admit "loaded" variants but in casual lifting are typically BW
    return "bodyweight";
  }

  // Default — barbell, dumbbell, machine, cable
  return "external";
}

// ─── Shared helper: resolve load type for an exercise ────────────────────────
// Used by both the session-finalise logger (in pushSetToDraft) and the session
// screen render. Centralises the "honour ex.loadType if set, otherwise infer
// from name" pattern so both call sites can't drift.
export function getLoadType(ex) {
  return ex?.loadType || inferLoadType(ex?.name);
}

// Resolve a loadType for a SWAP_DB option (audit #58). Swap entries carry
// {name, eq, muscle, vid} but historically no loadType — the swapped-in
// exercise inherited the ORIGINAL slot's type via spread, so a Nordic Curl
// swapped over a Machine Ham Curl logged as "machine" (volume read the
// stale 35kg prefill instead of bodyweight math), and anything swapped
// over a per_db slot double-counted. Priority: explicit loadType on the
// option → its eq label → name inference.
const SINGLE_IMPLEMENT_DB = /(goblet|leg\s*curl|pullover|sumo\s*squat|between)/i;
export function swapLoadType(option) {
  if (!option) return "external";
  if (option.loadType) return option.loadType;
  switch (option.eq) {
    case "Barbell":    return "barbell";
    case "Machine":    return "machine";
    case "Cable":      return "total";
    case "Kettlebell": return "total";   // one bell, both hands
    case "Band":       return "total";   // nominal band "weight", 1× systemic
    case "Dumbbell":
      // Per-hand pairs double in volume math; single-implement DB moves don't.
      return SINGLE_IMPLEMENT_DB.test(option.name || "") ? "total" : "per_db";
    case "Bodyweight":
      // The label is explicit — do not re-derive it from the name. Inference
      // once swept every "…Raise" into bodyweight, and narrowing that regex
      // then dropped Single-Leg Calf Raise OUT of bodyweight. Honour the
      // label; the name is only still needed for the loaded/plain split,
      // because dips and pull-ups take a belt.
      return inferLoadType(option.name) === "loaded_bodyweight" ? "loaded_bodyweight" : "bodyweight";
    default:
      // "Equipment" (swiss ball, sliders…) and anything new: the name
      // inference distinguishes plain BW from loaded-BW and falls back to
      // external.
      return inferLoadType(option.name);
  }
}

// Real-world implement increments per loadType. Dumbbells rarely come in
// fractional kg — most racks step in whole kg from 2-30kg then 2.5kg above.
// Cable stacks are typically pinned at 2.5kg per plate. Barbells take micro-
// plates as small as 1.25kg. Bodyweight has no scale. Used by every drum that
// edits a weight so the scroll feels honest to what you can actually load.
/**
 * Snap a weight onto the increments the IMPLEMENT can actually express.
 *
 * The engine's steps are keyed by progression CATEGORY (STEP_SIZES,
 * roundToCategoryIncrement), which is a barbell-shaped assumption: 1.25kg is a
 * micro-plate. A DB Shoulder Press is category upper_push AND loadType per_db,
 * so ADD produced 12.5 -> 13.75 — a dumbbell that does not exist. The drum then
 * steps per_db in whole kg, so every later nudge preserved the .75 and the user
 * could never reach a real rung. (Boss report, 2026-08-15.)
 *
 * The grid is weightStepForLoadType — the same one the drum uses, so the
 * prescription and the picker cannot disagree about which weights exist.
 * @param {number|null|undefined} kg
 * @param {string|null|undefined} loadType
 */
export function snapToImplement(kg, loadType) {
  if (kg === null || kg === undefined || !Number.isFinite(kg)) return kg;
  if (!loadType) return kg;                       // unknown implement — leave it alone
  const step = weightStepForLoadType(loadType);
  if (!step) return kg;
  // 2dp guard: 0.1-family floats accumulate, and a 13.999999 prescription
  // renders as 14 but compares as 13.999999.
  return Math.round(Math.round(kg / step) * step * 100) / 100;
}

/**
 * The next rung up or down on the implement's grid — NOT "current + step".
 *
 * Adding a step to an off-grid weight walks the error along forever
 * (18.75 -> 19.75 -> 20.75). Moving to the next RUNG lands on the grid on the
 * very first press and stays there: 18.75 + goes to 19, not 20. On an
 * already-clean weight the two are identical, which is most of the time —
 * the difference only shows when something upstream has gone off-grid, and
 * that is exactly when it matters.
 * @param {number} kg
 * @param {string|null|undefined} loadType
 * @param {number} dir  +1 up, -1 down
 */
export function nextRung(kg, loadType, dir) {
  const step = weightStepForLoadType(loadType);
  if (!Number.isFinite(kg) || !step) return kg;
  const idx = kg / step;
  // Epsilon so a weight already sitting exactly on a rung still moves.
  const target = dir > 0 ? Math.floor(idx + 1e-9) + 1 : Math.ceil(idx - 1e-9) - 1;
  return Math.max(0, Math.round(target * step * 100) / 100);
}

/**
 * Is the movement itself bodyweight, loaded or not? Distinct from
 * acceptsAddedWeight: a Pull-Up is both, and bodyweight is its default reading.
 * @param {string | null | undefined} loadType
 */
export function isBodyweightMovement(loadType) {
  return loadType === "bodyweight"
    || loadType === "loaded_bodyweight"
    || loadType === "loaded_bw"
    || loadType === "assisted_bodyweight";
}

/**
 * Does this lift accept an external load? One derivation for every surface.
 * A null programme weight means "no prescribed starting load", never
 * "cannot be loaded" — weighted pull-ups and dips carry null.
 * @param {string | null | undefined} loadType
 */
export function acceptsAddedWeight(loadType) {
  return loadType !== "bodyweight";
}

/**
 * Does this lift take an OPTIONAL added load — a vest, a plate — on top of a
 * movement whose load is the body itself? Distinct from acceptsAddedWeight,
 * which marks lifts where the weight is inherent to the lift.
 * @param {string | null | undefined} loadType
 */
export function acceptsOptionalWeight(loadType) {
  return loadType === "bodyweight";
}

/**
 * Does the set card PRESENT added weight as optional ("Bodyweight · 80 kg"
 * plus a "+ kg · optional" chip, a drum wheel where 0 reads "none")? Pure and
 * loaded bodyweight alike, so a superset pairing the two reads the same.
 * Presentation only: where the kg is stored is acceptsOptionalWeight's call
 * (pure bodyweight: its own store; loaded bodyweight: the working weight).
 * @param {string | null | undefined} loadType
 */
export function usesOptionalChrome(loadType) {
  return loadType === "bodyweight"
    || loadType === "loaded_bodyweight"
    || loadType === "loaded_bw";
}

/**
 * The added kg to LOG (and show) for a pure bodyweight lift: the stored
 * optional load when above zero, else null. Null keeps a no-vest set exactly
 * what it was before added loads existed.
 * @param {Record<string, {kg: number, updatedAt?: string}> | null | undefined} addedLoads
 * @param {string} liftName
 * @returns {number | null}
 */
export function addedLoadFor(addedLoads, liftName) {
  const kg = addedLoads?.[liftName]?.kg;
  return typeof kg === "number" && Number.isFinite(kg) && kg > 0 ? kg : null;
}

/**
 * The added kg a LOGGED set carried, or null. A pure bodyweight set's weight
 * counts only when its cached effective load proves it was worn
 * (effectiveLoad = bodyweightUsed + weight). Before added loads existed a
 * stale working weight could be logged there while the effective load stayed
 * the body alone. A vest set logged without a known bodyweight reads as none:
 * it under-reports, never over-reports. Any other load type: the weight when
 * above zero.
 * @param {{weight?: number|null, bodyweightUsed?: number|null, effectiveLoad?: number|null} | null | undefined} set
 * @param {string | null | undefined} loadType
 * @returns {number | null}
 */
export function loggedAddedKg(set, loadType) {
  const w = set?.weight;
  if (typeof w !== "number" || !(w > 0)) return null;
  if (loadType !== "bodyweight") return w;
  const bw = set?.bodyweightUsed, eff = set?.effectiveLoad;
  return typeof bw === "number" && typeof eff === "number" && Math.abs(eff - bw - w) < 0.01 ? w : null;
}

export function weightStepForLoadType(lt) {
  if (lt === "per_db")            return 1;     // most DB racks step in whole kg
  // Pin-loaded stacks. `machine` used to fall through to the barbell default
  // and pick up 1.25kg micro-plate steps, which a pin cannot express — a
  // Machine Hamstring Curl was being prescribed 35.5kg (boss report,
  // 2026-08-15). Same family as cable, same grid.
  if (lt === "cable" || lt === "total" || lt === "machine") return 2.5;
  if (lt === "bodyweight" || lt === "loaded_bodyweight" || lt === "assisted_bodyweight") return 1.25;
  return 1.25;  // barbell / external default — micro-plates are real here
}

// Detect a "timed" prescription string like "20s", "30sec", "1m". Returns
// either { seconds: 20 } for a parseable duration or null for everything
// else. Lets the session screen show "20s · hold" instead of "20 reps",
// and lets the drum edit overlay swap its unit to seconds. The string
// form lives in the pool data (L-Sit Hold reps:"20s"); when a user
// overrides via the drum we store an integer alongside — same shape as
// numeric reps — and treat it as seconds whenever the prescribed value
// was originally timed.
export function parseTimedReps(reps) {
  if (typeof reps !== "string") return null;
  const m = reps.trim().match(/^(\d+)\s*(s|sec|second|seconds|m|min|minute|minutes)$/i);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  const unit = m[2].toLowerCase();
  const seconds = unit.startsWith("m") ? n * 60 : n;
  return { seconds };
}


// What does the number the user types represent? Resolves the per-DB vs
// total-load ambiguity the picker has historically left implicit. Two
// vocabularies coexist: programme.js entries carry "barbell"/"per_db"/
// "total"/"machine"/"loaded_bw"/"bodyweight"; storage.js inference can
// also produce "external"/"loaded_bodyweight"/"assisted_bodyweight" for
// exercises without an explicit programme.js loadType. We cover both.
// "bodyweight" intentionally has no caption — the picker hides the weight
// field entirely for those.
export const WEIGHT_CAPTIONS = {
  barbell:               "weight on the bar",
  per_db:                "weight per dumbbell",
  total:                 "total weight",
  machine:               "machine stack weight",
  loaded_bw:             "added weight",
  loaded_bodyweight:     "added weight",
  assisted_bodyweight:   "band assistance",
};

// A logged top set's kg, only where it means what this lift's kg means.
// A pure bodyweight set's weight counts only as a proven added load
// (loggedAddedKg), and only on a lift that takes one. A body-loaded set on a
// loaded lift (a travel session) says nothing about its bar or dumbbell
// weight. The session's last-time cell, its history sheet and
// Home's main-lift card all read this.
export function loggedKgFor(top, optionalWeight) {
  if (!top) return null;
  if (top.loadType === "bodyweight") return optionalWeight ? loggedAddedKg(top, "bodyweight") : null;
  return top.weight ?? null;
}
