// The home page is the app shell. ForgeApp mounts client-only — its first
// render is localStorage-determined, which no server render can match (see
// components/client-shells.jsx for the measured history).
//
// Which left the served HTML with a <title> and nothing else: measured
// 2026-08-17, the crawlable body of "/" was one CSS rule. Google renders JS
// and sees the real page; crawlers that do not — Bing among them — saw an
// empty document, which is why the repo's GitHub page outranked the site for
// its own name.
//
// The <noscript> carries no heading: the launch masthead is plain HTML too,
// so a second h1 would mean two. The first paragraph says what Heatwayve is.
// What follows are the links onward to the server-rendered tiers.
import Link from "next/link";
import { HOME_PITCH } from "@/lib/site";
import { ForgeAppShell } from "@/components/client-shells";

const LINK = { color: "var(--ink)", textDecoration: "underline", textUnderlineOffset: 3 };

export default function Page() {
  return (
    <>
      <noscript>
        <div style={{ padding: "40px 24px", maxWidth: 430, margin: "0 auto" }}>
          <p>{HOME_PITCH}</p>
          <p>
            The app itself needs JavaScript &mdash; a three-day A/B/C rotation
            that progresses from how hard your sets actually felt, holding every
            muscle&rsquo;s weekly volume against the MEV/MAV/MRV landmarks.
            These pages do not:
          </p>
          <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
            <li style={{ marginTop: 12 }}>
              <Link href="/library" style={LINK}>The exercise library</Link> — every movement, with
              the weighted per-muscle contributions the volume audit computes
              with, its tempo prescription and approved alternatives.
            </li>
            <li style={{ marginTop: 12 }}>
              <Link href="/anatomy" style={LINK}>Explore your anatomy</Link> — one page per muscle,
              ranking every movement by the share of a set it genuinely credits.
            </li>
            <li style={{ marginTop: 12 }}>
              <Link href="/volume-landmarks" style={LINK}>Volume landmarks</Link> — what MEV, MAV
              and MRV mean, and the per-muscle weekly set targets behind them.
            </li>
            <li style={{ marginTop: 12 }}>
              <Link href="/progressive-overload" style={LINK}>Progressive overload</Link> — why you
              don&rsquo;t have to train to failure, and how the next session earns its weight.
            </li>
            <li style={{ marginTop: 12 }}>
              <Link href="/why-one-programme" style={LINK}>Why one programme</Link> — the few
              variables that build strength and muscle, and why we tune one programme instead of selling fifty.
            </li>
            <li style={{ marginTop: 12 }}>
              Compared with <Link href="/compare/hevy" style={LINK}>Hevy</Link>,{" "}
              <Link href="/compare/strong" style={LINK}>Strong</Link> and{" "}
              <Link href="/compare/rp-hypertrophy" style={LINK}>RP Hypertrophy</Link> — who should pick which.
            </li>
            <li style={{ marginTop: 12 }}>
              <Link href="/privacy" style={LINK}>Privacy</Link> — what we hold, and how to delete it.
            </li>
          </ul>
        </div>
      </noscript>
      <ForgeAppShell />
    </>
  );
}
