import ScuttleCore

struct ProviderCatalog {
    struct Key: Hashable {
        let provider: String
        let kind: String
    }

    struct Host: Identifiable {
        let environmentId: String
        let provider: ProviderSnapshot
        var id: String { environmentId }
        var key: Key { Key(provider: provider.id, kind: provider.kind) }
    }

    struct Row: Identifiable {
        let primary: Host
        let hosts: [Host]
        let modelCount: Int
        var id: Key { primary.key }
    }

    let rows: [Row]
    var readyCount: Int { rows.count { $0.primary.provider.isReady } }

    static func brandName(for kind: String) -> String {
        switch kind.lowercased() {
        case "claude": "Claude Code"
        case "copilot": "GitHub Copilot"
        case "muse": "Muse Code"
        case "cursor": "Grok Build"
        case "mistral-vibe": "Mistral Vibe"
        default: kind.replacingOccurrences(of: "-", with: " ").capitalized
        }
    }

    init(_ targets: [WorkspacePool.Target]) {
        let hosts = targets.flatMap { target in
            target.workspace.providers.map { Host(environmentId: target.id, provider: $0) }
        }
        let groups = Dictionary(grouping: hosts, by: \.key)
        var seen = Set<Key>()

        rows = hosts.compactMap { host in
            guard seen.insert(host.key).inserted, let matches = groups[host.key] else { return nil }

            let enabled = matches.filter { $0.provider.enabled != false }
            let ready = enabled.filter { $0.provider.isReady }
            let models = Set(ready.flatMap { $0.provider.models?.map(\.id) ?? [] })

            return Row(primary: ready.first ?? enabled.first ?? host, hosts: matches, modelCount: models.count)
        }
    }
}

extension ProviderSnapshot {
    var availabilityLabel: String {
        if enabled == false { return "Disabled" }
        switch status {
        case "unauthenticated": return "Sign in required"
        case "unavailable": return "Not installed"
        case "probing": return "Checking…"
        default: return status?.capitalized ?? "Ready"
        }
    }
}
