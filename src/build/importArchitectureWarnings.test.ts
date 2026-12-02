import { describe, expect, it, vi } from "vitest";
import {
  classifyImportArchitectureWarning,
  createImportArchitectureOnWarn,
  importArchitectureWarningError,
} from "./importArchitectureWarnings";

describe("import architecture warning detection", () => {
  it("detects circular dependency warnings by Rollup code", () => {
    expect(classifyImportArchitectureWarning({
      code: "CIRCULAR_DEPENDENCY",
      message: "a.js -> b.js -> a.js",
    })).toBe("circular");
  });

  it("detects circular dependency warnings by message", () => {
    expect(classifyImportArchitectureWarning({
      message: "Circular dependency:\r\na.js -> b.js -> a.js",
    })).toBe("circular");
  });

  it("detects mixed static/dynamic imports by code", () => {
    expect(classifyImportArchitectureWarning({
      code: "MODULE_IS_BOTH_STATIC_AND_DYNAMIC",
      message: "feature.js",
    })).toBe("mixed-import");
  });

  it("detects mixed static/dynamic imports by the standard Rollup message", () => {
    expect(classifyImportArchitectureWarning({
      message:
        "feature.js is dynamically imported by App.tsx, but also statically imported by shell.ts; dynamic import will not move this module into another chunk.",
    })).toBe("mixed-import");
  });

  it("does not reject an intentional lazy-only import warning", () => {
    expect(classifyImportArchitectureWarning({
      message: "feature.js is dynamically imported by App.tsx.",
    })).toBe("none");
  });

  it("returns actionable circular and mixed-import errors", () => {
    expect(importArchitectureWarningError({
      code: "CIRCULAR_DEPENDENCY",
      message: "a.js -> b.js -> a.js",
    })?.message).toContain("circular dependency");

    expect(importArchitectureWarningError({
      message:
        "feature.js is dynamically imported by App.tsx, but also statically imported by shell.ts",
    })?.message).toContain("mixed static/dynamic import");
  });

  it("throws for architecture violations and forwards unrelated warnings", () => {
    const warn = vi.fn();
    const onWarn = createImportArchitectureOnWarn(warn);

    expect(() => onWarn({
      code: "CIRCULAR_DEPENDENCY",
      message: "a.js -> b.js -> a.js",
    })).toThrow("circular dependency");

    onWarn({ code: "UNUSED_EXTERNAL_IMPORT", message: "example warning" });
    expect(warn).toHaveBeenCalledOnce();
  });
});

