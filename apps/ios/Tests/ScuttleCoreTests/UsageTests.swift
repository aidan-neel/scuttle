import Foundation
import Testing
@testable import ScuttleCore
@testable import ScuttleUI

struct UsageTests {
    @Test func agentUsageCountsReportedValuesAndPreservesMissingMeasurements() throws {
        let data = Data("""
        {"id":"one","threadId":"t","userMessage":"Check","assistantMessage":"Done","thinkingText":"",
         "status":"completed","startedAt":"2026-01-01","activities":[],"approvals":[],
         "modelSelection":{"providerId":"a","providerKind":"claude","model":"m"},
         "usage":{"inputTokens":42,"outputTokens":18,"cacheReadTokens":10,"cacheCreationTokens":20}}
        """.utf8)
        let turn = try JSONDecoder().decode(ThreadTurn.self, from: data)
        let other = ThreadTurn(id: "two", threadId: "t", userMessage: "", startedAt: "2026-01-02",
                               durationMs: 1200, costUsd: 0, modelSelection: turn.modelSelection)
        let report = ConversationUsage(turns: [turn, other])

        #expect(report.total(.tokens) == 90)
        #expect(report.total(.time) == 1200)
        #expect(report.total(.cost) == 0)
        #expect(report.measured(.tokens) == 1)
        #expect(ConversationUsage(turns: [turn]).total(.cost) == nil)
        #expect(ConversationUsage(turns: []).metrics.isEmpty)
    }

    @Test func scrubbingPastEitherEndSelectsTheEdgeBarButTappingOutsideClearsSelection() {
        #expect(UsagePlot.index(x: -19, width: 300, count: 30, scrubbing: true) == 0)
        #expect(UsagePlot.index(x: 339, width: 300, count: 30, scrubbing: true) == 29)
        #expect(UsagePlot.index(x: 339, width: 300, count: 30) == nil)
        #expect(UsagePlot.index(x: 10, width: 0, count: 30, scrubbing: true) == nil)
        #expect(UsagePlot.index(x: 10, width: 300, count: 0, scrubbing: true) == nil)
    }

    @Test func chartSelectionMapsTheFullPlotIncludingItsEdges() {
        #expect(UsagePlot.index(x: -1, width: 90, count: 3) == nil)
        #expect(UsagePlot.index(x: 0, width: 90, count: 3) == 0)
        #expect(UsagePlot.index(x: 30, width: 90, count: 3) == 1)
        #expect(UsagePlot.index(x: 90, width: 90, count: 3) == 2)
        #expect(UsagePlot.index(x: 1, width: 0, count: 3) == nil)
        #expect(UsagePlot.index(x: 1, width: 90, count: 0) == nil)
    }
}
