import SwiftUI
import SignalGridMobileCore

struct SystemsView: View {
    @Environment(AppModel.self) private var model
    @State private var segment: Segment = .connectors

    enum Segment: String, CaseIterable, Identifiable {
        case connectors = "Connectors"
        case fleet = "Fleet MDM"
        case policies = "Policies"
        case audit = "Audit"
        var id: String { rawValue }
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                Picker("System view", selection: $segment) {
                    ForEach(Segment.allCases) { item in
                        Text(item.rawValue).tag(item)
                    }
                }
                .pickerStyle(.segmented)
                .padding(16)

                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 14) {
                        if let message = model.errorMessage {
                            Text("The last request failed: \(message) What you see here may be incomplete or out of date.")
                                .font(.caption)
                                .foregroundStyle(Color.sgStepUp)
                        }
                        switch segment {
                        case .connectors: connectors
                        case .fleet: fleet
                        case .policies: policies
                        case .audit: audit
                        }
                    }
                    .padding(.horizontal, 16)
                    .padding(.bottom, 20)
                }
                .refreshable { await model.refresh() }
            }
            .navigationTitle("Systems")
            .signalGridSurface()
        }
    }

    @ViewBuilder
    private var fleet: some View {
        SectionHeading(title: "Fleet (open-source MDM) posture", subtitle: "osquery host posture → decision signals")
        if let fp = model.fleetPosture {
            // Provenance FIRST (review finding): these are fixture hosts even when the
            // app is connected in Live API mode — say so before listing them.
            Text(fp.note ?? "Fixture Fleet host posture — not the connected tenant's device estate.")
                .font(.caption2.weight(.semibold))
                .foregroundStyle(Color.sgStepUp)
            Text("\(fp.summary.hosts) hosts · \(fp.summary.enforceable) supervised · \(fp.summary.nonCompliant) non-compliant · \(fp.summary.raiseStepUp) raise step-up")
                .font(.caption)
                .foregroundStyle(.secondary)
            ForEach(fp.signals) { h in
                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        Text(h.hostRef).font(.subheadline.weight(.semibold))
                        Spacer()
                        Text(h.assurance == "standard" ? "STANDARD" : "STEP-UP")
                            .font(.caption2.weight(.bold))
                            .foregroundStyle(h.assurance == "standard" ? Color.sgAllow : Color.sgStepUp)
                    }
                    Text("\(h.deviceCompliance) · \(h.enforceable ? "enforceable" : "not enforceable")")
                        .font(.caption).foregroundStyle(.secondary)
                    Text(h.rationale).font(.caption2).foregroundStyle(.secondary).lineLimit(2)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(12)
                .background(Color(.secondarySystemBackground))
                .clipShape(RoundedRectangle(cornerRadius: 10))
            }
        } else {
            Text("No Fleet posture loaded (control plane unreachable or offline demo).")
                .font(.caption).foregroundStyle(.secondary)
        }
    }

    @ViewBuilder
    private var connectors: some View {
        SectionHeading(title: "Systems of record", subtitle: "Read-only connectors")
        ForEach(model.connectors) { connector in
            SGCard {
                VStack(alignment: .leading, spacing: 12) {
                    HStack {
                        Circle()
                            .fill(Color.connector(connector.status))
                            .frame(width: 10, height: 10)
                        Text(connector.kind.replacingOccurrences(of: "-", with: " ").capitalized)
                            .font(.headline)
                        Spacer()
                        Text(connector.status.rawValue.replacingOccurrences(of: "_", with: " ").uppercased())
                            .font(.caption2.monospaced().weight(.bold))
                            .foregroundStyle(Color.connector(connector.status))
                    }
                    KeyValueRow(key: "Mode", value: connector.mode)
                    KeyValueRow(key: "Ingestion", value: connector.ingestionMode ?? "service sync")
                    KeyValueRow(key: "Permission", value: connector.permissionScope)
                    KeyValueRow(key: "Credential ref", value: connector.credentialRef)
                    KeyValueRow(key: "Last sync", value: connector.lastSyncAt.map(ISODate.short) ?? "Never")
                    Button {
                        Task { await model.sync(connector: connector) }
                    } label: {
                        Label("Run read-only sync", systemImage: "arrow.triangle.2.circlepath")
                    }
                    .buttonStyle(.bordered)
                    .tint(Color.sgAccent)
                    .disabled(connector.mode != "fixture")
                    if connector.mode != "fixture" {
                        Text("Not available in \(connector.mode) mode: a manual sync does not read the source.")
                            .font(.caption)
                            .foregroundStyle(Color.sgMuted)
                    }
                }
            }
        }
    }

    @ViewBuilder
    private var policies: some View {
        SectionHeading(title: "Versioned policies", subtitle: "Test-before-activate product model")
        ForEach(model.policies) { policy in
            PolicyCard(policy: policy)
        }
    }

    @ViewBuilder
    private var audit: some View {
        SectionHeading(title: "Audit ledger", subtitle: "Append-oriented decision and configuration evidence")
        if let audit = model.audit {
            SGCard {
                HStack {
                    Label(
                        audit.chain.verificationLabel,
                        systemImage: audit.chain.isFullyVerified ? "checkmark.seal.fill" : "exclamationmark.shield.fill"
                    )
                    .foregroundStyle(audit.chain.isFullyVerified ? Color.sgAllow : Color.sgDeny)
                    .font(.subheadline.weight(.semibold))
                    Spacer()
                    Text(audit.chain.coverageDescription)
                        .font(.caption.monospaced())
                        .foregroundStyle(Color.sgMuted)
                }
            }
            ForEach(audit.events.suffix(30).reversed()) { event in
                SGCard {
                    HStack(alignment: .top, spacing: 12) {
                        Circle()
                            .fill(Color.sgAccent)
                            .frame(width: 9, height: 9)
                            .padding(.top, 5)
                        VStack(alignment: .leading, spacing: 5) {
                            Text(event.type.replacingOccurrences(of: ".", with: " · ").uppercased())
                                .font(.caption2.monospaced().weight(.bold))
                                .foregroundStyle(Color.sgAccent)
                            Text(event.summary)
                                .font(.subheadline)
                            Text("\(event.actor) · \(ISODate.short(event.recordedAt))")
                                .font(.caption2.monospaced())
                                .foregroundStyle(Color.sgMuted)
                        }
                    }
                }
            }
        } else {
            SGCard {
                EmptyStateView(icon: "list.bullet.clipboard", title: "No audit data", message: "Refresh the app to load the fixture ledger.")
            }
        }
    }
}

