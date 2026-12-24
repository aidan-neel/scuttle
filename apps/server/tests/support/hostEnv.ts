const KEPT = new Set(["SCUTTLE_CHROMIUM_PATH"]);

// A shell that Scuttle started carries that app's settings, such as SCUTTLE_DB_PATH for the real
// database. No test may read them.
for (const name of Object.keys(process.env)) {
  if (name.startsWith("SCUTTLE_") && !KEPT.has(name)) delete process.env[name];
}
