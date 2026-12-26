export const LEAD_LINK_PATH = "/api/threads/lead-link";

export const LIST_WORKERS = /^\/api\/threads\/inbound-delegations(?:\?|$)/;
export const CANCEL_WORKER = /^\/api\/threads\/inbound-delegations\/([^/]+)\/cancel$/;
export const USE_TASK_TOOL = /^\/api\/threads\/orchestrate$/;
export const ANSWER_APPROVAL = /^\/api\/threads\/([^/]+)\/approvals\/([^/]+)$/;

/** Everything a lead may ask of the machine that kept its workers. */
export const isLeadRequest = ({
  method,
  path,
}: {
  readonly method: string;
  readonly path: string;
}): boolean =>
  method === "GET"
    ? LIST_WORKERS.test(path)
    : method === "POST" &&
      [CANCEL_WORKER, USE_TASK_TOOL, ANSWER_APPROVAL].some((route) => route.test(path));
