import { describe, expect, it, vi } from "vitest";

const ctx = { params: Promise.resolve({ address: "0x0000000000000000000000000000000000000001" }) };
const url = "http://localhost/api/v1/x";

describe("flag off: the wallet tool APIs answer 404", () => {
  it("allowances, earnings and ladder", async () => {
    for (const f of ["ALLOWANCES", "EARNINGS", "LADDER"]) process.env[`NEXT_PUBLIC_FEATURE_${f}`] = "";
    vi.resetModules();
    const allowances = await import("../app/api/v1/allowances/[address]/route");
    const earnings = await import("../app/api/v1/earnings/[address]/route");
    const ladder = await import("../app/api/v1/ladder/prepare/route");
    expect((await allowances.GET(new Request(url), ctx)).status).toBe(404);
    expect((await earnings.GET(new Request(url), ctx)).status).toBe(404);
    expect((await ladder.POST(new Request(url, { method: "POST", body: "{}" }))).status).toBe(404);
  });
});
