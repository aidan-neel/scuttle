const TIMESTAMP_PREFIX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z (?=\[scuttle\] )/;

export const withoutTimestamp = (line: string): string => line.replace(TIMESTAMP_PREFIX, "");

export const runtimeLogLines = (calls: ReadonlyArray<ReadonlyArray<unknown>>): string[] =>
  calls
    .map(([line]) => line)
    .filter((line): line is string => typeof line === "string" && TIMESTAMP_PREFIX.test(line))
    .map(withoutTimestamp);
