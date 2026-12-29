import { predictionUsage, type PredictionUsage, type SideUsage } from "./usage.ts";

export function predictor(
  native: {
    ready(): Promise<void>;
    persist(): Promise<void>;
    close(): Promise<void>;
    complete(before: string, prefix: string): Promise<{ suffix: string } | null>;
    feedback(before: string, prefix: string, suffix: string, accepted: boolean): Promise<void>;
  },
  wordCompletionQuery: (lines: string[], line: number, column: number) => { before: string; prefix: string } | undefined,
) {
  function query(before: string, tail: string): { before: string; prefix: string } | undefined {
    const lines = (before + tail).split("\n");
    return wordCompletionQuery(lines, lines.length - 1, lines.at(-1)!.length);
  }
  return {
    ready: () => native.ready(),
    persist: () => native.persist(),
    close: () => native.close(),
    async complete(before: string, tail: string) {
      const word = query(before, tail);
      return word ? native.complete(word.before, word.prefix) : null;
    },
    async feedback(before: string, tail: string, suffix: string, accepted: boolean) {
      const word = query(before, tail);
      if (word) await native.feedback(word.before, word.prefix, suffix, accepted);
    },
  };
}

type Source = {
  COMPOSER_PREDICTION_MAX_TOKENS: number;
  composerPredictionCapFits(session: Session): boolean;
  renderComposerPredictionPrompt(): string;
  parseComposerPrediction(reply: string): string | undefined;
};

export type Prediction = { text?: string; usage?: PredictionUsage };

type Session = {
  runEphemeralTurn(query: {
    promptText: string;
    minimizeEffort: boolean;
    signal: AbortSignal;
    tools: false;
    maxTokens: number | undefined;
    onUsage(message: { usage?: SideUsage }): void;
  }): Promise<{ replyText: string; assistantMessage: { stopReason?: string } }>;
};

export async function suggestion(source: Source, session: Session, signal: AbortSignal) {
  signal.throwIfAborted();
  let usage: PredictionUsage | undefined;
  const result = await session.runEphemeralTurn({
    // One tool-free request. The SDK reports consumption even if it declines to suggest.
    onUsage: message => { usage = predictionUsage(message.usage); },
    promptText: source.renderComposerPredictionPrompt(),
    minimizeEffort: true,
    tools: false,
    signal,
    maxTokens: source.composerPredictionCapFits(session) ? source.COMPOSER_PREDICTION_MAX_TOKENS : undefined,
  }).catch(() => undefined);
  const text = result?.assistantMessage.stopReason === "stop" && !signal.aborted
    ? source.parseComposerPrediction(result.replyText) : undefined;
  return { text, usage };
}
