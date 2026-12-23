import {
  ArrowUp,
  ChevronDown,
  EditOne,
  Folder,
  Microphone,
  Plus,
  Search,
  Sidebar as SidebarIcon,
} from "@mynaui/icons-react";
import { ScuttleMark } from "@web/components/ui/ScuttleLogo";

import { BotChip } from "@/components/Bot";
import { ADA, type Answer, type CrewMember, JUNO, OTIS } from "@/lib/crew";

const THREADS = ["harbor-sync", "tide-notes"];

interface ProductWindowProps {
  readonly pip: CrewMember;
  readonly answer: Answer;
  readonly onAnswer: (answer: Answer) => void;
}

export function ProductWindow({ pip, answer, onAnswer }: ProductWindowProps) {
  return (
    <section className="window" aria-label="A team of agents at work in Scuttle">
      <Sidebar pip={pip} waiting={answer === "waiting"} />
      <div className="conversation">
        <p className="you">
          /go stop clients hammering /api/sync after a reconnect. <br />
          Limit each device, but never lock anyone out.
        </p>
        <div className="reply">
          <BotChip member={ADA} />
          <p>
            On it. Otis takes the server, Juno takes the client, <br />
            and Pip tries to break both.
          </p>
        </div>
        <div className="crew">
          <p>
            Otis, Juno and Pip on it for 4m
            <ChevronDown aria-hidden />
          </p>
          <ul>
            <CrewTask member={OTIS} task="Give each device its own sync budget">
              <span>Working</span>
            </CrewTask>
            <CrewTask member={JUNO} task="Space out reconnects from the client">
              <span>Finished</span>
            </CrewTask>
            <CrewTask member={pip} task="Run 500 reconnects against staging">
              <Approval answer={answer} onAnswer={onAnswer} />
            </CrewTask>
          </ul>
        </div>
        <Composer />
      </div>
    </section>
  );
}

function Sidebar({ pip, waiting }: { readonly pip: CrewMember; readonly waiting: boolean }) {
  return (
    <div className="sidebar">
      <div className="toolbar" aria-hidden>
        <ScuttleMark />
        <SidebarIcon />
      </div>
      <p>
        <EditOne aria-hidden />
        New thread
      </p>
      <p>
        <Search aria-hidden />
        Search
      </p>

      <h2>
        Agents
        <Plus aria-hidden />
      </h2>
      <ul>
        {[ADA, OTIS, JUNO, pip].map((member) => (
          <li key={member.name} data-current={member === ADA || undefined}>
            <BotChip member={member} />
            <b>{member.name}</b>
            <span data-attention={(member === pip && waiting) || undefined}>{member.doing}</span>
          </li>
        ))}
      </ul>

      <h2>Threads</h2>
      {THREADS.map((thread) => (
        <p key={thread}>
          <Folder aria-hidden />
          {thread}
        </p>
      ))}
    </div>
  );
}

function CrewTask({
  member,
  task,
  children,
}: {
  readonly member: CrewMember;
  readonly task: string;
  readonly children: React.ReactNode;
}) {
  return (
    <li>
      <BotChip member={member} />
      {task}
      {children}
    </li>
  );
}

function Approval({ answer, onAnswer }: Omit<ProductWindowProps, "pip">) {
  return (
    <div className="approval" role="status">
      {answer === "waiting" ? (
        <>
          <button type="button" onClick={() => onAnswer("skipped")}>
            Skip
          </button>
          <button type="button" className="allow" onClick={() => onAnswer("allowed")}>
            Allow
          </button>
        </>
      ) : (
        <span>{answer === "allowed" ? "Working" : "Skipped"}</span>
      )}
    </div>
  );
}

function Composer() {
  return (
    <div className="composer" aria-hidden>
      <Plus />
      <span>Message Ada</span>
      <Microphone />
      <i>
        <ArrowUp />
      </i>
    </div>
  );
}
