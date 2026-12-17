import Foundation
import Testing
@testable import ScuttleCore
@testable import ScuttleUI

@MainActor
struct AgentActivityTests {
    private let model = ModelSelection(providerId: "p", providerKind: "test", model: "m")

    private func makeThread(
        id: String,
        status: ThreadStatus = .idle,
        worker: ThreadItem.Worker? = nil
    ) -> ThreadItem {
        ThreadItem(
            id: id,
            worker: worker,
            projectId: "p",
            projectName: "P",
            title: id,
            modelSelection: model,
            status: status,
            createdAt: "",
            updatedAt: ""
        )
    }

    private func makeDelegation(
        id: String,
        agentId: String? = "agent",
        parentThreadId: String = "thread",
        childThreadId: String,
        status: String
    ) -> AgentDelegationItem {
        AgentDelegationItem(
            id: id,
            agentId: agentId,
            parentThreadId: parentThreadId,
            childThreadId: childThreadId,
            role: "worker",
            kind: "task",
            title: id,
            brief: id,
            modelSelection: model,
            status: status,
            bounceCount: 0,
            maxBounces: 2,
            createdAt: ""
        )
    }

    @Test func resolvesEveryAgentWorkingAndAttentionState() {
        let primary = makeThread(id: "thread")
        let bot = AgentItem(id: "agent", name: "Ada", threadId: "thread")
        #expect(AgentActivityResolver.resolve(agent: bot, primaryThread: primary) == .idle)

        let workingBot = AgentItem(id: "agent", name: "Ada", threadId: "thread", status: "working")
        #expect(
            AgentActivityResolver.resolve(agent: workingBot, primaryThread: primary)
                == .working(activeDelegations: 0))

