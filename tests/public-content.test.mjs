// The public-content check: what it finds, what it lets through, that it
// never prints the match, and the workflow's two steps run with bash as the
// job runs them, against a scratch repository.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { root, runStep, stepScript, tempDir } from "./helpers/workflow.mjs";
import { EXEMPT_FILES, main, scan, userinfoEnds } from "../.github/scripts/public-content.mjs";

const ATTRIBUTION =
  '<!-- claude-projects-attribution: {"github_login":"someone"} -->\n' +
  "_Requested by **Sam** · [project thread](https://claude.ai/code/project/" +
  "chan_0123456789abcdefABCDEF?thread=cmsg_0123456789abcdefABCDEF)_\n";

const EMAIL = "an email address other than a noreply one";
const SIGNOFF = "a Signed-off-by line other than the public footer";

const kinds = (text, allow = false) =>
  scan(text, allow).map(([, kind]) => kind);

test("finds each kind", () => {
  const cases = {
    "See https://claude.ai/code/session_01ABCDEFGHIJKLMNOPQRSTUV": "a claude.ai link",
    "https://claude.ai/artifact/N8FfuzcNYav6cnmhtVVWQG": "a claude.ai link",
    "Claude-Session: https://example.com": "a Claude-Session trailer",
    '<!-- claude-projects-attribution: {"github_login":"x"} -->': "a project attribution marker",
    "thread cmsg_0123456789abcdefABCD": "a session or thread ID",
    "https://claude.ai/public/artifacts/0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b": "a claude.ai link",
    "start one at claude.ai/new": "a claude.ai link",
    "https://claude.ai/code/routines": "a claude.ai link",
    "https://claude.ai/installer and claude.ai/install.sh/x": "a claude.ai link",
    "the report in /mnt/project-files/assessment/x.md": "a local or project-storage path",
    "see /home/alice/report.md": "a local or project-storage path",
    "(/mnt/data/report.md)": "a local or project-storage path",
    "`/root/.claude/settings.json`": "a local or project-storage path",
    "in /Users/sam/GitHub": "a local or project-storage path",
    "in C:\\Users\\sam\\GitHub": "a local or project-storage path",
    "cd /workspace/repo && make": "a local or project-storage path",
    "in /private/var/folders/xy/T/report.md": "a local or project-storage path",
    "/var/folders/xy/T/tmp.1234": "a local or project-storage path",
    "on /Volumes/Work/GitHub": "a local or project-storage path",
    "Plan: `~/GitHub/.omo/plans/x.md`": "a local or project-storage path",
    "Plan: `~//GitHub/.omo/plans/x.md`": "a local or project-storage path",
    "Signed-off-by: Sam <sam@mailbox.test>": EMAIL,
    // A sign-off that is not the exact public footer, whatever its address.
    "Signed-off-by: Dra <207542236+bydradev@users.noreply.github.com>": SIGNOFF,
    "Signed-off-by: dependabot[bot] <49699333+dependabot[bot]@users.noreply.github.com>": SIGNOFF,
    "Signed-off-by: Sam <sam@example.com>": SIGNOFF,
    "  signed-off-by : Sam <noreply@example.com>": SIGNOFF,
    "write to Sam.Lee+github@corp.Mailbox.test.": EMAIL,
    "[mail](mailto:sam@mailbox.test)": EMAIL,
    "Co-Authored-By: Sam <noreply.sam@mailbox.test>": EMAIL,
    "see https://github.com/acme or sam@mailbox.test": EMAIL,
    "https://host.test/u/sam@mailbox.test": EMAIL,
    "https://user:password@github.com/acme/repo by sam@mailbox.test": EMAIL,
    // An address that punctuation no domain holds ends: Markdown emphasis,
    // a hyphenated suffix and an underscore.
    "_contact sam@mailbox.test_": EMAIL,
    "the sam@mailbox.test-related thread": EMAIL,
    "sam@mailbox.test_old": EMAIL,
    "to sam@mailbox.test, then": EMAIL,
    "(ask sam@mailbox.test)": EMAIL,
    "sam@mailbox.test_-x": EMAIL,
    "the sam@mailbox.test-2024 archive": EMAIL,
    // After a URL and an escaped newline, the next line's address.
    '"https://example.com\\nsam@mailbox.test"': EMAIL,
    // In prefixed Python strings.
    "msg = f'to:\\nsam@mailbox.test' + b'\\tsam@mailbox.test'": EMAIL,
    // In a URL's path after an escaped slash, and before a hyphen that
    // may continue the domain.
    '"https://example.com/contacts\\u002fsam@mailbox.test"': EMAIL,
    '"Contact:\\nsam@example.com-xn--p1ai"': EMAIL,
    // In a URL's query or fragment after an escaped quote.
    '"https://example.com?contact=\\u0027sam@mailbox.test"': EMAIL,
    '"https://example.com#\\u0027sam@mailbox.test"': EMAIL,
    // After an escaped character an address can follow (Go escapes < > &).
    '"Sam \\u003csam@mailbox.test\\u003e"': EMAIL,
    '"to:\\u0028sam@mailbox.test\\u0029"': EMAIL,
    // After an octal escape.
    '"Contact:\\012sam@mailbox.test"': EMAIL,
    '"\\7sam@mailbox.test"': EMAIL,
    // In a template literal, and after an escaped backslash and an escape.
    'const contact = `Contact:\\nsam@mailbox.test`;': EMAIL,
    '"Contact:\\\\\\nsam@mailbox.test"': EMAIL,
    // An address right after a literal escape in serialized text.
    '{"message":"Contact:\\nalice@mailbox.test"}': EMAIL,
    '"to:\\tsam@mailbox.test"': EMAIL,
    "'line\\rsam@mailbox.test'": EMAIL,
    '"a\\u000asam@mailbox.test" and "b\\x0asam@mailbox.test"': EMAIL,
    '"quote\\"sam@mailbox.test\\""': EMAIL,
    // After a hyphen the domain may go on, so an allowed-looking start
    // does not make it public.
    "user@team.example.com-xn--p1ai": EMAIL,
    "user@team.example.com-foo.test2": EMAIL,
    "contacts/noreply@anthropic.com-sam@mailbox.test.txt": EMAIL,
    "contacts/noreply@anthropic.com_sam@mailbox.test.txt": EMAIL,
    "https://user@corp.test-sam@mailbox.test/path": EMAIL,
    "report it to github@bydra.dev-ops.mailbox.test": EMAIL,

    // Unicode local parts, link and path characters, as the Python copy:
    // Python's \w for str is Unicode letters, numbers and underscore.
    "李@mailbox.test": EMAIL,
    "énoreply@mailbox.test": EMAIL,
    "٣@mailbox.test": EMAIL,
    "https://claude.ai/猫": "a claude.ai link",
    "https://claude.ai/code猫": "a claude.ai link",
    "the report in /Users/猫/report.md": "a local or project-storage path",
    "the report in /Users/you猫/report.md": "a local or project-storage path",
  };
  for (const [text, kind] of Object.entries(cases)) assert.ok(kinds(text).includes(kind), text);
});

