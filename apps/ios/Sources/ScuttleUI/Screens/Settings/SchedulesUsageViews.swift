import ScuttleCore
import SwiftUI

struct SchedulesSettingsView: View {
    let store: ScuttleStore

    private struct Group: Identifiable {
        let id: String
        let title: String
        let tasks: [ScheduledTask]
    }

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @State private var groups: [Group] = []
    @State private var loading = true
    @State private var error: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                if let error { Text(error).font(.geist(.footnote)).foregroundStyle(palette.danger) }
                if loading {
                    GroupedSection(title: "Scheduled tasks") {
                        HStack(spacing: 8) {
                            ActivitySpinner(size: 13)
                            Text("Loading…").font(.geist(.footnote)).foregroundStyle(palette.fgSubtle)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(14)
                    }
                } else if groups.isEmpty {
                    GroupedSection(title: "Scheduled tasks") {
                        Text("No scheduled tasks configured.")
                            .font(.geist(.footnote))
                            .foregroundStyle(palette.fgSubtle)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(14)
                    }
                } else {
                    ForEach(groups) { group in
                        GroupedSection(title: group.title) {
                            if group.tasks.isEmpty {
                                Text("No scheduled tasks configured.")
                                    .font(.geist(.footnote))
                                    .foregroundStyle(palette.fgSubtle)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .padding(14)
                            } else {
                                ForEach(Array(group.tasks.enumerated()), id: \.element.id) { idx, task in
                                    if idx > 0 { Hairline(leadingInset: 14) }
                                    taskRow(task)
                                }
                            }
                        }
                    }
                }
            }
            .padding(16)
            .foregroundStyle(palette.fg)
        }
        .background(palette.sidebar.ignoresSafeArea())
        .navigationTitle("Schedules")
        .task { await load() }
        .refreshable { await load() }
    }

    private func taskRow(_ task: ScheduledTask) -> some View {
        let cadence = task.cronExpression ?? task.runAt ?? "Manual"
        return HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 3) {
                Text(task.name)
                    .font(.geist(.subheadline, weight: .medium))
                    .lineLimit(1)
                    .truncationMode(.tail)
                Text("\(cadence) · \(task.runCount) runs")
                    .font(.geist(.caption2, mono: true))
                    .foregroundStyle(palette.fgSubtle)
                    .lineLimit(1)
            }
            Spacer(minLength: 8)
            Text(task.enabled ? "Active" : "Paused")
                .font(.geist(.caption, weight: .medium))
                .foregroundStyle(task.enabled ? palette.success : palette.fgSubtle)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 11)
    }

    private func load() async {
        loading = true
        error = nil
        defer { loading = false }

        let targets = WorkspacePool(store).targets
        if targets.isEmpty {
            do {
                let list = try await store.environmentClient().listSchedules()
                groups = [Group(id: "active", title: "Scheduled tasks (\(list.count))", tasks: list)]
            } catch {
                self.error = error.localizedDescription
            }
            return
        }

        var loaded: [Group] = []
        for target in targets {
            let name = store.environments.first { $0.id == target.id }.map(prefs.name) ?? target.name
            do {
                let client = try await store.environmentClient(environmentId: target.id)
                let list = try await client.listSchedules()
                let title = targets.count > 1 ? "\(name) (\(list.count))" : "Scheduled tasks (\(list.count))"
                loaded.append(Group(id: target.id, title: title, tasks: list))
            } catch {
                self.error = "\(name) · \(error.localizedDescription)"
            }
        }
        groups = loaded
    }
}
