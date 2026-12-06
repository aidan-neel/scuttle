// Lexical reads whether a DOM exists once, when first imported, and the web tests share one
// process. Loading it here, before any file registers happy-dom, keeps its DOM selection reads and
// writes off in every test file, whatever order the files run in.
import "lexical";