test("lets public text through", () => {
  for (const text of [
    "_Generated by [Claude Code](https://claude.ai/code)_",
    "Co-Authored-By: Claude Opus 5.5 (1M context) <noreply@anthropic.com>",
    // A URL's user information, as tests of credential stripping hold.
    "https://user:password@github.com/acme/repo and https://user@github.com/acme/repo",
    '"https://:password@github.com/acme/repo", "https://api.github.com@evil.test/items"',
    "git+ssh://deploy@git.mailbox.test/acme.git",
    "a session_id field, a chan_ prefix",
    "/home/runner/work is the runner's checkout",
    "/home/linuxbrew/.linuxbrew/bin/brew and GET /users/octocat",
    "https://example.com/mnt/data and https://claude.ai/code.",
    "curl -fsSL https://claude.ai/install.sh | bash, or claude.ai/install.ps1",
    "https://downloads.claude.ai/claude-code-releases/2.1.0/manifest.json",
    // A placeholder user, as in a usage message.
    "/Users/you/code/my-app, /home/you/app or C:\\Users\\you\\app",
    "a file in ~ such as ~/app-key.pem, or ~/My Projects/app",
    "https://example.com/workspace/x and /private/var (a link)",
    // Noreply addresses, example domains and the published contact.
    "Co-Authored-By: Codex (GPT-5) <noreply@openai.com>, No-Reply@Mailbox.test",
    "report it to github@bydra.dev, or clone git@github.com:bydradev/gh-agent-kit.git",
    // The same trailing punctuation after an allowed address.
    "_write to sam@example.com_ or noreply@anthropic.com, noreply@mailbox.test_x",
    "noreply@anthropic.com_ and sam@example.com_",
    "noreply@anthropic.com-x and github@bydra.dev-ops",
    // Package versions and decorators are not addresses, nor is an escape.
    "npx eslint@9.39.5, actions/checkout@v7.0.1, @anthropic-ai/sdk@0.71.0 and @property",
    'files[HUB] + "\\n@AGENTS.md\\n"',
    // An escape not followed by an address, and an allowed address after one.
    '"\\t@decorator", "\\r@x", "\\u0040", "line\\nnoreply@anthropic.com"',
    '"Contact:\\nsam@example.com"',
    // A Windows path, a regex and an escaped backslash are not escapes
    // before an address, and Python's Unicode letters do not count.
    "C:\\new@v2.config and /\\new@v2.config/",
    // A regex after a closed string, an apostrophe in prose, an even run
    // of backslashes, and an escape in a URL's user information.
    'const label = "regex"; const pattern = /\\new@v2.config/;',
    "Don't use C:\\new@v2.config",
    '"C:\\\\\\\\new@v2.config"',
    '"https://user:pa\\u0073s@host.test"',
    '"https:\\/\\/user:pa\\u0073s@host.test"',
    // A raw string's backslash, an apostrophe in a double-quoted URL's
    // password, and an allowed address with an escaped first letter.
    "path = r'C:\\new@v2.config' + R\"C:\\tmp@v2.config\"",
    "\"https://user:pa's\\u0073s@host.test\"",
    '"to \\u006eoreply@anthropic.com and \\x6eoreply@anthropic.com"',
    // A noreply address before a hyphenated suffix, and escaped scheme separators.
    '"\\nnoreply@host.test-related"',
    '"https:\\u002f\\u002fuser:pa\\u0022ss@host.test"',
    // An escaped scheme colon, and raw triple-quoted strings.
    '"https\\u003a\\u002f\\u002fuser:pa\\u0022ss@host.test"',
    "p = r\"\"\"C:\\new@v2.config\"\"\" + r'''C:\\tmp@v2.config'''",
    // A String.raw template keeps its backslashes.
    'String.raw`C:\\new@v2.config`',
    // An octal escape is read whole.
    '"Contact:\\012noreply@host.test"',
    "\"https://user:pa\\'\\u0073s@host.test\"",
    '"C:\\\\new@v2.config"',
    // A Unicode local part right after an escape stays out: both checkers
    // keep the escaped-address path ASCII.
    '"\\n李@host.test", "\\nénoreply@host.test"',

    "李@example.com",
    // The rule's own text names the prefixes and markers it rules out.
    "No paths (`/mnt/`, `/home/`, `/root/`, `/Users/`, `/workspace/`, `/Volumes/`, `~/`)",
    "carries no `Claude-Session:` trailer and no `claude-projects-attribution` marker",
    // Prose that names the trailer is not one.
    "a commit carries no `Signed-off-by:` line, and Signed-off-by: in a sentence is fine",
    // Only ASCII letters and spaces make the trailer, as in the Python copy.
    "\u017figned-off-by: x", "S\u0131gned-off-by: x", "Signed-off-by\u0085: x", "Signed-off-by\ufeff: x",
  ])
    assert.deepEqual(kinds(text), [], text);
});

