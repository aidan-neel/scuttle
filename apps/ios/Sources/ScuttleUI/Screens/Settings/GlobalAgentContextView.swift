import ScuttleCore
import SwiftUI

struct GlobalAgentContextView: View {
    let store: ScuttleStore

    @Environment(\.palette) private var palette
    @State private var content = ""
    @State private var loaded = false
    @State private var busy = false
    @State private var error: String?
    @State private var savedNotice: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                GroupedSection(
                    title: "Global Scuttle context",
                    footer: "Every agent with Global Scuttle Context enabled (the default) receives this markdown at the start of each turn."
                ) {
                    VStack(alignment: .leading, spacing: 6) {
                        TextEditor(text: $content)
                            .font(.geist(size: 15, mono: true))
                            .foregroundStyle(palette.fg)
                            .scrollContentBackground(.hidden)
                            .frame(minHeight: 260)
                            .padding(10)
                            .background(palette.recessed, in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                            .overlay {
                                RoundedRectangle(cornerRadius: 11, style: .continuous)
                                    .strokeBorder(palette.edge, lineWidth: 0.5)
                            }
                            .disabled(busy)
                        HStack {
                            if let updatedAt = store.cloudGlobalContext?.updatedAt {
                                Text("Updated \(Formatting.relativeTime(updatedAt))")
                                    .font(.geist(.caption))
                                    .foregroundStyle(palette.fgSubtle)
                            }
                            Spacer()
                            Text("\(content.count) / 32,000")
                                .font(.geist(.caption, mono: true))
                                .foregroundStyle(content.count > 32_000 ? palette.danger : palette.fgSubtle)
                        }
                        .padding(.horizontal, 2)
                    }
                    .padding(14)
                }

                if let error {
                    Label(error, icon: .dangerCircle)
                        .font(.geist(.footnote))
                        .foregroundStyle(palette.danger)
                        .padding(.horizontal, 4)
                }

                if let savedNotice {
                    Label(savedNotice, icon: .checkCircleSolid)
                        .font(.geist(.footnote))
                        .foregroundStyle(palette.success)
                        .padding(.horizontal, 4)
                }

                Button {
                    Task { await save() }
                } label: {
                    Text(busy ? "Saving…" : "Save global context")
                }
                .buttonStyle(PrimaryButtonStyle())
                .disabled(busy || content.count > 32_000)
            }
            .padding(16)
            .foregroundStyle(palette.fg)
        }
        .background(palette.sidebar.ignoresSafeArea())
        .navigationTitle("Global context")
        .task {
            guard !loaded else { return }
            if store.cloudGlobalContext == nil {
                await store.refreshGlobalAgentContext()
            }
            content = store.cloudGlobalContext?.content ?? ""
            loaded = true
        }
    }

    private func save() async {
        guard !busy else { return }
        busy = true
        error = nil
        savedNotice = nil
        defer { busy = false }
        do {
            try await store.updateGlobalAgentContext(content: content)
            savedNotice = "Saved"
            Haptics.success(enabled: store.preferences.hapticsEnabled)
        } catch {
            self.error = error.localizedDescription
            Haptics.warning(enabled: store.preferences.hapticsEnabled)
        }
    }
}
