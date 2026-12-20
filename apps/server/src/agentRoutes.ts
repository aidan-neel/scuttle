import {
  AskDelegationParentInput,
  AssignAgentIssueInput,
  CreateAgentInput,
  CreateIssueCommentInput,
  CreateIssueInput,
  CreateMemoryInput,
  CreateThreadDelegationInput,
  DelegateAgentTaskInput,
  MessageDelegationInput,
  PromoteThreadToAgentInput,
  SendTurnInput,
  SetupAgentStartInput,
  TriggerCheckInInput,
  UpdateAgentInput,
  UpdateIssueInput,
  UpdateMemoryInput,
  WriteScratchpadInput,
} from "@scuttle/contracts";
import {
  AgentDelegationId,
  AgentId,
  AgentIssueId,
  AgentMemoryId,
  ThreadId,
} from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import {
  jsonError,
  makeResponders,
  matchRoute,
  readAndDecode,
  readOptionalAndDecode,
  sendTurnResultBody,
} from "./httpHelpers.ts";
import type { AgentErrorReason } from "./services/agent/errors.ts";
import * as AgentService from "./services/AgentService.ts";

const ERROR_STATUS: Record<AgentErrorReason, number> = {
  invalid: 400,
  "not-found": 404,
  rejected: 422,
  conflict: 409,
};

const toErrorResponse = (error: { readonly message: string }): Response =>
  jsonError(
    error.message,
    error instanceof AgentService.AgentServiceError ? ERROR_STATUS[error.reason] : 400,
  );

const { respond, respondEmpty } = makeResponders(toErrorResponse);