private struct PolicyCard: View {
    @Environment(AppModel.self) private var model
    let policy: Policy
    @State private var versions: [PolicyVersion] = []
    @State private var expanded = false

    var body: some View {
        SGCard {
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(policy.name).font(.headline)
                        Text(policy.description)
                            .font(.caption)
                            .foregroundStyle(Color.sgMuted)
                    }
                    Spacer()
                }
                KeyValueRow(key: "Key", value: policy.key)
                KeyValueRow(key: "Workflow", value: policy.workflowPattern)
                KeyValueRow(key: "Active version", value: policy.activeVersionId)

                Button(expanded ? "Hide versions" : "Show versions") {
                    expanded.toggle()
                    if expanded, versions.isEmpty {
                        Task { versions = await model.versions(for: policy) }
                    }
                }
                .buttonStyle(.bordered)
                .tint(Color.sgAccent)

                if expanded {
                    ForEach(versions) { version in
                        VStack(alignment: .leading, spacing: 5) {
                            HStack {
                                Text("Version \(version.version)")
                                    .font(.subheadline.weight(.semibold))
                                Spacer()
                                Text(version.status.rawValue.uppercased())
                                    .font(.caption2.monospaced().weight(.bold))
                                    .foregroundStyle(version.status == .active ? Color.sgAllow : Color.sgMuted)
                            }
                            Text("\(version.rules.count) rules · \(version.digest)")
                                .font(.caption2.monospaced())
                                .foregroundStyle(Color.sgMuted)
                                .textSelection(.enabled)
                        }
                        .padding(10)
                        .background(Color.sgPanel)
                        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }
                }
            }
        }
    }
}
