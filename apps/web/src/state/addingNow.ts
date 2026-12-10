import { isNameTyped } from './findSources';
import { useFoundAdding } from './foundAdding';
import { parseAddresses } from './importRun';
import { isJobRun, useImport } from './importing';
import { useVideoImport, videosGoing } from './videoImport';

/**
 * What the steps of adding are at, for the pieces of the Add screen that
 * are drawn apart: whether something is being read, and what is typed in
 * the address box.
 */

/** Whether pages are being read or a page is open now, so that nothing else can be added. */
export function useAddingBusy(): boolean {
  const phase = useImport((s) => s.phase);
  const foundGoing = useFoundAdding((s) => s.going);
  const videos = useVideoImport(videosGoing);
  return (
    foundGoing ||
    videos ||
    phase.kind === 'waiting' ||
    phase.kind === 'converting' ||
    (phase.kind === 'games' && phase.step === 'going') ||
    (phase.kind === 'browse' && !phase.ended) ||
    ((phase.kind === 'run' || phase.kind === 'listing') &&
      phase.run.status === 'running' &&
      !isJobRun(phase))
  );
}

/** What is in the address box now: a name, addresses, or nothing. */
export function useAddressTyped(): { typed: 'name' | 'address' | 'none'; addresses: string[] } {
  const address = useImport((s) => s.draft);
  const { addresses } = parseAddresses(address);
  const name = isNameTyped(address);
  return { typed: name ? 'name' : addresses.length > 0 ? 'address' : 'none', addresses };
}
