// Revision dates from git. Each case builds its own throwaway repository with
// fixed commit dates, so nothing here depends on this repo's history.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lastCommitDate, revisionDates, utcDay, REVISION_SOURCES } from "../scripts/revision-dates.mjs";

let hasGit = true;
try { execFileSync("git", ["--version"], { stdio: "ignore" }); } catch { hasGit = false; }

const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_SYSTEM: "/dev/null",
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.invalid",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.invalid",
};

function git(cwd, args, env = {}) {
  return execFileSync("git", args, { cwd, env: { ...GIT_ENV, ...env }, stdio: ["ignore", "pipe", "ignore"], encoding: "utf8" });
}

function commit(cwd, files, committerDate) {
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(cwd, path, ".."), { recursive: true });
    writeFileSync(join(cwd, path), body);
  }
  git(cwd, ["add", "-A"]);
  git(cwd, ["commit", "-q", "--no-gpg-sign", "-m", "c"], {
    GIT_AUTHOR_DATE: "2001-01-01T00:00:00Z",
    GIT_COMMITTER_DATE: committerDate,
  });
}

describe("utcDay", () => {
  it("formats unix seconds as a UTC calendar day", () => {
    expect(utcDay(0)).toBe("1970-01-01");
    expect(utcDay(Date.UTC(2026, 10, 30, 23, 59, 59) / 1000)).toBe("2026-11-30");
  });
});

describe("without git", () => {
  it("is null when git is missing", () => {
    const run = () => { throw Object.assign(new Error("spawn git ENOENT"), { code: "ENOENT" }); };
    expect(lastCommitDate(["app/page.jsx"], { run })).toBeNull();
    expect(revisionDates({ run })).toEqual({ landmarks: null, home: null, libraryPages: null, overload: null, oneProgramme: null, compare: { "rp-hypertrophy": null, hevy: null, strong: null } });
  });

  it("is null when git prints something unexpected", () => {
    expect(lastCommitDate(["x"], { run: () => "not a commit line\n" })).toBeNull();
  });
});

describe.skipIf(!hasGit)("with git", () => {
  let dir, repo, shallow, outside;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "revision-dates-"));
    repo = join(dir, "repo");
    mkdirSync(repo);
    git(repo, ["init", "-q"]);
    // Committer dates are what count; the author dates are all 2001.
    commit(repo, { "app/page.jsx": "1", "app/library/page.jsx": "1" }, "2026-03-01T12:00:00Z");
    commit(repo, { "app/library/[slug]/page.jsx": "2" }, "2026-04-04T23:30:00-05:00");
    commit(repo, { "lib/other.js": "3" }, "2026-05-01T12:00:00Z");
    writeFileSync(join(repo, "untracked.js"), "never committed");

    shallow = join(dir, "shallow");
    execFileSync("git", ["clone", "-q", "--depth", "2", `file://${repo}`, shallow], { env: GIT_ENV, stdio: "ignore" });

    outside = join(dir, "not-a-repo");
    mkdirSync(outside);
  });

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("is the committer date of the last commit touching the files, in UTC", () => {
    expect(lastCommitDate(["app/page.jsx"], { cwd: repo })).toBe("2026-03-01");
    // 23:30 at UTC-5 is the next day in UTC.
    expect(lastCommitDate(["app/library"], { cwd: repo })).toBe("2026-04-05");
    expect(lastCommitDate(["app/page.jsx", "lib/other.js"], { cwd: repo })).toBe("2026-05-01");
  });

  it("is null for a file with no history", () => {
    expect(lastCommitDate(["untracked.js"], { cwd: repo })).toBeNull();
    expect(lastCommitDate(["does/not/exist.js"], { cwd: repo })).toBeNull();
  });

  it("is null outside a repository", () => {
    expect(lastCommitDate(["app/page.jsx"], { cwd: outside })).toBeNull();
  });

  it("in a shallow clone, trusts commits inside the depth and not the cut", () => {
    // Depth 2 holds the library and lib/other.js commits. The library commit
    // is the boundary: git shows it as adding every file, so it can't date one.
    expect(lastCommitDate(["lib/other.js"], { cwd: shallow })).toBe("2026-05-01");
    expect(lastCommitDate(["app/library"], { cwd: shallow })).toBeNull();
    expect(lastCommitDate(["app/page.jsx"], { cwd: shallow })).toBeNull();
  });

  it("reads every page's sources", () => {
    expect(REVISION_SOURCES.home).toEqual(["app/page.jsx"]);
    expect(revisionDates({ cwd: repo })).toEqual({
      landmarks: null,
      home: "2026-03-01",
      libraryPages: "2026-04-05",
      overload: null,
      oneProgramme: null,
      compare: { "rp-hypertrophy": null, hevy: null, strong: null },
    });
  });
});
