import ScuttleCore
import SwiftUI

struct UsageSettingsView: View {
    let store: ScuttleStore

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @Environment(\.accessibilityReduceMotion) private var reduced
    @State private var position = ScrollPosition(edge: .top)
    @State private var range = "7d"
    @State private var filter = "all"
    @State private var metric = UsageMetric.tokens
    @State private var selected: Int?
    @State private var report: UsageReport?
    @State private var limits: UsageLimitsReport?
    @State private var error: String?
    @State private var limitsError: String?
    @State private var reportOwner: String?
    @State private var request: UUID?
    @State private var refresh = 0

    private var query: String { "\(store.activeEnvironmentId ?? ""):\(range):\(filter)" }

    private var displayedReport: UsageReport? {
        reportOwner == store.activeEnvironmentId ? report : nil
    }

    private var switching: Bool {
        guard let displayedReport, error == nil else { return false }
        return displayedReport.range != range || displayedReport.provider != filter
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                controls
                if let error {
                    if store.activeConnection?.transport.route == .offline {
                        ConnectionRecovery(store: store)
                            .onChange(of: store.activeConnection?.transport.route) {
                                if store.activeConnection?.transport.route != .offline { refresh += 1 }
                            }
                    } else {
                        VStack(alignment: .leading, spacing: 10) {
                            Text("Couldn’t load usage").font(.geist(.body, weight: .medium))
                            Text(error).font(.geist(.footnote)).foregroundStyle(palette.fgSubtle)
                            Button("Retry") { refresh += 1 }.buttonStyle(SecondaryButtonStyle())
                        }
                    }
                } else if let displayedReport {
                    reportView(displayedReport)
                        .opacity(switching ? 0.76 : 1)
                        .animation(reduced ? nil : .easeOut(duration: 0.16), value: switching)
                        .allowsHitTesting(!switching)
                        .accessibilityHidden(switching)
                } else {
                    ActivitySpinner(size: 18).frame(maxWidth: .infinity, minHeight: 270)
                }
                if displayedReport != nil || error != nil {
                    if let limits, !limits.providers.isEmpty {
                        LimitRows(report: limits)
                    } else if let limitsError {
                        Text(limitsError).font(.geist(.footnote)).foregroundStyle(palette.fgSubtle)
                    }
                }
            }
            .foregroundStyle(palette.fg)
            .padding(.horizontal, 18).padding(.vertical, 14)
        }
        .scrollPosition($position)
        .onChange(of: filter) {
            withAnimation(reduced ? nil : .smooth(duration: 0.28)) {
                position.scrollTo(edge: .top)
            }
        }
        .background(palette.sidebar.ignoresSafeArea())
        .navigationTitle("Usage")
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
        .task(id: "\(query):\(refresh)") { await load() }
        .task(id: store.activeEnvironmentId) {
            limits = nil
            await loadLimits(force: false)
        }
        .refreshable {
            await load()
            await loadLimits(force: true)
        }
    }

    private var controls: some View {
        HStack(spacing: 6) {
            if filter != "all" {
                Button { filter = "all" } label: {
                    HStack(spacing: 6) {
                        ProviderBrandMark(kind: filter, size: 15)
                        Text(name(filter)).font(.geist(.footnote, weight: .medium)).lineLimit(1)
                        ScuttleIcon(.x, size: 13)
                    }
                    .padding(.horizontal, 10).frame(height: 34)
                    .background(palette.chipFill, in: Capsule())
                }
                .buttonStyle(PressableStyle())
                .accessibilityLabel("Clear \(name(filter)) filter")
            } else if let env = store.activeEnvironment {
                OnlineDot(online: env.isOnline && store.activeConnection?.transport.route != .offline)
                Text(prefs.name(env))
                    .font(.geist(.footnote))
                    .foregroundStyle(palette.fgSubtle)
                    .lineLimit(1)
                    .truncationMode(.tail)
            }
            Spacer(minLength: 8)
            if switching {
                ActivitySpinner(size: 13, color: palette.fgMuted)
                    .accessibilityLabel("Updating usage")
            }
            HStack(spacing: 2) {
                ForEach(["24h", "7d", "30d", "90d"], id: \.self) { option in
                    let active = option == range
                    Button { range = option } label: {
                        Text(option).font(.geist(size: 13.5, weight: .medium))
                            .foregroundStyle(active ? palette.fg : palette.fgSubtle)
                            .frame(width: 40, height: 28)
                            .background(active ? palette.raised : .clear, in: Capsule())
                            .overlay {
                                if active {
                                    Capsule().strokeBorder(palette.edgeStrong, lineWidth: 1)
                                }
                            }
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(PressableStyle())
                    .accessibilityAddTraits(active ? .isSelected : [])
                }
            }
            .padding(3)
            .background(palette.panel, in: Capsule())
            .overlay {
                Capsule().strokeBorder(palette.edge, lineWidth: 1)
            }
        }
        .animation(reduced ? nil : .smooth(duration: 0.2), value: range)
    }

    @ViewBuilder private func reportView(_ report: UsageReport) -> some View {
        let points = report.series ?? []
        let totals = report.totals
        let point = selected.flatMap { points.indices.contains($0) ? points[$0] : nil }
        if totals.processedTokens == 0 && report.sessions == 0 && totals.costUsd == 0 {
            Text("No usage in the last \(report.range)").font(.geist(.body)).foregroundStyle(palette.fgMuted)
                .frame(maxWidth: .infinity, minHeight: 150)
        } else {
            UsageGraph(
                columns: points.map(column),
                metrics: points.contains { $0.costUsd != nil } ? [.tokens, .cost] : [.tokens],
                total: metric == .tokens ? totals.processedTokens : totals.costUsd,
                caption: "\(report.sessions) sessions · \(secondary(tokens: totals.processedTokens, cost: totals.costUsd))",
                metric: $metric, selected: $selected)
                .id("\(report.range):\(report.provider)")

            if let point {
                GroupedSection(title: point.label) {
                    HStack {
                        Text(point.sessions.map { "\($0) sessions" } ?? "Selected period")
                        Spacer()
                        Text(secondary(tokens: point.processedTokens, cost: point.costUsd))
                    }
                    .font(.geist(.subheadline)).foregroundStyle(palette.fgMuted)
                    .padding(.horizontal, 14).padding(.vertical, 12)
                    ForEach(Array((point.byProvider ?? []).enumerated()), id: \.element.id) { _, provider in
                        Hairline(leadingInset: 14)
                        providerRow(provider.providerKind, tokens: provider.processedTokens, cost: nil)
                    }
                }
            } else if !report.providers.isEmpty {
                GroupedSection(title: "Providers") {
                    ForEach(Array(report.providers.enumerated()), id: \.element.id) { idx, item in
                        if idx > 0 { Hairline(leadingInset: 14) }
                        providerRow(item.providerKind, tokens: item.processedTokens, cost: item.costUsd)
                    }
                }
            }

            breakdown(report)
        }
    }

    @ViewBuilder private func breakdown(_ report: UsageReport) -> some View {
        if report.totals.processedTokens > 0 { tokenTypes(report.totals, range: report.range) }

        if !report.models.isEmpty {
            GroupedSection(title: "Top models · \(report.range)") {
                ForEach(Array(report.models.prefix(10).enumerated()), id: \.element.id) { idx, model in
                    if idx > 0 { Hairline(leadingInset: 14) }
                    HStack(spacing: 12) {
                        ProviderBrandMark(kind: model.providerKind, size: 18)
                        VStack(alignment: .leading, spacing: 3) {
                            Text(model.model).font(.geist(.subheadline)).lineLimit(2)
                            Text("\(model.sessions) sessions · \(secondary(tokens: model.processedTokens, cost: model.costUsd))")
                                .font(.geist(.footnote)).foregroundStyle(palette.fgSubtle)
                        }
                        Spacer()
                        Text(metric.formatted(metric == .cost ? model.costUsd : model.processedTokens, compact: true))
                            .font(.geist(.subheadline).monospacedDigit())
                    }
                    .padding(.horizontal, 14).padding(.vertical, 11)
                }
            }
        }
    }

    private func tokenTypes(_ totals: UsageTotals, range: String) -> some View {
        let inputs = totals.inputTokens + totals.cacheReadTokens + totals.cacheWriteTokens
        let cacheFooter = inputs > 0
            ? "\((totals.cacheReadTokens / inputs).formatted(.percent.precision(.fractionLength(0)))) cache hit"
            : nil
        return GroupedSection(title: "Tokens by type · \(range)", footer: cacheFooter) {
            TokenSplit(parts: palette.tokenSlices(input: totals.inputTokens, output: totals.outputTokens,
                                                 read: totals.cacheReadTokens, write: totals.cacheWriteTokens))
                .padding(.horizontal, 14).padding(.vertical, 12)
        }
    }

    private func secondary(tokens: Double, cost: Double?) -> String {
        metric == .cost ? "\(formatCompactTokens(tokens)) tokens" : UsageMetric.cost.formatted(cost)
    }

    private func name(_ kind: String) -> String {
        store.activeWorkspace.providers.first { $0.kind == kind }?.displayName
            ?? ProviderCatalog.brandName(for: kind)
    }

    private func column(_ point: UsageTimePoint) -> UsageColumn {
        let parts = (point.byProvider ?? []).sorted { $0.providerKind < $1.providerKind }
        let slices = parts.map {
            UsageSlice(id: $0.providerKind, value: $0.processedTokens, color: palette.usageProviderColor($0.providerKind))
        }
        return UsageColumn(id: point.id, label: point.label, value: metric == .cost ? point.costUsd : point.processedTokens,
                           slices: metric == .tokens ? slices : [])
    }

    private func providerRow(_ kind: String, tokens: Double, cost: Double?) -> some View {
        Button { filter = filter == kind ? "all" : kind } label: {
            HStack(spacing: 11) {
                ProviderBrandMark(kind: kind, size: 23)
                Text(name(kind)).font(.geist(size: 16, weight: .medium)).lineLimit(1)
                Spacer()
                Circle().fill(palette.usageProviderColor(kind)).frame(width: 7, height: 7)
                Text(metric == .cost && cost != nil ? metric.formatted(cost) : "\(formatCompactTokens(tokens)) tokens")
                    .font(.geist(.footnote).monospacedDigit()).foregroundStyle(palette.fgMuted)
                ScuttleIcon(filter == kind ? .x : .chevronRight, size: 14).foregroundStyle(palette.fgSubtle)
            }
            .padding(.horizontal, 14)
            .frame(minHeight: 50).contentShape(Rectangle())
        }
        .buttonStyle(RowButtonStyle())
        .accessibilityHint(filter == kind ? "Clear filter" : "Filter by provider")
    }

    private func load() async {
        let token = UUID()
        request = token
        let current = query
        let id = store.activeEnvironmentId
        error = nil

        do {
            let client = try await store.environmentClient(environmentId: id)
            let result = try await client.getUsageReport(range: range, provider: filter)
            guard !Task.isCancelled, request == token, current == query else { return }
            let changed = displayedReport?.range != result.range || displayedReport?.provider != result.provider
            withAnimation(reduced || !changed ? nil : .easeInOut(duration: 0.2)) {
                selected = nil
                if result.series?.contains(where: { $0.costUsd != nil }) != true { metric = .tokens }
                reportOwner = id
                report = result
            }
        } catch {
            guard !Task.isCancelled, request == token, current == query else { return }
            self.error = error.localizedDescription
        }
    }

    private func loadLimits(force: Bool) async {
        let id = store.activeEnvironmentId
        limitsError = nil
        do {
            let client = try await store.environmentClient(environmentId: id)
            let result = try await client.getUsageLimits(refresh: force)
            guard !Task.isCancelled, id == store.activeEnvironmentId else { return }
            limits = result
        } catch {
            guard !Task.isCancelled, id == store.activeEnvironmentId else { return }
            limitsError = "Couldn’t refresh rate limits. Pull to retry."
        }
    }
}