test("a long line of allowed paths is scanned in linear time", () => {
  const start = process.hrtime.bigint();
  assert.deepEqual(kinds("~/Library/x ".repeat(50000)), []);
  assert.ok(Number(process.hrtime.bigint() - start) / 1e6 < 3000, "under 3 s");
});

// This repository's one difference from the kit's script.
test("allows the standard folders under ~/ the harness names, and no others", () => {
  for (const ok of [
    '"bin": "~/.opencode/bin/opencode"',
    'playwright_browsers: "~/Library/Caches/ms-playwright"',
    "venv python -> ~/.local/bin/python3",
    "~/Library/Caches/ünïcode/x",
    "~/Library/Application Support/Code/x.json",
    "see `~/Library/Caches/ms-playwright` and ../other",
  ]) {
    assert.deepEqual(kinds(ok), [], ok);
  }
  for (const bad of [
    "~/Libraryx/a/b",
    "~/GitHub/private-repo/x",
    "~/.opencodex/a/b",
    "~/Documents/notes/x",
    "~/Library/../Documents/notes",
    "~/.local/bin/../../GitHub/x",
    "~//Library/../Documents/notes",
    "~//Documents/notes/x",
    "~/Bibliothèque/a/b",
    "~/Library/../Dökuments/x",
    "~/.local/ü/../../x/y",
    // A `..` after a folder name with a space or symbol still leads out.
    "~/Library/Application Support/../../Documents/secret.md",
    "~/Library/Caches/a+b/../../../Documents/x",
    "~/Library/Caches/a@b/../../../GitHub/private/x",
    "~/.local/share/(x)/../../../Documents/x",
    "`~/Library/Caches/x/..`",
  ]) {
    assert.deepEqual(kinds(bad), ["a local or project-storage path"], bad);
  }
});

test("allows only the exact public footer", () => {
  const footer = "Signed-off-by: dependabot[bot] <support@github.com>";
  for (const text of [footer, footer + "\n", footer + "\r\n", "update\n\n" + footer,
    footer + "\n" + footer]) assert.deepEqual(kinds(text), []);
  const near = [" " + footer, footer + " ", "\t" + footer, footer + "\t",
    footer.toLowerCase(), footer.replace("dependabot", "otherbot"),
    footer.replace("github.com", "github.org"), footer.replace("support", "Support"),
    footer.replace(": ", ":  "), footer.replace("[bot]", ""),
    footer.replace("github.com", "GITHUB.COM"), "`" + footer + "`",
    "support@github.com", footer + " <sam@mailbox.test>",
    "sam@mailbox.test " + footer, footer + "\r", footer + "\u2028",
    footer + "\v", footer + "\x85", footer + "\x00"];
  for (const text of near) assert.ok(kinds(text).includes(EMAIL));
  // A near footer that is still a sign-off line is one besides.
  for (const text of near.filter((t) => /^[ \t]*signed-off-by/i.test(t)))
    assert.ok(kinds(text).includes(SIGNOFF), JSON.stringify(text));
  for (const forbidden of ["sam@mailbox.test", "Claude-Session: x", "/Users/sam/x"]) {
    assert.deepEqual(kinds(footer + "\n" + forbidden), kinds(forbidden));
    assert.deepEqual(kinds(forbidden + "\n" + footer), kinds(forbidden));
    assert.ok(kinds(footer + " " + forbidden).length);
  }
});

test("a long serialized line with many escaped addresses scans in linear time", () => {
  const line = `"${"\\nnoreply@host.test".repeat(20000)}"`;
  const started = Date.now();
  assert.deepEqual(kinds(line), []);
  assert.ok(Date.now() - started < 2000, `${Date.now() - started} ms`);
});

test("a long line with many template literals scans in linear time", () => {
  const line = `${"`x`; ".repeat(40000)}"\\nnoreply@host.test"`;
  const started = Date.now();
  assert.deepEqual(kinds(line), []);
  assert.ok(Date.now() - started < 2000, `${Date.now() - started} ms`);
});

test("reports line numbers", () => {
  assert.deepEqual(scan("ok\n\nClaude-Session: x\n"), [[3, "a Claude-Session trailer"]]);
});

