// TODO(stretch): "ask past meetings".
// 1) embed each final segment (or ~30s windows) on insert, store vectors (sqlite-vec / pgvector)
// 2) embed the question, top-k nearest segments, ask LLM to answer with [meeting, t] citations
export async function searchMeetings(_question: string): Promise<never[]> {
  return [];
}