private struct LimitRows: View {
    let report: UsageLimitsReport
    @Environment(\.palette) private var palette

    var body: some View {
        GroupedSection(title: "Rate limits") {
            ForEach(Array(report.providers.enumerated()), id: \.element.id) { idx, provider in
                if idx > 0 { Hairline(leadingInset: 14) }
                VStack(alignment: .leading, spacing: 9) {
                    HStack(spacing: 8) {
                        ProviderBrandMark(kind: provider.providerKind, size: 20)
                        Text(provider.providerName).font(.geist(.subheadline, weight: .medium))
                    }
                    if provider.windows.isEmpty {
                        Text(provider.message ?? provider.status.capitalized)
                            .font(.geist(.footnote)).foregroundStyle(palette.fgSubtle)
                    }
                    ForEach(provider.windows) { window in
                        let tint = window.status == "exhausted" ? palette.danger :
                            (window.status == "warning" ? palette.warning : palette.success)
                        HStack {
                            Text(window.label)
                            if let ends = window.resetsAt.flatMap(Formatting.parseISO8601), ends > .now {
                                Text("·").foregroundStyle(palette.fgFaint)
                                Text("Resets in \(ends, style: .relative)")
                            }
                            Spacer()
                            Text("\(Int(window.remainingPercent.rounded()))% left").foregroundStyle(tint)
                        }
                        .font(.geist(.footnote)).foregroundStyle(palette.fgMuted)
                        ProgressView(value: min(1, max(0, window.remainingPercent / 100))).tint(tint)
                    }
                }
                .padding(.horizontal, 14).padding(.vertical, 12)
            }
        }
    }
}
