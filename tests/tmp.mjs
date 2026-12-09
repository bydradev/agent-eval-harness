// A temp folder that is removed after the test file's tests have run, whether
// they passed or failed. For helpers that make folders outside a single test.
import { after } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const made = [];
after(() => { for (const d of made.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

export const tempDir = (prefix) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  made.push(d);
  return d;
};
