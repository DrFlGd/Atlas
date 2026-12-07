import type { DownloadSnapshot, FailedPicture } from '../desktop';
import { numberFormat } from '../state/derived';

const count = (value: number) => numberFormat.format(value);

/** "12 of 340 pictures, 3 could not be kept". */
export function picturesLine(job: DownloadSnapshot, noun = 'pictures'): string {
  const failed = job.failed > 0 ? `, ${count(job.failed)} could not be kept` : '';
  return `${count(job.done)} of ${count(job.total)} ${noun}${failed}`;
}

/** Why one picture was not kept, in a few words: the answer code when there was one. */
export function failureText(failure: FailedPicture): string {
  if (failure.noAnswer) return `No answer: ${failure.reason}`;
  if (failure.status !== null && !failure.reason.includes(String(failure.status))) {
    return `Answer ${failure.status}: ${failure.reason}`;
  }
  return failure.reason;
}
