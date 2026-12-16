// Finding After Effects without AE_MCP_EXE. The release folders are read off
// disk, so a release newer than this package is found without a code change
// (After Effects 2027 was not, while the list was hard-coded), and a folder
// an uninstall left behind without its executable is skipped.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { defaultAePaths, resolveAfterFxPath } from "../src/config.js";

let root = "";
let savedEnv: Record<string, string | undefined> = {};

function install(year: number | string, withExecutable: boolean): string {
  const support = path.join(root, `Adobe After Effects ${year}`, "Support Files");
  mkdirSync(support, { recursive: true });
  const exe = path.join(support, "AfterFX.exe");
  if (withExecutable) writeFileSync(exe, "");
  return exe.replace(/\\/g, "/");
}

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), "ae-path-test-"));
  savedEnv = { AE_MCP_EXE: process.env.AE_MCP_EXE, AE_EXE: process.env.AE_EXE };
  delete process.env.AE_MCP_EXE;
  delete process.env.AE_EXE;
});

afterEach(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(root, { recursive: true, force: true });
});

describe("defaultAePaths", () => {
  it("lists a release newer than the known ones first", () => {
    install(2031, true);
    const years = defaultAePaths("win32", root).map((p) => /Effects (\d{4})\//.exec(p)?.[1]);
    expect(years[0]).toBe("2031");
    expect(years).toEqual([...years].sort().reverse());
  });

  it("still probes the known releases when the root cannot be listed", () => {
    const paths = defaultAePaths("win32", path.join(root, "does-not-exist"));
    expect(paths.some((p) => p.includes("Adobe After Effects 2027/"))).toBe(true);
    expect(paths.some((p) => p.includes("Adobe After Effects 2024/"))).toBe(true);
  });

  it("ignores folders that are not a yearly release", () => {
    install("(Beta)", true);
    mkdirSync(path.join(root, "Adobe After Effects 2031 backup"));
    const paths = defaultAePaths("win32", root);
    expect(paths.some((p) => p.includes("Beta"))).toBe(false);
    expect(paths.some((p) => p.includes("backup"))).toBe(false);
  });

  it("points at the .app bundle on macOS", () => {
    const [first] = defaultAePaths("darwin", root);
    expect(first).toMatch(/Adobe After Effects (\d{4})\/Adobe After Effects \1\.app$/);
  });
});

describe("resolveAfterFxPath", () => {
  it("takes the newest release that has an executable", () => {
    install(2031, false); // left behind by an uninstall
    const exe = install(2030, true);
    install(2029, true);
    expect(resolveAfterFxPath("win32", root).replace(/\\/g, "/")).toBe(exe);
  });

  it("prefers AE_MCP_EXE over anything installed", () => {
    install(2031, true);
    const custom = path.join(root, "custom.exe");
    writeFileSync(custom, "");
    process.env.AE_MCP_EXE = custom;
    expect(resolveAfterFxPath("win32", root)).toBe(custom);
  });

  it("names the env var when nothing is installed", () => {
    expect(() => resolveAfterFxPath("win32", root)).toThrow(/AE_MCP_EXE/);
  });
});
