import { GetScuttle } from "@/components/GetScuttle";
import { Stage } from "@/components/Stage";
import { type Platform, RELEASES_URL, REPO_URL } from "@/lib/download";

export function App({ platform }: { readonly platform: Platform }) {
  return (
    <div className="page">
      <header className="masthead">
        <a className="logo" href="/" aria-label="Scuttle" />
        <nav aria-label="Main">
          <a href={`${REPO_URL}#readme`}>Docs</a>
          <a href={RELEASES_URL}>Releases</a>
          <a href={REPO_URL}>GitHub</a>
        </nav>
      </header>
      <main>
        <section className="hero">
          <h1>
            All your coding agents, <br />
            at home on your machines
          </h1>
          <div className="pitch">
            <p>
              Run Claude, Codex, Copilot and more in one app. <br />
              Your server, database and checkouts stay local.
            </p>
            <GetScuttle detected={platform} />
          </div>
        </section>
        <Stage />
      </main>
    </div>
  );
}
