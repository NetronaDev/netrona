import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { getRegistry } from "@/lib/server/data";
import { site } from "@/lib/config";

export const alt = `${site.name} · ${site.tagline}`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function OG() {
  const registry = await getRegistry();
  const mark = `data:image/svg+xml;base64,${(await readFile(join(process.cwd(), "public", "netrona-icon.svg"))).toString("base64")}`;
  const executable = registry.protocols.filter((p) => p.integration === "supported").length;
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", background: "#0a0e17", color: "#e8ebf2", padding: 72, fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
          <img src={mark} width={56} height={56} alt="" />
          <span style={{ fontSize: 40, letterSpacing: 6 }}>NETRONA</span>
        </div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <span style={{ fontSize: 66, lineHeight: 1.04, textTransform: "uppercase", letterSpacing: -1 }}>Every Robinhood Chain</span>
          <span style={{ fontSize: 66, lineHeight: 1.04, textTransform: "uppercase", color: "#ff6b2c" }}>protocol, wired together.</span>
          <span style={{ marginTop: 28, fontSize: 26, color: "#a3abbd" }}>Factory discovery · eth_simulateV1 · atomic NetronaRouter execution</span>
        </div>
        <div style={{ display: "flex", gap: 36, fontSize: 26, color: "#a3abbd" }}>
          <span>{registry.protocols.length} protocols indexed</span>
          <span>{executable} executable</span>
        </div>
      </div>
    ),
    size,
  );
}
