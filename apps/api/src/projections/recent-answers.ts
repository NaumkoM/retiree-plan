import { createHash } from 'node:crypto';

/**
 * The newest answers to questions that take seconds, kept in memory (ADRs 0023 and 0031). An answer is a pure
 * function of its question, so the same question gets the same one, and asking while it is still
 * being worked out joins that work. A failure is not kept.
 */
export class RecentAnswers {
  private readonly answers = new Map<string, Promise<unknown>>();

  constructor(private readonly most = 40) {}

  get<T>(question: unknown, work: () => T | Promise<T>): Promise<T> {
    // The engine starts from the current year, which its input does not name.
    const key = createHash('sha256').update(JSON.stringify([new Date().getFullYear(), question])).digest('hex');
    const known = this.answers.get(key) as Promise<T> | undefined;
    if (known) {
      this.answers.delete(key);
      this.answers.set(key, known);
      return known;
    }
    const answer = (async () => work())();
    this.answers.set(key, answer);
    answer.catch(() => {
      if (this.answers.get(key) === answer) this.answers.delete(key);
    });
    if (this.answers.size > this.most) this.answers.delete(this.answers.keys().next().value!);
    return answer;
  }
}