test("finds a path or address whose letters are written with combining marks", () => {
  // "o" + U+0308 composes to "ö"; "q" + U+0308 has no precomposed form.
  for (const text of ["~/Do\u0308kuments/notes/x", "~/q\u0308x/notes/y", "see ~/Proje\u0301ts/private/x"]) {
    assert.deepEqual(kinds(text), ["a local or project-storage path"], JSON.stringify(text));
  }
  // The same address as "\u00e9@mailbox.test", which is found.
  assert.deepEqual(kinds("e\u0301@mailbox.test"), [EMAIL]);
  assert.deepEqual(kinds("q\u0308@mailbox.test"), [EMAIL]);
  assert.deepEqual(kinds("Cafe\u0301 au lait, nai\u0308ve, Z\u0302\u0323"), []);
  // Findings in the line as written still count: a mark before a path prefix
  // is a boundary there, and the footer exception needs the exact footer.
  assert.deepEqual(kinds("x\u0301/home/sam/x"), ["a local or project-storage path"]);
  assert.deepEqual(kinds("Signed-off-by: dependabot[bot] <support@github.com>\u034f"), [SIGNOFF, EMAIL]);
  assert.deepEqual(scan("o\u0308\u0308\n\nClaude-Session: x\n"), [[3, "a Claude-Session trailer"]]);
});

test("allows the attribution block only at the top of a body", () => {
  assert.deepEqual(kinds(`${ATTRIBUTION}\n## What changes\n`, true), []);
  assert.ok(kinds(ATTRIBUTION).includes("a project attribution marker"));
  assert.ok(kinds(`Intro\n${ATTRIBUTION}`, true).includes("a claude.ai link"));
  assert.deepEqual(kinds(`${ATTRIBUTION}\nsam@mailbox.test\n`, true), [EMAIL]);
});

test("allows attribution padding only where both checkers strip it", () => {
  const body = `${ATTRIBUTION}\n## What changes\n`;
  for (const pad of ["\u00a0", "\u1680"])
    assert.deepEqual(kinds(pad + body, true), [], JSON.stringify(pad));
  // U+FEFF is whitespace to JavaScript alone, U+0085 and U+001C to Python alone.
  for (const pad of ["\ufeff", "\u0085", "\u001c"])
    assert.ok(
      kinds(pad + body, true).includes("a project attribution marker"),
      JSON.stringify(pad),
    );
  const [first, second] = ATTRIBUTION.split("\n");
  assert.deepEqual(kinds(`${first}\n\u00a0${second}\n`, true), []);
  assert.ok(kinds(`${first}\n\ufeff${second}\n`, true).includes("a claude.ai link"));
});

test("accepts repository references with or without the former name list", () => {
  const env = { ...process.env };
  delete env.PRIVATE_REPO_NAMES;
  for (const setting of [env, { ...env, PRIVATE_REPO_NAMES: "fixture-project" }]) {
    const out = execFileSync(
      process.execPath,
      [
        path.join(root, ".github/scripts/public-content.mjs"),
        "--title=fixture-project, bydradev/fixture-project and bydraio/fixture-project",
      ],
      { env: setting, encoding: "utf8" },
    );
    assert.match(out, /No private details found/);
    assert.doesNotMatch(out, /PRIVATE_REPO_NAMES/);
  }
});

function run(argv) {
  const lines = [];
  const code = main(argv, (line) => lines.push(line));
  return [code, lines.join("\n")];
}

test("never prints the matched text", (t) => {
  const body = path.join(tempDir(t), "body.md");
  fs.writeFileSync(
    body,
    "Revised the notes.\nhttps://claude.ai/code/session_01ABCDEFGHIJKLMNOPQRSTUV\n" +
      "Signed-off-by: Sam <sam@mailbox.test>\n",
  );
  const [code, out] = run(["--title=fix: use /Users/sam/x", `--pr-body=${body}`]);
  assert.equal(code, 1, out);
  assert.match(
    out,
    /::error title=Public repository content::title, line 1: a local or project-storage path/,
  );
  assert.match(out, /body, line 2: a claude\.ai link/);
  assert.match(out, /body, line 3: an email address other than a noreply one/);
  assert.doesNotMatch(out, /Users|session_01|mailbox/);
});

test("passes clean text", (t) => {
  const body = path.join(tempDir(t), "body.md");
  fs.writeFileSync(body, `${ATTRIBUTION}\n## What changes\n\nNothing private.\n`);
  const [code, out] = run(["--title=docs: say what changes", `--pr-body=${body}`]);
  assert.equal(code, 0, out);
  assert.doesNotMatch(out, /::error/);
});

test("refuses no argument, an unknown one or --files without a range", () => {
  assert.equal(run([])[0], 2);
  assert.equal(run(["--title", "x"])[0], 2);
  assert.equal(run(["--files=main"])[0], 2);
  assert.equal(run(["--files=a...b"])[0], 2);
  // A range needs both ends.
  assert.equal(run(["--files=..main"])[0], 2);
  assert.equal(run(["--files=main.."])[0], 2);
});

test("refuses malformed UTF-8 for the text entry points", (t) => {
  const bad = path.join(tempDir(t), "bad.txt");
  fs.writeFileSync(bad, Buffer.from([0xff, 0x0a]));
  for (const option of ["--text", "--pr-body"]) {
    const [code, out] = run([`${option}=${bad}`]);
    assert.equal(code, 2, out);
    assert.equal(out, `error: ${option} requires a readable UTF-8 file`);
    assert.doesNotMatch(out, /bad\.txt|\uFFFD/);
  }
  const [code, out] = run([`--text=${path.join(tempDir(t), "missing.txt")}`]);
  assert.equal(code, 2, out);
  assert.equal(out, "error: --text requires a readable UTF-8 file");
});

