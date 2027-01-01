import type { Scenario } from "./scenarioKit.ts";
import { AGENT_REMOVAL_SCENARIOS } from "./scenariosAgentRemoval.ts";
import { AGENT_VIEW_SCENARIOS } from "./scenariosAgentView.ts";
import { APPROVAL_CARD_SCENARIOS } from "./scenariosApprovalCard.ts";
import { AUTH_GATE_SCENARIOS } from "./scenariosAuthGate.ts";
import { CAPTAIN_SCENARIOS } from "./scenariosCaptains.ts";
import { CHAT_END_SCENARIOS } from "./scenariosChatEnd.ts";
import { CLOUD_PROJECT_SCENARIOS } from "./scenariosCloudProjects.ts";
import { CONNECT_ACCOUNT_SCENARIOS } from "./scenariosConnectAccount.ts";
import { AUTO_SCROLL_SCENARIOS } from "./scenariosAutoScroll.ts";
import { BOT_IDENTICON_SCENARIOS } from "./scenariosBotIdenticons.ts";
import { BOT_INTRO_SCENARIOS } from "./scenariosBotIntro.ts";
import { BOT_STATE_SCENARIOS } from "./scenariosBotStates.ts";
import { BOUNCE_SCENARIOS } from "./scenariosBounce.ts";
import { COMPACTION_SCENARIOS } from "./scenariosCompaction.ts";
import { COMPOSER_SCENARIOS } from "./scenariosComposer.ts";
import { COMPOSER_CARET_SCENARIOS } from "./scenariosComposerCaret.ts";
import { COMPOSER_IMAGE_SCENARIOS } from "./scenariosComposerImages.ts";
import { PROMPT_CHIP_SCENARIOS } from "./scenariosPromptChips.ts";
import { ENVIRONMENT_PICKER_SCENARIOS } from "./scenariosEnvironmentPicker.ts";
import { MOVE_MACHINE_SCENARIOS } from "./scenariosMoveMachine.ts";
import { COMPOSER_PICKER_SCENARIOS } from "./scenariosComposerPickers.ts";
import { COMPOSER_UNIFIED_SCENARIOS } from "./scenariosComposerUnified.ts";
import { QUESTION_SUBMIT_SCENARIOS } from "./scenariosQuestionSubmit.ts";
import { CONTROL_PLANE_SCENARIOS } from "./scenariosControlPlane.ts";
import { CREW_SCENARIOS } from "./scenariosCrew.ts";
import { CREW_APPROVAL_SCENARIOS } from "./scenariosCrewApprovals.ts";
import { CREW_IDENTITY_SCENARIOS } from "./scenariosCrewIdentity.ts";
import { EDGE_PROJECT_SCENARIOS } from "./scenariosEdgeProjects.ts";
import { EDGE_WORKTREE_SCENARIOS } from "./scenariosEdgeWorktree.ts";
import { FLOW_SCENARIOS } from "./scenariosFlow.ts";
import { FREEZE_SCENARIOS } from "./scenariosFreeze.ts";
import { ISSUE_IMAGE_PASTE_SCENARIOS } from "./scenariosIssueImagePaste.ts";
import { ISSUE_SHEET_SCENARIOS } from "./scenariosIssueSheet.ts";
import { ISSUE_SCENARIOS } from "./scenariosIssues.ts";
import { KEY_SCENARIOS } from "./scenariosKeys.ts";
import { KEYBOARD_FOCUS_SCENARIOS } from "./scenariosKeyboardFocus.ts";
import { LIVE_CREW_SCENARIOS } from "./scenariosLiveCrew.ts";
import { LOCAL_IMAGE_SCENARIOS } from "./scenariosLocalImages.ts";
import { MODEL_PICKER_MODE_SCENARIOS } from "./scenariosModelPickerModes.ts";
import { MOTION_SCENARIOS } from "./scenariosMotion.ts";
import { MARKDOWN_SCENARIOS } from "./scenariosMarkdown.ts";
import { MEDIA_SCENARIOS } from "./scenariosMedia.ts";
import { NARROW_SIDEBAR_SCENARIOS } from "./scenariosNarrowSidebar.ts";
import { PANEL_LAYOUT_SCENARIOS } from "./scenariosPanelLayout.ts";
import { PANEL_SCENARIOS } from "./scenariosPanels.ts";
import { PR_WATCH_SCENARIOS } from "./scenariosPrWatch.ts";
import { PULLS_SIDEBAR_SCENARIOS } from "./scenariosPullsSidebar.ts";
import { RENAME_SCENARIOS } from "./scenariosRename.ts";
import { RUN_STATE_SCENARIOS } from "./scenariosRunState.ts";
import { SCRATCH_PROJECT_SCENARIOS } from "./scenariosScratchProject.ts";
import { SEARCH_JUMP_SCENARIOS } from "./scenariosSearchJump.ts";
import { SEND_SCROLL_SCENARIOS } from "./scenariosSendScroll.ts";
import { SETTINGS_RETURN_SCENARIOS } from "./scenariosSettingsReturn.ts";
import { SIDEBAR_KEYBOARD_SCENARIOS } from "./scenariosSidebarKeyboard.ts";
import { SKILLS_CARD_SCENARIOS } from "./scenariosSkillsCard.ts";
import { SWARM_SCENARIOS } from "./scenariosSwarm.ts";
import { BOT_POLISH_SCENARIOS } from "./scenariosBotPolish.ts";
import { BOT_QUEUE_SCENARIOS } from "./scenariosBotQueue.ts";
import { TAIL_STREAM_SCENARIOS } from "./scenariosTailStream.ts";
import { THEME_SCENARIOS } from "./scenariosThemes.ts";
import { THREAD_WORKER_SCENARIOS } from "./scenariosThreadWorkers.ts";
import { TURN_FILL_SCENARIOS } from "./scenariosTurnFill.ts";
import { UI_SCENARIOS } from "./scenariosUi.ts";
import { VIEW_BOT_SCENARIOS } from "./scenariosViewBot.ts";
import { VOICE_SCENARIOS } from "./scenariosVoice.ts";
import { VOICE_THREAD_SCENARIOS } from "./scenariosVoiceThreads.ts";
import { WAITING_SCENARIOS } from "./scenariosWaiting.ts";
import { WORKTREE_SCENARIOS } from "./scenariosWorktree.ts";