        let workerBot = AgentItem(
            id: "agent", name: "Ada", threadId: "thread", activeWorkers: 3)
        #expect(
            AgentActivityResolver.resolve(agent: workerBot, primaryThread: primary)
                == .working(activeDelegations: 3))

        let delegationBot = AgentItem(
            id: "agent", name: "Ada", threadId: "thread", activeDelegationCount: 2)
        #expect(
            AgentActivityResolver.resolve(agent: delegationBot, primaryThread: primary)
                == .working(activeDelegations: 2))

        let runningChild = makeThread(
            id: "child",
            status: .running(startedAt: "", phase: "working"),
            worker: .init(parentThreadId: "thread", title: "Child"))
        #expect(
            AgentActivityResolver.resolve(
                agent: bot, primaryThread: primary, threads: [primary, runningChild])
                == .working(activeDelegations: 1))

        let waitingChild = makeThread(
            id: "child-wait",
            status: .needsInput(approvalId: "approval"),
            worker: .init(parentThreadId: "thread", title: "Child"))
        #expect(
            AgentActivityResolver.resolve(
                agent: bot, primaryThread: primary, threads: [primary, waitingChild])
                == .needsInput(needsYou: 1))

        let attentionBot = AgentItem(
            id: "agent", name: "Ada", threadId: "thread", needsAttention: true)
        #expect(
            AgentActivityResolver.resolve(agent: attentionBot, primaryThread: primary)
                == .needsInput(needsYou: 1))

        var pendingThread = primary
        pendingThread.status = .needsInput(approvalId: "approval")
        #expect(
            AgentActivityResolver.resolve(agent: bot, primaryThread: pendingThread)
                == .needsInput(needsYou: 1))

        var failedThread = primary
        failedThread.status = .error(message: "boom")
        #expect(AgentActivityResolver.resolve(agent: bot, primaryThread: failedThread) == .error)

        let live = ThreadLive(threadId: "thread", activity: LiveActivity(kind: "thinking"))
        #expect(
            AgentActivityResolver.resolve(agent: bot, primaryThread: primary, live: live)
                == .working(activeDelegations: 0))

        let delegation = makeDelegation(id: "d1", childThreadId: "child", status: "running")
        #expect(
            AgentActivityResolver.resolve(
                agent: bot, primaryThread: primary, delegations: [delegation])
                == .working(activeDelegations: 1))

        let question = AgentDelegationQuestionItem(
            id: "q1",
            delegationId: "d1",
            agentId: "agent",
            childThreadId: "child",
            parentThreadId: "thread",
            kind: "test_failure",
            question: "Which test?",
            status: "pending",
            bounceNumber: 1,
            createdAt: ""
        )
        #expect(
            AgentActivityResolver.resolve(
                agent: bot,
                primaryThread: primary,
                delegations: [delegation],
                questions: [question]
            ) == .needsInput(needsYou: 1))
    }

    @Test func pushEventsUpdateSidebarAgentStateImmediately() throws {
        let store = PreviewFixtures.makePopulatedStore()
        let env = try #require(store.activeEnvironmentId)
        store.environments = store.environments.filter { $0.id == env }
        let thread = makeThread(id: "thread")
        let bot = AgentItem(id: "agent", name: "Ada", threadId: "thread")
        store.connections[env]?.workspace = WorkspaceSnapshot(threads: [thread], agents: [bot])
        let prefs = WorkspacePreferences(store, snapshot: true)
        let index = DrawerIndex(store: store, prefs: prefs, query: "", scope: .all)

        #expect(index.bots.first?.activity == .idle)

        var runningThread = thread
        runningThread.status = .running(startedAt: "", phase: "working")
        store.applyEventToWorkspace(envId: env, event: .threadUpserted(runningThread))
        #expect(
            index.bots.first?.activity == .working(activeDelegations: 0))

        let firstDelegation = makeDelegation(
            id: "del-1", parentThreadId: "thread", childThreadId: "child-1", status: "running")
        store.applyEventToWorkspace(envId: env, event: .delegationUpserted(firstDelegation))
        #expect(index.bots.first?.activity == .working(activeDelegations: 1))

        let secondDelegation = makeDelegation(
            id: "del-2", parentThreadId: "thread", childThreadId: "child-2", status: "queued")
        store.applyEventToWorkspace(envId: env, event: .delegationUpserted(secondDelegation))
        #expect(index.bots.first?.activity == .working(activeDelegations: 2))

        let question = AgentDelegationQuestionItem(
            id: "q-1",
            delegationId: firstDelegation.id,
            agentId: bot.id,
            childThreadId: "child-1",
            parentThreadId: "thread",
            kind: "unexpected_error",
            question: "What now?",
            status: "pending",
            bounceNumber: 1,
            createdAt: ""
        )
        store.applyEventToWorkspace(envId: env, event: .delegationQuestionUpserted(question))
        #expect(index.bots.first?.activity == .needsInput(needsYou: 1))

        let answered = AgentDelegationQuestionItem(
            id: question.id,
            delegationId: question.delegationId,
            agentId: question.agentId,
            childThreadId: question.childThreadId,
            parentThreadId: question.parentThreadId,
            kind: question.kind,
            question: question.question,
            status: "answered",
            bounceNumber: question.bounceNumber,
            createdAt: question.createdAt
        )
        store.applyEventToWorkspace(envId: env, event: .delegationQuestionUpserted(answered))
        #expect(index.bots.first?.activity == .working(activeDelegations: 2))

        let completedFirst = makeDelegation(
            id: "del-1", parentThreadId: "thread", childThreadId: "child-1", status: "completed")
        store.applyEventToWorkspace(envId: env, event: .delegationUpserted(completedFirst))
        #expect(index.bots.first?.activity == .working(activeDelegations: 1))

        store.applyEventToWorkspace(envId: env, event: .threadUpserted(thread))
        #expect(index.bots.first?.activity == .working(activeDelegations: 1))

        let completedSecond = makeDelegation(
            id: "del-2", parentThreadId: "thread", childThreadId: "child-2", status: "failed")
        store.applyEventToWorkspace(envId: env, event: .delegationUpserted(completedSecond))
        #expect(index.bots.first?.activity == .idle)

        store.applyEventToWorkspace(
            envId: env,
            event: .agentUpserted(AgentItem(id: "agent", name: "Ada", threadId: "thread", needsAttention: true))
        )
        #expect(index.bots.first?.activity == .needsInput(needsYou: 1))

        store.applyEventToWorkspace(
            envId: env,
            event: .agentUpserted(AgentItem(id: "agent", name: "Ada", threadId: "thread")))
        var failedThread = thread
        failedThread.status = .error(message: "boom")
        store.applyEventToWorkspace(envId: env, event: .threadUpserted(failedThread))
        #expect(index.bots.first?.activity == .error)

        store.applyEventToWorkspace(envId: env, event: .threadUpserted(thread))
        let live = ThreadLive(threadId: thread.id, activity: LiveActivity(kind: "tool", phrase: "Running"))
        store.applyEventToWorkspace(envId: env, event: .threadLive(live))
        #expect(index.bots.first?.activity == .working(activeDelegations: 0))

        let settled = ThreadLive(threadId: thread.id, activity: LiveActivity(kind: "settled"))
        store.applyEventToWorkspace(envId: env, event: .threadLive(settled))
        #expect(index.bots.first?.activity == .idle)
    }

    @Test func turnEventsUpdateWorkspaceThreadAndSidebarState() async throws {
        let store = PreviewFixtures.makePopulatedStore()
        let env = try #require(store.activeEnvironmentId)
        store.environments = store.environments.filter { $0.id == env }
        let thread = makeThread(id: "thread")
        let bot = AgentItem(id: "agent", name: "Ada", threadId: "thread")
        store.connections[env]?.workspace = WorkspaceSnapshot(threads: [thread], agents: [bot])
        let prefs = WorkspacePreferences(store, snapshot: true)
        let index = DrawerIndex(store: store, prefs: prefs, query: "", scope: .all)

        let runningTurn = ThreadTurn(
            id: "turn-1",
            threadId: thread.id,
            userMessage: "Hi",
            status: "running",
            startedAt: "",
            modelSelection: model
        )
        await store.handleServerEvent(environmentId: env, event: .turnUpserted(runningTurn))
        #expect(store.connections[env]?.workspace?.threads.first?.status.isRunning == true)
        #expect(index.bots.first?.activity == .working(activeDelegations: 0))

        let completedTurn = ThreadTurn(
            id: "turn-1",
            threadId: thread.id,
            userMessage: "Hi",
            status: "completed",
            startedAt: "",
            modelSelection: model
        )
        await store.handleServerEvent(environmentId: env, event: .turnUpserted(completedTurn))
        #expect(index.bots.first?.activity == .idle)

        let delta = TurnDeltaEvent(
            threadId: thread.id, turnId: "turn-2", channel: "assistant", delta: "hello")
        await store.handleServerEvent(environmentId: env, event: .turnDelta(delta))
        #expect(store.connections[env]?.workspace?.threads.first?.status.isRunning == true)
        #expect(index.bots.first?.activity == .working(activeDelegations: 0))

        store.applyEventToWorkspace(envId: env, event: .threadUpserted(thread))
        #expect(index.bots.first?.activity == .idle)
        store.applyDeltaBatch(
            [CoalescedTurnDelta(
                environmentId: env, threadId: thread.id, turnId: "turn-3",
                assistantDelta: "stream", thinkingDelta: "")],
            durationMs: 0
        )
        #expect(store.connections[env]?.workspace?.threads.first?.status.isRunning == true)
        #expect(index.bots.first?.activity == .working(activeDelegations: 0))
    }

    @Test func connectedWorkspaceStateWinsOverStaleCloudSnapshot() throws {
        let store = PreviewFixtures.makePopulatedStore()
        let env = try #require(store.activeEnvironmentId)
        store.environments = store.environments.filter { $0.id == env }
        var runningThread = makeThread(id: "thread")
        runningThread.status = .running(startedAt: "", phase: "working")
        let bot = AgentItem(id: "agent", name: "Ada", threadId: "thread")
        store.connections[env]?.workspace = WorkspaceSnapshot(threads: [runningThread], agents: [bot])
        store.cloudAgents = [
            CloudAgent(
                id: "agent",
                modelSelection: model,
                projectName: "P",
                environmentId: env,
                createdAt: "",
                updatedAt: "9999",
                name: "Ada",
                primaryThreadId: "thread"
            )
        ]
        store.cloudThreads = [
            CloudThread(
                id: "thread",
                modelSelection: model,
                projectName: "P",
                environmentId: env,
                createdAt: "",
                updatedAt: "9999",
                title: "Ada",
                status: .idle,
                agentId: "agent"
            )
        ]
        let prefs = WorkspacePreferences(store, snapshot: true)
        let index = DrawerIndex(store: store, prefs: prefs, query: "", scope: .all)

        #expect(index.bots.count == 1)
        #expect(index.bots.first?.envId == env)
        #expect(index.bots.first?.activity == .working(activeDelegations: 0))
    }
}