// An empty scratch repository, a git that runs in it, a commit helper that
// writes, removes and commits files, and the check run there.
function repository(t) {
  const dir = tempDir(t);
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.com",
      },
    }).trim();
  git("init", "-q", "-b", "main");
  git("config", "commit.gpgsign", "false");
  const commit = (message, files = {}, remove = []) => {
    for (const [name, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
      fs.writeFileSync(path.join(dir, name), content);
    }
    for (const name of remove) git("rm", "-q", name);
    git("add", "-A");
    git("commit", "-q", "--allow-empty", "-m", message);
  };
  const check = (...argv) => {
    const cwd = process.cwd();
    process.chdir(dir);
    try {
      return run(argv);
    } finally {
      process.chdir(cwd);
    }
  };
  return { git, commit, check };
}

test("checks the public footer through text, body, range and file entrypoints", (t) => {
  const footer = "Signed-off-by: dependabot[bot] <support@github.com>";
  const body = path.join(tempDir(t), "body.md");
  for (const ending of ["\n", "\r\n"]) {
    fs.writeFileSync(body, "update" + ending + footer + ending);
    for (const option of ["--text", "--pr-body"]) {
      const [code, out] = run([`${option}=${body}`]);
      assert.equal(code, 0, out);
    }
    fs.writeFileSync(body, footer + "\nsam@mailbox.test\n");
    const [code, out] = run([`--pr-body=${body}`]);
    assert.equal(code, 1, out);
    assert.match(out, /line 2: an email address/);
    assert.doesNotMatch(out, /mailbox/);
  }
  const { git, commit, check } = repository(t);
  commit("chore: base");
  git("tag", "base");
  commit("build: update\n\n" + footer, { "notes.md": footer + "\r\n" });
  let [code, out] = check("--range=base..main", "--files=base..main");
  assert.equal(code, 0, out);
  for (const [suffix, expected] of [["", 0], ["\r", 1], ["\v", 1], ["\u2028", 1]]) {
    const content = footer + suffix;
    commit("test: line endings", { "notes.md": content });
    const [code, out] = check("--files=HEAD^!");
    assert.equal(code, expected, out);
    fs.writeFileSync(body, content);
    for (const option of ["--text", "--pr-body"]) {
      const [code, out] = run([`${option}=${body}`]);
      assert.equal(code, expected, out);
    }
  }
  commit("build: update\n\n" + footer + "\nsam@mailbox.test",
    { "notes.md": footer + "\nsam@mailbox.test\n" });
  [code, out] = check("--range=HEAD^!", "--files=HEAD^!");
  assert.equal(code, 1, out);
  assert.equal((out.match(/::error/g) || []).length, 2, out);
  assert.doesNotMatch(out, /mailbox/);
  // A sign-off that is not the footer, in a commit message and a file,
  // even with a noreply address.
  const signoff = "Signed-off-by: Sam <123+sam@users.noreply.github.com>";
  commit("build: update\n\n" + signoff, { "notes.md": signoff + "\n" });
  [code, out] = check("--range=HEAD^!", "--files=HEAD^!");
  assert.equal(code, 1, out);
  assert.match(out, /commit [0-9a-f]+, line 3: a Signed-off-by line other than the public footer/);
  assert.match(out, /file notes\.md, line 1: a Signed-off-by line other than the public footer/);
});

test("checks the lines a range adds to files", (t) => {
  const { git, commit, check } = repository(t);
  commit("chore: base", { "notes.md": "old\nfrom /home/alice/old\n", "gone.md": "/Users/sam/x\n" });
  git("tag", "base");
  commit(
    "feat: add",
    {
      "notes.md": "old\nfrom /home/alice/old\nnew line\nsee /Users/sam/GitHub\n",
      "docs/cmsg_0123456789abcdefABCDEF.md": "Signed-off-by: Sam <sam@mailbox.test>\n",
      "logo.png": Buffer.from("\x89PNG\x00/Users/sam/x\n", "latin1"),
      // The check's own script and tests hold the patterns they find.
      ".github/scripts/public-content.mjs": "// /Users/sam/x\n",
      "tests/public-content.test.mjs": "// /Users/sam/x\n",
    },
    ["gone.md"],
  );
  const [code, out] = check("--files=base..main");
  assert.equal(code, 1, out);
  const head = git("rev-parse", "--short=7", "main");
  assert.ok(
    out.includes(
      `::error title=Public repository content::commit ${head}, file notes.md, line 4: ` +
        "a local or project-storage path",
    ),
    out,
  );
  // A file whose name has a finding is not named but numbered as
  // `git show --name-only` lists it; its lines are still checked.
  for (const finding of [
    "name: a session or thread ID",
    "line 1: a Signed-off-by line other than the public footer",
    "line 1: an email address other than a noreply one",
  ])
    assert.ok(out.includes(`commit ${head}, changed file 2 (name not shown), ${finding}`), out);
  // Not the old line, the removed file, the image or the exempt files.
  assert.equal(out.match(/::error/g).length, 4, out);
  assert.doesNotMatch(out, /cmsg_|sam/i);
});

test("reads files commit by commit", (t) => {
  const { git, commit, check } = repository(t);
  commit("chore: base", { "a.md": "from /home/alice/x\n" });
  git("switch", "-q", "-c", "topic");
  commit("feat: rename", { "b.md": "from /home/alice/x\n" }, ["a.md"]);
  commit("feat: clean line", { "c.md": "nothing private\n" });
  let [code, out] = check("--files=main..topic");
  assert.equal(code, 0, out); // a rename adds no lines
  assert.match(out, /No private details found in 0 text\(s\) and 2 file change\(s\)\./);
  // A line one commit adds stays in that commit when a later one drops it.
  commit("feat: add a path", { "c.md": "nothing private\nin /Volumes/Work\n" });
  const added = git("rev-parse", "--short=7", "HEAD");
  commit("fix: drop it", { "c.md": "nothing private\n" });
  [code, out] = check("--files=main..topic");
  assert.equal(code, 1, out);
  assert.equal(out.match(/::error/g).length, 1, out);
  assert.ok(
    out.includes(`commit ${added}, file c.md, line 2: a local or project-storage path`),
    out,
  );
  [code, out] = check("--files=topic^!");
  assert.equal(code, 0, out);
});

