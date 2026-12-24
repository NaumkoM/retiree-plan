import type { NextFunction, Request, Response } from 'express';

/**
 * Which requests are waiting for an answer, so that work taking many seconds can step aside for them
 * (ADR 0023). Everything runs on one thread: without this, each step of a short request waits behind
 * a slice of the long one.
 */
export class WaitingRoom {
  private inside = 0;
  private lastLeft = -Infinity;

  /**
   * @param quietFor How long nobody must have been waiting, in ms. A caller often asks several
   *   things in a row, and this covers the gap between them.
   * @param atMost The longest one pause lasts, in ms, so that steady traffic cannot stop the work.
   */
  constructor(
    private readonly quietFor = 150,
    private readonly atMost = 5_000,
  ) {}

  enter(): () => void {
    this.inside++;
    let left = false;
    return () => {
      if (left) return;
      left = true;
      this.inside--;
      this.lastLeft = performance.now();
    };
  }

  /** Express middleware. A request for the long work itself is not one to step aside for. */
  readonly track = (request: Request, response: Response, next: NextFunction): void => {
    if (!/\/level-income\/?$/.test(request.path)) response.once('close', this.enter());
    next();
  };

  /** Lets requests in, then waits until none is being answered. */
  async quiet(): Promise<void> {
    await new Promise<void>((resolve) => setImmediate(resolve));
    const started = performance.now();
    while (
      (this.inside > 0 || performance.now() - this.lastLeft < this.quietFor) &&
      performance.now() - started < this.atMost
    ) {
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
    }
  }
}

export const waitingRoom = new WaitingRoom();
