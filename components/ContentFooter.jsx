import Link from "next/link";
import { T } from "@/lib/tokens";

// The content pages already close with a 13px ink-2 line and underlined
// ink links. This is that line, as a footer, with the public sections.
const LINK = { color: T.ink, textDecoration: "underline", textUnderlineOffset: 3, display: "inline-flex", alignItems: "center", justifyContent: "center", minHeight: 44, minWidth: 44 };

const LINKS = [
  ["/library", "Exercise library"],
  ["/anatomy", "Anatomy"],
  ["/volume-landmarks", "Volume landmarks"],
  ["/progressive-overload", "Progressive overload"],
  ["/compare/hevy", "vs Hevy"],
  ["/compare/strong", "vs Strong"],
  ["/compare/rp-hypertrophy", "vs RP Hypertrophy"],
  ["/privacy", "Privacy"],
];

export default function ContentFooter() {
  // Each link is a 44px row-height target; the dots sit between them.
  return (
    <footer style={{ marginTop: 40, fontSize: 13, color: T.ink2, fontFamily: T.text, display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: 8 }}>
      {LINKS.map(([href, label], i) => (
        <span key={href} style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
          {i > 0 ? <span aria-hidden="true">·</span> : null}
          <Link href={href} style={LINK}>{label}</Link>
        </span>
      ))}
    </footer>
  );
}
