import Foundation
import Testing
@testable import ScuttleCore
@testable import ScuttleUI

@MainActor
struct CloudStateAndPushTests {
    private let modelJSON = #"{"providerId":"claude","providerKind":"claude","model":"Claude Opus 5.5","effort":"high"}"#
    private let model = ModelSelection(
        providerId: "claude", providerKind: "claude", model: "Claude Opus 5.5", effort: "high")

    @Test func threadLinkParsesOneAndTwoSegmentTargets() throws {
        let one = try #require(ThreadLinkTarget.parse("scuttle-thread://thread-123"))
        #expect(one.environmentId == nil)
        #expect(one.threadId == "thread-123")

        let two = try #require(ThreadLinkTarget.parse("scuttle-thread://env-abc/thread-123"))
        #expect(two.environmentId == "env-abc")
        #expect(two.threadId == "thread-123")

        let encoded = try #require(ThreadLinkTarget.parse("scuttle-thread://env%2Done/thread%5F1"))
        #expect(encoded.environmentId == "env-one")
        #expect(encoded.threadId == "thread_1")

        #expect(ThreadLinkTarget.parse("scuttle-thread://env/..") == nil)
        #expect(ThreadLinkTarget.parse("scuttle-thread://env/%2e%2e") == nil)
        #expect(ThreadLinkTarget.parse("scuttle-thread://../thread") == nil)
        #expect(ThreadLinkTarget.parse("scuttle-thread://env%2Fone/thread") == nil)
        #expect(ThreadLinkTarget.parse("scuttle-thread://env/") == nil)
        #expect(ThreadLinkTarget.parse("scuttle-thread://") == nil)
        #expect(ThreadLinkTarget.parse("scuttle-thread://a/b/c") == nil)
        #expect(ThreadLinkTarget.parse("https://example.com/thread") == nil)
    }

