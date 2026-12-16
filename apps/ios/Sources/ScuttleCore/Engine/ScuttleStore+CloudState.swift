import Foundation

extension ScuttleStore {
    func restoreCloudState() {
        if let data = cache.readData(forKey: "cloud_agents"),
           let saved = try? decoder.decode([CloudAgent].self, from: data) {
            cloudAgents = saved
        }
        if let data = cache.readData(forKey: "cloud_threads"),
           let saved = try? decoder.decode([CloudThread].self, from: data) {
            cloudThreads = saved
        }
        if let data = cache.readData(forKey: "cloud_global_context"),
           let saved = try? decoder.decode(CloudGlobalAgentContext.self, from: data) {
            cloudGlobalContext = saved
        }
    }

    func clearCloudState() {
        cloudAgents = []
        cloudThreads = []
        cloudGlobalContext = nil
        cloudThreadDetails = [:]
        cloudThreadErrors = [:]
        pendingThreadRoute = nil
        cacheWriter.remove(forKey: "cloud_agents")
        cacheWriter.remove(forKey: "cloud_threads")
        cacheWriter.remove(forKey: "cloud_global_context")
    }

    public func refreshCloudFleetState() async {
        guard case .signedIn(_, let token, _) = auth else { return }
        let session = auth
        let client = makeConnectClient()

        do {
            let agents = try await client.listCloudAgents(token: token)
            guard session == auth else { return }
            cloudAgents = agents
            persistEncoded(agents, forKey: "cloud_agents")
        } catch let error as APIError where error.statusCode == 404 {
        } catch {
        }

        do {
            let threads = try await client.listCloudThreads(token: token)
            guard session == auth else { return }
            cloudThreads = threads
            persistEncoded(threads, forKey: "cloud_threads")
        } catch let error as APIError where error.statusCode == 404 {
        } catch {
        }

        do {
            let context = try await client.getCloudGlobalAgentContext(token: token)
            guard session == auth else { return }
            applyGlobalAgentContext(context)
        } catch let error as APIError where error.statusCode == 404 {
        } catch {
        }
        await flushCacheWrites()
    }

    func applyGlobalAgentContext(_ context: CloudGlobalAgentContext) {
        cloudGlobalContext = context
        persistEncoded(context, forKey: "cloud_global_context")
    }

    public func refreshGlobalAgentContext() async {
        if case .signedIn(_, let token, _) = auth,
           let context = try? await makeConnectClient().getCloudGlobalAgentContext(token: token) {
            applyGlobalAgentContext(context)
            return
        }
        if let client = try? await activeEnvironmentClient(),
           let context = try? await client.getGlobalAgentContext() {
            applyGlobalAgentContext(context)
        }
    }

    public func updateGlobalAgentContext(content: String) async throws {
        var saved: CloudGlobalAgentContext?
        var connectError: Error?

        if case .signedIn(_, let token, _) = auth {
            do {
                let context = try await makeConnectClient().putCloudGlobalAgentContext(token: token, content: content)
                applyGlobalAgentContext(context)
                saved = context
            } catch {
                connectError = error
            }
        }

        if let client = try? await activeEnvironmentClient() {
            do {
                let context = try await client.updateGlobalAgentContext(content: content)
                if saved == nil {
                    applyGlobalAgentContext(context)
                    saved = context
                }
            } catch {
                if saved == nil { throw error }
            }
        }

        if saved == nil {
            throw connectError ?? APIError(statusCode: 0, message: "No server is available to save global context.")
        }
    }

    public func swapCloudAgentEnvironment(
        agentId: String,
        targetEnvironmentId: String?,
        targetCwd: String? = nil
    ) async throws {
        guard case .signedIn(_, let token, _) = auth else {
            throw APIError(statusCode: 401, message: "Sign in to Scuttle Connect first.")
        }
        let payload = makeSwapPayload(targetEnvironmentId: targetEnvironmentId, targetCwd: targetCwd)
        let updated = try await makeConnectClient().swapCloudAgentEnvironment(
            token: token, agentId: agentId, payload: payload)
        applyCloudAgent(updated)
        await completeCloudSwap(targetEnvironmentId: targetEnvironmentId, threadId: updated.primaryThreadId)
    }

