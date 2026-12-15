import ScuttleCore
import SwiftUI

struct UsageSettingsView: View {
    let store: ScuttleStore

    @Environment(WorkspacePreferences.self) private var prefs
    @Environment(\.palette) private var palette
    @State private var range = "7d"
    @State private var providerFilter = "all"
    @State private var breakdownTab = 0
    @State private var usage: UsageReport?
    @State private var limits: UsageLimitsReport?
    @State private var loading = true
    @State private var error: String?

    private let ranges = ["24h", "7d", "30d", "90d"]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                controlsBar

                if let error {
                    Text(error).font(.geist(.footnote)).foregroundStyle(palette.danger)
                }

                if loading && usage == nil {
                    HStack(spacing: 8) {
                        ActivitySpinner(size: 13)
                        Text("Loading usage…").font(.geist(.footnote)).foregroundStyle(palette.fgSubtle)
                    }
                    .padding(.vertical, 12)
                } else {
                    if let usage {
                        chartAndTokensCard(usage)
                        if !usage.providers.isEmpty { providersCard(usage.providers) }
                    }
                    if let limits { limitsCard(limits) }
                    if let usage, !usage.models.isEmpty { breakdownCard(usage) }
                }
            }
            .padding(16)
            .foregroundStyle(palette.fg)
        }
        .background(palette.chrome.ignoresSafeArea())
        .navigationTitle("Usage")
        .task(id: "\(range):\(providerFilter):\(store.activeEnvironmentId ?? "")") { await load() }
    }

    private var controlsBar: some View {
        HStack(spacing: 8) {
            HStack(spacing: 2) {
                ForEach(ranges, id: \.self) { option in
                    let active = range == option
                    Button {
                        range = option
                    } label: {
                        Text(option)
                            .font(.geist(size: 12.5, weight: active ? .semibold : .medium))
                            .foregroundStyle(active ? palette.fg : palette.fgMuted)
                            .frame(maxWidth: .infinity, minHeight: 28)
                            .background(
                                active ? palette.raised : .clear,
                                in: RoundedRectangle(cornerRadius: 5, style: .continuous)
                            )
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(2)
            .scuttleRaisedCard(cornerRadius: 6)

            Menu {
                Button("All providers") { providerFilter = "all" }
                ForEach(["claude", "codex", "antigravity", "opencode", "copilot", "muse"], id: \.self) { kind in
                    Button(kind.capitalized) { providerFilter = kind }
                }
            } label: {
                HStack(spacing: 5) {
                    Text(providerFilter == "all" ? "All" : providerFilter.capitalized)
                        .font(.geist(size: 12.5, weight: .medium))
                    ScuttleIcon(.chevronDown, size: 13).foregroundStyle(palette.fgFaint)
                }
                .padding(.horizontal, 10)
                .frame(height: 32)
                .scuttleRaisedCard(cornerRadius: 6)
            }
            .buttonStyle(.plain)

            Button {
                Task { await load() }
            } label: {
                ScuttleIcon(.refresh, size: 17)
                    .frame(width: 32, height: 32)
                    .scuttleRaisedCard(cornerRadius: 6)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Refresh usage")
        }
    }

    private func chartAndTokensCard(_ report: UsageReport) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 10) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(compactTokens(report.totals.processedTokens))
                        .font(.geist(size: 26, weight: .semibold).monospacedDigit())
                    Text("tokens")
                        .font(.geist(.footnote))
                        .foregroundStyle(palette.fgSubtle)
                    Spacer()
                    Text(String(format: "est. $%.2f", report.totals.costUsd))
                        .font(.geist(.footnote).monospacedDigit())
                        .foregroundStyle(palette.fgMuted)
                }

                HStack(spacing: 12) {
                    Text("\(report.sessions) sessions")
                        .font(.geist(.caption).monospacedDigit())
                        .foregroundStyle(palette.fgSubtle)
                    ForEach(report.providers.prefix(4)) { entry in
                        HStack(spacing: 4) {
                            Circle()
                                .fill(palette.usageProviderColor(entry.providerKind))
                                .frame(width: 6, height: 6)
                            Text(entry.providerKind.capitalized)
                                .font(.geist(.caption))
                                .foregroundStyle(palette.fgMuted)
                        }
                    }
                }

                if let series = report.series, !series.isEmpty {
                    UsageAreaChartView(
                        series: series,
                        providers: report.providers.map(\.providerKind),
                        palette: palette
                    )
                    .frame(height: 150)
                    .padding(.top, 4)
                }
            }
            .padding(14)

            Hairline()

            TokenTypeBarView(totals: report.totals, palette: palette)
                .padding(14)
        }
        .scuttleRaisedCard(cornerRadius: 8)
    }

    private func providersCard(_ items: [UsageProviderSummary]) -> some View {
        let maxTokens = max(1, items.first?.processedTokens ?? 1)
        return VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Providers").font(.geist(size: 13, weight: .medium)).foregroundStyle(palette.fgMuted)
                Spacer()
                Text("Last \(range)").font(.geist(.caption)).foregroundStyle(palette.fgSubtle)
            }
            VStack(spacing: 0) {
                ForEach(Array(items.enumerated()), id: \.element.id) { idx, item in
                    if idx > 0 { Hairline(leadingInset: 14) }
                    let color = palette.usageProviderColor(item.providerKind)
                    let pct = max(0.02, min(1, item.processedTokens / maxTokens))
                    HStack(spacing: 10) {
                        ProviderBrandMark(kind: item.providerKind, size: 17)
                        VStack(alignment: .leading, spacing: 4) {
                            HStack {
                                Text(item.providerKind.capitalized).font(.geist(.subheadline, weight: .medium))
                                Text("\(item.sessions) sessions").font(.geist(.caption).monospacedDigit()).foregroundStyle(palette.fgSubtle)
                                Spacer()
                                Text(compactTokens(item.processedTokens))
                                    .font(.subheadline.weight(.semibold).monospacedDigit())
                            }
                            HStack {
                                Text("\(Int((item.share * 100).rounded()))% · \(String(format: "$%.2f", item.costUsd))")
                                    .font(.geist(.caption).monospacedDigit()).foregroundStyle(palette.fgSubtle)
                                Spacer()
                            }
                            GeometryReader { geo in
                                ZStack(alignment: .leading) {
                                    Capsule().fill(palette.edge)
                                    Capsule().fill(color.opacity(0.85))
                                        .frame(width: geo.size.width * pct)
                                }
                            }.frame(height: 2.5)
                        }
                    }
                    .padding(14)
                }
            }
            .scuttleRaisedCard(cornerRadius: 8)
        }
    }

    private func limitsCard(_ report: UsageLimitsReport) -> some View {
        let envName = store.activeEnvironment.map(prefs.name) ?? "This machine"
        return VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Rate limits").font(.geist(size: 13, weight: .medium)).foregroundStyle(palette.fgMuted)
                Spacer()
                HStack(spacing: 5) {
                    OnlineDot(online: store.activeEnvironment?.isOnline == true)
                    Text(envName).font(.geist(.caption)).foregroundStyle(palette.fgSubtle)
                }
            }
            VStack(spacing: 0) {
                if report.providers.isEmpty {
                    Text("No active rate limits reported on \(envName).")
                        .font(.geist(.footnote)).foregroundStyle(palette.fgSubtle).padding(14)
                        .frame(maxWidth: .infinity, alignment: .leading)
                } else {
                    ForEach(Array(report.providers.enumerated()), id: \.element.id) { idx, snap in
                        if idx > 0 { Hairline(leadingInset: 14) }
                        VStack(alignment: .leading, spacing: 8) {
                            HStack {
                                Text(snap.providerName).font(.geist(.subheadline, weight: .medium))
                                Spacer()
                                Text(snap.status.capitalized).font(.geist(.caption)).foregroundStyle(limitColor(snap.status))
                            }
                            ForEach(snap.windows) { window in
                                VStack(alignment: .leading, spacing: 4) {
                                    HStack {
                                        Text(window.label).font(.geist(.caption)).foregroundStyle(palette.fgSubtle)
                                        Spacer()
                                        Text("\(Int(window.usedPercent.rounded()))%")
                                            .font(.caption.weight(.medium).monospacedDigit())
                                            .foregroundStyle(limitColor(window.status))
                                    }
                                    GeometryReader { geo in
                                        ZStack(alignment: .leading) {
                                            Capsule().fill(palette.edge)
                                            Capsule().fill(limitColor(window.status))
                                                .frame(width: geo.size.width * min(1, max(0, window.usedPercent / 100)))
                                        }
                                    }.frame(height: 3)
                                }
                            }
                        }
                        .padding(14)
                    }
                }
            }
            .scuttleRaisedCard(cornerRadius: 8)
        }
    }

    private func breakdownCard(_ report: UsageReport) -> some View {
        let maxModel = max(1, report.models.first?.processedTokens ?? 1)
        return VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Top models").font(.geist(size: 13, weight: .medium)).foregroundStyle(palette.fgMuted)
                Spacer()
                HStack(spacing: 2) {
                    tabPill("Model", selected: breakdownTab == 0) { breakdownTab = 0 }
                    tabPill("Day", selected: breakdownTab == 1) { breakdownTab = 1 }
                }
                .padding(2)
                .scuttleRaisedCard(cornerRadius: 6)
            }

            VStack(spacing: 0) {
                if breakdownTab == 0 {
                    ForEach(Array(report.models.prefix(10).enumerated()), id: \.element.id) { idx, item in
                        if idx > 0 { Hairline(leadingInset: 14) }
                        let color = palette.usageProviderColor(item.providerKind)
                        let pct = max(0.02, min(1, item.processedTokens / maxModel))
                        breakdownRow(rank: idx + 1, label: item.model, tokens: item.processedTokens, pct: pct, color: color)
                    }
                } else {
                    let points = (report.series ?? []).reversed()
                    let maxDay = max(1, points.map(\.processedTokens).max() ?? 1)
                    ForEach(Array(points.prefix(14).enumerated()), id: \.element.id) { idx, point in
                        if idx > 0 { Hairline(leadingInset: 14) }
                        let pct = max(0.02, min(1, point.processedTokens / maxDay))
                        breakdownRow(rank: idx + 1, label: point.label, tokens: point.processedTokens, pct: pct, color: palette.accent)
                    }
                }
            }
            .scuttleRaisedCard(cornerRadius: 8)
        }
    }

    private func tabPill(_ title: String, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.geist(.caption, weight: selected ? .semibold : .medium))
                .foregroundStyle(selected ? palette.fg : palette.fgMuted)
                .padding(.horizontal, 9)
                .frame(height: 24)
                .background(selected ? palette.raised : .clear, in: RoundedRectangle(cornerRadius: 4, style: .continuous))
        }
        .buttonStyle(.plain)
    }

    private func breakdownRow(rank: Int, label: String, tokens: Double, pct: Double, color: Color) -> some View {
        HStack(spacing: 10) {
            Text("\(rank)")
                .font(.geist(.caption).monospacedDigit())
                .foregroundStyle(palette.fgFaint)
                .frame(width: 18, alignment: .leading)
            VStack(alignment: .leading, spacing: 5) {
                HStack {
                    Text(label).font(.geist(.subheadline)).lineLimit(1)
                    Spacer()
                    Text(compactTokens(tokens)).font(.subheadline.weight(.medium).monospacedDigit())
                }
                GeometryReader { geo in
                    ZStack(alignment: .leading) {
                        Capsule().fill(palette.edge)
                        Capsule().fill(color.opacity(0.85)).frame(width: geo.size.width * pct)
                    }
                }.frame(height: 2)
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
    }

    private func limitColor(_ status: String) -> Color {
        switch status {
        case "exhausted": palette.danger
        case "warning": palette.warning
        case "ok": palette.success
        default: palette.fgSubtle
        }
    }

    private func load() async {
        loading = true; error = nil; defer { loading = false }
        do {
            let client = try await store.environmentClient()
            async let usageReq = client.getUsageReport(range: range, provider: providerFilter)
            async let limitsReq = client.getUsageLimits()
            usage = try await usageReq
            limits = try? await limitsReq
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func compactTokens(_ count: Double) -> String {
        formatCompactTokens(count)
    }
}
