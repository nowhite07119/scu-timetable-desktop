"use strict";

(function attach(root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.KebiaoHistory = factory();
})(globalThis, function () {
  function createHistory({ read, write, accept, limit = 10 }) {
    const entries = [];
    let busy = false;

    async function exclusive(task) {
      if (busy) return false;
      busy = true;
      try { return await task(); }
      finally { busy = false; }
    }

    function commit(next, label, prepare = () => true) {
      return exclusive(async () => {
        const before = JSON.stringify(read());
        if (before === JSON.stringify(next)) return true;
        if (!await prepare() || !await write(next)) return false;
        entries.push({ before, label });
        if (entries.length > limit) entries.shift();
        accept(next);
        return true;
      });
    }

    function undo() {
      return exclusive(async () => {
        const entry = entries.at(-1);
        if (!entry) return false;
        const next = JSON.parse(entry.before);
        if (!await write(next)) return false;
        entries.pop();
        accept(next);
        return true;
      });
    }

    return {
      commit,
      undo,
      exclusive,
      clear: () => { entries.length = 0; },
      get nextLabel() { return entries.at(-1)?.label; },
      get busy() { return busy; },
    };
  }

  return { createHistory };
});
