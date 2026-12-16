import Foundation
import Testing
@testable import ScuttleCore

@MainActor
struct SettingsModelsTests {
    @Test func realHomeserverWorkspaceAndSettingsContractsDecode() throws {
        let workspaceJSON = """
        {
          "projects": [],
          "threads": [],
          "providers": [
            {
              "id": "claude",
              "kind": "claude",
              "name": "Claude Code",
              "enabled": true,
              "status": "ready",
              "version": "2.1.0",
              "binaryPath": "",
              "launchArgs": "",
              "defaultModel": "claude-opus-5-5",
              "defaultEffort": "high",
              "isBuiltIn": true,
              "setupHint": "Run claude login.",
              "models": [
                {"slug": "claude-opus-5-5", "name": "Claude Opus 5.5", "isDefault": true, "efforts": ["low", "medium", "high"], "defaultEffort": "high"}
              ],
              "checkedAt": "2026-12-14T00:00:00Z"
            },
            {
              "id": "antigravity",
              "kind": "antigravity",
              "name": "Antigravity",
              "enabled": true,
              "status": "unauthenticated",
              "binaryPath": "",
              "launchArgs": "",
              "message": "Authentication required",
              "models": [
                {"slug": "gemini-4-carbon", "name": "Gemini 4 Carbon", "efforts": ["high"], "defaultEffort": "high"}
              ],
              "checkedAt": "2026-12-14T00:00:00Z"
            }
          ],
          "agents": [],
          "issues": [],
          "skills": [
            {"id": "s1", "command": "/review", "name": "Review", "description": "Code review", "path": "/skills/review", "source": "vendored", "hidden": false}
          ],
          "skillSettings": {"enabled": true, "optInPromptResolved": true},
          "modelTiers": {"global": {"budget": "medium"}, "projects": {}, "agents": {}, "enabled": true},
          "live": []
        }
        """

        let ws = try JSONDecoder().decode(WorkspaceSnapshot.self, from: Data(workspaceJSON.utf8))
        #expect(ws.providers.count == 2)
        #expect(ws.providers[0].isReady == true)
        #expect(ws.providers[0].defaultModel == "claude-opus-5-5")
        #expect(ws.providers[1].isReady == false)
        #expect(ws.providers[1].message == "Authentication required")
        #expect(ws.skills?.count == 1)
        #expect(ws.skillSettings?.enabled == true)
        #expect(ws.modelTiers?.enabled == true)
        #expect(ws.modelTiers?.global.budget == "medium")
    }

    @Test func ensureScratchProjectAddsProjectToWorkspace() async throws {
        let store = PreviewFixtures.makePopulatedStore()
        let scratch = Project(
            id: "proj-scratch", name: "No project", path: "/tmp/scratch",
            isGitRepo: false, isScratch: true, defaultBranch: "main",
            createdAt: "2026-12-14T00:00:00Z", updatedAt: "2026-12-14T00:00:00Z")
        let data = try JSONEncoder().encode(scratch)
        store.envClients["env-mini"] = EnvironmentClient(
            baseURL: "https://example.invalid", authToken: nil,
            transport: MockTransport { req in
                #expect(req.url?.path == "/api/projects/scratch")
                return HTTPResponseData(statusCode: 200, data: data)
            })

        let created = try await store.ensureScratchProject()
        #expect(created.id == "proj-scratch")
        #expect(store.activeWorkspace.projects.contains { $0.id == "proj-scratch" })
    }

    @Test func modelStackTiersDecodeAndRelaySyncToOnlinePeers() async throws {
        let deepseek = ModelSelection(providerId: "opencode", providerKind: "opencode", model: "deepseek-v4.1-flash")
        let astra = ModelSelection(providerId: "codex", providerKind: "codex", model: "gpt-6.3-astra")
        let fable = ModelSelection(providerId: "opencode", providerKind: "opencode", model: "fable-5.2")
        let snapshot = GlobalModelStackSyncSnapshot(
            enabled: true,
            global: ModelTierConfig(medium: deepseek, high: astra, ultra: fable),
            updatedAt: "2026-12-16T09:00:00Z"
        )
        let snapshotData = try JSONEncoder().encode(snapshot)
        let eventJSON = """
        {
          "kind": "modelTiers.updated",
          "modelTiers": {
            "enabled": true,
            "global": {
              "medium": {"providerId": "opencode", "providerKind": "opencode", "model": "deepseek-v4.1-flash"},
              "high": {"providerId": "codex", "providerKind": "codex", "model": "gpt-6.3-astra"},
              "ultra": {"providerId": "opencode", "providerKind": "opencode", "model": "fable-5.2"}
            },
            "projects": {},
            "agents": {}
          }
        }
        """
        let decoded = PushEventDecoder.decode(Data(eventJSON.utf8))
        guard case .modelTiersUpdated(let tiers) = decoded else {
            Issue.record("Expected modelTiersUpdated push event")
            return
        }
        #expect(tiers.global.medium == deepseek)
        #expect(tiers.global.high == astra)
        #expect(tiers.global.ultra == fable)

        actor BodyRecorder {
            var bodies: [Data] = []
            func append(_ body: Data) { bodies.append(body) }
            func snapshot() -> [Data] { bodies }
        }

        let store = PreviewFixtures.makePopulatedStore()
        let recorder = BodyRecorder()
        store.envClients["env-mini"] = EnvironmentClient(
            baseURL: "https://mini.invalid", authToken: nil,
            transport: MockTransport { req in
                #expect(req.httpMethod == "GET")
                #expect(req.url?.path == "/api/model-tiers/sync")
                return HTTPResponseData(statusCode: 200, data: snapshotData)
            })
        store.envClients["env-pc"] = EnvironmentClient(
            baseURL: "https://pc.invalid", authToken: nil,
            transport: MockTransport { req in
                #expect(req.httpMethod == "PUT")
                #expect(req.url?.path == "/api/model-tiers/sync")
                if let body = req.httpBody { await recorder.append(body) }
                return HTTPResponseData(statusCode: 200, data: Data("{}".utf8))
            })

        await store.relayModelStackSync(from: "env-mini")
        let firstBatch = await recorder.snapshot()
        #expect(firstBatch.count == 1)
        let relayed = try JSONDecoder().decode(GlobalModelStackSyncSnapshot.self, from: try #require(firstBatch.first))
        #expect(relayed == snapshot)

        // Repeating with the same timestamp does not re-relay.
        await store.relayModelStackSync(from: "env-mini")
        let secondBatch = await recorder.snapshot()
        #expect(secondBatch.count == 1)
    }
}