    @Test func decodesCloudStateModels() throws {
        let agentJSON = """
        {
          "id":"agent-1","runtime":"local","modelSelection":\(modelJSON),
          "cloudProjectId":"proj-1","projectName":"Scuttle","environmentId":"env-1",
          "environmentName":"Mac mini","cwd":"/repo","bindingVersion":3,
          "createdAt":"2026-12-10T00:00:00Z","updatedAt":"2026-12-15T00:00:00Z","deletedAt":null,
          "name":"Ada","identiconStyle":null,"purpose":"Lead","instructionsMd":"Be helpful",
          "modelStack":{"medium":\(modelJSON)},"useGlobalContext":true,"checkInIntervalMinutes":30,
          "lastCheckInAt":null,"lastSummary":"Done","pinned":true,"needsAttention":true,
          "primaryThreadId":"thread-1","scratchpad":{"content":"Notes","updatedAt":"2026-12-15T00:00:00Z"},
          "memories":[{"id":"mem-1","kind":"fact","content":"Uses SQLite","pinned":false,"createdAt":"2026-12-10T00:00:00Z","updatedAt":"2026-12-10T00:00:00Z","deletedAt":null}],
          "issues":[{"id":"iss-1","key":"REL-1","title":"Check sync","description":"Verify sync","state":"open","priority":1,"updatedAt":"2026-12-10T00:00:00Z","deletedAt":null}]
        }
        """
        let agent = try JSONDecoder().decode(CloudAgent.self, from: Data(agentJSON.utf8))
        #expect(agent.id == "agent-1")
        #expect(agent.environmentId == "env-1")
        #expect(agent.useGlobalContext)
        #expect(agent.memories.first?.content == "Uses SQLite")
        #expect(agent.issues.first?.priority == "1")
        #expect(agent.asAgentItem.threadId == "thread-1")
        #expect(agent.asAgentItem.useGlobalContext == true)

        let defaultAgent = CloudAgent(
            id: "agent-default",
            modelSelection: model,
            projectName: "Scuttle",
            createdAt: "2026-12-10T00:00:00Z",
            updatedAt: "2026-12-15T00:00:00Z",
            name: "Default",
            primaryThreadId: "thread-default"
        )
        #expect(defaultAgent.useGlobalContext)

        let threadJSON = """
        {
          "id":"thread-1","runtime":"local","modelSelection":\(modelJSON),
          "cloudProjectId":"proj-1","projectName":"Scuttle","environmentId":"env-1",
          "environmentName":"Mac mini","cwd":"/repo","bindingVersion":3,
          "createdAt":"2026-12-10T00:00:00Z","updatedAt":"2026-12-15T00:00:00Z","deletedAt":null,
          "title":"Fix sync","branch":"main","runtimeMode":"full-access","interactionMode":"default",
          "status":{"kind":"needs-input","approvalId":"appr-1"},"settledAt":null,"activeSummary":"Working",
          "agentId":"agent-1","pinnedAt":null,"archivedAt":null,"unreadAt":null,"handoffs":[]
        }
        """
        let thread = try JSONDecoder().decode(CloudThread.self, from: Data(threadJSON.utf8))
        #expect(thread.title == "Fix sync")
        #expect(thread.status.isNeedsInput)
        #expect(thread.asThreadItem.id == "thread-1")
        #expect(thread.asThreadItem.environment?.id == "env-1")

        let turnJSON = """
        {
          "threadId":"thread-1","turnId":"turn-1","seq":1,"userMessage":"Hi",
          "assistantMessage":"Hello","finalReport":null,"status":"completed","errorMessage":null,
          "modelSelection":\(modelJSON),"usage":null,"costUsd":0.01,
          "createdAt":"2026-12-15T00:00:00Z","completedAt":"2026-12-15T00:01:00Z",
          "updatedAt":"2026-12-15T00:01:00Z"
        }
        """
        let turn = try JSONDecoder().decode(CloudTurn.self, from: Data(turnJSON.utf8))
        #expect(turn.turnId == "turn-1")
        #expect(turn.assistantMessage == "Hello")

        let detailJSON = #"{"thread":\#(threadJSON),"turns":[\#(turnJSON)]}"#
        let detail = try JSONDecoder().decode(CloudThreadDetailResponse.self, from: Data(detailJSON.utf8))
        #expect(detail.turns.count == 1)

        let context = try JSONDecoder().decode(
            CloudGlobalAgentContext.self,
            from: Data(#"{"content":"Shared notes","updatedAt":null}"#.utf8))
        #expect(context.content == "Shared notes")
        #expect(context.updatedAt == nil)

        let defaultPrefs = try JSONDecoder().decode(PushPreferences.self, from: Data("{}".utf8))
        #expect(defaultPrefs == PushPreferences.default)
        let partial = try JSONDecoder().decode(
            PushPreferences.self, from: Data(#"{"approvals":false,"turnFailed":false}"#.utf8))
        #expect(!partial.approvals)
        #expect(!partial.turnFailed)
        #expect(partial.needsInput)
        #expect(partial.workerQuestions)

        let payload = try #require(PushNotificationPayload(userInfo: [
            "environmentId": "env-1",
            "threadId": "thread-1",
            "agentId": "agent-1",
            "category": "approval",
        ]))
        #expect(payload.environmentId == "env-1")
        #expect(payload.threadId == "thread-1")
        #expect(payload.agentId == "agent-1")
        #expect(payload.category == "approval")
        #expect(payload.notificationCategory == .approval)
        #expect(PushNotificationPayload(userInfo: ["unrelated": "value"]) == nil)
    }

    @Test func decodesNewPushEvents() throws {
        let delegationJSON = """
        {
          "kind":"agent.delegation.upserted",
          "delegation":{
            "id":"del-1","parentThreadId":"parent","childThreadId":"child",
            "role":"worker","kind":"task","title":"Check sync","brief":"Verify sync",
            "modelSelection":\(modelJSON),"status":"running","bounceCount":0,"maxBounces":2,
            "createdAt":"2026-12-15T00:00:00Z",
            "remote":{
              "environment":{"id":"env-2","name":"Workstation"},"threadId":"remote-child",
              "delegationId":"del-1","sync":{"kind":"live","at":"2026-12-15T00:00:00Z"}
            }
          }
        }
        """
        let delegationEvent = PushEventDecoder.decode(Data(delegationJSON.utf8))
        guard case .delegationUpserted(let delegation) = delegationEvent else {
            Issue.record("Expected delegationUpserted event")
            return
        }
        #expect(delegation.id == "del-1")
        #expect(delegation.remote?.sync == .live(at: "2026-12-15T00:00:00Z"))
        #expect(delegation.isActive)

        let staleJSON = #"{"kind":"stale","at":null,"reason":"offline","message":"Workstation is offline"}"#
        let stale = try JSONDecoder().decode(RemoteSyncState.self, from: Data(staleJSON.utf8))
        #expect(stale == .stale(at: nil, reason: "offline", message: "Workstation is offline"))

        let questionJSON = """
        {
          "kind":"agent.delegation.question.upserted",
          "question":{
            "id":"q-1","delegationId":"del-1","childThreadId":"child","parentThreadId":"parent",
            "kind":"test_failure","question":"Which test should I fix?","status":"pending",
            "bounceNumber":1,"createdAt":"2026-12-15T00:00:00Z"
          }
        }
        """
        let questionEvent = PushEventDecoder.decode(Data(questionJSON.utf8))
        guard case .delegationQuestionUpserted(let question) = questionEvent else {
            Issue.record("Expected delegationQuestionUpserted event")
            return
        }
        #expect(question.id == "q-1")
        #expect(question.isPending)

        let contextJSON = """
        {
          "kind":"globalAgentContext.updated",
          "context":{"content":"Global rules","updatedAt":"2026-12-15T00:00:00Z"}
        }
        """
        let contextEvent = PushEventDecoder.decode(Data(contextJSON.utf8))
        guard case .globalAgentContextUpdated(let context) = contextEvent else {
            Issue.record("Expected globalAgentContextUpdated event")
            return
        }
        #expect(context.content == "Global rules")
    }

    @Test func refreshCloudFleetStatePopulatesOfflineVisibleAgentsAndThreads() async throws {
        let agent = CloudAgent(
            id: "agent-1", modelSelection: model, projectName: "Scuttle",
            environmentId: "env-offline", environmentName: "Offline Mac", cwd: "/repo",
            createdAt: "2026-12-10T00:00:00Z", updatedAt: "2026-12-15T00:00:00Z",
            name: "Ada", purpose: "Lead", primaryThreadId: "t-agent"
        )
        let agentThread = CloudThread(
            id: "t-agent", modelSelection: model, projectName: "Scuttle",
            environmentId: "env-offline", environmentName: "Offline Mac",
            createdAt: "2026-12-10T00:00:00Z", updatedAt: "2026-12-15T00:00:00Z",
            title: "Ada", agentId: "agent-1"
        )
        let otherThread = CloudThread(
            id: "t-other", modelSelection: model, projectName: "Scuttle",
            environmentId: "env-offline", environmentName: "Offline Mac",
            createdAt: "2026-12-10T00:00:00Z", updatedAt: "2026-12-15T00:00:00Z",
            title: "Release notes"
        )
        let agentsData = try JSONEncoder().encode(
            CloudAgentsSnapshot(agents: [agent], syncedAt: "2026-12-15T00:00:00Z"))
        let threadsData = try JSONEncoder().encode(
            CloudThreadsSnapshot(threads: [agentThread, otherThread], syncedAt: "2026-12-15T00:00:00Z"))
        let contextData = try JSONEncoder().encode(
            CloudGlobalAgentContext(content: "Shared notes", updatedAt: "2026-12-15T00:00:00Z"))
        let transport = MockTransport { request in
            #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer token")
            switch request.url?.path {
            case "/v1/agents": return HTTPResponseData(statusCode: 200, data: agentsData)
            case "/v1/threads": return HTTPResponseData(statusCode: 200, data: threadsData)
            case "/v1/global-agent-context": return HTTPResponseData(statusCode: 200, data: contextData)
            default: return HTTPResponseData(statusCode: 404, data: Data())
            }
        }
        let store = ScuttleStore(cache: MemoryCache(), httpTransport: transport, enableSockets: false)
        store.auth = .signedIn(
            user: CloudUser(id: "user", login: "user", createdAt: "2026-12-14"),
            sessionToken: "token", connectURL: "https://connect.invalid")
        let offline = LinkedEnvironment(
            id: "env-offline", name: "Offline Mac", hostname: "mac.local", os: "darwin",
            arch: "arm64", scuttleVersion: "0.7.0", status: "offline", localServer: "down",
            createdAt: "2026-12-01T00:00:00Z"
        )
        store.environments = [offline]
        store.activeEnvironmentId = offline.id
        store.connections[offline.id] = store.makeConnectionState(for: offline, workspace: nil)

        await store.refreshCloudFleetState()

        #expect(store.cloudAgents.map(\.id) == ["agent-1"])
        #expect(store.cloudThreads.count == 2)
        #expect(store.cloudGlobalContext?.content == "Shared notes")
        let prefs = WorkspacePreferences(store, snapshot: true)
        let index = DrawerIndex(store: store, prefs: prefs, query: "", scope: .all)
        let bot = try #require(index.bots.first { $0.bot.id == "agent-1" })
        #expect(bot.machineName == "Offline Mac")
        #expect(!bot.machineOnline)
        #expect(bot.thread?.id == "t-agent")
        let threadEntry = try #require(index.threads.first { $0.thread.id == "t-other" })
        #expect(!threadEntry.machineOnline)
    }

    @Test func refreshCloudFleetStateKeepsCachedDataOn404() async throws {
        let agent = CloudAgent(
            id: "cached-agent", modelSelection: model, projectName: "Scuttle",
            environmentId: "env-offline", createdAt: "2026-12-10T00:00:00Z",
            updatedAt: "2026-12-15T00:00:00Z", name: "Cached", primaryThreadId: "t-cached"
        )
        let thread = CloudThread(
            id: "t-cached", modelSelection: model, projectName: "Scuttle",
            environmentId: "env-offline", createdAt: "2026-12-10T00:00:00Z",
            updatedAt: "2026-12-15T00:00:00Z", title: "Cached thread"
        )
        let transport = MockTransport { _ in HTTPResponseData(statusCode: 404, data: Data()) }
        let store = ScuttleStore(cache: MemoryCache(), httpTransport: transport, enableSockets: false)
        store.auth = .signedIn(
            user: CloudUser(id: "user", login: "user", createdAt: "2026-12-14"),
            sessionToken: "token", connectURL: "https://connect.invalid")
        store.cloudAgents = [agent]
        store.cloudThreads = [thread]
        store.cloudGlobalContext = CloudGlobalAgentContext(content: "cached")

        await store.refreshCloudFleetState()

        #expect(store.cloudAgents.map(\.id) == ["cached-agent"])
        #expect(store.cloudThreads.map(\.id) == ["t-cached"])
        #expect(store.cloudGlobalContext?.content == "cached")
    }

    @Test func swapCloudAgentEnvironmentWorksWhenOldEnvironmentIsOffline() async throws {
        let old = LinkedEnvironment(
            id: "env-old", name: "Old Mac", hostname: "old.local", os: "darwin", arch: "arm64",
            scuttleVersion: "0.7.0", status: "offline", localServer: "down",
            createdAt: "2026-12-01T00:00:00Z"
        )
        let target = LinkedEnvironment(
            id: "env-new", name: "New Mac", hostname: "new.local", os: "darwin", arch: "arm64",
            scuttleVersion: "0.7.0", status: "online", localServer: "up",
            createdAt: "2026-12-02T00:00:00Z", reachability: "https://new.invalid",
            relayConnected: true
        )
        let agent = CloudAgent(
            id: "agent-1", modelSelection: model, projectName: "Scuttle",
            environmentId: "env-old", environmentName: "Old Mac", cwd: "/old",
            createdAt: "2026-12-10T00:00:00Z", updatedAt: "2026-12-15T00:00:00Z",
            name: "Ada", primaryThreadId: "t-agent"
        )
        let thread = CloudThread(
            id: "t-agent", modelSelection: model, projectName: "Scuttle",
            environmentId: "env-old", environmentName: "Old Mac", cwd: "/old",
            createdAt: "2026-12-10T00:00:00Z", updatedAt: "2026-12-15T00:00:00Z",
            title: "Ada", agentId: "agent-1"
        )
        let movedAgent = agent.withEnvironment(
            environmentId: "env-new", environmentName: "New Mac", cwd: "/new",
            bindingVersion: 2, updatedAt: "2026-12-15T01:00:00Z")
        let movedThread = thread.withEnvironment(
            environmentId: "env-new", environmentName: "New Mac", cwd: "/new",
            bindingVersion: 2, updatedAt: "2026-12-15T01:00:00Z")
        let workspace = WorkspaceSnapshot(
            threads: [movedThread.asThreadItem], agents: [movedAgent.asAgentItem])
        let workspaceData = try JSONEncoder().encode(workspace)
        let movedAgentData = try JSONEncoder().encode(movedAgent)
        let agentsData = try JSONEncoder().encode(
            CloudAgentsSnapshot(agents: [movedAgent], syncedAt: "2026-12-15T01:00:00Z"))
        let threadsData = try JSONEncoder().encode(
            CloudThreadsSnapshot(threads: [movedThread], syncedAt: "2026-12-15T01:00:00Z"))
        let contextData = try JSONEncoder().encode(CloudGlobalAgentContext(content: "", updatedAt: nil))

        let transport = MockTransport { request in
            let path = request.url?.path ?? ""
            if path == "/v1/agents/agent-1/environment" {
                #expect(request.httpMethod == "POST")
                let body = try #require(request.httpBody)
                let payload = try JSONDecoder().decode(SwapCloudEnvironmentPayload.self, from: body)
                #expect(payload.targetEnvironmentId == "env-new")
                #expect(payload.targetEnvironmentName == "New Mac")
                #expect(payload.targetCwd == "/new")
                return HTTPResponseData(statusCode: 200, data: movedAgentData)
            }
            switch path {
            case "/v1/agents": return HTTPResponseData(statusCode: 200, data: agentsData)
            case "/v1/threads": return HTTPResponseData(statusCode: 200, data: threadsData)
            case "/v1/global-agent-context": return HTTPResponseData(statusCode: 200, data: contextData)
            case "/api/workspace": return HTTPResponseData(statusCode: 200, data: workspaceData)
            default: return HTTPResponseData(statusCode: 404, data: Data())
            }
        }
        let store = ScuttleStore(cache: MemoryCache(), httpTransport: transport, enableSockets: false)
        store.auth = .signedIn(
            user: CloudUser(id: "user", login: "user", createdAt: "2026-12-14"),
            sessionToken: "token", connectURL: "https://connect.invalid")
        store.environments = [old, target]
        store.activeEnvironmentId = old.id
        store.connections[old.id] = store.makeConnectionState(for: old, workspace: nil)
        store.connections[target.id] = store.makeConnectionState(for: target, workspace: nil)
        store.cloudAgents = [agent]
        store.cloudThreads = [thread]
        store.envClients[target.id] = EnvironmentClient(
            baseURL: "https://new.invalid", authToken: nil, transport: transport)

        try await store.swapCloudAgentEnvironment(
            agentId: "agent-1", targetEnvironmentId: "env-new", targetCwd: "/new")

        #expect(store.activeEnvironmentId == "env-new")
        #expect(store.cloudAgents.first?.environmentId == "env-new")
        #expect(store.cloudAgents.first?.bindingVersion == 2)
        #expect(store.cloudThreads.first?.environmentId == "env-new")
        #expect(store.connections["env-new"]?.workspace?.threads.first?.id == "t-agent")
    }

    @Test func pushServiceEncodesHexTokenAndVerifiesRegisterPayload() async throws {
        #expect(PushNotificationService.hexString(from: Data([0x00, 0x0a, 0xff])) == "000aff")

        let preferences = PushPreferences(
            needsInput: false, approvals: true, workerQuestions: false,
            turnCompleted: true, turnFailed: false, checkIns: true)
        let tokenHex = "aabbccddeeff00112233445566778899aabbccddeeff00112233445566778899"
        let transport = MockTransport { request in
            #expect(request.httpMethod == "POST")
            #expect(request.url?.path == "/v1/push/devices")
            #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer token")
            let body = try #require(request.httpBody)
            let payload = try JSONDecoder().decode(RegisterPushDevicePayload.self, from: body)
            #expect(payload.deviceToken == tokenHex)
            #expect(payload.platform == "ios")
            #expect(payload.apnsEnvironment == PushNotificationService.apnsEnvironment)
            #expect(payload.preferences == preferences)
            return HTTPResponseData(statusCode: 204, data: Data())
        }
        let store = ScuttleStore(cache: MemoryCache(), httpTransport: transport, enableSockets: false)
        store.auth = .signedIn(
            user: CloudUser(id: "user", login: "user", createdAt: "2026-12-14"),
            sessionToken: "token", connectURL: "https://connect.invalid")
        store.pushPreferences = preferences
        let service = PushNotificationService(store: store)

        try await service.registerDeviceTokenHex(tokenHex.uppercased())

        #expect(service.store != nil)
    }
}
