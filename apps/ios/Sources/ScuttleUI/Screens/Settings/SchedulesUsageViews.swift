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
                if let error { Text(error).font(.footnote).foregroundStyle(palette.danger) }
                if let notice { Text(notice).font(.footnote).foregroundStyle(palette.success) }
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
                    Text("Loading…").font(.footnote).foregroundStyle(palette.fgSubtle)
                }.padding(14)
            } else if tasks.isEmpty {
                Text("No scheduled tasks configured.").font(.footnote).foregroundStyle(palette.fgSubtle).padding(14)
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
                    Text(task.name).font(.subheadline.weight(.medium))
                    Text("\(cadence) · \(task.runCount) runs")
                        .font(.caption2.monospaced()).foregroundStyle(palette.fgSubtle)
                }
                Spacer()
                ScuttleSwitch(isOn: task.enabled) { Task { await toggle(task) } }
            }
            HStack(spacing: 14) {
                Button("Run now") { Task { await runNow(task.id) } }
                    .font(.caption.weight(.medium)).foregroundStyle(palette.accentText)
                Button("Delete") { Task { await remove(task.id) } }
                    .font(.caption).foregroundStyle(palette.danger)
            }
        }
        .padding(14)
    }

    private var newScheduleSection: some View {
        GroupedSection(title: "New schedule") {
            VStack(alignment: .leading, spacing: 10) {
                TextField("Name", text: $name).textFieldStyle(.plain).padding(10)
                    .background(palette.recessed, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                TextField("Cron (e.g. 0 9 * * *)", text: $cron).textFieldStyle(.plain).font(.subheadline.monospaced())
                    .autocorrectionDisabled().padding(10)
                    .background(palette.recessed, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                TextField("Prompt", text: $prompt, axis: .vertical).textFieldStyle(.plain).lineLimit(2...5).padding(10)
                    .background(palette.recessed, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                Button("Create schedule") { Task { await create() } }
                    .font(.subheadline.weight(.medium)).foregroundStyle(palette.accentText)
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

struct UsageSettingsView: View {
    let store: ScuttleStore

    @Environment(\.palette) private var palette
    @State private var range = "7d"
    @State private var usage: UsageReport?
    @State private var limits: UsageLimitsReport?
    @State private var loading = true
    @State private var error: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                Picker("Range", selection: $range) {
                    ForEach(["24h", "7d", "30d", "90d"], id: \.self) { Text($0).tag($0) }
                }.pickerStyle(.segmented)

                if let error { Text(error).font(.footnote).foregroundStyle(palette.danger) }

                if loading {
                    HStack(spacing: 8) {
                        ActivitySpinner(size: 13)
                        Text("Loading usage & limits…").font(.footnote).foregroundStyle(palette.fgSubtle)
                    }
                } else {
                    if let limits { limitsSection(limits) }
                    if let usage { usageSection(usage) }
                }
            }
            .padding(16)
            .foregroundStyle(palette.fg)
        }
        .background(palette.panel.ignoresSafeArea())
        .navigationTitle("Usage & Limits")
        .task(id: range) { await load() }
    }

    private func limitsSection(_ report: UsageLimitsReport) -> some View {
        GroupedSection(title: "Provider limits") {
            if report.providers.isEmpty {
                Text("No provider rate limits reported.").font(.footnote).foregroundStyle(palette.fgSubtle).padding(14)
            } else {
                ForEach(Array(report.providers.enumerated()), id: \.element.id) { idx, snap in
                    if idx > 0 { Hairline(leadingInset: 14) }
                    VStack(alignment: .leading, spacing: 8) {
                        HStack {
                            Text(snap.providerName).font(.subheadline.weight(.medium))
                            Spacer()
                            Text(snap.status.capitalized).font(.caption).foregroundStyle(limitColor(snap.status))
                        }
                        ForEach(snap.windows) { window in
                            VStack(alignment: .leading, spacing: 3) {
                                HStack {
                                    Text(window.label).font(.caption).foregroundStyle(palette.fgSubtle)
                                    Spacer()
                                    Text("\(Int(window.usedPercent.rounded()))% used").font(.caption.monospaced())
                                }
                                GeometryReader { geo in
                                    ZStack(alignment: .leading) {
                                        Capsule().fill(palette.chipFill)
                                        Capsule().fill(limitColor(window.status))
                                            .frame(width: geo.size.width * min(1, max(0, window.usedPercent / 100)))
                                    }
                                }.frame(height: 5)
                            }
                        }
                        if let message = snap.message, !message.isEmpty {
                            Text(message).font(.caption2).foregroundStyle(palette.fgSubtle)
                        }
                    }
                    .padding(14)
                }
            }
        }
    }

    private func usageSection(_ report: UsageReport) -> some View {
        VStack(alignment: .leading, spacing: 18) {
            GroupedSection(title: "Totals (\(report.range))") {
                VStack(spacing: 8) {
                    statRow("Estimated cost", String(format: "$%.2f", report.totals.costUsd))
                    statRow("Cache savings", String(format: "$%.2f", report.totals.cacheSavingsUsd))
                    statRow("Processed tokens", compactTokens(report.totals.processedTokens))
                    statRow("Sessions", "\(report.sessions)")
                }
                .padding(14)
            }

            if !report.providers.isEmpty {
                GroupedSection(title: "By provider") {
                    ForEach(Array(report.providers.enumerated()), id: \.element.id) { idx, item in
                        if idx > 0 { Hairline(leadingInset: 14) }
                        statRow(item.providerKind.capitalized, "\(compactTokens(item.processedTokens)) · \(String(format: "$%.2f", item.costUsd))")
                            .padding(.horizontal, 14).padding(.vertical, 10)
                    }
                }
            }

            if !report.models.isEmpty {
                GroupedSection(title: "Top models") {
                    ForEach(Array(report.models.prefix(10).enumerated()), id: \.element.id) { idx, item in
                        if idx > 0 { Hairline(leadingInset: 14) }
                        statRow(item.model, "\(compactTokens(item.processedTokens)) · \(String(format: "$%.2f", item.costUsd))")
                            .padding(.horizontal, 14).padding(.vertical, 10)
                    }
                }
            }
        }
    }

    private func statRow(_ label: String, _ value: String) -> some View {
        HStack {
            Text(label).font(.subheadline).lineLimit(1)
            Spacer()
            Text(value).font(.subheadline.monospaced()).foregroundStyle(palette.fgSubtle)
        }
    }

    private func limitColor(_ status: String) -> Color {
        switch status {
        case "exhausted": palette.danger
        case "warning": palette.warning
        case "ok": palette.success
        default: palette.fgSubtle
        }
    }

    private func compactTokens(_ count: Double) -> String {
        if count >= 1_000_000 { return String(format: "%.1fM", count / 1_000_000) }
        if count >= 1_000 { return String(format: "%.1fK", count / 1_000) }
        return "\(Int(count))"
    }

    private func load() async {
        loading = true; error = nil; defer { loading = false }
        do {
            let client = try await store.environmentClient()
            async let u = client.getUsageReport(range: range)
            async let l = client.getUsageLimits()
            usage = try await u
            limits = try await l
        } catch {
            self.error = error.localizedDescription
        }
    }
}
