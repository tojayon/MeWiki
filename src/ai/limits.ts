export const AI_MAX_TOOL_ROUNDS = 64;
// Includes optional simulation tools alongside the draft and review tools.
export const AI_MAX_TOOL_DEFINITIONS = 32;
// A single model response can use the entire execution segment's call budget.
export const AI_MAX_TOOL_CALLS = 96;
// Allow the replayed reads, tool rounds, and a fully paired final batch to fit.
export const AI_MAX_CONTEXT_MESSAGES = 384;
export const AI_SESSION_PROPOSAL_LIMIT = 120;
// Pending insertions must fit the same note tree that approval history can restore.
export const AI_SNAPSHOT_CHAR_LIMIT = 1000000;
export const AI_SNAPSHOT_BLOCK_LIMIT = 10000;
export const AI_SNAPSHOT_DEPTH_LIMIT = 20;
