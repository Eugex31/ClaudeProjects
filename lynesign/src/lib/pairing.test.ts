import { describe, it, expect } from "vitest";
import {
  generateLicenseCode,
  generatePairingCode,
  hashDeviceToken,
  newDeviceToken,
  normalizeCode,
} from "@/lib/pairing";

describe("pairing", () => {
  it("codes are 8 chars and avoid ambiguous glyphs", () => {
    for (let i = 0; i < 50; i++) {
      const c = generatePairingCode();
      expect(c).toMatch(/^[A-Z2-9]{8}$/);
      expect(c).not.toMatch(/[O0I1]/);
    }
  });
  it("license codes are 12 chars of the same alphabet", () => {
    for (let i = 0; i < 50; i++) {
      expect(generateLicenseCode()).toMatch(/^[A-HJ-NP-Z2-9]{12}$/);
    }
  });
  it("a typed code is read without case, spaces or dashes", () => {
    expect(normalizeCode(" abcd-efgh-jklm ")).toBe("ABCDEFGHJKLM");
    expect(normalizeCode("ABCD EFGH JKLM")).toBe("ABCDEFGHJKLM");
  });
  it("hash is stable and token round-trips", () => {
    const { raw, hash } = newDeviceToken();
    expect(hashDeviceToken(raw)).toBe(hash);
  });
});
