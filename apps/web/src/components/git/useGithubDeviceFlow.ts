import { describeApiError } from "@scuttle/client-runtime";
import type { DeviceFlowStart, ForgeStatus } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import type { Feedback } from "./fields.tsx";
import { getGitApi } from "./gitApi.ts";

export function useGithubDeviceFlow(onSignedIn: (status: ForgeStatus) => void) {
  const [flow, setFlow] = useState<DeviceFlowStart | null>(null);
  const [starting, setStarting] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);

  useEffect(() => {
    if (flow === null) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const schedule = (seconds: number) => {
      timer = setTimeout(() => void poll(), seconds * 1000);
    };

    const poll = async () => {
      try {
        const api = await getGitApi();
        const result = await api.pollGithubDeviceFlow(flow.flowId);
        if (cancelled) return;
        if (result.kind === "pending") return schedule(result.intervalSeconds);

        setFlow(null);
        if (result.kind === "complete") onSignedIn(result.status);
        else if (result.kind === "expired") {
          setFeedback({ tone: "error", text: "The code expired. Start sign-in again." });
        } else setFeedback({ tone: "error", text: "Sign-in was denied on GitHub." });
      } catch (error) {
        if (cancelled) return;
        setFlow(null);
        setFeedback({ tone: "error", text: describeApiError(error, "GitHub sign-in failed.") });
      }
    };

    schedule(flow.intervalSeconds);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [flow]);

  const start = async () => {
    setStarting(true);
    setFeedback(null);
    try {
      const api = await getGitApi();
      setFlow(await api.startGithubDeviceFlow());
    } catch (error) {
      setFeedback({ tone: "error", text: describeApiError(error, "Could not start sign-in.") });
    }
    setStarting(false);
  };

  return { flow, starting, feedback, start, cancel: () => setFlow(null) };
}
