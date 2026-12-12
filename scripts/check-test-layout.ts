const tests = new Bun.Glob("{apps,packages}/**/src/**/*.test.*");
const misplaced = [...tests.scanSync({ dot: true, onlyFiles: true })].filter(
  (file) => !file.split(/[\\/]/).some((part) => part === "node_modules" || part === "dist"),
);

if (misplaced.length > 0) {
  console.error("Test files must live under tests/, outside src/.", ...misplaced);
  process.exit(1);
}

console.log("test layout ok");
