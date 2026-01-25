import { describe, expect, test } from "@jest/globals";
import {
  getIndices,
  toPoint,
  simplifyCoverage,
  mapCoverageWithMappings,
  makeOriginalCoverage,
  coverageToMappings,
  MappedCoverage,
} from "./index";
import { V8Coverage, ChromeBasicCoverage } from "./types";
import { writeObject } from "@also/source-maps/lib/builder";

describe("getIndices", () => {
  test("finds indices", () => {
    expect(getIndices("")).toEqual([1]);
    expect(getIndices("hello\nworld")).toEqual([6, 12]);
  });
});

describe("toPoint", () => {
  test("returns undefined out of range", () => {
    expect(toPoint([], 0)).toBeUndefined();

    expect(toPoint([1], -1)).toBeUndefined();

    expect(toPoint([1], 2)).toBeUndefined();
  });

  const indices = getIndices("hello\nworld");

  test("finds points", () => {
    expect(toPoint(indices, 0)).toEqual({ line: 0, column: 0, offset: 0 });

    expect(toPoint(indices, 1)).toEqual({ line: 0, column: 1, offset: 1 });

    expect(toPoint(indices, 5)).toEqual({ line: 0, column: 5, offset: 5 });

    expect(toPoint(indices, 6)).toEqual({ line: 1, column: 0, offset: 6 });

    expect(toPoint(indices, 11)).toEqual({ line: 1, column: 5, offset: 11 });

    expect(toPoint(indices, 12)).toBeUndefined();
  });
});

describe("simplifyCoverage", () => {
  test("converts simple V8 coverage to flat ranges", () => {
    const v8Coverage: V8Coverage = {
      scriptId: "1",
      url: "test.js",
      functions: [
        {
          functionName: "test",
          isBlockCoverage: true,
          ranges: [{ startOffset: 0, endOffset: 0, count: 1 }],
        },
      ],
    };

    // Override with actual values for testing
    (v8Coverage.functions[0].ranges as any) = [
      { startOffset: 10, endOffset: 50, count: 1 },
    ];

    const result = simplifyCoverage(v8Coverage);

    expect(result.url).toBe("test.js");
    expect(result.ranges).toEqual([{ start: 10, end: 50 }]);
  });

  test("merges adjacent covered ranges", () => {
    const v8Coverage: V8Coverage = {
      scriptId: "1",
      url: "test.js",
      functions: [
        {
          functionName: "fn1",
          isBlockCoverage: true,
          ranges: [{ startOffset: 0, endOffset: 0, count: 1 }],
        },
        {
          functionName: "fn2",
          isBlockCoverage: true,
          ranges: [{ startOffset: 0, endOffset: 0, count: 1 }],
        },
      ],
    };

    // Two adjacent ranges that should be merged
    (v8Coverage.functions[0].ranges as any) = [
      { startOffset: 0, endOffset: 50, count: 1 },
    ];
    (v8Coverage.functions[1].ranges as any) = [
      { startOffset: 50, endOffset: 100, count: 1 },
    ];

    const result = simplifyCoverage(v8Coverage);

    // Should merge into one range
    expect(result.ranges).toEqual([{ start: 0, end: 100 }]);
  });

  test("flattens nested ranges (inner range with higher count)", () => {
    const v8Coverage: V8Coverage = {
      scriptId: "1",
      url: "test.js",
      functions: [
        {
          functionName: "outer",
          isBlockCoverage: true,
          ranges: [{ startOffset: 0, endOffset: 0, count: 1 }],
        },
      ],
    };

    // Nested ranges: outer (count 1) contains inner (count 2)
    (v8Coverage.functions[0].ranges as any) = [
      { startOffset: 0, endOffset: 100, count: 1 },
      { startOffset: 20, endOffset: 80, count: 2 },
    ];

    const result = simplifyCoverage(v8Coverage);

    // Both are covered (count > 0), so result should be the full range
    expect(result.ranges).toEqual([{ start: 0, end: 100 }]);
  });

  test("excludes uncovered ranges (count: 0)", () => {
    const v8Coverage: V8Coverage = {
      scriptId: "1",
      url: "test.js",
      functions: [
        {
          functionName: "fn",
          isBlockCoverage: true,
          ranges: [{ startOffset: 0, endOffset: 0, count: 1 }],
        },
      ],
    };

    // Range with count 0 should be excluded
    (v8Coverage.functions[0].ranges as any) = [
      { startOffset: 0, endOffset: 50, count: 0 },
      { startOffset: 50, endOffset: 100, count: 1 },
    ];

    const result = simplifyCoverage(v8Coverage);

    expect(result.ranges).toEqual([{ start: 50, end: 100 }]);
  });

  test("filters out very small ranges (length <= 1)", () => {
    const v8Coverage: V8Coverage = {
      scriptId: "1",
      url: "test.js",
      functions: [
        {
          functionName: "fn",
          isBlockCoverage: true,
          ranges: [{ startOffset: 0, endOffset: 0, count: 1 }],
        },
      ],
    };

    (v8Coverage.functions[0].ranges as any) = [
      { startOffset: 10, endOffset: 11, count: 1 }, // Length 1, will be filtered
      { startOffset: 20, endOffset: 30, count: 1 }, // Length 10, kept
    ];

    const result = simplifyCoverage(v8Coverage);

    expect(result.ranges).toEqual([{ start: 20, end: 30 }]);
  });
});