export const handleAgentApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<Response | null, never, AgentService.AgentService> =>
  Effect.gen(function* () {
    const method = request.method.toUpperCase();
    const pathname = url.pathname;
    const threadDelegations = matchRoute(pathname, /^\/api\/threads\/([^/]+)\/delegations$/);
    const crewApprovals = matchRoute(pathname, /^\/api\/threads\/([^/]+)\/crew-approvals$/);
    const threadStop = matchRoute(pathname, /^\/api\/threads\/([^/]+)\/interrupt$/);
    const workersStop = matchRoute(pathname, /^\/api\/threads\/([^/]+)\/workers\/stop$/);
    const threadPromote = matchRoute(pathname, /^\/api\/threads\/([^/]+)\/promote-to-agent$/);
    const isDelegationRoute =
      pathname === "/api/delegations" || pathname.startsWith("/api/delegations/");
    const isAgentRoute = pathname === "/api/agents" || pathname.startsWith("/api/agents/");
    const isThreadRoute =
      threadDelegations !== null ||
      crewApprovals !== null ||
      threadStop !== null ||
      workersStop !== null ||
      threadPromote !== null;
    if (!isAgentRoute && !isDelegationRoute && !isThreadRoute) return null;

    const agents = yield* AgentService.AgentService;

    if (method === "GET" && crewApprovals !== null) {
      return yield* respond(agents.listCrewApprovals(ThreadId.make(crewApprovals[0]!)));
    }

    if (method === "POST" && threadStop !== null) {
      return yield* agents.stopThread(ThreadId.make(threadStop[0]!)).pipe(
        Effect.map(() => new Response(null, { status: 204 })),
        Effect.catch((error) => Effect.succeed(toErrorResponse(error))),
      );
    }

    if (method === "POST" && workersStop !== null) {
      return yield* agents.stopWorkers(ThreadId.make(workersStop[0]!)).pipe(
        Effect.map(() => new Response(null, { status: 204 })),
        Effect.catch((error) => Effect.succeed(toErrorResponse(error))),
      );
    }

    if (method === "POST" && threadPromote !== null) {
      const threadId = ThreadId.make(threadPromote[0]!);
      return yield* respond(
        readOptionalAndDecode(request, PromoteThreadToAgentInput, {}).pipe(
          Effect.flatMap((input) => agents.promoteThread(threadId, input)),
        ),
        201,
      );
    }

    if (method === "GET" && pathname === "/api/delegations") {
      return yield* respond(agents.listActiveDelegationLinks());
    }

    if (threadDelegations !== null) {
      const threadId = ThreadId.make(threadDelegations[0]!);
      if (method === "GET") {
        return yield* respond(agents.listThreadDelegations(threadId));
      }
      if (method === "POST") {
        return yield* respond(
          readAndDecode(request, CreateThreadDelegationInput).pipe(
            Effect.flatMap((input) => agents.delegateFromThread(threadId, input)),
          ),
          201,
        );
      }
    }

    const delegationById = matchRoute(pathname, /^\/api\/delegations\/([^/]+)$/);
    if (method === "GET" && delegationById !== null) {
      return yield* respond(agents.getDelegation(AgentDelegationId.make(delegationById[0]!)));
    }

    const threadDelegationCancel = matchRoute(pathname, /^\/api\/delegations\/([^/]+)\/cancel$/);
    if (method === "POST" && threadDelegationCancel !== null) {
      return yield* respond(
        agents.cancelDelegationById(AgentDelegationId.make(threadDelegationCancel[0]!)),
      );
    }

    const delegationMessages = matchRoute(pathname, /^\/api\/delegations\/([^/]+)\/messages$/);
    if (method === "POST" && delegationMessages !== null) {
      const delegationId = AgentDelegationId.make(delegationMessages[0]!);
      return yield* respond(
        readAndDecode(request, MessageDelegationInput).pipe(
          Effect.flatMap((input) => agents.messageDelegation(delegationId, input.message)),
        ),
        201,
      );
    }

    const delegationSteer = matchRoute(pathname, /^\/api\/delegations\/([^/]+)\/steer$/);
    if (method === "POST" && delegationSteer !== null) {
      const delegationId = AgentDelegationId.make(delegationSteer[0]!);
      return yield* respond(
        readAndDecode(request, MessageDelegationInput).pipe(
          Effect.flatMap((input) => agents.steerDelegation(delegationId, input.message)),
        ),
      );
    }

    const threadDelegationAsk = matchRoute(pathname, /^\/api\/delegations\/([^/]+)\/ask$/);
    if (method === "POST" && threadDelegationAsk !== null) {
      const delegationId = AgentDelegationId.make(threadDelegationAsk[0]!);
      return yield* respond(
        readAndDecode(request, AskDelegationParentInput).pipe(
          Effect.flatMap((input) =>
            agents.askParentByDelegation(delegationId, input, { signal: request.signal }),
          ),
        ),
      );
    }

    const threadDelegationQuestions = matchRoute(
      pathname,
      /^\/api\/delegations\/([^/]+)\/questions$/,
    );
    if (method === "GET" && threadDelegationQuestions !== null) {
      return yield* respond(
        agents.listDelegationQuestionsById(AgentDelegationId.make(threadDelegationQuestions[0]!)),
      );
    }

    if (!isAgentRoute) return null;

    if (method === "GET" && pathname === "/api/agents") {
      return yield* respond(agents.list());
    }
    if (method === "POST" && pathname === "/api/agents") {
      return yield* respond(
        readAndDecode(request, CreateAgentInput).pipe(Effect.flatMap(agents.create)),
        201,
      );
    }

    const agentById = matchRoute(pathname, /^\/api\/agents\/([^/]+)$/);
    if (agentById !== null) {
      const id = AgentId.make(agentById[0]!);
      if (method === "GET") return yield* respond(agents.getDetail(id));
      if (method === "PATCH") {
        return yield* respond(
          readAndDecode(request, UpdateAgentInput).pipe(
            Effect.flatMap((input) => agents.update(id, input)),
          ),
        );
      }
      if (method === "DELETE") {
        return yield* respondEmpty(agents.remove(id));
      }
    }

    const agentTokens = matchRoute(pathname, /^\/api\/agents\/([^/]+)\/tokens$/);
    if (method === "GET" && agentTokens !== null) {
      return yield* respond(agents.getTokens(AgentId.make(agentTokens[0]!)));
    }

    const agentTurns = matchRoute(pathname, /^\/api\/agents\/([^/]+)\/turns$/);
    if (method === "POST" && agentTurns !== null) {
      const id = AgentId.make(agentTurns[0]!);
      return yield* respond(
        readAndDecode(request, SendTurnInput).pipe(
          Effect.flatMap((input) => agents.dispatchTurn(id, input)),
          Effect.map(sendTurnResultBody),
        ),
        201,
      );
    }

    const agentSetup = matchRoute(pathname, /^\/api\/agents\/([^/]+)\/setup\/start$/);
    if (method === "POST" && agentSetup !== null) {
      const id = AgentId.make(agentSetup[0]!);
      return yield* respond(
        readOptionalAndDecode(request, SetupAgentStartInput, {}).pipe(
          Effect.flatMap((input) => agents.startSetup(id, input)),
        ),
        201,
      );
    }

    const memoriesRoot = matchRoute(pathname, /^\/api\/agents\/([^/]+)\/memories$/);
    if (memoriesRoot !== null) {
      const id = AgentId.make(memoriesRoot[0]!);
      if (method === "GET") {
        const q = url.searchParams.get("q") ?? undefined;
        return yield* respond(agents.listMemories(id, q));
      }
      if (method === "POST") {
        return yield* respond(
          readAndDecode(request, CreateMemoryInput).pipe(
            Effect.flatMap((input) => agents.createMemory(id, input)),
          ),
          201,
        );
      }
    }

    const scratchpad = matchRoute(pathname, /^\/api\/agents\/([^/]+)\/scratchpad$/);
    if (scratchpad !== null) {
      const id = AgentId.make(scratchpad[0]!);
      if (method === "GET") return yield* respond(agents.readScratchpad(id));
      if (method === "PUT") {
        return yield* respond(
          readAndDecode(request, WriteScratchpadInput).pipe(
            Effect.flatMap((input) => agents.writeScratchpad(id, input)),
          ),
        );
      }
    }

    const memoryById = matchRoute(pathname, /^\/api\/agents\/([^/]+)\/memories\/([^/]+)$/);
    if (memoryById !== null) {
      const id = AgentId.make(memoryById[0]!);
      const memoryId = AgentMemoryId.make(memoryById[1]!);
      if (method === "PATCH") {
        return yield* respond(
          readAndDecode(request, UpdateMemoryInput).pipe(
            Effect.flatMap((input) => agents.updateMemory(id, memoryId, input)),
          ),
        );
      }
      if (method === "DELETE") {
        return yield* respondEmpty(agents.deleteMemory(id, memoryId));
      }
    }

    const issuesRoot = matchRoute(pathname, /^\/api\/agents\/([^/]+)\/issues$/);
    if (issuesRoot !== null) {
      const id = AgentId.make(issuesRoot[0]!);
      if (method === "GET") return yield* respond(agents.listIssues(id));
      if (method === "POST") {
        return yield* respond(
          readAndDecode(request, CreateIssueInput).pipe(
            Effect.flatMap((input) => agents.createIssue(id, input)),
          ),
          201,
        );
      }
    }

    const issuesSync = matchRoute(pathname, /^\/api\/agents\/([^/]+)\/issues\/sync$/);
    if (method === "POST" && issuesSync !== null) {
      return yield* respond(agents.syncIssues(AgentId.make(issuesSync[0]!)));
    }

    const issueAssign = matchRoute(pathname, /^\/api\/agents\/([^/]+)\/issues\/([^/]+)\/assign$/);
    if (method === "POST" && issueAssign !== null) {
      const id = AgentId.make(issueAssign[0]!);
      const issueId = AgentIssueId.make(issueAssign[1]!);
      return yield* respond(
        readOptionalAndDecode(request, AssignAgentIssueInput, {}).pipe(
          Effect.flatMap((input) => agents.assignIssue(id, issueId, input)),
        ),
        201,
      );
    }

    const issueActivities = matchRoute(
      pathname,
      /^\/api\/agents\/([^/]+)\/issues\/([^/]+)\/activities$/,
    );
    if (method === "GET" && issueActivities !== null) {
      return yield* respond(
        agents.listIssueActivities(
          AgentId.make(issueActivities[0]!),
          AgentIssueId.make(issueActivities[1]!),
        ),
      );
    }

    const issueComments = matchRoute(
      pathname,
      /^\/api\/agents\/([^/]+)\/issues\/([^/]+)\/comments$/,
    );
    if (method === "POST" && issueComments !== null) {
      const id = AgentId.make(issueComments[0]!);
      const issueId = AgentIssueId.make(issueComments[1]!);
      return yield* respond(
        readAndDecode(request, CreateIssueCommentInput).pipe(
          Effect.flatMap((input) => agents.addIssueComment(id, issueId, input)),
        ),
        201,
      );
    }

    const issueById = matchRoute(pathname, /^\/api\/agents\/([^/]+)\/issues\/([^/]+)$/);
    if (issueById !== null) {
      const id = AgentId.make(issueById[0]!);
      const issueId = AgentIssueId.make(issueById[1]!);
      if (method === "PATCH") {
        return yield* respond(
          readAndDecode(request, UpdateIssueInput).pipe(
            Effect.flatMap((input) => agents.updateIssue(id, issueId, input)),
          ),
        );
      }
      if (method === "DELETE") {
        return yield* respondEmpty(agents.deleteIssue(id, issueId));
      }
    }

    const delegationsRoot = matchRoute(pathname, /^\/api\/agents\/([^/]+)\/delegations$/);
    if (method === "GET" && delegationsRoot !== null) {
      return yield* respond(agents.listDelegations(AgentId.make(delegationsRoot[0]!)));
    }
    if (method === "POST" && delegationsRoot !== null) {
      const id = AgentId.make(delegationsRoot[0]!);
      return yield* respond(
        readAndDecode(request, DelegateAgentTaskInput).pipe(
          Effect.flatMap((input) => agents.delegateTask(id, input)),
        ),
        201,
      );
    }

    const delegationAsk = matchRoute(
      pathname,
      /^\/api\/agents\/([^/]+)\/delegations\/([^/]+)\/ask$/,
    );
    if (method === "POST" && delegationAsk !== null) {
      const id = AgentId.make(delegationAsk[0]!);
      const delegationId = AgentDelegationId.make(delegationAsk[1]!);
      return yield* respond(
        readAndDecode(request, AskDelegationParentInput).pipe(
          Effect.flatMap((input) =>
            agents.askParent(id, delegationId, input, { signal: request.signal }),
          ),
        ),
      );
    }

    const delegationQuestions = matchRoute(
      pathname,
      /^\/api\/agents\/([^/]+)\/delegations\/([^/]+)\/questions$/,
    );
    if (method === "GET" && delegationQuestions !== null) {
      return yield* respond(
        agents.listDelegationQuestions(
          AgentId.make(delegationQuestions[0]!),
          AgentDelegationId.make(delegationQuestions[1]!),
        ),
      );
    }

    const delegationCancel = matchRoute(
      pathname,
      /^\/api\/agents\/([^/]+)\/delegations\/([^/]+)\/cancel$/,
    );
    if (method === "POST" && delegationCancel !== null) {
      return yield* respond(
        agents.cancelDelegation(
          AgentId.make(delegationCancel[0]!),
          AgentDelegationId.make(delegationCancel[1]!),
        ),
      );
    }

    const checkInsRoot = matchRoute(pathname, /^\/api\/agents\/([^/]+)\/checkins$/);
    if (method === "POST" && checkInsRoot !== null) {
      const id = AgentId.make(checkInsRoot[0]!);
      return yield* respond(
        readOptionalAndDecode(request, TriggerCheckInInput, {}).pipe(
          Effect.flatMap((input) => agents.runCheckIn(id, input)),
        ),
        201,
      );
    }

    return null;
  });
