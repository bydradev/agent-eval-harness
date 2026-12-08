// Waits for a child to exit, without waiting on its output pipes forever: a
// descendant it left running can hold them open, so "close" may never come.
// After "exit", the pipes get graceMs to drain, then are destroyed.
// Resolves { code, signal }.
export function exited(child, graceMs = 2000) {
  return new Promise((resolve) => {
    let code = null, signal = null, done = false;
    const finish = () => { if (done) return; done = true; child.stdout?.destroy(); child.stderr?.destroy(); resolve({ code, signal }); };
    child.on("close", (c, s) => { code = c; signal = s; finish(); });
    child.on("exit", (c, s) => { code = c; signal = s; setTimeout(finish, graceMs).unref(); });
  });
}
