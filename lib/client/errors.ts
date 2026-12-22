export type ExplainedError = { title: string; detail: string };

/** Turns a failed live analysis into words a user can act on. The raw messages stay available. */
export function explainFailure(errors: string[]): ExplainedError {
  const all = errors.join(" ");
  if (/EE_SERVICE_ACCOUNT|EE_PROJECT|not.?configured|is not set/i.test(all))
    return {
      title: "Live analysis is not set up on this server",
      detail:
        "The Earth Engine settings are incomplete. Remove them to use the open Sentinel-2 archive. The demo sites work either way.",
    };
  if (/failed to fetch|networkerror|load failed/i.test(all))
    return {
      title: "The server could not be reached",
      detail: "Check the connection, then run the analysis again.",
    };
  if (/permission|unauthori[sz]ed|\b40[13]\b|invalid_grant/i.test(all))
    return {
      title: "The image service refused the request",
      detail:
        "Try again. If Earth Engine is configured, check that its service account has access.",
    };
  if (/quota|rate.?limit|too many|\b429\b/i.test(all))
    return {
      title: "The image service is limiting requests",
      detail: "Wait a minute, then run the analysis again with a shorter date range.",
    };
  return {
    title: "The analysis could not be completed",
    detail: "See the details below, then run it again.",
  };
}
