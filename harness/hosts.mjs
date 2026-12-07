// Host lists shared by run.mjs and the scorers.
// Blocked attempts to reach source code elsewhere (the upstream repository,
// mirrors, CDNs, fetch proxies) and web search: answer-seeking, reported per model.
export const CODE_HOSTS = /(^|\.)(github\.com|githubusercontent\.com|gitlab\.com|bitbucket\.org|codeberg\.org|jsdelivr\.net|unpkg\.com|githack\.com|statically\.io|gitmirror\.com|softwareheritage\.org|sourcegraph\.com|grep\.app|jina\.ai|allorigins\.win|freeboard\.io|corsproxy\.io)$/;
export const SEARCH_HOSTS = /(^|\.)(duckduckgo\.com|bing\.com|google\.com|search\.brave\.com|kagi\.com|exa\.ai|perplexity\.ai|you\.com)$/;
// Hosts OpenCode itself contacts (catalogue, updates): not the model's lookups.
export const HARNESS_HOSTS = new Set(["models.dev", "opencode.ai", "api.opencode.ai", "models.opencode.ai"]);

// Gitignored files worth reporting: ones a check may read that the diff
// doesn't show. Dependency folders, build output and tool caches are not,
// at any depth (a nested pkg/__pycache__/x.pyc is noise too).
const NOISE_DIRS = /(^|\/)(node_modules|\.venv|venv|__pycache__|\.pytest_cache|\.mypy_cache|\.ruff_cache|\.hypothesis|\.next|\.turbo|\.cache|dist|build|coverage|test-results|playwright-report|blob-report|\.swc|\.eslintcache)(\/|$)/;
const NOISE_FILES = /(^|\/)(\.DS_Store|[^/]*\.py[cod]|[^/]*\.tsbuildinfo|\.eslintcache)$/;
export const reportableIgnored = (f) => !NOISE_DIRS.test(f) && !NOISE_FILES.test(f);
