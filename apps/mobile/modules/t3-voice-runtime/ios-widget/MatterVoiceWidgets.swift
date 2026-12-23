import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

@main
struct MatterVoiceWidgets: WidgetBundle {
  var body: some Widget {
    VoiceLiveActivity()
    VoiceModeControl()
    MatterRunLiveActivity()
    MatterActivityWidget()
    MatterUsageWidget()
  }
}

/// The intents run in the app's process (Live Activity, audio recording); the extension only
/// needs the type to build its buttons.
enum VoiceIntentHandler {
  static func toggleMute() async {}
  static func end() async {}
  static func start() async throws {}
}

/// Control Center and the Action button: start Voice Mode without opening the app.
struct VoiceModeControl: ControlWidget {
  var body: some ControlWidgetConfiguration {
    StaticControlConfiguration(kind: "MatterVoiceMode") {
      ControlWidgetButton(action: StartVoiceModeIntent()) {
        Label("Voice Mode", systemImage: "waveform")
      }
    }
    .displayName("Voice Mode")
    .description("Talk with Matter about your last chat.")
  }
}

struct VoiceLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: MatterVoiceAttributes.self) { context in
      VoiceLockScreenView(context: context)
        .activityBackgroundTint(nil)
        .activitySystemActionForegroundColor(.primary)
    } dynamicIsland: { context in
      let state = context.shownState
      return DynamicIsland {
        // Beside the camera on other iPhones, so the region is about 130pt wide on every model.
        DynamicIslandExpandedRegion(.leading) {
          HStack(spacing: 10) {
            VoiceOrbGlyph(state: state, size: 36, marksMute: false)
            VStack(alignment: .leading, spacing: 1) {
              Text(state.label)
                .font(.subheadline.weight(.semibold))
                .lineLimit(1)
                .minimumScaleFactor(0.8)
              if !context.isStale {
                VoiceElapsed(startedAt: context.attributes.startedAt)
                  .font(.footnote)
                  .foregroundStyle(.secondary)
              }
            }
            .dynamicTypeSize(...DynamicTypeSize.xxLarge)
          }
          .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        }
        DynamicIslandExpandedRegion(.trailing) {
          HStack(spacing: 10) {
            if !context.isStale { VoiceMuteButton(muted: state.muted, size: 44) }
            VoiceEndButton(size: 44)
          }
          .frame(maxWidth: .infinity, alignment: .trailing)
        }
        DynamicIslandExpandedRegion(.bottom) {
          VoiceCaption(state: state, font: .subheadline)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, 4)
            .padding(.bottom, 4)
        }
      } compactLeading: {
        VoiceOrbGlyph(state: state, size: 22)
          .accessibilityHidden(false)
          .accessibilityLabel(Text("Voice Mode, \(state.label)"))
      } compactTrailing: {
        if !context.isStale {
          VoiceCompactTrailing(state: state, startedAt: context.attributes.startedAt)
        }
      } minimal: {
        VoiceOrbGlyph(state: state, size: 22)
          .accessibilityHidden(false)
          .accessibilityLabel(Text("Voice Mode, \(state.label)"))
      }
      .keylineTint(VoicePalette.accent)
    }
  }
}

private extension ActivityViewContext<MatterVoiceAttributes> {
  /// What to draw: the app's last word, or once that is stale only that Voice Mode stands still.
  var shownState: MatterVoiceAttributes.ContentState {
    guard isStale else { return state }
    return .init(
      phase: "paused", label: String(localized: "Voice Mode"), caption: "", captionIsYours: false, muted: false)
  }
}

private struct VoiceLockScreenView: View {
  let context: ActivityViewContext<MatterVoiceAttributes>

  var body: some View {
    let state = context.shownState
    VStack(alignment: .leading, spacing: 12) {
      HStack(spacing: 12) {
        VoiceOrbGlyph(state: state, size: 44, marksMute: false)
        VStack(alignment: .leading, spacing: 1) {
          Text(state.label)
            .font(.headline)
            .lineLimit(1)
          // A system timer takes all the width it is offered, so the name keeps its own first.
          if !context.isStale {
            HStack(spacing: 4) {
              Text("Voice Mode").fixedSize()
              Text(verbatim: "·").fixedSize()
              VoiceElapsed(startedAt: context.attributes.startedAt)
            }
            .font(.subheadline)
            .foregroundStyle(.secondary)
            .lineLimit(1)
          }
        }
        Spacer(minLength: 8)
        if !context.isStale { VoiceMuteButton(muted: state.muted, size: 44) }
        VoiceEndButton(size: 44)
      }
      VoiceCaption(state: state, font: .body)
    }
    .dynamicTypeSize(...DynamicTypeSize.xxLarge)
    .padding(16)
  }
}

