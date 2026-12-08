import Link from "next/link";
import { T } from "@/lib/tokens";

// The content pages already close with a 13px ink-2 line and underlined
// ink links. This is that line, as a footer, with the public sections.
const LINK = { color: T.ink, textDecoration: "underline", textUnderlineOffset: 3, display: "inline-flex", alignItems: "center", justifyContent: "center", minHeight: 44, minWidth: 44 };

const DOT = 16;

const LINKS = [
  ["/library", "Exercise library"],
  ["/anatomy", "Anatomy"],
  ["/volume-landmarks", "Volume landmarks"],
  ["/progressive-overload", "Progressive overload"],
  ["/why-one-programme", "Why one programme"],
  ["/compare/hevy", "vs Hevy"],
  ["/compare/strong", "vs Strong"],
  ["/compare/rp-hypertrophy", "vs RP Hypertrophy"],
  ["/privacy", "Privacy"],
];

export default function ContentFooter() {
  // Each link is a 44px row-height target with its dot in front. The row is
  // pulled left by one dot's width and the footer clips it, so a dot that
  // lands at the start of a wrapped line is hidden. 4px of padding on every
  // side (cancelled by the margin) keeps focus rings inside the clip.
  return (
    <footer style={{ margin: "36px -4px -4px", padding: 4, overflow: "hidden", fontSize: 13, color: T.ink2, fontFamily: T.text }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", marginLeft: -DOT }}>
        {LINKS.map(([href, label]) => (
          <span key={href} style={{ display: "inline-flex", alignItems: "center" }}>
            <span aria-hidden="true" style={{ width: DOT, textAlign: "center" }}>·</span>
            <Link href={href} style={LINK}>{label}</Link>
          </span>
        ))}
      </div>
    </footer>
  );
}