export const SCENARIOS: ReadonlyArray<Scenario> = [
  ...UI_SCENARIOS,
  ...FLOW_SCENARIOS,
  ...CREW_SCENARIOS,
  ...CREW_IDENTITY_SCENARIOS,
  ...CREW_APPROVAL_SCENARIOS,
  ...WORKTREE_SCENARIOS,
  ...ISSUE_SCENARIOS,
  ...ISSUE_SHEET_SCENARIOS,
  ...ISSUE_IMAGE_PASTE_SCENARIOS,
  ...PR_WATCH_SCENARIOS,
  ...COMPOSER_SCENARIOS,
  ...AGENT_REMOVAL_SCENARIOS,
  ...THEME_SCENARIOS,
  ...EDGE_WORKTREE_SCENARIOS,
  ...EDGE_PROJECT_SCENARIOS,
  ...AUTO_SCROLL_SCENARIOS,
  ...MEDIA_SCENARIOS,
  ...LOCAL_IMAGE_SCENARIOS,
  ...COMPOSER_IMAGE_SCENARIOS,
  ...PROMPT_CHIP_SCENARIOS,
  ...SWARM_SCENARIOS,
  ...VOICE_SCENARIOS,
  ...VOICE_THREAD_SCENARIOS,
  ...BOUNCE_SCENARIOS,
  ...PANEL_SCENARIOS,
  ...PANEL_LAYOUT_SCENARIOS,
  ...RUN_STATE_SCENARIOS,
  ...SETTINGS_RETURN_SCENARIOS,
  ...WAITING_SCENARIOS,
  ...KEY_SCENARIOS,
  ...VIEW_BOT_SCENARIOS,
  ...TURN_FILL_SCENARIOS,
  ...BOT_IDENTICON_SCENARIOS,
  ...RENAME_SCENARIOS,
  ...THREAD_WORKER_SCENARIOS,
  ...COMPOSER_UNIFIED_SCENARIOS,
  ...COMPOSER_PICKER_SCENARIOS,
  ...MARKDOWN_SCENARIOS,
  ...SKILLS_CARD_SCENARIOS,
  ...NARROW_SIDEBAR_SCENARIOS,
  ...SEARCH_JUMP_SCENARIOS,
  ...LIVE_CREW_SCENARIOS,
  ...MOTION_SCENARIOS,
  ...TAIL_STREAM_SCENARIOS,
  ...KEYBOARD_FOCUS_SCENARIOS,
  ...QUESTION_SUBMIT_SCENARIOS,
  ...SIDEBAR_KEYBOARD_SCENARIOS,
  ...BOT_POLISH_SCENARIOS,
  ...AGENT_VIEW_SCENARIOS,
  ...AUTH_GATE_SCENARIOS,
  ...CONNECT_ACCOUNT_SCENARIOS,
  ...CLOUD_PROJECT_SCENARIOS,
  ...PULLS_SIDEBAR_SCENARIOS,
  ...SEND_SCROLL_SCENARIOS,
  ...COMPOSER_CARET_SCENARIOS,
  ...MODEL_PICKER_MODE_SCENARIOS,
  ...APPROVAL_CARD_SCENARIOS,
  ...SCRATCH_PROJECT_SCENARIOS,
  ...BOT_STATE_SCENARIOS,
  ...BOT_QUEUE_SCENARIOS,
  ...ENVIRONMENT_PICKER_SCENARIOS,
  ...MOVE_MACHINE_SCENARIOS,
  ...FREEZE_SCENARIOS,
  ...CHAT_END_SCENARIOS,
  ...COMPACTION_SCENARIOS,
  ...BOT_INTRO_SCENARIOS,
  ...CONTROL_PLANE_SCENARIOS,
  ...CAPTAIN_SCENARIOS,
].toSorted((a, b) => a.id - b.id);

if (import.meta.main) {
  const { main } = await import("./run.ts");
  process.exit(await main(["--scenarios", ...process.argv.slice(2)]));
}