    public func swapCloudThreadEnvironment(
        threadId: String,
        targetEnvironmentId: String?,
        targetCwd: String? = nil
    ) async throws {
        guard case .signedIn(_, let token, _) = auth else {
            throw APIError(statusCode: 401, message: "Sign in to Scuttle Connect first.")
        }
        let payload = makeSwapPayload(targetEnvironmentId: targetEnvironmentId, targetCwd: targetCwd)
        let updated = try await makeConnectClient().swapCloudThreadEnvironment(
            token: token, threadId: threadId, payload: payload)
        applyCloudThread(updated)
        await completeCloudSwap(targetEnvironmentId: targetEnvironmentId, threadId: updated.id)
    }

    public func loadCloudThreadDetail(threadId: String) async throws -> CloudThreadDetailResponse {
        guard case .signedIn(_, let token, _) = auth else {
            throw APIError(statusCode: 401, message: "Sign in to Scuttle Connect first.")
        }
        do {
            let detail = try await makeConnectClient().getCloudThreadDetail(token: token, threadId: threadId)
            cloudThreadDetails[threadId] = detail
            cloudThreadErrors[threadId] = nil
            applyCloudThread(detail.thread)
            return detail
        } catch {
            cloudThreadErrors[threadId] = error.localizedDescription
            throw error
        }
    }

    private func makeSwapPayload(
        targetEnvironmentId: String?,
        targetCwd: String?
    ) -> SwapCloudEnvironmentPayload {
        let name = targetEnvironmentId.flatMap { id in
            environments.first { $0.id == id }?.name
        }
        let trimmedCwd = targetCwd?.trimmingCharacters(in: .whitespacesAndNewlines)
        return SwapCloudEnvironmentPayload(
            targetEnvironmentId: targetEnvironmentId,
            targetEnvironmentName: name,
            targetCwd: trimmedCwd?.isEmpty == true ? nil : trimmedCwd
        )
    }

    private func applyCloudAgent(_ updated: CloudAgent) {
        upsert(&cloudAgents, updated)
        persistEncoded(cloudAgents, forKey: "cloud_agents")
        for index in cloudThreads.indices where cloudThreads[index].id == updated.primaryThreadId {
            let thread = cloudThreads[index]
            cloudThreads[index] = thread.withEnvironment(
                environmentId: updated.environmentId,
                environmentName: updated.environmentName,
                cwd: updated.cwd,
                bindingVersion: updated.bindingVersion,
                updatedAt: updated.updatedAt
            )
        }
        persistEncoded(cloudThreads, forKey: "cloud_threads")
        applyCloudThreadToDetail(updated.primaryThreadId)
    }

    private func applyCloudThread(_ updated: CloudThread) {
        upsert(&cloudThreads, updated)
        persistEncoded(cloudThreads, forKey: "cloud_threads")
        applyCloudThreadToDetail(updated.id)
    }

    private func applyCloudThreadToDetail(_ threadId: String) {
        guard let thread = cloudThreads.first(where: { $0.id == threadId }),
              let detail = cloudThreadDetails[threadId] else { return }
        cloudThreadDetails[threadId] = CloudThreadDetailResponse(thread: thread, turns: detail.turns)
    }

    private func completeCloudSwap(targetEnvironmentId: String?, threadId: String) async {
        if let targetEnvironmentId, let env = environments.first(where: { $0.id == targetEnvironmentId }) {
            await refreshWorkspace(for: env)
            pendingThreadRoute = PendingThreadRoute(environmentId: targetEnvironmentId, threadId: threadId)
            switchActiveEnvironment(targetEnvironmentId)
        } else if let targetEnvironmentId {
            pendingThreadRoute = PendingThreadRoute(environmentId: targetEnvironmentId, threadId: threadId)
        }
        await refreshCloudFleetState()
    }
}
