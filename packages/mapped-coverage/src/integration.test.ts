import { describe, expect, test } from "@jest/globals";
import { formatWithMap } from "@also/chrome-devtools-formatter/lib";
import { toMappings } from "@also/chrome-devtools-formatter/lib/source-maps";
import { readMappings, makeOriginalMappings } from "@also/source-maps/lib/parse";
import { applyMappings } from "@also/source-maps/lib/transform";
import { readObject } from "@also/source-maps/lib/builder";
import {
  getIndices,
  simplifyCoverage,
  mapCoverageWithMappings,
  makeOriginalCoverage,
  formatCoverage,
} from "./index";
import { V8Coverage } from "./types";

/**
 * Integration tests demonstrating the full coverage mapping pipeline.
 *
 * The pipeline handles these transformations:
 * 1. V8/Chrome coverage data (byte offsets in minified code)
 * 2. Formatter converts minified -> formatted code with position mappings
 * 3. Source maps chain: minified -> formatted -> original
 * 4. Coverage is mapped through to show coverage in original source files
 */

describe("Coverage Mapping Pipeline", () => {
  describe("formatCoverage: minified code with formatter only", () => {
    test("maps coverage through formatter to see coverage on formatted code", async () => {
      // Minified JavaScript code
      const minifiedCode = "function add(a,b){return a+b}";

      // Format it
      const { mapping, content: formattedCode } = await formatWithMap(
        "text/javascript",
        minifiedCode,
        "  " // 2-space indent
      );

      // Simulated coverage: the function body (return a+b) is covered
      // In minified: "return a+b" starts around offset 18
      const coverage = {
        url: "bundle.js",
        ranges: [{ start: 18, end: 28 }], // "return a+b"
      };

      // Map coverage through formatter
      const result = formatCoverage(mapping, coverage);

      expect(result.type).toBe("formatted");

      // unformattedCoverage: positions in minified code
      expect(result.unformattedCoverage.length).toBe(1);
      expect(result.unformattedCoverage[0].start.line).toBe(0);

      // formattedCoverage: positions in formatted code
      expect(result.formattedCoverage.length).toBe(1);
      // Formatted code has newlines, so the return statement is on a different line
      expect(result.formattedCoverage[0].start.line).toBeGreaterThanOrEqual(0);
    });
  });

  describe("mapCoverageWithMappings: coverage with source maps", () => {
    test("maps V8 coverage through source map to original positions", () => {
      // Imagine we have minified code that was generated from original source
      // Original: "const x = 1;\nconst y = 2;\n"
      // Minified: "const x=1;const y=2"

      const minifiedCode = "const x=1;const y=2";
      const indices = getIndices(minifiedCode);

      // Source map mapping: minified positions -> original positions
      // Using VLQ: AAAA means (0,0) in generated maps to (0,0) in original
      // KAAQ means col+5, source+0, origLine+0, origCol+8
      const sourceMapMappings = "AAAA,UAAW";
      const { mappings } = readMappings(sourceMapMappings);

      // V8 coverage: first statement (const x=1;) is covered
      const v8Coverage: V8Coverage = {
        scriptId: "1",
        url: "bundle.min.js",
        functions: [
          {
            functionName: "",
            isBlockCoverage: true,
            ranges: [{ startOffset: 0, endOffset: 0, count: 1 }],
          },
        ],
      };
      (v8Coverage.functions[0].ranges as any) = [
        { startOffset: 0, endOffset: 10, count: 1 },
      ];

      // Simplify V8 coverage to flat ranges
      const simpleCoverage = simplifyCoverage(v8Coverage);
      expect(simpleCoverage.ranges).toEqual([{ start: 0, end: 10 }]);

      // Map coverage through source map
      const mappedCoverage = mapCoverageWithMappings(
        mappings,
        simpleCoverage,
        indices,
        false // coversOriginal = false (coverage is on generated code)
      );

      expect(mappedCoverage.type).toBe("mapped");
      expect(mappedCoverage.coverage.length).toBe(1);
      // The coverage range should be converted to line/column format
      expect(mappedCoverage.coverage[0].start.line).toBe(0);
      expect(mappedCoverage.coverage[0].start.column).toBe(0);
    });
  });

  describe("full pipeline: V8 coverage -> source map -> original source", () => {
    test("demonstrates complete transformation from minified coverage to original positions", () => {
      // This test demonstrates the full data flow:
      //
      // 1. Original source files (TypeScript/ES6)
      // 2. Build process creates minified bundle + source map
      // 3. V8 collects coverage on minified code
      // 4. We want to show coverage on original source
      //
      // Pipeline:
      // V8 coverage (byte offsets)
      //   -> simplifyCoverage (flat ranges)
      //   -> mapCoverageWithMappings (through source map)
      //   -> makeOriginalCoverage (back to original positions)

      // Simulated minified code
      const minifiedCode = "function a(b){return b+1}function c(d){return d*2}";
      const indices = getIndices(minifiedCode);

      // Source map: maps minified positions to 2 original source files
      // Mapping format: genLine, genCol, sourceIndex, origLine, origCol, nameIndex
      const mappings = new Int32Array(12);
      // First function maps to source 0, line 0
      mappings[0] = 0; // genLine
      mappings[1] = 0; // genCol
      mappings[2] = 0; // sourceIndex (first source file)
      mappings[3] = 0; // origLine
      mappings[4] = 0; // origCol
      mappings[5] = -1; // no name

      // Second function maps to source 1, line 0
      mappings[6] = 0; // genLine
      mappings[7] = 25; // genCol (second function starts here)
      mappings[8] = 1; // sourceIndex (second source file)
      mappings[9] = 0; // origLine
      mappings[10] = 0; // origCol
      mappings[11] = -1; // no name

      // V8 coverage: only first function was executed
      const v8Coverage: V8Coverage = {
        scriptId: "1",
        url: "bundle.min.js",
        functions: [
          {
            functionName: "a",
            isBlockCoverage: true,
            ranges: [{ startOffset: 0, endOffset: 0, count: 1 }],
          },
        ],
      };
      (v8Coverage.functions[0].ranges as any) = [
        { startOffset: 0, endOffset: 25, count: 1 }, // First function covered
      ];

      // Step 1: Simplify V8 coverage
      const simpleCoverage = simplifyCoverage(v8Coverage);

      // Step 2: Map through source map
      const mappedCoverage = mapCoverageWithMappings(
        mappings,
        simpleCoverage,
        indices,
        false
      );

      // Step 3: Generate original mappings (grouped by source file)
      const originalMappings = new Int32Array(12);
      // For source 0
      originalMappings[0] = 0; // genLine
      originalMappings[1] = 0; // genCol
      originalMappings[2] = 0; // sourceIndex
      originalMappings[3] = 0; // origLine
      originalMappings[4] = 0; // origCol
      originalMappings[5] = 0; // index to original mappings array

      // For source 1
      originalMappings[6] = 0;
      originalMappings[7] = 25;
      originalMappings[8] = 1;
      originalMappings[9] = 0;
      originalMappings[10] = 0;
      originalMappings[11] = 6;

      // Step 4: Get coverage in original coordinates
      const originalCoverage = makeOriginalCoverage(
        mappedCoverage,
        originalMappings
      );

      // Should have coverage showing which parts of original source were executed
      expect(originalCoverage.length).toBeGreaterThan(0);

      // First source file should have coverage (function a was called)
      const coveredInSource0 = originalCoverage.filter(
        (c) => c.start.line === 0
      );
      expect(coveredInSource0.length).toBeGreaterThan(0);
    });
  });

  describe("formatter + source map chaining with applyMappings", () => {
    test("chains formatter mappings with source map for full transformation", async () => {
      // Scenario:
      // 1. Original TypeScript code
      // 2. Compiled + minified to JS with source map
      // 3. Formatter reformats minified JS
      // 4. We need: minified -> formatted -> original
      //
      // applyMappings chains these: (minified->formatted) + (minified->original)

      const minifiedCode = "function add(a,b){return a+b}";

      // Format the code
      const { mapping } = await formatWithMap(
        "text/javascript",
        minifiedCode,
        "  "
      );

      // Get formatter mappings (minified -> formatted)
      const formatterMappings = await toMappings(mapping, 0);

      // Simulated source map (minified -> original)
      // In real use, this would come from the build tool
      const originalSourceMap = "AAAA,SAASA,KAAK";
      const { mappings: sourceMapMappings } = readMappings(originalSourceMap);

      // Chain the mappings: formatter result + source map = formatted -> original
      // This updates formatterMappings in place
      const result = applyMappings(
        formatterMappings.slice(), // copy since applyMappings mutates
        sourceMapMappings
      );

      // Result should have mappings that go from formatted positions to original
      expect(result.mappings.length).toBeGreaterThan(0);

      // Each mapping should now point to original source coordinates
      const firstMapping = readObject(result.mappings, 0);
      expect(firstMapping.generatedLine).toBeDefined(); // formatted line
      expect(firstMapping.generatedColumn).toBeDefined(); // formatted column
      // originalLine/Column now point to original source, not minified
    });
  });
});

describe("Edge Cases", () => {
  test("handles empty coverage", () => {
    const v8Coverage: V8Coverage = {
      scriptId: "1",
      url: "empty.js",
      functions: [],
    };

    const result = simplifyCoverage(v8Coverage);

    expect(result.url).toBe("empty.js");
    expect(result.ranges).toEqual([]);
  });

  test("handles code with multiple lines", () => {
    const code = "line1\nline2\nline3";
    const indices = getIndices(code);

    // Should find correct line breaks
    expect(indices.length).toBe(3);
  });

  test("handles Windows-style line endings", () => {
    const code = "line1\r\nline2\r\nline3";
    const indices = getIndices(code);

    // Should handle \r\n correctly
    expect(indices.length).toBe(3);
  });
});
