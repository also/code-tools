import { describe, expect, test } from "@jest/globals";
import { readObject, writeObject } from "./builder";

const { applyMappings } =
  require("../lib/transform") as typeof import("./transform");

describe("applyMappings", () => {
  /**
   * applyMappings chains two source maps together.
   *
   * Use case: You have:
   *   - minified.js -> formatted.js (finalMappings)
   *   - formatted.js -> original.ts (intermediateMappings)
   *
   * Result: minified.js -> original.ts
   */

  test("chains two simple mappings together", () => {
    // Scenario: minified (0,0) -> formatted (0,0) -> original (0,5)
    const finalMappings = new Int32Array(6);
    writeObject(finalMappings, 0, {
      generatedLine: 0,
      generatedColumn: 0,
      sourceIndex: 0,
      originalLine: 0, // points to formatted line 0
      originalColumn: 0, // points to formatted col 0
    });

    const intermediateMappings = new Int32Array(6);
    writeObject(intermediateMappings, 0, {
      generatedLine: 0, // formatted line 0
      generatedColumn: 0, // formatted col 0
      sourceIndex: 0,
      originalLine: 0,
      originalColumn: 5, // maps to original col 5
    });

    const result = applyMappings(finalMappings, intermediateMappings);

    // Now finalMappings should point directly to original
    expect(readObject(result.mappings, 0)).toEqual({
      generatedLine: 0,
      generatedColumn: 0,
      sourceIndex: 0,
      originalLine: 0,
      originalColumn: 5, // Updated to point to original
      nameIndex: -1,
    });
  });

  test("preserves name index from intermediate mapping", () => {
    const finalMappings = new Int32Array(6);
    writeObject(finalMappings, 0, {
      generatedLine: 0,
      generatedColumn: 0,
      sourceIndex: 0,
      originalLine: 0,
      originalColumn: 0,
    });

    const intermediateMappings = new Int32Array(6);
    writeObject(intermediateMappings, 0, {
      generatedLine: 0,
      generatedColumn: 0,
      sourceIndex: 0,
      originalLine: 5,
      originalColumn: 10,
      nameIndex: 3, // Has a name
    });

    const result = applyMappings(finalMappings, intermediateMappings);

    expect(readObject(result.mappings, 0).nameIndex).toBe(3);
  });

  test("updates source index from intermediate mapping", () => {
    const finalMappings = new Int32Array(6);
    writeObject(finalMappings, 0, {
      generatedLine: 0,
      generatedColumn: 0,
      sourceIndex: 0, // Initially points to intermediate source 0
      originalLine: 0,
      originalColumn: 0,
    });

    const intermediateMappings = new Int32Array(6);
    writeObject(intermediateMappings, 0, {
      generatedLine: 0,
      generatedColumn: 0,
      sourceIndex: 2, // Points to original source 2
      originalLine: 10,
      originalColumn: 20,
    });

    const result = applyMappings(finalMappings, intermediateMappings);

    expect(readObject(result.mappings, 0).sourceIndex).toBe(2);
    expect(result.sourceLengths).toEqual([undefined, undefined, 1]);
  });

  test("marks mapping as unmapped when intermediate line doesn't match", () => {
    const finalMappings = new Int32Array(6);
    writeObject(finalMappings, 0, {
      generatedLine: 0,
      generatedColumn: 0,
      sourceIndex: 0,
      originalLine: 5, // Points to formatted line 5
      originalColumn: 0,
    });

    // Intermediate mapping only has line 0, not line 5
    const intermediateMappings = new Int32Array(6);
    writeObject(intermediateMappings, 0, {
      generatedLine: 0, // Only line 0 is mapped
      generatedColumn: 0,
      sourceIndex: 0,
      originalLine: 0,
      originalColumn: 0,
    });

    const result = applyMappings(finalMappings, intermediateMappings);

    // Should become unmapped (sourceIndex = -1)
    expect(readObject(result.mappings, 0).sourceIndex).toBe(-1);
  });

  test("handles multiple mappings", () => {
    // Two final mappings
    const finalMappings = new Int32Array(12);
    writeObject(finalMappings, 0, {
      generatedLine: 0,
      generatedColumn: 0,
      sourceIndex: 0,
      originalLine: 0,
      originalColumn: 0,
    });
    writeObject(finalMappings, 6, {
      generatedLine: 0,
      generatedColumn: 5,
      sourceIndex: 0,
      originalLine: 0,
      originalColumn: 10,
    });

    // Two intermediate mappings
    const intermediateMappings = new Int32Array(12);
    writeObject(intermediateMappings, 0, {
      generatedLine: 0,
      generatedColumn: 0,
      sourceIndex: 0,
      originalLine: 1,
      originalColumn: 0,
    });
    writeObject(intermediateMappings, 6, {
      generatedLine: 0,
      generatedColumn: 10,
      sourceIndex: 0,
      originalLine: 2,
      originalColumn: 5,
    });

    const result = applyMappings(finalMappings, intermediateMappings);

    // First mapping: formatted (0,0) -> original (1,0)
    expect(readObject(result.mappings, 0).originalLine).toBe(1);
    expect(readObject(result.mappings, 0).originalColumn).toBe(0);

    // Second mapping: formatted (0,10) -> original (2,5)
    // findNearestMapping finds the closest mapping at or before the position
    expect(readObject(result.mappings, 6).originalLine).toBe(2);
    expect(readObject(result.mappings, 6).originalColumn).toBe(5);
  });

  test("tracks source lengths correctly", () => {
    const finalMappings = new Int32Array(12);
    writeObject(finalMappings, 0, {
      generatedLine: 0,
      generatedColumn: 0,
      sourceIndex: 0,
      originalLine: 0,
      originalColumn: 0,
    });
    writeObject(finalMappings, 6, {
      generatedLine: 0,
      generatedColumn: 5,
      sourceIndex: 0,
      originalLine: 0,
      originalColumn: 5,
    });

    const intermediateMappings = new Int32Array(12);
    writeObject(intermediateMappings, 0, {
      generatedLine: 0,
      generatedColumn: 0,
      sourceIndex: 0,
      originalLine: 0,
      originalColumn: 0,
    });
    writeObject(intermediateMappings, 6, {
      generatedLine: 0,
      generatedColumn: 5,
      sourceIndex: 1, // Different source
      originalLine: 0,
      originalColumn: 0,
    });

    const result = applyMappings(finalMappings, intermediateMappings);

    expect(result.sourceLengths).toEqual([1, 1]);
    expect(result.maxSourceLength).toBe(1);
  });

  test("finds nearest mapping when exact match not available", () => {
    const finalMappings = new Int32Array(6);
    writeObject(finalMappings, 0, {
      generatedLine: 0,
      generatedColumn: 0,
      sourceIndex: 0,
      originalLine: 0,
      originalColumn: 3, // Looking for col 3
    });

    // Intermediate has mappings at col 0 and col 5, not col 3
    const intermediateMappings = new Int32Array(12);
    writeObject(intermediateMappings, 0, {
      generatedLine: 0,
      generatedColumn: 0, // col 0
      sourceIndex: 0,
      originalLine: 10,
      originalColumn: 0,
    });
    writeObject(intermediateMappings, 6, {
      generatedLine: 0,
      generatedColumn: 5, // col 5
      sourceIndex: 0,
      originalLine: 20,
      originalColumn: 0,
    });

    const result = applyMappings(finalMappings, intermediateMappings);

    // Should find the mapping at col 0 (nearest before col 3)
    expect(readObject(result.mappings, 0).originalLine).toBe(10);
  });
});
