// Fixture repos must not depend on the host. Git for Windows turns on core.autocrlf in its system
// config, which rewrites the line endings that tests compare.
process.env.GIT_CONFIG_NOSYSTEM = "1";