/// The newest sentences (the app sends only what fits), your words in the secondary ink.
private struct VoiceCaption: View {
  let state: MatterVoiceAttributes.ContentState
  let font: Font

  var body: some View {
    if !state.caption.isEmpty {
      Text(state.caption)
        .font(font)
        .foregroundStyle(state.captionIsYours ? .secondary : .primary)
        .lineLimit(2)
        .contentTransition(.opacity)
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
    }
  }
}

/// Elapsed time, counted by the system so the app never updates the activity just for it.
private struct VoiceElapsed: View {
  let startedAt: Date

  var body: some View {
    Text(timerInterval: startedAt...Date.distantFuture, countsDown: false)
      .monospacedDigit()
  }
}

/// The compact island's trailing side is always the time: the glyph beside it already says muted,
/// paused or failed, and a word doesn't fit the narrowest pill (the Duo's side bar).
private struct VoiceCompactTrailing: View {
  let state: MatterVoiceAttributes.ContentState
  let startedAt: Date

  var body: some View {
    // A system timer takes all the width it is offered. The Duo's pill is 37pt wide, and a wider
    // column there also pulls the glyph above it off centre.
    VoiceElapsed(startedAt: startedAt)
      .font(.system(size: 11, weight: .semibold))
      .foregroundStyle(VoicePalette.quiet(state) ? Color.secondary : VoicePalette.accent)
      .multilineTextAlignment(.center)
      .lineLimit(1)
      .minimumScaleFactor(0.6)
      .frame(width: 29)
  }
}

/// The orb as a still glyph: the app's sphere in its own colours, grey while muted or stopped, with
/// a symbol only for what a colour can't say. A state change swaps the symbol, never loops.
struct VoiceOrbGlyph: View {
  let state: MatterVoiceAttributes.ContentState
  let size: CGFloat
  /// Off beside the Mute button, which already says it.
  var marksMute = true

  var body: some View {
    ZStack {
      Circle()
        .fill(
          VoicePalette.quiet(state)
            ? AnyShapeStyle(LinearGradient(
              colors: [Color(white: 0.72), Color(white: 0.5)],
              startPoint: .topLeading, endPoint: .bottomTrailing))
            : AnyShapeStyle(LinearGradient(
              colors: VoicePalette.orb, startPoint: .topLeading, endPoint: .bottomTrailing)))
      Circle()
        .fill(RadialGradient(
          colors: [.white.opacity(0.55), .clear], center: UnitPoint(x: 0.32, y: 0.28),
          startRadius: 0, endRadius: size * 0.5))
      if let symbol = VoicePalette.symbol(state, marksMute: marksMute) {
        Image(systemName: symbol)
          .font(.system(size: size * 0.42, weight: .semibold))
          .foregroundStyle(.white)
          .contentTransition(.symbolEffect(.replace))
      }
    }
    .frame(width: size, height: size)
    .accessibilityHidden(true)
  }
}

private struct VoiceMuteButton: View {
  let muted: Bool
  let size: CGFloat

  var body: some View {
    Button(intent: ToggleVoiceMuteIntent()) {
      Image(systemName: "mic.slash.fill")
        .font(.system(size: size * 0.4, weight: .semibold))
        .foregroundStyle(muted ? Color.white : Color.primary)
        .frame(width: size, height: size)
        .background(Circle().fill(muted ? AnyShapeStyle(Color.red) : AnyShapeStyle(.fill.secondary)))
    }
    .buttonStyle(.plain)
    .accessibilityLabel(Text("Mute"))
    .accessibilityValue(muted ? Text("On") : Text("Off"))
  }
}

private struct VoiceEndButton: View {
  let size: CGFloat

  var body: some View {
    Button(intent: EndVoiceModeIntent()) {
      Image(systemName: "xmark")
        .font(.system(size: size * 0.4, weight: .semibold))
        .foregroundStyle(.primary)
        .frame(width: size, height: size)
        .background(Circle().fill(.fill.secondary))
    }
    .buttonStyle(.plain)
    .accessibilityLabel(Text("End Voice Mode"))
  }
}

enum VoicePalette {
  /// The Cloud orb's light and deep blues, as the app draws it.
  static let orb = [Color(red: 0.75, green: 0.79, blue: 1), Color(red: 0.42, green: 0.48, blue: 1)]
  static let accent = Color(red: 0.55, green: 0.6, blue: 1)

  static func symbol(_ state: MatterVoiceAttributes.ContentState, marksMute: Bool) -> String? {
    if state.muted && marksMute { return "mic.slash.fill" }
    switch state.phase {
    case "paused": return "pause.fill"
    case "error": return "exclamationmark"
    default: return nil
    }
  }

  static func quiet(_ state: MatterVoiceAttributes.ContentState) -> Bool {
    state.muted || state.phase == "paused" || state.phase == "error"
  }
}
