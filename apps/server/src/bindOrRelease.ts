/** A failed bind must stop the runtime, or its background loops keep running in this process. */
export const bindOrRelease = async <A>(bind: () => A, release: () => Promise<void>): Promise<A> => {
  try {
    return bind();
  } catch (error) {
    await release();
    throw error;
  }
};
