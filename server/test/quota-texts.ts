/** D1's own texts for a spent daily row quota (https://developers.cloudflare.com/d1/observability/debug-d1/). */
export const D1_READS = "D1_ERROR: Your account has exceeded D1's free tier daily row read limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue. See https://developers.cloudflare.com/d1/platform/limits/ for more details.";
export const D1_WRITES = "D1_ERROR: Your account has exceeded D1's free tier daily row write limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue. See https://developers.cloudflare.com/d1/platform/limits/ for more details.";
/** Durable Objects' texts for a spent free-tier quota, as reported in public (docs/backend.md, "The daily limit"). */
export const DO_ROWS_READ = "Exceeded allowed rows read in Durable Objects free tier.";
export const DO_ROWS_WRITTEN = "Exceeded allowed rows written in Durable Objects free tier.";
export const DO_REQUESTS = "Exceeded allowed volume of requests in Durable Objects free tier.";
export const DO_DURATION = "Exceeded allowed duration in Durable Objects free tier.";
export const DO_TEXTS = [DO_ROWS_READ, DO_ROWS_WRITTEN, DO_REQUESTS, DO_DURATION];
