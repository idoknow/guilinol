/** Feature flag is read once during module initialization; default off. */
export function trafficProgramFlag(search = typeof location === 'undefined' ? '' : location.search): boolean {
  return new URLSearchParams(search).get('trafficProgram') === '1'
}
