import { describe, expect, test } from "@jest/globals";
import { readMappings, makeOriginalMappings, makeOriginalMappingsUnanlyzed } from "./parse";
import { readObject } from "./builder";

describe("readMappings", () => {
  describe("VLQ decoding", () => {
    test("parses simplest mapping 'AAAA' (0,0) -> source 0 (0,0)", () => {
      // AAAA = generatedCol:0, source:0, originalLine:0, originalCol:0
      const result = readMappings("AAAA");

      expect(result.mappings.length).toBe(6);
      expect(readObject(result.mappings, 0)).toEqual({
        generatedLine: 0,
        generatedColumn: 0,
        sourceIndex: 0,
        originalLine: 0,
        originalColumn: 0,
        nameIndex: -1,
      });
    });

    test("parses unmapped segment (single value)", () => {
      // 'C' = generatedColumn 1, no source reference
      // Test with a longer string to ensure proper allocation
      const result = readMappings("AAAA,C");

      expect(result.mappings.length).toBe(12); // 2 mappings * 6 values
      // Second mapping is unmapped
      expect(readObject(result.mappings, 6)).toEqual({
        generatedLine: 0,
        generatedColumn: 1, // Relative to previous (0 + 1 = 1)
        sourceIndex: -1,
        originalLine: -1,
        originalColumn: -1,
        nameIndex: -1,
      });
    });

    test("parses segment with name index", () => {
      // AAAAA = generatedCol:0, source:0, originalLine:0, originalCol:0, name:0
      const result = readMappings("AAAAA");

      expect(result.mappings.length).toBe(6);
      expect(readObject(result.mappings, 0)).toEqual({
        generatedLine: 0,
        generatedColumn: 0,
        sourceIndex: 0,
        originalLine: 0,
        originalColumn: 0,
        nameIndex: 0,
      });
    });

    test("parses multiple segments on same line (comma-separated)", () => {
      // Two mappings: (0,0)->(0,0) and (0,1)->(0,1) - delta encoded
      // AAAA = 0,0,0,0
      // CAAC = +1,0,0,+1 (relative to previous)
      const result = readMappings("AAAA,CAAC");

      expect(result.mappings.length).toBe(12); // 2 mappings * 6 values
      expect(readObject(result.mappings, 0)).toEqual({
        generatedLine: 0,
        generatedColumn: 0,
        sourceIndex: 0,
        originalLine: 0,
        originalColumn: 0,
        nameIndex: -1,
      });
      expect(readObject(result.mappings, 6)).toEqual({
        generatedLine: 0,
        generatedColumn: 1,
        sourceIndex: 0,
        originalLine: 0,
        originalColumn: 1,
        nameIndex: -1,
      });
    });

    test("handles line breaks (semicolons increment generatedLine)", () => {
      // First mapping on line 0, second on line 1
      const result = readMappings("AAAA;AAAA");

      expect(result.mappings.length).toBe(12);
      expect(readObject(result.mappings, 0).generatedLine).toBe(0);
      expect(readObject(result.mappings, 6).generatedLine).toBe(1);
      // Column resets to absolute after semicolon
      expect(readObject(result.mappings, 6).generatedColumn).toBe(0);
    });

    test("handles multiple empty lines (consecutive semicolons)", () => {
      // Mapping on line 0, then lines 1-2 empty, mapping on line 3
      const result = readMappings("AAAA;;;AAAA");

      expect(result.mappings.length).toBe(12);
      expect(readObject(result.mappings, 0).generatedLine).toBe(0);
      expect(readObject(result.mappings, 6).generatedLine).toBe(3);
    });

    test("parses negative VLQ values (D = -1)", () => {
      // Start with CAAC (col 1, src 0, line 0, col 1)
      // Then DAAD (col -1, src 0, line 0, col -1) goes back
      const result = readMappings("CAAC,DAAD");

      expect(readObject(result.mappings, 0).generatedColumn).toBe(1);
      expect(readObject(result.mappings, 0).originalColumn).toBe(1);
      expect(readObject(result.mappings, 6).generatedColumn).toBe(0);
      expect(readObject(result.mappings, 6).originalColumn).toBe(0);
    });

    test("parses larger VLQ values requiring multiple base64 chars", () => {
      // 'gB' encodes 16 in VLQ (continuation bit set on first char)
      // 'gBAAA' = generatedCol 16, source 0, line 0, col 0
      const result = readMappings("gBAAA");

      expect(result.mappings.length).toBe(6);
      expect(readObject(result.mappings, 0).generatedColumn).toBe(16);
    });
  });

  describe("source tracking", () => {
    test("tracks source lengths for single source", () => {
      const result = readMappings("AAAA,CAAC,EAAE");

      expect(result.sourceLengths).toEqual([3]); // 3 mappings to source 0
      expect(result.maxSourceLength).toBe(3);
    });

    test("tracks source lengths for multiple sources", () => {
      // AAAA = source 0
      // ACAA = source 1 (delta +1 from 0)
      // ADAA = source 2 (delta +1 from 1)
      // ADAA = source 3 (delta +1 from 2)
      const result = readMappings("AAAA,ACAA,ACAA,ACAA");

      expect(result.sourceLengths).toEqual([1, 1, 1, 1]);
      expect(result.maxSourceLength).toBe(1);
    });

    test("does not count unmapped segments in sourceLengths", () => {
      // Mix of mapped and unmapped
      const result = readMappings("AAAA,C,CAAC");

      expect(result.sourceLengths).toEqual([2]); // Only 2 mapped segments
    });
  });

  describe("edge cases", () => {
    test("handles empty string", () => {
      const result = readMappings("");

      expect(result.mappings.length).toBe(0);
      expect(result.sourceLengths).toEqual([]);
    });

    test("handles only semicolons (empty lines)", () => {
      const result = readMappings(";;;");

      expect(result.mappings.length).toBe(0);
    });

    test("throws on invalid VLQ character", () => {
      expect(() => readMappings("!!!")).toThrow("invalid vlq");
    });
  });
});

