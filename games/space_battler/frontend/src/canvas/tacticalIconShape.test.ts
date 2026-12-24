import { describe, expect, it } from "vitest";
import { tacticalIconShape } from "./shipRenderer";

describe("tacticalIconShape", () => {
  it("distinguishes mosquitoes from bombers", () => {
    expect(tacticalIconShape("mosquito")).toBe("dart");
    expect(tacticalIconShape("torpedo_bomber")).toBe("delta");
    expect(tacticalIconShape(undefined)).toBe("arrow");
  });
});
