import ActivityKit
import SwiftUI
import WidgetKit

// MARK: - Shared look

/// The app's project tiles take UIKit's system colours by name (`DrawerRows.tsx`).
enum MatterTint {
  static func color(_ name: String) -> Color {
    switch name {
    case "systemRed": Color(uiColor: .systemRed)
    case "systemOrange": Color(uiColor: .systemOrange)
    case "systemYellow": Color(uiColor: .systemYellow)
    case "systemGreen": Color(uiColor: .systemGreen)
    case "systemMint": Color(uiColor: .systemMint)
    case "systemTeal": Color(uiColor: .systemTeal)
    case "systemCyan": Color(uiColor: .systemCyan)
    case "systemBlue": Color(uiColor: .systemBlue)
    case "systemIndigo": Color(uiColor: .systemIndigo)
    case "systemPurple": Color(uiColor: .systemPurple)
    case "systemPink": Color(uiColor: .systemPink)
    case "systemBrown": Color(uiColor: .systemBrown)
    default: Color(uiColor: .systemGray)
    }
  }
}

/// A chat's project tile: a white SF Symbol on the project's colour, as the sidebar draws it.
struct ProjectTile: View {
  @Environment(\.widgetRenderingMode) private var renderingMode
  let symbol: String
  let tint: String
  let size: CGFloat

  var body: some View {
    if renderingMode == .fullColor {
      filled
    } else {
      // Tinted and clear Home Screens flatten colour, so the tile would read as a blank square.
      Image(systemName: symbol)
        .font(.system(size: size * 0.62, weight: .semibold))
        .frame(width: size, height: size)
        .widgetAccentable()
        .accessibilityHidden(true)
    }
  }

  private var filled: some View {
    RoundedRectangle(cornerRadius: size / 4, style: .continuous)
      .fill(MatterTint.color(tint))
      .frame(width: size, height: size)
      .overlay {
        Image(systemName: symbol)
          .font(.system(size: size * 0.52, weight: .semibold))
          .foregroundStyle(.white)
      }
      .accessibilityHidden(true)
  }
}

/// The sidebar's leading mark: orange waits on you, red failed, a green ring runs, a dotted green
/// ring waits on background work, a still amber arc has gone quiet, the ink is unread.
struct ChatStateMark: View {
  let state: String
  var size: CGFloat = 8

  var body: some View {
    Group {
      switch state {
      case "needs": Circle().fill(Color(uiColor: .systemOrange))
      case "failed": Circle().fill(Color(uiColor: .systemRed))
      case "unread": Circle().fill(.primary)
      case "running":
        Circle().strokeBorder(Color(uiColor: .systemGreen), lineWidth: size * 0.25)
      case "waiting":
        Circle().strokeBorder(
          Color(uiColor: .systemGreen),
          style: StrokeStyle(lineWidth: size * 0.22, dash: [size * 0.3, size * 0.22]))
      case "quiet":
        ZStack {
          Circle().strokeBorder(Color(uiColor: .systemOrange).opacity(0.25), lineWidth: size * 0.22)
          Circle().inset(by: size * 0.11).trim(from: 0, to: 0.25)
            .stroke(
              Color(uiColor: .systemOrange),
              style: StrokeStyle(lineWidth: size * 0.22, lineCap: .round))
            .rotationEffect(.degrees(-90))
        }
      default: Color.clear
      }
    }
    .frame(width: size, height: size)
    .widgetAccentable()
    .accessibilityHidden(true)
  }
}

enum Clock {
  /// "now", "4m", "2h", then the weekday or the date, as the sidebar's time column.
  static func ago(_ ms: Double, from now: Date) -> String {
    let date = Date(timeIntervalSince1970: ms / 1000)
    let seconds = max(0, now.timeIntervalSince(date))
    if seconds < 3600 { return "\(max(1, Int(seconds / 60)))m" }
    if seconds < 86_400 { return "\(Int(seconds / 3600))h" }
    if seconds < 6 * 86_400 { return date.formatted(.dateTime.weekday(.abbreviated)) }
    return date.formatted(.dateTime.month(.abbreviated).day())
  }

  /// A reset the same day is its time; within the week its weekday.
  static func reset(_ ms: Double?, from now: Date) -> String {
    guard let ms else { return "" }
    let date = Date(timeIntervalSince1970: ms / 1000)
    if Calendar.current.isDate(date, inSameDayAs: now) {
      return date.formatted(.dateTime.hour().minute())
    }
    if date.timeIntervalSince(now) < 6 * 86_400 {
      return date.formatted(.dateTime.weekday(.abbreviated))
    }
    return date.formatted(.dateTime.month(.abbreviated).day())
  }
}

// MARK: - Timeline

struct SnapshotEntry: TimelineEntry {
  let date: Date
  let snapshot: MatterWidgetSnapshot
  /// The app stopped writing: running rows no longer claim to run.
  let stale: Bool
}

struct SnapshotProvider: TimelineProvider {
  func placeholder(in context: Context) -> SnapshotEntry {
    SnapshotEntry(date: .now, snapshot: .preview, stale: false)
  }

