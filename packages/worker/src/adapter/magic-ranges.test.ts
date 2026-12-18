import { deepStrictEqual } from "node:assert/strict";
import { it } from "bun:test";
import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { MAGIC_KEYWORDS } from "@oh-my-pi/pi-coding-agent/modes/magic-keywords";
import { magicKeywordRanges as sdkRanges } from "@oh-my-pi/pi-coding-agent/session/magic-keywords";
import { enabledMagicKeywords } from "@oh-my-pi/pi-coding-agent/ui/composer/magic-keywords";
import { magicKeywordRanges } from "@omp-bot/protocol";

const words = MAGIC_KEYWORDS.map(({ word }) => word);

it("与锁定版 SDK 对照 UTF-16、目录子集、路径、标识符和末尾输入", () => {
  const punctuation = ["", " ", "。", "😀", "\u0301", "𐐀", "𝟙", "Ⅷ", "中", "a", "_", "-", "/", "\\", ".", ".中", ".-", "::", ":", "(", "\r\n"];
  for (const word of words) {
    for (const left of punctuation) {
      for (const right of punctuation) {
        const text = `${left}${word}${right}`;
        deepStrictEqual(magicKeywordRanges(text, words), sdkRanges(text, words), JSON.stringify(text));
      }
    }
    for (let length = 0; length < word.length; length++) {
      const text = `🧪 ${word.slice(0, length)}`;
      deepStrictEqual(magicKeywordRanges(text, words), sdkRanges(text, words), JSON.stringify(text));
    }
  }
  const text = "🧪“chillax”，jevify; orchestrate: workflowz. 请 ultrathink！再说 ultrathink。";
  for (let mask = 0; mask < 1 << words.length; mask++) {
    const enabled = words.filter((_, index) => mask & (1 << index));
    deepStrictEqual(magicKeywordRanges(text, enabled), sdkRanges(text, enabled), JSON.stringify(enabled));
  }
});

it("原生逐项和总开关同时约束混排正文中的预览区间", () => {
  const text = "😀 workflowz\r\n```md\r\njevify\r\n```\r\n<b>chillax</b> orchestrate. 再说 ultrathink。";
  for (const [enabled, expected] of [[true, ["orchestrate", "ultrathink"]], [false, []]] as const) {
    const settings = Settings.isolated({ magicKeywords: { enabled, workflow: false, ultrathink: true } });
    const active = enabledMagicKeywords(settings).map(({ word }) => word);
    const ranges = magicKeywordRanges(text, active);
    deepStrictEqual(ranges, sdkRanges(text, active));
    deepStrictEqual(ranges.map(({ from, to }) => text.slice(from, to)), expected);
  }
});

it("与锁定版 SDK 对照围栏、行内代码、标签及不完整编辑", () => {
  const cases = [
    "```txt\r\nultrathink\r\n```\r\nchillax", "   ~~~\tlang\nultrathink\n   ~~~~\t\nchillax",
    "    ```\nultrathink", "\t~~~\nultrathink", "```info`\nultrathink", "```\nultrathink", "~~~\nultrathink",
    "~~~~\nultrathink\n~~~\nchillax\n~~~~\nworkflowz", "~~~\nultrathink\n~~~not-a-close\nchillax\n~~~\nworkflowz",
    "`~~ lang\nultrathink\n`~~\nchillax", "~~~\nultrathink\n~``\nchillax",
    "`ultrathink`chillax", "``ultrathink `chillax`\nworkflowz`` jevify", "\\`ultrathink` chillax",
    "ultrathink `未闭合 chillax", "`超\n~~~\nchillax\n~~~\n` workflowz", "`\n~~~\n`\n~~~\nchillax",
    "<section data-x='> ultrathink'>chillax\n<DIV>jevify</DIV></SECTION>workflowz", "<b><B>ultrathink</b>chillax</B>workflowz",
    "<b><b prop=\"ultrathink\"/>chillax</b>workflowz", "<b><b / >ultrathink</b>chillax",
    "<x:one>ultrathink</x:two>chillax", "<some_tag>ultrathink</some_other>chillax", "<é>ultrathink</é>chillax",
    "<b>ultrathink", "<b '未闭合 > ultrathink", "<b <i>ultrathink</i> chillax", "< b>ultrathink", "2 < 3，ultrathink",
    "<!-- ultrathink -->chillax", "<!--`ultrathink` chillax", "<!-- <!-- ultrathink --> chillax --> jevify",
    "<b><!-- </b> --> ultrathink", "<b>`</b>` ultrathink", "`<b>`ultrathink</b>chillax",
    "<b>\n~~~\n</b>\n~~~\nultrathink", "<b a='\n~~~\n>\n~~~\nultrathink'>chillax</b>workflowz",
    "`<x a='` <b>ultrathink</b> '>chillax</x>workflowz", "<a x='<b>ultrathink'>chillax</b></a>orchestrate",
  ];
  for (const scenario of cases) {
    for (let length = 0; length <= scenario.length; length++) {
      const text = scenario.slice(0, length);
      deepStrictEqual(magicKeywordRanges(text, words), sdkRanges(text, words), JSON.stringify(text));
    }
  }
});

it("同样处理非目录字面量、同起点词和在遮蔽后出现的空白边界", () => {
  const literals = ["", "a+b", "a", "b", " ", "  ", "\n", "a b", "\na", "\ud83d", "\ude00", "😀", "a+b"];
  for (const text of ["", "😀a+b\ud83d \ude00", "a+b <z>😀</z> a b\na", "   ```\n😀a+b\n```\na"]) {
    deepStrictEqual(magicKeywordRanges(text, literals), sdkRanges(text, literals), JSON.stringify(text));
  }
});
