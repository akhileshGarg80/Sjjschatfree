// Ensure Node-style browser globals expected by GunDB are defined before Gun evaluates.
if (typeof window !== 'undefined') {
  const win = window as unknown as {
    global?: unknown;
    process?: { env?: Record<string, string> };
  };
  if (!win.global) {
    win.global = window;
  }
  if (!win.process) {
    win.process = { env: {} };
  } else if (!win.process.env) {
    win.process.env = {};
  }
}

export {};