  func getSnapshot(in context: Context, completion: @escaping (SnapshotEntry) -> Void) {
    let stored = MatterWidgetStore.read()
    completion(SnapshotEntry(
      date: .now, snapshot: context.isPreview ? (stored ?? .preview) : (stored ?? .empty),
      stale: false))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<SnapshotEntry>) -> Void) {
    let snapshot = MatterWidgetStore.read() ?? .empty
    let written = Date(timeIntervalSince1970: snapshot.updatedAt / 1000)
    let staleAt = written.addingTimeInterval(10 * 60)
    // Every five minutes for an hour, so the time column and stale marks stay true.
    let entries = (0..<12).map { step in
      let date = Date.now.addingTimeInterval(Double(step) * 300)
      return SnapshotEntry(date: date, snapshot: snapshot, stale: date >= staleAt)
    }
    completion(Timeline(entries: entries, policy: .atEnd))
  }
}

extension MatterWidgetSnapshot {
  static let empty = MatterWidgetSnapshot()

  static var preview: MatterWidgetSnapshot {
    let now = Date.now.timeIntervalSince1970 * 1000
    var snapshot = MatterWidgetSnapshot()
    snapshot.updatedAt = now
    snapshot.activity = Activity(
      needsYouCount: 1, workingCount: 2,
      rows: [
        Row(
          id: "1", title: "Fix the Island's drop zones", provider: "Claude", project: "matter",
          tile: Tile(symbol: "square.stack.fill", tint: "systemIndigo"), state: "needs",
          line: "Approve a command", at: now, url: ""),
        Row(
          id: "2", title: "Hide Work Details on iOS", provider: "Claude", project: "matter",
          tile: Tile(symbol: "iphone", tint: "systemTeal"), state: "running",
          line: "Editing ChatTranscript.tsx", at: now - 240_000, url: ""),
        Row(
          id: "3", title: "Rewrite usage pace ranking", provider: "Codex", project: "matter",
          tile: Tile(symbol: "gauge.with.needle.fill", tint: "systemOrange"), state: "unread",
          line: "Pace now ranks by hours left", at: now - 3_600_000, url: ""),
        Row(
          id: "4", title: "Voice Mode on the Lock Screen", provider: "Claude", project: "matter",
          tile: Tile(symbol: "waveform", tint: "systemPink"), state: "idle",
          line: "Captions now fit two lines", at: now - 7_200_000, url: ""),
        Row(
          id: "5", title: "Tasks board on iOS", provider: "Codex", project: "matter",
          tile: Tile(symbol: "checklist", tint: "systemGreen"), state: "idle",
          line: "Swipe to Done and Delete", at: now - 18_000_000, url: ""),
        Row(
          id: "6", title: "Release notes for 0.1.16", provider: "Claude", project: "site",
          tile: Tile(symbol: "doc.text.fill", tint: "systemBlue"), state: "idle",
          line: "Drafted, ready to read", at: now - 86_400_000 * 2, url: ""),
      ])
    snapshot.usage = Usage(
      machine: "MacBook Pro", url: nil,
      accounts: [
        Account(
          id: "a", name: "Claude alt", driver: "claudeAgent", left: 12, window: "5 hours",
          resetsAt: now + 3 * 3_600_000),
        Account(
          id: "b", name: "Codex", driver: "codex", left: 48, window: "Week",
          resetsAt: now + 3 * 86_400_000),
        Account(
          id: "c", name: "Claude", driver: "claudeAgent", left: 62, window: "Week",
          resetsAt: now + 2 * 86_400_000),
      ])
    return snapshot
  }
}

// MARK: - Activity widget

struct MatterActivityWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "MatterActivity", provider: SnapshotProvider()) { entry in
      ActivityWidgetView(entry: entry)
        .containerBackground(for: .widget) { Color(uiColor: .systemBackground) }
    }
    .configurationDisplayName("Activity")
    .description("Chats that need you, and what your agents are doing.")
    .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
  }
}

struct ActivityWidgetView: View {
  @Environment(\.widgetFamily) private var widgetFamily
  let entry: SnapshotEntry
  /// Fixes the size outside WidgetKit (rendering checks).
  var size: WidgetFamily?

  private var family: WidgetFamily { size ?? widgetFamily }

  private var rows: [MatterWidgetSnapshot.Row] {
    entry.snapshot.activity.rows.map { row in
      guard entry.stale, ["running", "waiting", "quiet"].contains(row.state) else { return row }
      var resting = row
      resting.state = "idle"
      return resting
    }
  }

  var body: some View {
    if rows.isEmpty {
      EmptyActivity(text: entry.snapshot.text)
    } else if family == .systemSmall {
      SmallActivity(entry: entry, rows: rows)
    } else {
      let large = family == .systemLarge
      VStack(alignment: .leading, spacing: large ? 6 : 0) {
        if large {
          ActivityHeader(entry: entry)
            .padding(.bottom, 4)
        }
        ForEach(rows.prefix(large ? 6 : 3)) { row in
          Group {
            if let url = URL(string: row.url) {
              Link(destination: url) { ActivityRow(row: row, now: entry.date, large: large) }
            } else {
              ActivityRow(row: row, now: entry.date, large: large)
            }
          }
          // Medium spreads its rows over the whole widget, as Reminders does.
          .frame(maxHeight: large ? nil : .infinity)
        }
        if large { Spacer(minLength: 0) }
      }
    }
  }
}

