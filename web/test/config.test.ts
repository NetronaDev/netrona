import { describe, expect, it } from "vitest";
import { parseGithub } from "@/lib/config";

describe("parseGithub", () => {
  it("keeps github.com owner and owner/repo links", () => {
    expect(parseGithub("https://github.com/NetronaDev/netrona")).toBe("https://github.com/NetronaDev/netrona");
    expect(parseGithub(" https://github.com/NetronaDev/netrona/ ")).toBe("https://github.com/NetronaDev/netrona");
    expect(parseGithub("https://www.github.com/NetronaDev")).toBe("https://github.com/NetronaDev");
  });

  it("hides anything else", () => {
    for (const v of [null, undefined, "", "http://github.com/a/b", "https://gitlab.com/a/b", "https://github.com.evil.io/a/b", "https://github.com/a/b/tree/main", "javascript:alert(1)", "https://github.com/bad name/x"]) {
      expect(parseGithub(v)).toBeNull();
    }
  });
});
