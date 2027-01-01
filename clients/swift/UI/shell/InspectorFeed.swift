import Foundation
import OmpClient

enum InspectorDetailPage: Hashable {
    case tools, sources, changes
    case result(String)

    var title: String {
        switch self {
        case .tools: "工具时间线"
        case .sources: "来源"
        case .changes: "更改"
        case .result: "执行详情"
        }
    }
}

struct InspectorFeed: Equatable {
    struct Row: Identifiable, Equatable {
        let id: String
        let entry: String
        let icon: NianGaoIcon
        let title: String
        var detail: String = ""
    }

    let tools: [Row]
    let sources: [Row]
    let changes: [Row]
    let messages: [Row]
    let results: [String: ToolReadingResult]

    init(_ lines: [TranscriptLine] = []) {
        var calls: [Row] = []
        var edits: [Row] = []
        var files: [Row] = []
        var turns: [Row] = []
        var outputs: [String: ToolReadingResult] = [:]
        for line in lines {
            if let tool = line.operation {
                let icon: NianGaoIcon
                let state: ToolProgress.State? = tool.state
                switch state {
                case .arguments, .running, .progress: icon = .prRun
                case .completed: icon = .prDone
                case .failed: icon = .prAlert
                case .blocked: icon = .prSkip
                case nil: icon = .activity
                }
                let row = Row(id: line.id, entry: line.id, icon: icon, title: tool.title)
                calls.append(row)
                if line.category == .fileEdit && state == .completed { edits.append(row) }
                if !line.text.isEmpty || !line.images.isEmpty {
                    outputs[line.id] = ToolReadingResult(entry: line.id, title: tool.title, output: line.text,
                                                         category: line.category, images: line.images)
                }
            }
            guard line.role == "user" || line.role == "assistant" else { continue }
            let isUser = line.role == "user"
            let excerpt = Self.excerpt(line)
            if !excerpt.isEmpty {
                turns.append(Row(id: line.id, entry: line.id, icon: isUser ? .msgReply : .bubble,
                                 title: isUser ? "我" : "年糕", detail: excerpt))
            }
            var seen = Set<String>()
            let references = line.chips.compactMap { $0.reference?.title }
            for (index, title) in (line.imageNames + references).enumerated()
                where !title.isEmpty && seen.insert(title).inserted {
                files.append(Row(id: "\(line.id)-source-\(index)", entry: line.id, icon: .file, title: title))
            }
        }
        tools = calls
        sources = files
        changes = edits
        messages = turns.reversed()
        results = outputs
    }

    private static func excerpt(_ line: TranscriptLine) -> String {
        let text = String(line.text.prefix(240)).trimmingCharacters(in: .whitespacesAndNewlines)
        if !text.isEmpty { return text }
        return line.images.isEmpty ? "" : "图片"
    }

    func contains(_ entry: String) -> Bool {
        tools.contains { $0.entry == entry } || sources.contains { $0.entry == entry } ||
            messages.contains { $0.entry == entry }
    }
}
