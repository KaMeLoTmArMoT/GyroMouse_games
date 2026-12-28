import { describe, expect, it } from "vitest";
import { tacticalIconShape } from "./shipRenderer";

describe("tacticalIconShape", () => {
  it("distinguishes mosquitoes, bombers, and corvettes", () => {
    expect(tacticalIconShape("mosquito")).toBe("dart");
    expect(tacticalIconShape("torpedo_bomber")).toBe("delta");
    expect(tacticalIconShape("corvette")).toBe("corvette");
    expect(tacticalIconShape(undefined)).toBe("arrow");
  });
});
