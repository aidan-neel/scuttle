import ScuttleCore
import SwiftUI

struct SchedulesSettingsView: View {
    let store: ScuttleStore

    @Environment(\.palette) private var palette
    @State private var tasks: [ScheduledTask] = []
    @State private var name = ""
    @State private var cron = "0 9 * * *"
    @State private var prompt = ""
    @State private var loading = true
    @State private var notice: String?
    @State private var error: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                if let error { Text(error).font(.geist(.footnote)).foregroundStyle(palette.danger) }
                if let notice { Text(notice).font(.geist(.footnote)).foregroundStyle(palette.success) }
                tasksSection
                newScheduleSection
            }
            .padding(16)
            .foregroundStyle(palette.fg)
        }
        .background(palette.panel.ignoresSafeArea())
        .navigationTitle("Schedules")
        .task { await load() }
    }

    private var tasksSection: some View {
        GroupedSection(title: "Scheduled tasks") {
            if loading {
                HStack(spacing: 8) {
                    ActivitySpinner(size: 13)
                    Text("Loading…").font(.geist(.footnote)).foregroundStyle(palette.fgSubtle)
                }.padding(14)
            } else if tasks.isEmpty {
                Text("No scheduled tasks configured.").font(.geist(.footnote)).foregroundStyle(palette.fgSubtle).padding(14)
            } else {
                ForEach(Array(tasks.enumerated()), id: \.element.id) { idx, task in
                    if idx > 0 { Hairline(leadingInset: 14) }
                    taskRow(task)
                }
            }
        }
    }

    private func taskRow(_ task: ScheduledTask) -> some View {
        let cadence = task.cronExpression ?? task.runAt ?? "Manual"
        return VStack(alignment: .leading, spacing: 6) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(task.name).font(.geist(.subheadline, weight: .medium))
                    Text("\(cadence) · \(task.runCount) runs")
                        .font(.geist(.caption2, mono: true)).foregroundStyle(palette.fgSubtle)
                }
                Spacer()
                ScuttleSwitch(isOn: task.enabled) { Task { await toggle(task) } }
            }
            HStack(spacing: 14) {
                Button("Run now") { Task { await runNow(task.id) } }
                    .font(.geist(.caption, weight: .medium)).foregroundStyle(palette.accentText)
                Button("Delete") { Task { await remove(task.id) } }
                    .font(.geist(.caption)).foregroundStyle(palette.danger)
            }
        }
        .padding(14)
    }

    private var newScheduleSection: some View {
        GroupedSection(title: "New schedule") {
            VStack(alignment: .leading, spacing: 10) {
                TextField("Name", text: $name).textFieldStyle(.plain).padding(10)
                    .background(palette.recessed, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                TextField("Cron (e.g. 0 9 * * *)", text: $cron).textFieldStyle(.plain).font(.geist(.subheadline, mono: true))
                    .autocorrectionDisabled().padding(10)
                    .background(palette.recessed, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                TextField("Prompt", text: $prompt, axis: .vertical).textFieldStyle(.plain).lineLimit(2...5).padding(10)
                    .background(palette.recessed, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                Button("Create schedule") { Task { await create() } }
                    .font(.geist(.subheadline, weight: .medium)).foregroundStyle(palette.accentText)
                    .disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                        || prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            .padding(14)
        }
    }

    private func load() async {
        loading = true; defer { loading = false }
        do { tasks = try await store.environmentClient().listSchedules() } catch { self.error = error.localizedDescription }
    }

    private func create() async {
        error = nil; notice = nil
        do {
            let project: Project
            if let existing = store.activeWorkspace.localThreadProjects.first {
                project = existing
            } else {
                project = try await store.ensureScratchProject()
            }
            _ = try await store.environmentClient().createSchedule(CreateScheduledTaskPayload(
                projectId: project.id,
                name: name.trimmingCharacters(in: .whitespacesAndNewlines),
                prompt: prompt.trimmingCharacters(in: .whitespacesAndNewlines),
                cronExpression: cron.trimmingCharacters(in: .whitespacesAndNewlines)))
            name = ""; prompt = ""
            await load()
        } catch { self.error = error.localizedDescription }
    }

    private func toggle(_ task: ScheduledTask) async {
        do { _ = try await store.environmentClient().toggleSchedule(id: task.id, enabled: !task.enabled); await load() }
        catch { self.error = error.localizedDescription }
    }

    private func runNow(_ id: String) async {
        do { try await store.environmentClient().runScheduleNow(id: id); notice = "Triggered schedule." }
        catch { self.error = error.localizedDescription }
    }

    private func remove(_ id: String) async {
        do { try await store.environmentClient().deleteSchedule(id: id); await load() }
        catch { self.error = error.localizedDescription }
    }
}
