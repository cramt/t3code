import { describe, expect, it } from "vite-plus/test";

import { applyAuthorNamePrefix, normalizeAuthorName } from "./authorName.ts";

describe("normalizeAuthorName", () => {
  it("collapses whitespace so a name cannot span lines", () => {
    expect(normalizeAuthorName("  alex\nthe   builder ")).toBe("alex the builder");
  });

  it("truncates absurd names", () => {
    expect(normalizeAuthorName("x".repeat(200))).toHaveLength(32);
  });

  it("treats missing names as empty", () => {
    expect(normalizeAuthorName(null)).toBe("");
  });
});

describe("applyAuthorNamePrefix", () => {
  it("prefixes the prompt with the name", () => {
    expect(applyAuthorNamePrefix("ship it", "alex")).toBe("[alex] ship it");
  });

  it("passes the text through when no name is set", () => {
    expect(applyAuthorNamePrefix("ship it", "")).toBe("ship it");
  });

  it("does not double-prefix already formatted text", () => {
    expect(applyAuthorNamePrefix("[alex] ship it", "alex")).toBe("[alex] ship it");
  });

  it("still prefixes when someone else's name is already in the text", () => {
    expect(applyAuthorNamePrefix("[sam] ship it", "alex")).toBe("[alex] [sam] ship it");
  });

  it("leaves an empty prompt empty", () => {
    expect(applyAuthorNamePrefix("   ", "alex")).toBe("");
  });
});
