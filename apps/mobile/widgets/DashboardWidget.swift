import AppIntents
import SwiftUI
import WidgetKit

// The app writes only the cards chosen for this phone (features/home-widgets/card.ts, ADR 0307).
private struct Card: Decodable {
  let key, title, value, stamp, status, light, dark: String
  let lines: [String]
  let chart: Chart?

  struct Chart: Decodable {
    let style: String
    let points: [CGFloat]
    let zero: CGFloat?
  }

  static func read() -> [Card] {
    guard let group = Bundle.main.object(forInfoDictionaryKey: "ExpoWidgetsAppGroupIdentifier") as? String,
      let root = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group),
      let data = try? Data(contentsOf: root.appendingPathComponent("HomeCards.json")),
      let cards = try? JSONDecoder().decode([Card].self, from: data)
    else { return [] }
    return cards
  }
}

// WidgetKit stores a local key for each placement. Resolve even a withdrawn key: replacing it with the
// default would put another widget (possibly another person's) in the same space.
@available(iOS 17.0, *)
struct DashboardChoice: AppEntity {
  static var typeDisplayRepresentation: TypeDisplayRepresentation = "Dashboard widget"
  static var defaultQuery = DashboardChoices()
  let id: String
  let title: String

  var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(title)") }
}

@available(iOS 17.0, *)
struct DashboardChoices: EntityQuery {
  func entities(for identifiers: [String]) async throws -> [DashboardChoice] {
    let cards = Card.read()
    return identifiers.map { id in
      let title = cards.first { $0.key == id }?.title ?? String(localized: "Choose a widget")
      return DashboardChoice(id: id, title: title)
    }
  }

  func suggestedEntities() async throws -> [DashboardChoice] {
    Card.read().map { DashboardChoice(id: $0.key, title: $0.title) }
  }

  func defaultResult() async -> DashboardChoice? {
    Card.read().first.map { DashboardChoice(id: $0.key, title: $0.title) }
  }
}

@available(iOS 17.0, *)
struct ChooseDashboardWidget: WidgetConfigurationIntent {
  static var title: LocalizedStringResource = "Choose a widget"
  @Parameter(title: "Dashboard widget") var card: DashboardChoice?
}

private struct Entry: TimelineEntry {
  let date = Date()
  let card: Card?
}

@available(iOS 17.0, *)
private struct ChosenCard: AppIntentTimelineProvider {
  func placeholder(in context: Context) -> Entry { Entry(card: nil) }

  func snapshot(for configuration: ChooseDashboardWidget, in context: Context) async -> Entry {
    let cards = Card.read()
    guard let key = configuration.card?.id else { return Entry(card: cards.first) }
    return Entry(card: cards.first { $0.key == key })
  }

  func timeline(for configuration: ChooseDashboardWidget, in context: Context) async -> Timeline<Entry> {
    let entry = await snapshot(for: configuration, in: context)
    return Timeline(entries: [entry], policy: .never)
  }
}

// Before iOS 17 a single choice, the one most recently made on the phone.
private struct LatestCard: TimelineProvider {
  func placeholder(in context: Context) -> Entry { Entry(card: nil) }

  func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) {
    completion(Entry(card: Card.read().first))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
    completion(Timeline(entries: [Entry(card: Card.read().first)], policy: .never))
  }
}

struct DashboardWidget: Widget {
  var body: some WidgetConfiguration {
    if #available(iOS 17.0, *) {
      return AppIntentConfiguration(kind: "DashboardWidget", intent: ChooseDashboardWidget.self, provider: ChosenCard()) { entry in
        CardView(card: entry.card).containerBackground(.background, for: .widget)
      }
      .configurationDisplayName("Dashboard widget")
      .description("See the latest data from a dashboard.")
      .supportedFamilies([.systemSmall, .systemMedium])
    } else {
      return StaticConfiguration(kind: "DashboardWidget", provider: LatestCard()) { entry in
        CardView(card: entry.card).padding(16)
      }
      .configurationDisplayName("Dashboard widget")
      .description("See the latest data from a dashboard.")
      .supportedFamilies([.systemSmall, .systemMedium])
    }
  }
}

private struct CardView: View {
  let card: Card?
  @Environment(\.colorScheme) private var scheme
  @Environment(\.widgetFamily) private var family

