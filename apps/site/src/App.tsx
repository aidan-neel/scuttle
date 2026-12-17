import { Download } from "@/components/page/Download";
import { Numbers } from "@/components/page/Numbers";
import { REPO_URL } from "@/lib/download";
import type { Platform } from "@/lib/download";

export const App = ({ platform }: { readonly platform: Platform }) => (
  <>
    <nav aria-label="Main">
      <a href="/" aria-current="page">
        scuttle
      </a>
      <span aria-hidden="true">/</span>
      <a href={REPO_URL}>github</a>
      <span aria-hidden="true">/</span>
      <a href={`${REPO_URL}#readme`}>docs</a>
      <span aria-hidden="true">/</span>
      <a href="#download">download</a>
    </nav>

    <main>
      <header>
        <h1>Scuttle is a local-first workspace for coding agents.</h1>
        <p>
          We built it to run <a href="https://claude.com/product/claude-code">Claude Code</a>,{" "}
          <a href="https://openai.com/codex/">Codex</a> and{" "}
          <a href="https://opencode.ai/">OpenCode</a> together.{" "}
          <span className="sm:block">Use it in your browser or on your desktop.</span>
        </p>
      </header>

      <Numbers />
      <Download initial={platform} />

      <section>
        <h2>scuttle/agents</h2>
        <p>
          Give an agent a name, a model and instructions. Ask it to review a pull request or draft
          release notes.
        </p>
      </section>

      <section>
        <h2>scuttle/workers</h2>
        <p>
          Use <code>/go</code> to let an agent split a task across workers. Follow each worker’s
          progress from the same thread.
        </p>
      </section>

      <section>
        <h2>scuttle/worktrees</h2>
        <p>
          Give each worker its own Git worktree so they can edit the same files on separate
          branches.
        </p>
      </section>

      <section>
        <h2>scuttle/issues</h2>
        <p>
          Connect <a href={`${REPO_URL}#github`}>GitHub</a> to bring open issues into your project.
          Scuttle keeps them in sync as they change.
        </p>
      </section>
    </main>
  </>
);