describe("mapCoverageWithMappings", () => {
  test("maps coverage ranges through source map", () => {
    // Source code: "ab\ncd" (5 chars including newline)
    const source = "ab\ncd";
    const indices = getIndices(source);

    // Coverage: bytes 0-2 are covered (first line "ab")
    const coverage: ChromeBasicCoverage = {
      url: "test.js",
      ranges: [{ start: 0, end: 2 }],
    };

    // Simple 1:1 mapping
    const mappings = new Int32Array(6);
    writeObject(mappings, 0, {
      generatedLine: 0,
      generatedColumn: 0,
      sourceIndex: 0,
      originalLine: 0,
      originalColumn: 0,
    });

    const result = mapCoverageWithMappings(mappings, coverage, indices, false);

    expect(result.type).toBe("mapped");
    expect(result.coverage.length).toBe(1);
    expect(result.coverage[0].start).toEqual({
      line: 0,
      column: 0,
      offset: 0,
    });
  });

  test("tracks which mappings are covered via mappingRangeIndices", () => {
    const source = "abcdefgh";
    const indices = getIndices(source);

    const coverage: ChromeBasicCoverage = {
      url: "test.js",
      ranges: [{ start: 2, end: 6 }], // covers chars 2-6
    };

    // Multiple mappings
    const mappings = new Int32Array(18); // 3 mappings
    writeObject(mappings, 0, {
      generatedLine: 0,
      generatedColumn: 0,
      sourceIndex: 0,
      originalLine: 0,
      originalColumn: 0,
    });
    writeObject(mappings, 6, {
      generatedLine: 0,
      generatedColumn: 2,
      sourceIndex: 0,
      originalLine: 0,
      originalColumn: 2,
    });
    writeObject(mappings, 12, {
      generatedLine: 0,
      generatedColumn: 6,
      sourceIndex: 0,
      originalLine: 0,
      originalColumn: 6,
    });

    const result = mapCoverageWithMappings(mappings, coverage, indices, false);

    // mappingRangeIndices should mark which mappings are covered
    expect(result.mappingRangeIndices[0]).toBe(-1); // mapping 0 not covered
    expect(result.mappingRangeIndices[1]).toBe(0); // mapping 1 covered by range 0
    expect(result.mappingRangeIndices[2]).toBe(0); // mapping 2 covered by range 0
  });

  test("throws on invalid range", () => {
    const indices = getIndices("ab");

    const coverage: ChromeBasicCoverage = {
      url: "test.js",
      ranges: [{ start: 0, end: 100 }], // End is beyond file
    };

    const mappings = new Int32Array(6);
    writeObject(mappings, 0, {
      generatedLine: 0,
      generatedColumn: 0,
      sourceIndex: 0,
      originalLine: 0,
      originalColumn: 0,
    });

    expect(() =>
      mapCoverageWithMappings(mappings, coverage, indices, false)
    ).toThrow("Invalid range");
  });
});

