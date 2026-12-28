/** Playwright waits without limit for a frozen page: this does not. */
export async function within<T>(ms: number, job: Promise<T>, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  try {
    return await Promise.race([job, limit]);
  } finally {
    clearTimeout(timer);
  }
}

export const FROZEN = "the page does not answer, it may be frozen: open an address again or close the space";
