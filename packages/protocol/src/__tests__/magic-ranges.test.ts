import { expect, it } from "bun:test";
import { magicKeywordRanges } from "../magic-ranges.ts";

it("返回独立原词的 UTF-16 半开区间，保留顺序和重复词", () => {
  expect(magicKeywordRanges("😀请 ultrathink！再说 ultrathink。chillax", ["chillax", "ultrathink"])).toEqual([
    { from: 4, to: 14, word: "ultrathink" },
    { from: 18, to: 28, word: "ultrathink" },
    { from: 29, to: 36, word: "chillax" },
  ]);
});

it("按相邻 Unicode 字母、数字、路径和调用符号排除嵌入词", () => {
  const words = ["ultrathink"];
  for (const text of ["请ultrathink", "ultrathink𠀀", "𝟙ultrathink", "ultrathink.Ⅷ", "ultrathink.ts",
    "src\\ultrathink", "src/ultrathink", "ultrathink()", "x::ultrathink", "my-ultrathink", "ultrathink_id",
    "UltraThink", "ultrathin"]) expect(magicKeywordRanges(text, words)).toEqual([]);
  expect(magicKeywordRanges(":ultrathink.", words)).toEqual([{ from: 1, to: 11, word: "ultrathink" }]);
  expect(magicKeywordRanges("ultrathink", [])).toEqual([]);
});

it("未闭合行内代码和标签正文仍可匹配，未闭合围栏遮蔽到末尾", () => {
  const word = "chillax";
  expect(magicKeywordRanges("`chillax", [word])).toEqual([{ from: 1, to: 8, word }]);
  expect(magicKeywordRanges("<b>chillax", [word])).toEqual([{ from: 3, to: 10, word }]);
  expect(magicKeywordRanges("```\nchillax", [word])).toEqual([]);
  expect(magicKeywordRanges("``a\nchillax`` chillax", [word])).toEqual([{ from: 14, to: 21, word }]);
});
