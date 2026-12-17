// Expose counts only. Raw candidates and ICE error events contain network identifiers.
function counts(sdp = '') {
  const count = (type: string) =>
    sdp
      .split(/\r?\n/)
      .filter(
        (line) =>
          line.startsWith('a=candidate:') &&
          line.split(' typ ')[1]?.split(' ')[0] === type,
      ).length;
  return { host: count('host'), mapped: count('srflx'), relay: count('relay') };
}
export function iceFailure(
  local: string | undefined,
  remote: string | undefined,
  turnConfigured: boolean,
  code?: number,
) {
  const a = counts(local),
    b = counts(remote);
  const summary = (v: typeof a) => [v.host, v.mapped, v.relay].join('/');
  const report =
    'ICE failed' +
    (code ? ' (server ' + code + ')' : '') +
    '. Host/mapped/relay • local ' +
    summary(a) +
    ' • remote ' +
    summary(b) +
    '. ';
  if (turnConfigured && !a.relay)
    return (
      report +
      'No local relay candidate. Check TURN availability and temporary credentials.'
    );
  if (a.relay || b.relay)
    return (
      report +
      'Relay candidate present. Retry with a fresh offer and check TURN connectivity.'
    );
  return (
    report +
    'No relay. Retry promptly with a fresh offer. Check LAN isolation or configure TURN.'
  );
}