test("reads a merge for the lines no parent has", (t) => {
  const { git, commit, check } = repository(t);
  commit("chore: base", { "a.md": "one\ntwo\n" });
  git("switch", "-q", "-c", "topic");
  commit("feat: topic", { "a.md": "one\ntwo\ntopic\n" });
  git("switch", "-q", "main");
  commit("fix: main", { "a.md": "main /Users/sam/x\none\ntwo\n", "m.md": "/Users/sam/y\n" });
  git("switch", "-q", "topic");
  git("merge", "-q", "--no-commit", "main");
  // The merge brings main's lines, which main's own run checks, and adds one
  // that neither side has.
  commit("Merge branch 'main' into topic", {
    "a.md": "main /Users/sam/x\none\ntwo\ntopic\nby hand /Volumes/Work\n",
  });
  const merge = git("rev-parse", "--short=7", "HEAD");
  const [code, out] = check("--files=main..topic");
  assert.equal(code, 1, out);
  assert.equal(out.match(/::error/g).length, 1, out);
  assert.ok(
    out.includes(`commit ${merge}, file a.md, line 5: a local or project-storage path`),
    out,
  );
});

test("reads a merge that renames a file to the end", (t) => {
  const { git, commit, check } = repository(t);
  commit("chore: base", { "a.md": "one\ntwo\nthree\n", "z.md": "end\n" });
  git("switch", "-q", "-c", "topic");
  commit("feat: topic", { "a.md": "one\ntwo\nthree\ntopic\n" });
  git("switch", "-q", "main");
  commit("refactor: rename", { "b.md": "one\ntwo\nthree\n" }, ["a.md"]);
  git("switch", "-q", "topic");
  git("merge", "-q", "--no-commit", "main");
  // The merge lists b.md with a letter per parent and one path, then z.md.
  commit("Merge branch 'main' into topic", {
    "b.md": "one\ntwo\nthree\ntopic\nby hand\n",
    "z.md": "end\nby hand /Volumes/Work\n",
  });
  const merge = git("rev-parse", "--short=7", "HEAD");
  const [code, out] = check("--files=main..topic");
  assert.equal(code, 1, out);
  assert.equal(out.match(/::error/g).length, 1, out);
  assert.ok(
    out.includes(`commit ${merge}, file z.md, line 2: a local or project-storage path`),
    out,
  );
});

// Every tracked file passes, so editing a line of one never trips the check.
test("every tracked file passes", () => {
  const found = [];
  for (const name of execFileSync("git", ["-C", root, "ls-files", "-z"], { encoding: "utf8" })
    .split("\0")
    .filter(Boolean)) {
    const file = path.join(root, name);
    if (EXEMPT_FILES.has(name)) continue;
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile()) continue;
    const data = fs.readFileSync(file);
    if (data.includes(0)) continue;
    for (const [line, kind] of scan(`${name}\n${data.toString("utf8")}`))
      found.push(`${name}:${line - 1}: ${kind}`); // line 0 is the name
  }
  assert.deepEqual(found, []);
});

// A scratch repository holding the script, a base commit and two more.
function scratch(t) {
  const dir = tempDir(t);
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.com",
      },
    }).trim();
  fs.mkdirSync(path.join(dir, ".github/scripts"), { recursive: true });
  fs.copyFileSync(
    path.join(root, ".github/scripts/public-content.mjs"),
    path.join(dir, ".github/scripts/public-content.mjs"),
  );
  git("init", "-q", "-b", "main");
  git("config", "commit.gpgsign", "false");
  git("commit", "-q", "--allow-empty", "-m", "chore: base");
  const base = git("rev-parse", "HEAD");
  fs.writeFileSync(path.join(dir, "notes.md"), "in /home/alice/x\n");
  git("add", "notes.md");
  git(
    "commit",
    "-q",
    "-m",
    "fix: one\n\nClaude-Session: https://claude.ai/code/session_01ABCDEFGHIJKLMNOPQRSTUV",
  );
  git("commit", "-q", "--allow-empty", "-m", "fix: two\n\nCo-Authored-By: A <a@example.com>");
  return { dir, git, base, head: git("rev-parse", "HEAD") };
}

test("the pull request step checks the title, the body and each commit", (t) => {
  const { dir, base, head } = scratch(t);
  const script = stepScript(
    "public-content.yml",
    "Check the pull request's title, body and commits",
  );
  const event = path.join(dir, "event.json");
  const env = {
    RUNNER_TEMP: dir,
    GITHUB_EVENT_PATH: event,
    BASE: base,
    HEAD: head,
  };
  const pr = (title, body) =>
    fs.writeFileSync(event, JSON.stringify({ pull_request: { title, body } }));
  pr("fix: two", `${ATTRIBUTION}\nsee sam@mailbox.test\n`);
  let result = runStep(dir, script, env);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /body, line 4: an email address/);
  assert.match(result.stdout, /commit [0-9a-f]{7}, line 3: a Claude-Session trailer/);
  assert.match(
    result.stdout,
    /commit [0-9a-f]{7}, file notes\.md, line 1: a local or project-storage path/,
  );
  assert.doesNotMatch(result.stdout, /mailbox|session_01/);
  pr("fix: use /Users/sam/x", ATTRIBUTION);
  result = runStep(dir, script, { ...env, BASE: head });
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /title, line 1: a local or project-storage path/);
  pr("fix: two", ATTRIBUTION);
  result = runStep(dir, script, { ...env, BASE: head });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  // A pull request opened with no description has a null body.
  pr("fix: two", null);
  result = runStep(dir, script, { ...env, BASE: head });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

