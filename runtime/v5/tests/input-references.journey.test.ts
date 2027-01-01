import { beforeAll, expect, test } from "bun:test";
import { desktopDocuments } from "./input-documents.ts";
import { desktopReferences, integrationReference, projectReferences } from "./input-references.ts";
import { compileShell } from "./shell.ts";

beforeAll(compileShell, 360000);

test("resolve permitted references through the active project SDK", async () => {
  expect(await projectReferences()).toBe(2);
  expect(await integrationReference()).toStartWith("alpha/note/");
  expect(await desktopReferences()).toEndWith("mcp://sample://alpha/note 结束");
}, 120000);

test("read selected document content without passing local paths to the model", async () => {
  expect(await desktopDocuments()).toBe(2);
}, 60000);
