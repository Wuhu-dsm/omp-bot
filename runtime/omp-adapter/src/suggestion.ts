export type Source = {
  renderComposerPredictionPrompt(): string;
  parseComposerPrediction(reply: string): string | undefined;
};

type Session = {
  runEphemeralTurn(query: {
    promptText: string;
    minimizeEffort: boolean;
    signal: AbortSignal;
    tools: false;
    maxTokens: number;
  }): Promise<{ replyText: string; assistantMessage: { stopReason?: string } }>;
};

export async function suggestion(source: Source, session: Session, signal: AbortSignal) {
  const result = await session.runEphemeralTurn({
    promptText: source.renderComposerPredictionPrompt(),
    minimizeEffort: true,
    tools: false,
    signal,
    maxTokens: 4096,
  });
  if (result.assistantMessage.stopReason === "stop" && !signal.aborted) {
    return source.parseComposerPrediction(result.replyText);
  }
}
