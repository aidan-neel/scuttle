import * as Layer from "effect/Layer";
import * as Captain from "./services/captain/CaptainService.ts";
import * as ThreadAction from "./services/captain/ThreadActionService.ts";
import * as GoalSwarm from "./services/captain/GoalSwarmService.ts";
import * as ThreadAsk from "./services/captain/ThreadAskService.ts";
import * as WorkSplit from "./services/captain/WorkSplitService.ts";
import * as Drive from "./services/drive/DriveService.ts";
import * as KeepAwake from "./services/keepAwake.ts";

export const makeCaptainLayer = () =>
  Layer.mergeAll(
    Captain.layer,
    ThreadAction.layer,
    GoalSwarm.layer,
    ThreadAsk.layer,
    WorkSplit.layer,
    Drive.layer,
  ).pipe(Layer.provideMerge(KeepAwake.layer));
