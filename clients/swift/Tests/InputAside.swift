import AppKit
import OmpClient

extension InputJourney {
    func asidePair() async throws -> Any {
        let panel = body.aside
        let picture = received("side photo.png")
        var drafts = [String](), replies = [String]()
        try await wait { session.canSend && editor.modelReady }
        try write(values[0])
        drafts.append(editor.input.string)
        submit()
        try await wait { session.active?.state == .running && !session.streaming.isEmpty && editor.interruptible }
        guard let parent = session.active, let owner = session.selection else { throw InspectionFailure("parent not running") }
        let prefix = session.streaming
        try await wait { client.sideQuestions.loaded == owner }
        var topics = 0
        for index in 1...5 {
            let phrase = values[index], last = panel.topics.first?.session.active?.id
            if index == 2 {
                let item = panel.topics[0]
                panel.close()
                try check(!panel.presented, "fold did not close drawer")
                panel.show(item)
                let area = item.editor.input
                area.insertText(phrase, replacementRange: area.selectedRange())
                drafts.append(area.string)
                area.keyDown(with: key(36, "\r"))
            } else {
                panel.close()
                try write(phrase)
                if picture && index == 1 { try await selectImages(["side photo.png"]) }
                drafts.append(String(editor.input.string.prefix(phrase.count)))
                submit()
                topics += 1
            }
            try await wait { panel.topics.count == topics && panel.presented }
            let topic = panel.topics[0], side = topic.session
            try check(topic.parent == owner && !topic.promoted, "wrong topic")
            if index == 5 {
                try await wait { side.active?.state == .running && !side.streaming.isEmpty && topic.editor.interruptible }
                replies.append(side.streaming)
                topic.editor.send.performClick(nil)
                try await wait { side.active?.state == .cancelled && side.canSend }
                try check(!topic.retry.isHidden && !topic.transfer.isEnabled, "cancelled transfer still enabled")
            } else {
                try await wait { side.active?.id != last && side.active?.state == .completed && side.canSend }
                guard let block = side.snapshot.items.last, block.role == "assistant" else {
                    throw InspectionFailure("missing side reply")
                }
                replies.append(block.text)
                try check(side.snapshot.side?.branch == false, "uncommitted parent became a fork")
            }
            try check(session.active?.id == parent.id && session.active?.state == .running &&
                      session.streaming == prefix && body.outbox.items.isEmpty, "side altered the running parent")
        }
        panel.close()
        try write(values[6])
        drafts.append(editor.input.string)
        try check(body.handle(key(36, "\r", .option)), "could not steer main")
        try await wait { editor.input.string.isEmpty && !body.outbox.busy }
        try check(session.active?.id == parent.id && panel.topics.count == topics, "double question opened another topic")
        try signal("release-parent")
        try await wait { session.canSend && session.active?.state == .completed && client.transcript.lines.count == 4 }
        let lines = client.transcript.lines
        try check(lines[0].text == values[0] && lines[2].text == values[6], "main or side text changed")
        return ["pid": ProcessInfo.processInfo.processIdentifier, "input": drafts,
                "events": [prefix] + replies + [lines[1].text, lines[3].text],
                "conversation": owner, "topics": panel.topics.map(\.id)] as [String: Any]
    }

