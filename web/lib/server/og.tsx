import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";

/** Share image frame: every page draws the same card with its own words. Numbers passed in are read from their source. */
export const OG_SIZE = { width: 1200, height: 630 };

export async function ogCard({ title, sub, facts }: { title: [string, string]; sub: string; facts: string[] }) {
  const mark = `data:image/svg+xml;base64,${(await readFile(join(process.cwd(), "public", "netrona-icon.svg"))).toString("base64")}`;
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", background: "#0a0e17", color: "#e8ebf2", padding: 72, fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
          <img src={mark} width={56} height={56} alt="" />
          <span style={{ fontSize: 40, letterSpacing: 6 }}>NETRONA</span>
        </div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <span style={{ fontSize: 66, lineHeight: 1.04, textTransform: "uppercase", letterSpacing: -1 }}>{title[0]}</span>
          <span style={{ fontSize: 66, lineHeight: 1.04, textTransform: "uppercase", color: "#ff6b2c" }}>{title[1]}</span>
          <span style={{ marginTop: 28, fontSize: 26, color: "#a3abbd" }}>{sub}</span>
        </div>
        <div style={{ display: "flex", gap: 36, fontSize: 26, color: "#a3abbd" }}>
          {facts.map((f) => (
            <span key={f}>{f}</span>
          ))}
        </div>
      </div>
    ),
    OG_SIZE,
  );
}