describe("makeOriginalCoverage", () => {
  test("reconstructs coverage in original source coordinates", () => {
    // Create a mapped coverage result
    const mappedCoverage: MappedCoverage = {
      type: "mapped",
      coverage: [
        {
          start: { line: 0, column: 0, mapping: 0 },
          end: { line: 0, column: 5, mapping: 6 },
        },
      ],
      mappingRangeIndices: new Int32Array([0, 0]), // Both mappings covered
    };

    // Original mappings (sorted by original position)
    const originalMappings = new Int32Array(12);
    // Mapping 0: generated (0,0) -> original (5,10)
    writeObject(originalMappings, 0, {
      generatedLine: 0,
      generatedColumn: 0,
      sourceIndex: 0,
      originalLine: 5,
      originalColumn: 10,
    });
    originalMappings[5] = 0; // Index back to source mappings

    // Mapping 1: generated (0,5) -> original (5,15)
    writeObject(originalMappings, 6, {
      generatedLine: 0,
      generatedColumn: 5,
      sourceIndex: 0,
      originalLine: 5,
      originalColumn: 15,
    });
    originalMappings[11] = 6; // Index back to source mappings

    const result = makeOriginalCoverage(mappedCoverage, originalMappings);

    expect(result.length).toBe(1);
    expect(result[0].start).toEqual({ line: 5, column: 10 });
    expect(result[0].end).toEqual({ line: 5, column: 15 });
  });

  test("merges adjacent covered mappings into contiguous ranges", () => {
    const mappedCoverage: MappedCoverage = {
      type: "mapped",
      coverage: [],
      // All 3 mappings covered by range 0
      mappingRangeIndices: new Int32Array([0, 0, 0]),
    };

    // 3 sequential mappings
    const originalMappings = new Int32Array(18);
    writeObject(originalMappings, 0, {
      generatedLine: 0,
      generatedColumn: 0,
      sourceIndex: 0,
      originalLine: 1,
      originalColumn: 0,
    });
    originalMappings[5] = 0;

    writeObject(originalMappings, 6, {
      generatedLine: 0,
      generatedColumn: 2,
      sourceIndex: 0,
      originalLine: 1,
      originalColumn: 2,
    });
    originalMappings[11] = 6;

    writeObject(originalMappings, 12, {
      generatedLine: 0,
      generatedColumn: 4,
      sourceIndex: 0,
      originalLine: 1,
      originalColumn: 4,
    });
    originalMappings[17] = 12;

    const result = makeOriginalCoverage(mappedCoverage, originalMappings);

    // Should merge into one range
    expect(result.length).toBe(1);
    expect(result[0].start).toEqual({ line: 1, column: 0 });
    expect(result[0].end).toEqual({ line: 1, column: 4 });
  });

  test("creates separate ranges for non-contiguous coverage", () => {
    const mappedCoverage: MappedCoverage = {
      type: "mapped",
      coverage: [],
      // Mapping 0 covered, mapping 1 not covered, mapping 2 covered
      mappingRangeIndices: new Int32Array([0, -1, 1]),
    };

    const originalMappings = new Int32Array(18);
    writeObject(originalMappings, 0, {
      generatedLine: 0,
      generatedColumn: 0,
      sourceIndex: 0,
      originalLine: 1,
      originalColumn: 0,
    });
    originalMappings[5] = 0;

    writeObject(originalMappings, 6, {
      generatedLine: 0,
      generatedColumn: 2,
      sourceIndex: 0,
      originalLine: 1,
      originalColumn: 2,
    });
    originalMappings[11] = 6;

    writeObject(originalMappings, 12, {
      generatedLine: 0,
      generatedColumn: 4,
      sourceIndex: 0,
      originalLine: 1,
      originalColumn: 4,
    });
    originalMappings[17] = 12;

    const result = makeOriginalCoverage(mappedCoverage, originalMappings);

    // Should create two separate ranges
    expect(result.length).toBe(2);
    expect(result[0].start).toEqual({ line: 1, column: 0 });
    expect(result[0].end).toEqual({ line: 1, column: 0 });
    expect(result[1].start).toEqual({ line: 1, column: 4 });
    expect(result[1].end).toEqual({ line: 1, column: 4 });
  });
});

describe("coverageToMappings", () => {
  test("converts single-line coverage to mapping format", () => {
    const ranges = [
      {
        start: { line: 1, column: 5 },
        end: { line: 1, column: 15 },
      },
    ];

    const result = coverageToMappings(ranges);

    // Should create one mapping entry (6 values per mapping)
    expect(result.length).toBe(6);
    expect(result[0]).toBe(0); // line (0-indexed internally)
    expect(result[1]).toBe(5); // startColumn
    expect(result[2]).toBe(15); // endColumn
  });

  test("splits multi-line coverage into per-line mappings", () => {
    const ranges = [
      {
        start: { line: 1, column: 5 },
        end: { line: 3, column: 10 },
      },
    ];

    const result = coverageToMappings(ranges);

    // Should create 3 mapping entries (lines 1, 2, 3)
    expect(result.length).toBe(18); // 3 lines * 6 values

    // Line 1 (index 0): starts at column 5, no end (continues)
    expect(result[0]).toBe(0); // line 0 (1-indexed input -> 0-indexed)
    expect(result[1]).toBe(5); // startColumn
    expect(result[2]).toBe(-1); // endColumn undefined -> -1

    // Line 2 (index 1): starts at 0, no end
    expect(result[6]).toBe(1); // line 1
    expect(result[7]).toBe(0); // startColumn
    expect(result[8]).toBe(-1); // endColumn

    // Line 3 (index 2): starts at 0, ends at 10
    expect(result[12]).toBe(2); // line 2
    expect(result[13]).toBe(0); // startColumn
    expect(result[14]).toBe(10); // endColumn
  });

  test("handles multiple coverage ranges", () => {
    const ranges = [
      {
        start: { line: 1, column: 0 },
        end: { line: 1, column: 10 },
      },
      {
        start: { line: 5, column: 0 },
        end: { line: 5, column: 20 },
      },
    ];

    const result = coverageToMappings(ranges);

    // 2 single-line ranges = 2 mapping entries
    expect(result.length).toBe(12);

    // First range
    expect(result[0]).toBe(0); // line
    expect(result[1]).toBe(0); // startColumn
    expect(result[2]).toBe(10); // endColumn

    // Second range
    expect(result[6]).toBe(4); // line (5 - 1 = 4 zero-indexed)
    expect(result[7]).toBe(0); // startColumn
    expect(result[8]).toBe(20); // endColumn
  });

  test("handles empty ranges array", () => {
    const result = coverageToMappings([]);

    expect(result.length).toBe(0);
  });
});