    func transferSide() async throws -> Any {
        try await wait { session.canSend && editor.modelReady }
        try write(values[0])
        submit()
        try await wait { session.canSend && session.active?.state == .completed && !session.snapshot.items.isEmpty }
        guard let owner = session.selection else { throw InspectionFailure("no selected parent") }
        try await wait { client.sideQuestions.loaded == owner }
        let before = session.snapshot.version
        try write("? " + values[1])
        submit()
        try await wait { body.aside.topics.first?.session.active?.state == .completed }
        let topic = body.aside.topics[0], side = topic.session
        try await wait { side.canSend && topic.transfer.isEnabled }
        topic.note.stringValue = values[3]
        topic.save.perform?()
        try await wait { topic.savedNote == values[3] }
        editor.replace(values[4])
        topic.transfer.perform?()
        try check(topic.confirmation?.text == values[2] && topic.review.original.string == values[2], "wrong preview")
        topic.dismiss.perform?()
        try check(topic.confirm.isHidden && before == session.snapshot.version && editor.input.string == values[4], "cancel sent")
        topic.transfer.perform?()
        topic.confirm.perform?()
        topic.confirm.perform?()
        try await wait { topic.injected != nil && session.canSend && session.snapshot.version != before }
        try check(session.snapshot.items.filter { $0.text == values[2] }.count == 1 && editor.input.string == values[4],
                  "duplicate or changed transfer")
        let samples = Array(values[5...])
        for (i, question) in samples.enumerated() {
            let previous = side.active?.id
            topic.editor.replace(question)
            topic.editor.input.keyDown(with: key(36, "\r"))
            try await wait { side.active?.id != previous && side.active?.state == .completed && side.canSend }
            topic.transfer.perform?()
            if i == 0 {
                try check(topic.confirmation == nil && !topic.transfer.isEnabled, "partial block promoted")
            } else {
                try check(topic.confirmation?.text == question, "verbatim block lost question")
                topic.dismiss.perform?()
            }
        }
        return [owner, topic.id]
    }
}

extension InputJourney {
    func routeJourney() async throws -> Any {
        var owners = [String]()
        let panel = body.aside
        for index in 0..<3 {
            try await wait { received("target-\(index)") && session.canSend && editor.modelReady }
            try write(values[index * 2])
            submit()
            try await wait { session.active?.state == .running && editor.interruptible && !session.streaming.isEmpty }
            guard let parent = session.active, let conversation = session.selection else { throw InspectionFailure("parent missing") }
            let count = client.transcript.lines.count
            owners.append(conversation)
            try await wait { client.sideQuestions.loaded == conversation }
            if index == 0 {
                try write("/usage")
                submit()
                try await wait { body.status.usage.isPresented && editor.input.string.isEmpty }
                body.status.closeUsage()
                try check(session.active?.state == .running && panel.topics.isEmpty, "usage sent to side")
                for i in 6...7 {
                    let previous = panel.topics.first?.session.active?.id
                    try write(values[i])
                    if i == 7 { try await selectImages(["side photo.png"]) }
                    submit()
                    try await wait {
                        guard let item = panel.topics.first else { return false }
                        return item.session.active?.id != previous && item.session.active?.state == .completed && item.session.canSend
                    }
                    try check(panel.topics.count == 1 && panel.topics[0].automaticParent == parent.id && editor.automatic &&
                              editor.input.string.isEmpty && body.outbox.items.isEmpty, "wrong automatic topic")
                    try check(panel.topics[0].confirmation == nil && session.streaming == client.transcript.lines.last?.text,
                              "automatic injection")
                    panel.close()
                }
                owners.append(panel.topics[0].id)
            }
            try write(values[index * 2 + 1])
            switch index {
            case 0: try check(body.handle(key(36, "\r", .option)), "explicit steer not routed")
            case 1: submit(); submit()
            default:
                try await selectImages(["side photo.png"])
                submit()
                try await wait { body.outbox.items.count == 1 && !body.outbox.busy }
                try check(body.outbox.items[0].mode == .followUp && body.outbox.items[0].images == 1 &&
                          !editor.automatic, "queue retained old automatic setting")
            }
            try await wait { editor.input.string.isEmpty && !body.outbox.busy }
            try check(panel.topics.count == 1 && session.active?.id == parent.id, "overrides sent to wrong topic")
            try signal("accepted-\(index)", parent.id)
            try await wait { session.canSend && client.transcript.lines.count == count + 2 && body.outbox.items.isEmpty }
            try signal("completed-\(index)")
        }
        let topic = panel.topics[0], prior = session.snapshot
        panel.show(topic)
        try await wait { topic.transfer.isEnabled }
        topic.transfer.perform?()
        try check(topic.confirmation?.text == values[8] && prior == session.snapshot,
                  "an earlier block or the full reply was selected")
        topic.confirm.perform?()
        topic.confirm.perform?()
        try await wait { topic.injected != nil && session.canSend && session.snapshot.version != prior.version }
        try check(session.snapshot.items.filter { $0.text == values[8] }.count == 1 &&
                  body.outbox.items.isEmpty && panel.topics.count == 1, "transfer crossed delivery modes")
        return owners
    }
}