  var body: some View {
    if let card {
      let ink = accent(scheme == .dark ? card.dark : card.light)
      VStack(alignment: .leading, spacing: 4) {
        HStack(spacing: 4) {
          RoundedRectangle(cornerRadius: 2).fill(ink).frame(width: 8, height: 8)
          Text(verbatim: card.title).font(.subheadline.weight(.semibold)).lineLimit(1)
        }
        .layoutPriority(2)
        if !card.value.isEmpty {
          Text(verbatim: card.value)
            .font(.title.bold()).monospacedDigit().lineLimit(1).minimumScaleFactor(0.55)
            .layoutPriority(2)
        }
        if !card.lines.isEmpty {
          Text(verbatim: card.lines.joined(separator: "\n"))
            .font(.subheadline).foregroundStyle(.secondary)
            .lineLimit(card.value.isEmpty ? (family == .systemSmall ? 3 : 4) : 1)
            .layoutPriority(1)
        }
        if let chart = card.chart, !chart.points.isEmpty {
          Plot(chart: chart, ink: ink).accessibilityHidden(true)
        } else {
          Spacer(minLength: 0)
        }
        if !card.status.isEmpty {
          Text(verbatim: card.status).font(.caption.weight(.medium)).lineLimit(1).layoutPriority(2)
        }
        if !card.stamp.isEmpty {
          Text(verbatim: card.stamp).font(.caption2).foregroundStyle(.secondary)
            .lineLimit(1).minimumScaleFactor(0.8).layoutPriority(2)
        }
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
      .privacySensitive()
      .widgetURL(URL(string: "agenteschat://home-widget/\(card.key)"))
    } else {
      VStack(alignment: .leading, spacing: 8) {
        Text(verbatim: "agentes.chat").font(.headline)
        Text("Open a widget in agentes and add it to your Home Screen.").font(.caption).foregroundStyle(.secondary)
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
      .widgetURL(URL(string: "agenteschat://dashboards"))
    }
  }

  private func accent(_ hex: String) -> Color {
    guard let rgb = UInt32(hex.dropFirst(), radix: 16) else { return .accentColor }
    return Color(red: Double(rgb >> 16) / 255, green: Double((rgb >> 8) & 255) / 255, blue: Double(rgb & 255) / 255)
  }
}

private struct Plot: View {
  let chart: Card.Chart
  let ink: Color

  var body: some View {
    Canvas { context, size in
      let points = chart.points
      let w = size.width
      let h = size.height
      guard w > 4, h > 4 else { return }
      switch chart.style {
      case "line":
        var path = Path()
        for (i, p) in points.enumerated() {
          let x = 2 + (w - 4) * CGFloat(i) / CGFloat(max(1, points.count - 1))
          let point = CGPoint(x: x, y: 2 + (1 - p) * (h - 4))
          if i == 0 { path.move(to: point) } else { path.addLine(to: point) }
        }
        context.stroke(path, with: .color(ink), style: StrokeStyle(lineWidth: 2, lineJoin: .round))
        if let end = path.currentPoint {
          context.fill(Path(CGRect(x: end.x - 2, y: end.y - 2, width: 4, height: 4)), with: .color(ink))
        }
      case "bars":
        let step = w / CGFloat(points.count)
        let zero = chart.zero ?? 0
        for (i, p) in points.enumerated() {
          let rect = CGRect(x: CGFloat(i) * step, y: (1 - max(zero, p)) * h,
                            width: step * 0.8, height: abs(p - zero) * h)
          context.fill(Path(roundedRect: rect, cornerRadius: 2), with: .color(ink))
        }
      default:
        let height = min(h, 8)
        let track = CGRect(x: 0, y: (h - height) / 2, width: w, height: height)
        let mask = Path(roundedRect: track, cornerRadius: height / 2)
        context.clip(to: mask)
        context.fill(mask, with: .color(ink.opacity(0.12)))
        var x: CGFloat = 0
        for (i, p) in points.enumerated() {
          let rect = CGRect(x: x, y: track.minY, width: p * w, height: height)
          context.fill(Path(rect), with: .color(ink.opacity(max(0.25, 1 - Double(i) * 0.2))))
          x += p * w
        }
      }
    }
  }
}