// The runner prints a step's env values in the job log, which is public in a
// public repository and keeps the text as it was when the run fired; an
// expression in run: is printed too, and is a script injection besides. So
// no step this repository owns takes a pull request's or issue's title or
// body (or a comment's) from an expression: it reads the event file. The
// workflows gh-repo-bootstrapper owns (pr-title-check.yml and the release
// workflows, stamped template-owned) are checked there.
test("no workflow this repository owns puts event text in an expression", () => {
  const dir = path.join(root, ".github/workflows");
  const files = fs
    .readdirSync(dir)
    .filter((f) => /\.ya?ml$/.test(f))
    .map((f) => path.join(dir, f))
    .filter((f) => !/gh-repo-bootstrapper: template-owned/.test(fs.readFileSync(f, "utf8")));
  assert.ok(files.some((f) => f.endsWith("public-content.yml")));
  assert.ok(files.some((f) => f.endsWith("pr-review.yml")));
  // The whole event or an object of it (toJSON, an index), or an event path
  // through a title or body unless the expression only tests it against null.
  const leaks = (text) =>
    [...text.matchAll(/\$\{\{([\s\S]*?)\}\}/g)].flatMap(([whole, expr], _, all) =>
      [...expr.matchAll(/\bgithub\.event(?!\w)((?:\.\w+)*)(\s*\[)?/g)]
        .filter(
          (m) =>
            !m[1] ||
            m[2] ||
            /toJSON\(\s*$/i.test(expr.slice(0, m.index)) ||
            (m[1].split(".").some((part) => part === "title" || part === "body") &&
              !/^\s*[!=]=\s*null\b/.test(expr.slice(m.index + m[0].length))),
        )
        .map(() => text.slice(0, text.indexOf(whole)).split("\n").length),
    );
  for (const leak of [
    "BODY: ${{ github.event.pull_request.body }}",
    "T: ${{ github.event.issue.title || 'x' }}",
    "C: ${{ github.event.comment.body }}",
    "E: ${{ toJSON(github.event) }}",
    "P: ${{ toJSON(github.event.pull_request) }}",
    "B: ${{ github.event.pull_request['body'] }}",
    "B: ${{\n  github.event.pull_request.body\n}}",
  ]) {
    assert.ok(leaks(leak).length, leak);
  }
  for (const safe of [
    "X: ${{ github.event.changes.title != null && 'a' }}",
    "N: ${{ github.event.pull_request.number }}",
    "E: ${{ github.event_name }}",
    "V: ${{ toJSON(vars) }}",
  ]) {
    assert.deepEqual(leaks(safe), [], safe);
  }
  for (const file of files) {
    assert.deepEqual(
      leaks(fs.readFileSync(file, "utf8")).map((line) => `${path.basename(file)}:${line}`),
      [],
    );
  }
});

test("the push step checks the pushed commits, or the one commit when before is unknown", (t) => {
  const { dir, git, base, head } = scratch(t);
  const script = stepScript("public-content.yml", "Check the pushed commits");
  let result = runStep(dir, script, { BEFORE: base, AFTER: head });
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /a Claude-Session trailer/);
  assert.match(
    result.stdout,
    /commit [0-9a-f]{7}, file notes\.md, line 1: a local or project-storage path/,
  );
  result = runStep(dir, script, {
    BEFORE: "0000000000000000000000000000000000000000",
    AFTER: git("rev-parse", "HEAD"),
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  // A root commit.
  result = runStep(dir, script, {
    BEFORE: "0000000000000000000000000000000000000000",
    AFTER: base,
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test("both steps check the lines the commits add to files", () => {
  for (const name of [
    "Check the pull request's title, body and commits",
    "Check the pushed commits",
  ])
    assert.match(
      stepScript("public-content.yml", name),
      /--files="\$(BASE\.\.\$HEAD|range)"/,
      name,
    );
});

// The URL user-information guard decides in one pass which positions of a
// line follow user information (#97): the same positions as the pattern
// it replaces, tested on the text before each, and in linear time.
const URL_USERINFO = /[A-Za-z][A-Za-z0-9+.-]*:\/\/(?:[^\s\u0085\u001c-\u001f/?#@:]*:)?$/;
test("userinfoEnds finds the positions the user-information pattern matches before", () => {
  const alphabet = [
    "a", "Z", "1", "+", ".", "-", ":", "/", "@", "?", "#", " ", "\t", "_", "é",
    "\u0085", "\u001c", "\ufeff", "\u00a0",
  ];
  let seed = 97;
  // BigInt keeps the product exact (a Number rounds it), so the corpus is
  // the bootstrapper's test's.
  const random = () =>
    (seed = Number((BigInt(seed) * 1103515245n + 12345n) % 2n ** 31n)) / 2 ** 31;
  const lines = [
    "https://user:password@github.com/a and https://user@github.com/b",
    "mailto:sam@mailbox.test",
    "1+://x@y.test 9://x@y.test a1://x:@y.test ://x@y.test",
    "git+ssh://u:p:q@host.test x://a/b:c@d.test",
  ];
  for (let n = 0; n < 3000; n++) {
    let line = "";
    const length = Math.floor(random() * 24);
    for (let i = 0; i < length; i++)
      line += random() < 0.2 ? "://" : alphabet[Math.floor(random() * alphabet.length)];
    lines.push(line);
  }
  for (const line of lines) {
    const expected = [];
    for (let p = 0; p <= line.length; p++)
      if (URL_USERINFO.test(line.slice(0, p))) expected.push(p);
    assert.deepEqual(
      [...userinfoEnds(line)].sort((a, b) => a - b),
      expected,
      JSON.stringify(line),
    );
  }
});

test("a long line of URL user information is checked in linear time", () => {
  // Before #97 the check took seconds for 4,000 repetitions and four times
  // as long for twice as many; 40,000 would take minutes.
  const line = "https://user@host.test ".repeat(40000);
  const started = Date.now();
  assert.deepEqual(kinds(line), []);
  assert.deepEqual(kinds(`${line}sam@mailbox.test`), [EMAIL]);
  assert.deepEqual(kinds(`${line}https://user:pw@host.test sam@mailbox.test`), [EMAIL]);
  assert.ok(Date.now() - started < 3000, `took ${Date.now() - started} ms`);
});

test("URL user information ends on the whitespace either checker knows", () => {
  for (const separator of [" ", "\t", "\u00a0", "\u2007", "\u0085", "\ufeff", "\u001c"])
    assert.deepEqual(
      kinds(`https://user${separator}:sam@mailbox.test`),
      [EMAIL],
      JSON.stringify(separator),
    );
  for (const kept of ["_", "é", "\u0000"])
    assert.deepEqual(kinds(`https://user${kept}:sam@mailbox.test`), [], JSON.stringify(kept));
});

test("an escape's address is found after a raw string, a \\x escape and an escaped ?", () => {
  for (const text of [
    // A control escape ends a URL's user information, as a literal one does.
    '"https://user\\u0001sam@mailbox.test"',
    // A separator either checker knows ends user information before an escape.
    '"https://user\u0085\\u003csam@mailbox.test"',
    // A raw string ends at its own quote, so the next string's escapes count.
    'r"ab" + "\\nsam@mailbox.test"',
    // \x3c decodes to <, which no local part holds.
    '"\\x3csam@mailbox.test"',
    // An escaped ? ends a URL's user information, as a literal one does.
    '"https://example.com\\u003fx=\\u0027sam@mailbox.test"',
  ])
    assert.deepEqual(kinds(text), [EMAIL], text);
});

test("an escape outside a string, a subdomain of an example domain and an address a - or _ only follows pass", () => {
  for (const text of [
    // Three backticks open, close and open one-backtick strings, not one of three.
    "```x` \\nsam@mailbox.test",
    "sam@mail.example.com",
    // Neither continues the domain, so the example domain's exemption holds.
    '"\\nsam@example.com_a"',
    '"Contact:\\nsam@example.com-"',
  ])
    assert.deepEqual(kinds(text), [], text);
});

test("a one-line body that is the attribution marker alone is found, not passed over", () => {
  const marker = ATTRIBUTION.split("\n")[0];
  assert.deepEqual(kinds(marker, true), ["a project attribution marker"]);
});

test("--files refuses a bare ^! with no revision", () => {
  const [code, out] = run(["--files=^!"]);
  assert.equal(code, 2);
  assert.match(out, /^usage: --files= takes BASE\.\.HEAD or REV\^!$/);
});

test("--files counts no deleted file, numbers lines after a missing final newline, and hides a name it cannot print", (t) => {
  const { git, commit, check } = repository(t);
  commit("chore: base", { "gone.md": "old\n", "notes.md": "old" });
  commit("chore: remove", {}, ["gone.md"]);
  let [code, out] = check("--files=HEAD^!");
  assert.equal(code, 0, out);
  assert.match(out, /No private details found in 0 text\(s\) and 0 file change\(s\)\./);
  // The "\ No newline at end of file" lines are not lines of the file.
  commit("feat: replace the last line", { "notes.md": "see /Users/sam/x\nmore" });
  const replaced = git("rev-parse", "--short=7", "HEAD");
  [code, out] = check("--files=HEAD^!");
  assert.equal(code, 1, out);
  assert.ok(out.includes(`commit ${replaced}, file notes.md, line 1: a local or project-storage path`), out);
  // A name with a space is numbered, not printed.
  commit("feat: add a file", { "a b.md": "see /Users/sam/x\n" });
  const added = git("rev-parse", "--short=7", "HEAD");
  [code, out] = check("--files=HEAD^!");
  assert.equal(code, 1, out);
  assert.ok(out.includes(`commit ${added}, changed file 1 (name not shown), line 1: a local or project-storage path`), out);
  assert.doesNotMatch(out, /a b\.md/);
});

test("importing the script with no script path runs nothing", () => {
  const url = new URL("../.github/scripts/public-content.mjs", import.meta.url).href;
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", `await import(${JSON.stringify(url)}); console.log("imported");`], {
    encoding: "utf8",
  });
  assert.equal(out, "imported\n");
});

test("keeps the harness's ~/ allowance as it was when letters carry combining marks", () => {
  for (const ok of ["~/Library/Caches/Café/x", "~/.local/share/naïve/x"])
    assert.deepEqual(kinds(ok), [], ok);
  for (const bad of [
    "~/Lïbrary/x",
    "~/Library/Application Support/Café/../../Dökuments/x",
    "~/Library/a/.́./x",
    "~/Library/x/..́/y",
  ]) assert.deepEqual(kinds(bad), ["a local or project-storage path"], bad);
});
