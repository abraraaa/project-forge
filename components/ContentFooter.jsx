import Link from "next/link";
import { T } from "@/lib/tokens";

// The content pages already close with a 13px ink-2 line and underlined
// ink links. This is that line, as a footer, with the public sections.
const LINK = { color: T.ink, textDecoration: "underline", textUnderlineOffset: 3 };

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
  return (
    <footer style={{ marginTop: 48, fontSize: 13, color: T.ink2, fontFamily: T.text, lineHeight: 1.6 }}>
      {LINKS.map(([href, label], i) => (
        <span key={href}>
          {i > 0 ? " · " : null}
          <Link href={href} style={LINK}>{label}</Link>
        </span>
      ))}
    </footer>
  );
}