private struct ActivityHeader: View {
  let entry: SnapshotEntry

  var body: some View {
    let activity = entry.snapshot.activity
    HStack(spacing: 10) {
      if activity.needsYouCount > 0 {
        CountLabel(
          count: activity.needsYouCount, label: entry.snapshot.text.needsYou,
          color: Color(uiColor: .systemOrange))
      }
      if activity.workingCount > 0, !entry.stale {
        CountLabel(
          count: activity.workingCount, label: entry.snapshot.text.working,
          color: Color(uiColor: .systemGreen))
      }
      Spacer(minLength: 0)
    }
    .font(.caption.weight(.semibold))
  }
}

private struct CountLabel: View {
  let count: Int
  let label: String
  let color: Color

  var body: some View {
    HStack(spacing: 4) {
      Circle().fill(color).frame(width: 7, height: 7)
      Text(verbatim: "\(count) \(label)")
        .foregroundStyle(.secondary)
    }
  }
}

private struct ActivityRow: View {
  let row: MatterWidgetSnapshot.Row
  let now: Date
  var large = false

  var body: some View {
    HStack(spacing: large ? 10 : 8) {
      ChatStateMark(state: row.state, size: 7)
      ProjectTile(symbol: row.tile.symbol, tint: row.tile.tint, size: large ? 28 : 22)
      VStack(alignment: .leading, spacing: 1) {
        HStack(spacing: 4) {
          Text(row.title)
            .font(
              (large ? Font.subheadline : .footnote)
                .weight(row.state == "unread" || row.state == "needs" ? .semibold : .medium))
            .lineLimit(1)
          if row.orchestrator == true {
            Image(systemName: "point.3.connected.trianglepath.dotted")
              .font(.caption2.weight(.medium))
              .foregroundStyle(.secondary)
              .accessibilityHidden(true)
          }
        }
        if let line = row.line {
          Text(line)
            .font(large ? .footnote : .caption2)
            .foregroundStyle(row.state == "needs" ? Color(uiColor: .systemOrange) : .secondary)
            .lineLimit(1)
        }
      }
      Spacer(minLength: 4)
      Text(Clock.ago(row.at, from: now))
        .font(.caption2)
        .monospacedDigit()
        .foregroundStyle(.secondary)
    }
    .frame(minHeight: large ? 44 : 30)
    .accessibilityElement(children: .combine)
  }
}

private struct SmallActivity: View {
  let entry: SnapshotEntry
  let rows: [MatterWidgetSnapshot.Row]

  var body: some View {
    let lead = rows[0]
    let text = entry.snapshot.text
    let activity = entry.snapshot.activity
    VStack(alignment: .leading, spacing: 6) {
      HStack(spacing: 4) {
        if lead.state == "needs" {
          Circle().fill(Color(uiColor: .systemOrange)).frame(width: 7, height: 7)
          Text(text.needsYou).foregroundStyle(Color(uiColor: .systemOrange))
        } else {
          ProjectTile(symbol: lead.tile.symbol, tint: lead.tile.tint, size: 16)
          Text(lead.provider).foregroundStyle(.secondary)
        }
        Spacer(minLength: 4)
        Text(Clock.ago(lead.at, from: entry.date))
          .monospacedDigit()
          .foregroundStyle(.secondary)
      }
      .font(.caption.weight(.semibold))
      .lineLimit(1)
      Text(lead.title)
        .font(.subheadline.weight(.semibold))
        .lineLimit(3)
      if let line = lead.line {
        Text(line)
          .font(.caption)
          .foregroundStyle(lead.state == "needs" ? Color(uiColor: .systemOrange) : .secondary)
          .lineLimit(2)
      }
      Spacer(minLength: 0)
      HStack(spacing: 4) {
        if activity.workingCount > 0, !entry.stale {
          ChatStateMark(state: "running", size: 7)
          Text(verbatim: "\(activity.workingCount) \(text.working.lowercased())")
        } else if activity.needsYouCount > 1 {
          ChatStateMark(state: "needs", size: 7)
          Text(verbatim: "\(activity.needsYouCount) \(text.needsYou.lowercased())")
        }
        Spacer(minLength: 0)
      }
      .font(.caption2)
      .foregroundStyle(.secondary)
    }
    .widgetURL(URL(string: lead.url))
  }
}

private struct EmptyActivity: View {
  let text: MatterWidgetSnapshot.Copy

  var body: some View {
    VStack(spacing: 6) {
      Image(systemName: "checkmark.circle")
        .font(.title2)
        .foregroundStyle(.secondary)
      Text(text.allClear)
        .font(.footnote.weight(.medium))
        .foregroundStyle(.secondary)
        .multilineTextAlignment(.center)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
  }
}

// MARK: - Usage widget

struct MatterUsageWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "MatterUsage", provider: SnapshotProvider()) { entry in
      UsageWidgetView(entry: entry)
        .dynamicTypeSize(...DynamicTypeSize.xLarge)
        .containerBackground(for: .widget) { Color(uiColor: .systemBackground) }
        .widgetURL(entry.snapshot.usage.url.flatMap(URL.init(string:)))
    }
    .configurationDisplayName("Usage")
    .description("Each account's tightest limit, and when it resets.")
    .supportedFamilies([.systemSmall, .systemMedium])
  }
}