describe("makeOriginalMappings", () => {
  test("groups mappings by source file", () => {
    // Create mappings manually: 2 to source 0, 1 to source 1
    const result = readMappings("AAAA,CAAC,ECCC");
    const originalMappings = makeOriginalMappings(result);

    expect(originalMappings.length).toBe(2); // 2 sources
    expect(originalMappings[0]!.length).toBe(12); // 2 mappings * 6
    expect(originalMappings[1]!.length).toBe(6); // 1 mapping * 6
  });

  test("sorts mappings by original line then column", () => {
    // Create mappings that are NOT in original order
    // Generated: (0,0)->(0,5), (0,2)->(0,2), (0,4)->(0,0)
    // After sorting by original position: (0,0), (0,2), (0,5)
    const result = readMappings("AAAK,CAAD,CAAD");
    const originalMappings = makeOriginalMappings(result);

    const source0 = originalMappings[0]!;
    // Check they're sorted by original line (index 3) then column (index 4)
    expect(source0[3]).toBeLessThanOrEqual(source0[9]); // line comparison
    if (source0[3] === source0[9]) {
      expect(source0[4]).toBeLessThanOrEqual(source0[10]); // column comparison
    }
  });

  test("preserves index to original mapping array", () => {
    const result = readMappings("AAAA,CAAC");
    const originalMappings = makeOriginalMappings(result);

    // Index 5 in each mapping stores the original position in the source mappings
    const source0 = originalMappings[0]!;
    expect(source0[5]).toBe(0); // First mapping was at index 0
    expect(source0[11]).toBe(6); // Second mapping was at index 6
  });

  test("handles unmapped segments (skips them)", () => {
    // Mix of mapped and unmapped
    const result = readMappings("AAAA,C,CAAC");
    const originalMappings = makeOriginalMappings(result);

    // Should only have 2 mappings (unmapped segment skipped)
    expect(originalMappings[0]!.length).toBe(12);
  });

  test("handles multiple source files", () => {
    // Mappings to different source files
    const result = readMappings("AAAA,ACAA,ACAA");
    const originalMappings = makeOriginalMappings(result);

    expect(originalMappings.length).toBe(3);
    expect(originalMappings[0]).toBeDefined();
    expect(originalMappings[1]).toBeDefined();
    expect(originalMappings[2]).toBeDefined();
  });
});

describe("makeOriginalMappingsUnanlyzed", () => {
  test("works like makeOriginalMappings but computes sourceLengths internally", () => {
    const input = readMappings("AAAA,CAAC,EAAE");

    // Call with just the mappings array
    const result = makeOriginalMappingsUnanlyzed(input.mappings);

    // Should produce same structure
    expect(result.length).toBe(1); // 1 source
    expect(result[0]!.length).toBe(18); // 3 mappings * 6
  });

  test("handles mappings to multiple sources", () => {
    const input = readMappings("AAAA,ACAA");
    const result = makeOriginalMappingsUnanlyzed(input.mappings);

    expect(result.length).toBe(2);
    expect(result[0]).toBeDefined();
    expect(result[1]).toBeDefined();
  });
});
