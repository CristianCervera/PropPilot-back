import { containsPattern, escapeLike } from './like.js';

describe('escapeLike', () => {
  it('escapes wildcards and backslashes', () => {
    expect(escapeLike('50%_off\\x')).toBe('50\\%\\_off\\\\x');
  });

  it('leaves normal text untouched', () => {
    expect(escapeLike('Chamberí')).toBe('Chamberí');
    expect(containsPattern('ático')).toBe('%ático%');
  });
});