enum UsageTone {
  static func color(_ left: Double) -> Color {
    if left <= 10 { return Color(uiColor: .systemRed) }
    if left <= 25 { return Color(uiColor: .systemOrange) }
    return .primary
  }
}

struct UsageWidgetView: View {
  @Environment(\.widgetFamily) private var widgetFamily
  let entry: SnapshotEntry
  /// Fixes the size outside WidgetKit (rendering checks).
  var size: WidgetFamily?

  private var family: WidgetFamily { size ?? widgetFamily }

  var body: some View {
    let usage = entry.snapshot.usage
    if usage.accounts.isEmpty {
      VStack(spacing: 6) {
        Image(systemName: "gauge.with.dots.needle.33percent")
          .font(.title2)
          .foregroundStyle(.secondary)
        Text(entry.snapshot.text.noUsage)
          .font(.footnote.weight(.medium))
          .foregroundStyle(.secondary)
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
    } else if family == .systemSmall {
      VStack(alignment: .leading, spacing: 0) {
        ForEach(usage.accounts.prefix(3)) { account in
          VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 6) {
              ProviderMark(driver: account.driver, size: 14)
              Text(account.name).lineLimit(1)
              Spacer(minLength: 2)
              Text(verbatim: "\(Int(account.left.rounded()))%")
                .monospacedDigit()
                .lineLimit(1)
                .fixedSize()
                .foregroundStyle(account.left <= 25 ? UsageTone.color(account.left) : .primary)
            }
            .font(.caption.weight(.semibold))
            UsageBar(left: account.left)
            Text(verbatim: [account.window, Clock.reset(account.resetsAt, from: entry.date)]
              .filter { !$0.isEmpty }.joined(separator: " · "))
              .font(.caption2)
              .foregroundStyle(.secondary)
              .lineLimit(1)
          }
          .frame(maxHeight: .infinity)
          .accessibilityElement(children: .combine)
        }
      }
    } else {
      VStack(alignment: .leading, spacing: 0) {
        HStack {
          Text(entry.snapshot.text.usageLeft).font(.subheadline.weight(.semibold))
          Spacer()
          if let machine = usage.machine {
            Text(machine)
              .font(.caption2)
              .foregroundStyle(.secondary)
              .lineLimit(1)
          }
        }
        .padding(.bottom, 6)
        ForEach(usage.accounts.prefix(4)) { account in
          HStack(spacing: 10) {
            HStack(spacing: 6) {
              ProviderMark(driver: account.driver, size: 14)
              Text(account.name).lineLimit(1)
            }
            .frame(width: 88, alignment: .leading)
            UsageBar(left: account.left)
            Text(verbatim: "\(Int(account.left.rounded()))%")
              .monospacedDigit()
              .lineLimit(1)
              .minimumScaleFactor(0.75)
              .foregroundStyle(account.left <= 25 ? UsageTone.color(account.left) : .primary)
              .frame(width: 36, alignment: .trailing)
            Text(Clock.reset(account.resetsAt, from: entry.date))
              .foregroundStyle(.secondary)
              .lineLimit(1)
              .minimumScaleFactor(0.8)
              .frame(width: 62, alignment: .trailing)
          }
          .font(.caption.weight(.semibold))
          .frame(maxHeight: .infinity)
          .accessibilityElement(children: .combine)
        }
      }
    }
  }
}

private struct UsageBar: View {
  let left: Double

  var body: some View {
    GeometryReader { proxy in
      ZStack(alignment: .leading) {
        Capsule().fill(.fill.secondary)
        Capsule()
          .fill(UsageTone.color(left))
          .frame(width: max(4, proxy.size.width * min(1, max(0, left / 100))))
          .widgetAccentable()
      }
    }
    .frame(height: 5)
    .accessibilityHidden(true)
  }
}

// MARK: - Run Live Activity

struct MatterRunLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: MatterRunAttributes.self) { context in
      RunLockScreenView(
        state: context.state, startedAt: context.attributes.startedAt, stale: context.isStale)
        .activitySystemActionForegroundColor(.primary)
        .widgetURL(URL(string: context.state.url))
    } dynamicIsland: { context in
      let state = context.state
      let stale = context.isStale
      let startedAt = context.attributes.startedAt
      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          RunBadge(size: 32)
            .frame(minHeight: 38)
        }
        DynamicIslandExpandedRegion(.trailing, priority: 1) {
          RunClock(state: state, startedAt: startedAt, stale: stale)
            .frame(minHeight: 38)
        }
        DynamicIslandExpandedRegion(.bottom) {
          VStack(alignment: .leading, spacing: 6) {
            Text(state.title)
              .font(.headline)
              .lineLimit(1)
            RunStatusLine(state: state, stale: stale)
            RunProgress(state: state)
          }
          .dynamicTypeSize(...DynamicTypeSize.xxLarge)
          .frame(maxWidth: .infinity, alignment: .leading)
        }
      } compactLeading: {
        RunBadge(size: 20)
          .accessibilityLabel(Text(state.title))
      } compactTrailing: {
        RunClock(state: state, startedAt: startedAt, stale: stale, compact: true)
      } minimal: {
        RunBadge(size: 22)
          .overlay(alignment: .bottomTrailing) {
            RunMark(phase: state.phase, stale: stale)
              .background(.black, in: Circle())
          }
          .accessibilityLabel(Text(state.title))
      }
      .keylineTint(state.phase == "needs" ? .orange : .white.opacity(0.25))
      .widgetURL(URL(string: state.url))
    }
  }
}

