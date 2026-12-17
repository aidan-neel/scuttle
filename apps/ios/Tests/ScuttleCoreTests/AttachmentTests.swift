import Foundation
import Testing
@testable import ScuttleCore

struct AttachmentTests {
    @Test func turnDecodesUploadedFilesLegacyContentAndAssistantCaptions() throws {
        let json = """
        {
          "id":"t", "threadId":"chat", "userMessage":"", "assistantMessage":"", "thinkingText":"",
          "startedAt":"now", "status":"completed", "activities":[], "approvals":[],
          "modelSelection":{"providerId":"p","providerKind":"test","model":"m"},
          "attachments":[
            {"id":"a","name":"photo.jpg","kind":"image","sizeBytes":2400},
            {"id":"b","name":"report.pdf","kind":"file","mimeType":"application/pdf"},
            {"name":"notes","path":"notes.txt","content":"hello"}
          ],
          "assistantAttachments":[
            {"id":"c","name":"chart.png","mimeType":"image/png","sizeBytes":50,"caption":"Trend"},
            {"id":"d","name":"data.csv","mimeType":"text/csv","sizeBytes":20}
          ]
        }
        """
        let turn = try JSONDecoder().decode(ThreadTurn.self, from: Data(json.utf8))
        let inputs = try #require(turn.attachments)
        #expect(inputs.compactMap(\.imageID) == ["a"])
        #expect(inputs.compactMap(\.fileID) == ["b"])
        #expect(inputs.first?.formattedSize != nil)
        #expect(inputs.last?.path == "notes.txt")
        #expect(inputs.last?.content == "hello")

        let outputs = try #require(turn.assistantAttachments)
        #expect(outputs.map(\.isImage) == [true, false])
        #expect(outputs.first?.caption == "Trend")
        #expect(outputs.last?.caption == nil)
    }
}
