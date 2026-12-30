import { ServerFetchError } from "@scuttle/client-runtime";

/** Deleting something that is already gone is a success. */
export const ignoreMissing = async (request: Promise<void>): Promise<void> => {
  try {
    await request;
  } catch (error) {
    if (!(error instanceof ServerFetchError) || error.status !== 404) throw error;
  }
};
