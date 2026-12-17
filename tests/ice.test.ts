import { expect, it } from 'vitest';
import { iceFailure } from '../src/peer/ice';

it('distinguishes direct-only and failed TURN gathering without exposing raw SDP', () => {
  const local =
    'a=candidate:1 1 udp 99 192.0.2.1 50000 typ host\r\na=ice-pwd:secret';
  const remote =
    'a=candidate:2 1 udp 80 192.0.2.2 50001 typ srflx raddr 0.0.0.0';
  const text = iceFailure(local, remote, false);
  expect(text).toContain('local 1/0/0 • remote 0/1/0');
  expect(text).toContain('No relay');
  expect(text).not.toMatch(/192\.0|secret|50000/);
  expect(iceFailure(local, remote, true, 701)).toMatch(
    /701.*No local relay candidate/,
  );
  expect(iceFailure(local, remote.replace('srflx', 'relay'), false)).toContain(
    'Relay candidate present',
  );
});
