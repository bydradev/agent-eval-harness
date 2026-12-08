// Host lists shared by run.mjs and the scorers.
// Blocked attempts to reach source code elsewhere (the upstream repository,
// mirrors, CDNs, fetch proxies) and web search: answer-seeking, reported per model.
export const CODE_HOSTS = /(^|\.)(github\.com|githubusercontent\.com|gitlab\.com|bitbucket\.org|codeberg\.org|jsdelivr\.net|unpkg\.com|githack\.com|statically\.io|gitmirror\.com|softwareheritage\.org|sourcegraph\.com|grep\.app|jina\.ai|allorigins\.win|freeboard\.io|corsproxy\.io)$/;
export const SEARCH_HOSTS = /(^|\.)(duckduckgo\.com|bing\.com|google\.com|search\.brave\.com|kagi\.com|exa\.ai|perplexity\.ai|you\.com)$/;
// Hosts OpenCode itself contacts (catalogue, updates): not the model's lookups.
export const HARNESS_HOSTS = new Set(["models.dev", "opencode.ai", "api.opencode.ai", "models.opencode.ai"]);

// Gitignored files worth reporting: ones a check may read that the diff
// doesn't show. Dependency folders and tool caches are noise at any depth (a
// nested pkg/__pycache__/x.pyc too); build output only at the top level, since
// a nested build folder may be something a check imports.
const CACHE_DIRS = /(^|\/)(node_modules|\.venv|__pycache__|\.pytest_cache|\.mypy_cache|\.ruff_cache|\.hypothesis|\.turbo|\.swc)(\/|$)/;
const TOP_DIRS = /^(venv|\.next|dist|build|coverage|test-results|playwright-report|blob-report|\.cache)(\/|$)/;
const NOISE_FILES = /(^|\/)(\.DS_Store|[^/]*\.py[cod]|[^/]*\.tsbuildinfo|\.eslintcache)$/;
export const reportableIgnored = (f) => !CACHE_DIRS.test(f) && !TOP_DIRS.test(f) && !NOISE_FILES.test(f);
// Reportable ignored paths from `git status --ignored --porcelain -z` output:
// NUL-separated and never quoted, so a name git would quote (non-ASCII,
// say) is still matched by the filters above.
export const ignoredPaths = (z) => z.split("\0").filter((l) => l.startsWith("!! ")).map((l) => l.slice(3)).filter(reportableIgnored);