private struct RunBadge: View {
  let size: CGFloat

  var body: some View {
    Image(systemName: "cube.fill")
      .symbolRenderingMode(.hierarchical)
      .font(.system(size: size * 0.62, weight: .medium))
      .foregroundStyle(.primary)
      .frame(width: size, height: size)
      .background(.primary.opacity(0.1), in: RoundedRectangle(cornerRadius: size * 0.29))
  }
}

struct RunLockScreenView: View {
  @Environment(\.isLuminanceReduced) private var dimmed
  @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
  @Environment(\.activityFamily) private var family
  let state: MatterRunAttributes.ContentState
  let startedAt: Date
  let stale: Bool

  var body: some View {
    let small = family == .small
    let subtitle = [state.provider, state.project ?? ""].filter { !$0.isEmpty }
      .joined(separator: " · ")
    VStack(alignment: .leading, spacing: small ? 6 : 12) {
      HStack(spacing: 10) {
        if !small {
          RunBadge(size: 38)
            .accessibilityHidden(true)
        }
        VStack(alignment: .leading, spacing: 2) {
          Text(state.title)
            .font(.headline)
            .lineLimit(1)
          if !small && !subtitle.isEmpty {
            Text(verbatim: subtitle)
              .font(.footnote)
              .foregroundStyle(.primary.opacity(0.75))
              .lineLimit(1)
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        if !small {
          RunClock(state: state, startedAt: startedAt, stale: stale)
        }
      }
      RunStatusLine(state: state, stale: stale, showStep: !small)
      if !small {
        RunProgress(state: state)
      }
    }
    .dynamicTypeSize(...DynamicTypeSize.xxLarge)
    .padding(small ? 8 : 16)
    .activityBackgroundTint(
      Color(uiColor: .systemBackground).opacity(dimmed || reduceTransparency ? 1 : 0.62))
  }
}

private struct RunMark: View {
  let phase: String
  let stale: Bool

  var body: some View {
    Group {
      if stale {
        Image(systemName: "clock")
          .foregroundStyle(.secondary)
      } else {
        switch phase {
        case "done": Image(systemName: "checkmark").foregroundStyle(.green)
        case "failed": Image(systemName: "exclamationmark.circle.fill").foregroundStyle(.red)
        case "needs": Circle().fill(.orange)
        default: Circle().fill(.green)
        }
      }
    }
    .font(.system(size: 10, weight: .bold))
    .frame(width: 8, height: 8)
    .accessibilityHidden(true)
  }
}

private func stepLabel(_ state: MatterRunAttributes.ContentState) -> String? {
  guard let index = state.stepIndex, let count = state.stepCount, count > 0 else { return nil }
  return state.stepOfLabel
    .replacingOccurrences(of: "{index}", with: "\(index)")
    .replacingOccurrences(of: "{count}", with: "\(count)")
}

private struct RunStatusLine: View {
  let state: MatterRunAttributes.ContentState
  let stale: Bool
  var showStep = true

  var body: some View {
    let fallback = switch state.phase {
    case "done": state.doneLabel
    case "failed": state.failedLabel
    case "needs": state.needsYouLabel
    default: ""
    }
    HStack(spacing: 8) {
      RunMark(phase: state.phase, stale: stale)
      Text(state.status.isEmpty ? fallback : state.status)
        .font(.subheadline.weight(.medium))
        .foregroundStyle(.primary.opacity(stale ? 0.75 : 0.9))
        .frame(maxWidth: .infinity, alignment: .leading)
      if showStep, let step = stepLabel(state) {
        Text(step)
          .font(.footnote)
          .foregroundStyle(.secondary)
          .minimumScaleFactor(0.8)
          .layoutPriority(1)
      }
    }
    .lineLimit(1)
  }
}

private struct RunClock: View {
  let state: MatterRunAttributes.ContentState
  let startedAt: Date
  let stale: Bool
  var compact = false

  var body: some View {
    Group {
      switch state.phase {
      case "done":
        Image(systemName: "checkmark.circle.fill")
          .foregroundStyle(.green)
          .accessibilityLabel(Text(state.doneLabel))
      case "failed":
        Image(systemName: "xmark.octagon.fill")
          .foregroundStyle(.red)
          .accessibilityLabel(Text(state.failedLabel))
      case "needs":
        Image(systemName: "hand.raised.fill")
          .foregroundStyle(.orange)
          .accessibilityLabel(Text(state.needsYouLabel))
      default:
        // Timer text is flexible. Reserve two hour digits even before the first hour rolls over.
        Text(verbatim: "00:00:00")
          .hidden()
          .fixedSize(horizontal: true, vertical: false)
          .overlay(alignment: .trailing) {
            Text(timerInterval: startedAt...Date.distantFuture, countsDown: false)
              .multilineTextAlignment(.trailing)
              .minimumScaleFactor(0.8)
              .foregroundStyle(stale ? Color.secondary : Color.primary)
          }
      }
    }
    .font(.system(size: compact ? 11 : 15, weight: .semibold))
    .monospacedDigit()
    .lineLimit(1)
    .layoutPriority(1)
  }
}

struct RunProgress: View {
  let state: MatterRunAttributes.ContentState

  var body: some View {
    if let index = state.stepIndex, let count = state.stepCount, count > 0 {
      // One segment per plan step, done ones filled: the island's plan, at a glance.
      HStack(spacing: 3) {
        ForEach(0..<min(count, 12), id: \.self) { step in
          Capsule()
            .fill(
              step < index - 1 || state.phase == "done"
                ? AnyShapeStyle(Color(uiColor: .systemGreen))
                : step == index - 1
                  ? AnyShapeStyle(
                    state.phase == "needs"
                      ? Color(uiColor: .systemOrange) : Color(uiColor: .systemGreen).opacity(0.45))
                  : AnyShapeStyle(.fill.secondary))
            .frame(height: 4)
        }
      }
      .accessibilityHidden(true)
    }
  }
}

// MARK: - Provider marks

/// Each account's real brand mark in one ink, as the app's provider marks (Simple Icons, CC0).
struct ProviderMark: View {
  let driver: String
  let size: CGFloat

  var body: some View {
    Group {
      if let path = BrandPaths.path(for: driver) {
        SVGMark(path: path)
          .fill(BrandPaths.color(for: driver))
          .widgetAccentable()
      } else {
        Image(systemName: "sparkle")
          .font(.system(size: size * 0.8, weight: .semibold))
          .foregroundStyle(.secondary)
      }
    }
    .frame(width: size, height: size)
    .accessibilityHidden(true)
  }
}

enum BrandPaths {
  static func path(for driver: String) -> Path? {
    let id = driver.lowercased()
    if id.contains("claude") || id.contains("anthropic") { return claude }
    if id.contains("codex") || id.contains("openai") { return openAI }
    if id.contains("gemini") || id.contains("antigravity") || id.contains("google") {
      return gemini
    }
    return nil
  }

  /// Each maker's own mark colour; OpenAI's is the ink. Tinted and accented Home Screens recolour it.
  static func color(for driver: String) -> Color {
    let id = driver.lowercased()
    if id.contains("claude") || id.contains("anthropic") {
      return Color(red: 0.851, green: 0.467, blue: 0.341)
    }
    if id.contains("gemini") || id.contains("antigravity") || id.contains("google") {
      return Color(red: 0.192, green: 0.525, blue: 1)
    }
    return .primary
  }

  static let claude = SVGPathParser.parse(
    "m4.714 15.956l4.718-2.648l.079-.23l-.08-.128h-.23l-.79-.048l-2.695-.073l-2.337-.097l-2.265-.122l-.57-.121l-.535-.704l.055-.353l.48-.321l.685.06l1.518.104l2.277.157l1.651.098l2.447.255h.389l.054-.158l-.133-.097l-.103-.098l-2.356-1.596l-2.55-1.688l-1.336-.972l-.722-.491L2 6.223l-.158-1.008l.656-.722l.88.06l.224.061l.893.686l1.906 1.476l2.49 1.833l.364.304l.146-.104l.018-.072l-.164-.274l-1.354-2.446l-1.445-2.49l-.644-1.032l-.17-.619a3 3 0 0 1-.103-.729L6.287.133L6.7 0l.995.134l.42.364l.619 1.415L9.735 4.14l1.555 3.03l.455.898l.243.832l.09.255h.159V9.01l.127-1.706l.237-2.095l.23-2.695l.08-.76l.376-.91l.747-.492l.583.28l.48.685l-.067.444l-.286 1.851l-.558 2.903l-.365 1.942h.213l.243-.242l.983-1.306l1.652-2.064l.728-.82l.85-.904l.547-.431h1.032l.759 1.129l-.34 1.166l-1.063 1.347l-.88 1.142l-1.263 1.7l-.79 1.36l.074.11l.188-.02l2.853-.606l1.542-.28l1.84-.315l.832.388l.09.395l-.327.807l-1.967.486l-2.307.462l-3.436.813l-.043.03l.049.061l1.548.146l.662.036h1.62l3.018.225l.79.522l.473.638l-.08.485l-1.213.62l-1.64-.389l-3.825-.91l-1.31-.329h-.183v.11l1.093 1.068l2.003 1.81l2.508 2.33l.127.578l-.321.455l-.34-.049l-2.204-1.657l-.85-.747l-1.925-1.62h-.127v.17l.443.649l2.343 3.521l.122 1.08l-.17.353l-.607.213l-.668-.122l-1.372-1.924l-1.415-2.168l-1.141-1.943l-.14.08l-.674 7.254l-.316.37l-.728.28l-.607-.461l-.322-.747l.322-1.476l.388-1.924l.316-1.53l.285-1.9l.17-.632l-.012-.042l-.14.018l-1.432 1.967l-2.18 2.945l-1.724 1.845l-.413.164l-.716-.37l.066-.662l.401-.589l2.386-3.036l1.439-1.882l.929-1.086l-.006-.158h-.055L4.138 18.56l-1.13.146l-.485-.456l.06-.746l.231-.243l1.907-1.312Z")

  static let openAI = SVGPathParser.parse(
    "M22.282 9.821a6 6 0 0 0-.516-4.91a6.05 6.05 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a6 6 0 0 0-3.998 2.9a6.05 6.05 0 0 0 .743 7.097a5.98 5.98 0 0 0 .51 4.911a6.05 6.05 0 0 0 6.515 2.9A6 6 0 0 0 13.26 24a6.06 6.06 0 0 0 5.772-4.206a6 6 0 0 0 3.997-2.9a6.06 6.06 0 0 0-.747-7.073M13.26 22.43a4.48 4.48 0 0 1-2.876-1.04l.141-.081l4.779-2.758a.8.8 0 0 0 .392-.681v-6.737l2.02 1.168a.07.07 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494M3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085l4.783 2.759a.77.77 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646M2.34 7.896a4.5 4.5 0 0 1 2.366-1.973V11.6a.77.77 0 0 0 .388.677l5.815 3.354l-2.02 1.168a.08.08 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855l-5.833-3.387L15.119 7.2a.08.08 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667m2.01-3.023l-.141-.085l-4.774-2.782a.78.78 0 0 0-.785 0L9.409 9.23V6.897a.07.07 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135l-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.8.8 0 0 0-.393.681zm1.097-2.365l2.602-1.5l2.607 1.5v2.999l-2.597 1.5l-2.607-1.5Z")

  static let gemini = SVGPathParser.parse(
    "M11.04 19.32Q12 21.51 12 24q0-2.49.93-4.68q.96-2.19 2.58-3.81t3.81-2.55Q21.51 12 24 12q-2.49 0-4.68-.93a12.3 12.3 0 0 1-3.81-2.58a12.3 12.3 0 0 1-2.58-3.81Q12 2.49 12 0q0 2.49-.96 4.68q-.93 2.19-2.55 3.81a12.3 12.3 0 0 1-3.81 2.58Q2.49 12 0 12q2.49 0 4.68.96q2.19.93 3.81 2.55t2.55 3.81")
}

/// A 24×24 mark scaled to its frame.
struct SVGMark: Shape {
  let path: Path

  func path(in rect: CGRect) -> Path {
    let scale = min(rect.width, rect.height) / 24
    return path.applying(
      CGAffineTransform(translationX: rect.minX, y: rect.minY).scaledBy(x: scale, y: scale))
  }
}

/// Enough of SVG's path grammar for the bundled marks: M L H V C S Q T A Z, absolute and relative.
enum SVGPathParser {
  static func parse(_ d: String) -> Path {
    var scanner = Scanner(Array(d.utf8))
    var path = Path()
    var current = CGPoint.zero
    var start = CGPoint.zero
    var lastControl: CGPoint?
    var lastQuad: CGPoint?
    var command: UInt8 = 0

    while true {
      scanner.skipSeparators()
      guard let byte = scanner.peek() else { break }
      if isCommand(byte) {
        command = byte
        scanner.advance()
      } else if command == 0 {
        break
      }
      let relative = command >= 97
      let base = relative ? current : .zero
      func point() -> CGPoint? {
        guard let x = scanner.number(), let y = scanner.number() else { return nil }
        return CGPoint(x: base.x + x, y: base.y + y)
      }
      var control: CGPoint?
      var quad: CGPoint?
      switch command | 0x20 {
      case UInt8(ascii: "m"):
        guard let to = point() else { return path }
        path.move(to: to)
        current = to
        start = to
        // Further pairs after a move are lines.
        command = relative ? UInt8(ascii: "l") : UInt8(ascii: "L")
      case UInt8(ascii: "l"):
        guard let to = point() else { return path }
        path.addLine(to: to)
        current = to
      case UInt8(ascii: "h"):
        guard let x = scanner.number() else { return path }
        current = CGPoint(x: (relative ? current.x : 0) + x, y: current.y)
        path.addLine(to: current)
      case UInt8(ascii: "v"):
        guard let y = scanner.number() else { return path }
        current = CGPoint(x: current.x, y: (relative ? current.y : 0) + y)
        path.addLine(to: current)
      case UInt8(ascii: "c"):
        guard let c1 = point(), let c2 = point(), let to = point() else { return path }
        path.addCurve(to: to, control1: c1, control2: c2)
        control = c2
        current = to
      case UInt8(ascii: "s"):
        let c1 = lastControl.map { CGPoint(x: 2 * current.x - $0.x, y: 2 * current.y - $0.y) }
          ?? current
        guard let c2 = point(), let to = point() else { return path }
        path.addCurve(to: to, control1: c1, control2: c2)
        control = c2
        current = to
      case UInt8(ascii: "q"):
        guard let c = point(), let to = point() else { return path }
        path.addQuadCurve(to: to, control: c)
        quad = c
        current = to
      case UInt8(ascii: "t"):
        let c = lastQuad.map { CGPoint(x: 2 * current.x - $0.x, y: 2 * current.y - $0.y) }
          ?? current
        guard let to = point() else { return path }
        path.addQuadCurve(to: to, control: c)
        quad = c
        current = to
      case UInt8(ascii: "a"):
        guard let rx = scanner.number(), let ry = scanner.number(),
          let rotation = scanner.number(), let large = scanner.flag(), let sweep = scanner.flag(),
          let to = point()
        else { return path }
        addArc(&path, from: current, to: to, rx: rx, ry: ry, rotation: rotation,
               large: large, sweep: sweep)
        current = to
      case UInt8(ascii: "z"):
        path.closeSubpath()
        current = start
      default:
        return path
      }
      lastControl = control
      lastQuad = quad
    }
    return path
  }

  private static func isCommand(_ byte: UInt8) -> Bool {
    "MmLlHhVvCcSsQqTtAaZz".utf8.contains(byte)
  }

  /// SVG's endpoint arc as cubic curves of at most a quarter turn each.
  private static func addArc(
    _ path: inout Path, from p0: CGPoint, to p1: CGPoint, rx rxIn: Double, ry ryIn: Double,
    rotation: Double, large: Bool, sweep: Bool
  ) {
    var rx = abs(rxIn)
    var ry = abs(ryIn)
    guard rx > 0, ry > 0, p0 != p1 else {
      path.addLine(to: p1)
      return
    }
    let phi = rotation * .pi / 180
    let cosPhi = cos(phi)
    let sinPhi = sin(phi)
    let dx = (p0.x - p1.x) / 2
    let dy = (p0.y - p1.y) / 2
    let x1 = cosPhi * dx + sinPhi * dy
    let y1 = -sinPhi * dx + cosPhi * dy
    let lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry)
    if lambda > 1 {
      rx *= lambda.squareRoot()
      ry *= lambda.squareRoot()
    }
    let numerator = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1
    let denominator = rx * rx * y1 * y1 + ry * ry * x1 * x1
    var factor = (max(0, numerator) / denominator).squareRoot()
    if large == sweep { factor = -factor }
    let cx1 = factor * rx * y1 / ry
    let cy1 = -factor * ry * x1 / rx
    let cx = cosPhi * cx1 - sinPhi * cy1 + (p0.x + p1.x) / 2
    let cy = sinPhi * cx1 + cosPhi * cy1 + (p0.y + p1.y) / 2
    func angle(_ ux: Double, _ uy: Double, _ vx: Double, _ vy: Double) -> Double {
      let sign: Double = ux * vy - uy * vx < 0 ? -1 : 1
      let dot = (ux * vx + uy * vy) / ((ux * ux + uy * uy).squareRoot() * (vx * vx + vy * vy).squareRoot())
      return sign * acos(min(1, max(-1, dot)))
    }
    let theta1 = angle(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry)
    var delta = angle((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry)
    if !sweep && delta > 0 { delta -= 2 * .pi }
    if sweep && delta < 0 { delta += 2 * .pi }
    let segments = max(1, Int(ceil(abs(delta) / (.pi / 2))))
    let step = delta / Double(segments)
    let k = 4.0 / 3.0 * tan(step / 4)
    func onEllipse(_ t: Double) -> (CGPoint, CGPoint) {
      let x = rx * cos(t)
      let y = ry * sin(t)
      let dxT = -rx * sin(t)
      let dyT = ry * cos(t)
      let point = CGPoint(x: cx + cosPhi * x - sinPhi * y, y: cy + sinPhi * x + cosPhi * y)
      let tangent = CGPoint(x: cosPhi * dxT - sinPhi * dyT, y: sinPhi * dxT + cosPhi * dyT)
      return (point, tangent)
    }
    var t = theta1
    for _ in 0..<segments {
      let (a, ta) = onEllipse(t)
      let (b, tb) = onEllipse(t + step)
      path.addCurve(
        to: b, control1: CGPoint(x: a.x + k * ta.x, y: a.y + k * ta.y),
        control2: CGPoint(x: b.x - k * tb.x, y: b.y - k * tb.y))
      t += step
    }
  }

  private struct Scanner {
    let bytes: [UInt8]
    var index = 0

    init(_ bytes: [UInt8]) { self.bytes = bytes }

    func peek() -> UInt8? { index < bytes.count ? bytes[index] : nil }
    mutating func advance() { index += 1 }

    mutating func skipSeparators() {
      while let byte = peek(), byte == 32 || byte == 44 || byte == 10 || byte == 9 || byte == 13 {
        advance()
      }
    }

    /// Arc flags may be packed without separators ("011").
    mutating func flag() -> Bool? {
      skipSeparators()
      guard let byte = peek(), byte == 48 || byte == 49 else { return nil }
      advance()
      return byte == 49
    }

    mutating func number() -> Double? {
      skipSeparators()
      let begin = index
      if let byte = peek(), byte == 45 || byte == 43 { advance() }
      var seenDot = false
      var seenDigit = false
      while let byte = peek() {
        if byte >= 48 && byte <= 57 {
          seenDigit = true
          advance()
        } else if byte == 46 && !seenDot {
          seenDot = true
          advance()
        } else if (byte == 101 || byte == 69) && seenDigit {
          advance()
          if let sign = peek(), sign == 45 || sign == 43 { advance() }
        } else {
          break
        }
      }
      guard seenDigit else {
        index = begin
        return nil
      }
      return Double(String(decoding: bytes[begin..<index], as: UTF8.self))
    }
  }
}
