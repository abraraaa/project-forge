// app/llms-full.txt/route.js
// The long form of /llms.txt: description, volume table, anatomy rankings
// and the exercise library, generated from the same data as the pages.

import { buildLlmsFull } from "@/lib/llms-doc";

export const dynamic = "force-static";

export function GET() {
  return new Response(buildLlmsFull(), {
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}
